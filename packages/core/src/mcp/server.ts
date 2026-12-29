import http from "node:http";
import crypto from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { CoreFacade } from "../facade.js";
import type { McpLogEntry } from "../types.js";
import { createMcpServer } from "./tools.js";

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1"]);

function timingSafeEqual(a: string, b: string): boolean {
  const left = Buffer.from(String(a ?? ""), "utf8");
  const right = Buffer.from(String(b ?? ""), "utf8");
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

function normalizeHostname(raw: string): string {
  return String(raw || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
}

/**
 * MCP 端点的 Host 头校验，与 REST API 的防 DNS Rebinding 校验保持一致：
 * 只接受本机回环名或配置的监听主机，且端口必须等于实际监听端口。
 * 缺少该校验时，攻击者可用 DNS 重绑定（页面仍是自己的域名，因此浏览器不发预检、
 * 也不受 CORS 限制）访问无额外鉴权的本机 MCP 工具面。
 */
export function isAllowedMcpHost(hostHeader: string, host: string, port: number): boolean {
  const raw = String(hostHeader || "").trim().toLowerCase();
  if (!raw) return false;
  const match = /^(\[[^\]]+\]|[^:]+?)(?::(\d+))?$/.exec(raw);
  if (!match) return false;
  const hostname = normalizeHostname(match[1]);
  const allowedHosts = new Set([...LOOPBACK_HOSTNAMES, normalizeHostname(host)].filter(Boolean));
  if (!allowedHosts.has(hostname)) return false;
  const expectedPort = Number(port);
  if (Number.isFinite(expectedPort) && expectedPort > 0) {
    const gotPort = match[2] ? Number(match[2]) : 80; // HTTP 默认端口
    if (gotPort !== expectedPort) return false;
  }
  return true;
}

export class PlumeMcpServer {
  private httpServer: http.Server | null = null;
  private currentUrl: string | undefined;
  private activeTransports = new Set<StreamableHTTPServerTransport>();

  constructor(private deps: { getFacade: () => CoreFacade; onLog?: (entry: McpLogEntry) => void }) {}

  isRunning(): boolean {
    return Boolean(this.httpServer?.listening);
  }

  url(): string | undefined {
    return this.currentUrl;
  }

  sessionCount(): number {
    return this.activeTransports.size;
  }

  async start(opts: { host: string; port: number; token?: string }): Promise<string> {
    await this.stop();
    const { host, port, token } = opts;

    let boundPort = Number(port) || 0;
    const server = http.createServer(async (req, res) => {
      // MCP 端点只服务本机 MCP 客户端（桌面 AI / CLI），不供浏览器跨源读取：
      // 不返回 Access-Control-Allow-Origin，浏览器一律拿不到响应；Host 校验兜住 DNS 重绑定。
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID");
      res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");

      // 防 DNS Rebinding：只接受本机 / 配置主机 + 实际监听端口的 Host 头（与 REST API 一致）。
      if (!isAllowedMcpHost(String(req.headers.host || ""), host, boundPort)) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "仅允许从本机访问 MCP 端点" }));
        return;
      }

      if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }

      const reqUrl = new URL(req.url || "/", `http://${req.headers.host || `${host}:${boundPort}`}`);
      if (reqUrl.pathname === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, name: "plumedrive-mcp" }));
        return;
      }
      if (reqUrl.pathname !== "/mcp") {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Not Found. MCP endpoint is /mcp" }));
        return;
      }

      // Token 校验（若配置了 token）
      if (token) {
        const auth = req.headers.authorization || "";
        const queryToken = reqUrl.searchParams.get("access_token") || "";
        if (!timingSafeEqual(auth, `Bearer ${token}`) && !timingSafeEqual(queryToken, token)) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Unauthorized MCP token" }));
          return;
        }
      }

      if (req.method !== "POST") {
        // 无状态模式下不支持独立 SSE GET 流或会话 DELETE，按规范返回 405（客户端可正常忽略）
        res.writeHead(405, { "Content-Type": "application/json", Allow: "POST, OPTIONS" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed in stateless mode." }, id: null }));
        return;
      }

      // 读取 JSON body
      let body: unknown = undefined;
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        const text = Buffer.concat(chunks).toString("utf8");
        body = text ? JSON.parse(text) : undefined;
      } catch (e: any) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error: " + (e?.message || "") }, id: null }));
        return;
      }

      // 无状态模式：每次请求独立 McpServer + transport，彻底避免多客户端会话冲突
      const mcp = createMcpServer(this.deps.getFacade, this.deps.onLog);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      this.activeTransports.add(transport);
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        this.activeTransports.delete(transport);
        void transport.close().catch(() => {});
        void mcp.close().catch(() => {});
      };
      res.on("close", cleanup);
      try {
        await mcp.connect(transport);
        await transport.handleRequest(req, res, body);
      } catch (e: any) {
        console.error("[PlumeDrive MCP] request error:", e?.message || e);
        cleanup();
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: String(e?.message || e) }, id: null }));
        } else {
          try { res.end(); } catch {}
        }
      }
    });

    await new Promise<void>((resolve, reject) => {
      const onErr = (e: Error) => reject(e);
      server.once("error", onErr);
      server.listen(port, host, () => {
        server.off("error", onErr);
        resolve();
      });
    });
    const addr = server.address();
    if (addr && typeof addr === "object") boundPort = addr.port;
    this.httpServer = server;
    this.currentUrl = `http://${host}:${boundPort}/mcp`;
    return this.currentUrl;
  }

  async stop(): Promise<void> {
    for (const t of Array.from(this.activeTransports)) {
      try { await t.close(); } catch {}
    }
    this.activeTransports.clear();
    const s = this.httpServer;
    this.httpServer = null;
    this.currentUrl = undefined;
    if (s) {
      (s as any).closeAllConnections?.();
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  }
}
