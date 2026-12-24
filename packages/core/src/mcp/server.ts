import http from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { CoreFacade } from "../facade.js";
import type { McpLogEntry } from "../types.js";
import { createMcpServer } from "./tools.js";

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

    const server = http.createServer(async (req, res) => {
      res.setHeader("Access-Control-Allow-Origin", "http://127.0.0.1");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID");
      res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");

      if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }

      const reqUrl = new URL(req.url || "/", `http://${req.headers.host || `${host}:${port}`}`);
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
        if (auth !== `Bearer ${token}` && queryToken !== token) {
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
    this.httpServer = server;
    this.currentUrl = `http://${host}:${port}/mcp`;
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
