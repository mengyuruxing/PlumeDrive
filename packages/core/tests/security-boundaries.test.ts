import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveWebAssetPath, startPlumeServer } from "../src/server.js";
import { PlumeMcpServer, isAllowedMcpHost } from "../src/mcp/server.js";

const tempDirs: string[] = [];
function makeTemp(prefix = "plume-sec-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* ignore */ }
  }
});

/** 用 node:http 直连，便于伪造 Host 头（浏览器 / fetch 不允许改 Host） */
function httpRequest(
  port: number,
  reqPath: string,
  opts: { host: string; method?: string; body?: string; headers?: Record<string, string> },
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1",
      port,
      path: reqPath,
      method: opts.method || "GET",
      headers: { ...(opts.headers || {}), host: opts.host },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(chunk as Buffer));
      res.on("end", () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

describe("本机 API 边界", () => {
  it("REST CORS 拒绝不透明源（Origin: null），仍放行本机回环源", async () => {
    const handle = await startPlumeServer({ port: 0, dataDir: makeTemp(), appVersion: "0.4.0", update: { mode: "source" } });
    try {
      const opaque = await fetch(`${handle.url}/api/overview`, { headers: { Origin: "null" } });
      expect(opaque.status).toBe(200);
      expect(opaque.headers.get("access-control-allow-origin")).toBeNull();

      const loopback = await fetch(`${handle.url}/api/overview`, { headers: { Origin: "http://127.0.0.1:5173" } });
      expect(loopback.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:5173");
    } finally {
      await handle.close();
    }
  });

  it("MCP Host 校验拒绝 DNS 重绑定域名和错误端口", async () => {
    expect(isAllowedMcpHost("127.0.0.1:18923", "127.0.0.1", 18923)).toBe(true);
    expect(isAllowedMcpHost("localhost:18923", "127.0.0.1", 18923)).toBe(true);
    expect(isAllowedMcpHost("[::1]:18923", "127.0.0.1", 18923)).toBe(true);
    expect(isAllowedMcpHost("evil.example:18923", "127.0.0.1", 18923)).toBe(false);
    expect(isAllowedMcpHost("127.0.0.1:18924", "127.0.0.1", 18923)).toBe(false);
    expect(isAllowedMcpHost("127.0.0.1", "127.0.0.1", 18923)).toBe(false);

    const mcp = new PlumeMcpServer({ getFacade: () => ({}) as any });
    const url = await mcp.start({ host: "127.0.0.1", port: 0, token: "" });
    try {
      const port = Number(new URL(url).port);
      const rebound = await httpRequest(port, "/mcp", {
        host: `evil.example:${port}`,
        method: "POST",
        body: "{}",
        headers: { "content-type": "application/json" },
      });
      expect(rebound.status).toBe(403);

      const local = await httpRequest(port, "/mcp", {
        host: `127.0.0.1:${port}`,
        method: "POST",
        body: "not-json",
        headers: { "content-type": "application/json" },
      });
      expect(local.status).toBe(400);
    } finally {
      await mcp.stop();
    }
  });

  it("MCP 配置了令牌时缺少 Authorization 返回 401", async () => {
    const mcp = new PlumeMcpServer({ getFacade: () => ({}) as any });
    const url = await mcp.start({ host: "127.0.0.1", port: 0, token: "test-token-abc123" });
    try {
      const port = Number(new URL(url).port);
      const unauth = await httpRequest(port, "/mcp", {
        host: `127.0.0.1:${port}`,
        method: "POST",
        body: "{}",
        headers: { "content-type": "application/json" },
      });
      expect(unauth.status).toBe(401);
    } finally {
      await mcp.stop();
    }
  });
});

describe("静态资源路径解析", () => {
  it("只解析目录内真实文件，越界 / 非法编码 / 同前缀兄弟目录统一回退 index.html", () => {
    const root = makeTemp("plume-web-");
    const index = path.join(root, "index.html");
    fs.writeFileSync(index, "<html>ok</html>");
    fs.writeFileSync(path.join(root, "app.js"), "console.log(1)");
    fs.mkdirSync(path.join(root, "assets"));
    fs.writeFileSync(path.join(root, "assets", "a.css"), "a{}");

    const sibling = `${root}-old`;
    tempDirs.push(sibling);
    fs.mkdirSync(sibling);
    fs.writeFileSync(path.join(sibling, "x.html"), "x");

    expect(resolveWebAssetPath(root, "/")).toBe(index);
    expect(resolveWebAssetPath(root, "/app.js")).toBe(path.join(root, "app.js"));
    expect(resolveWebAssetPath(root, "/assets/a.css")).toBe(path.join(root, "assets", "a.css"));
    expect(resolveWebAssetPath(root, "/missing.html")).toBe(index);
    expect(resolveWebAssetPath(root, "/%E0%A4%A")).toBe(index); // 非法 % 序列不得 500
    expect(resolveWebAssetPath(root, `/../${path.basename(root)}-old/x.html`)).toBe(index);
    expect(resolveWebAssetPath(root, "/%2e%2e/secret.txt")).toBe(index);
    expect(resolveWebAssetPath(undefined, "/")).toBeNull();
  });
});
