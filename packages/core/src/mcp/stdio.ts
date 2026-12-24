// PlumeDrive stdio MCP 入口：连接已在本机运行的 PlumeDrive 核心 HTTP 服务（默认 http://127.0.0.1:8787）
// 注意：stdio 协议下严禁 console.log（stdout 仅用于 JSON-RPC），日志写 console.error。
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CoreFacade } from "../facade.js";
import type { AppSettings, AccountInfo, ProviderId } from "../types.js";
import { createMcpServer } from "./tools.js";

const API_BASE = (process.env.PLUME_API_URL || "http://127.0.0.1:8787").replace(/\/+$/, "");
const TOKEN = process.env.PLUME_MCP_TOKEN || "";

async function req<T = any>(method: string, path: string, body?: unknown, timeoutMs = 180000): Promise<T> {
  const r = await fetch(API_BASE + path, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error?.message || `PlumeDrive 本地核心返回错误（HTTP ${r.status}）。请确认 PlumeDrive 正在运行（${API_BASE}）。`);
  return data as T;
}

const httpFacade = {
  listProviders: () => req("GET", "/api/providers"),
  getProvider: (id: string) => req("GET", `/api/providers`).then((arr: any[]) => arr.find((p) => p.id === id)),
  listAccounts: (provider?: string) => req("GET", `/api/accounts${provider ? `?provider=${encodeURIComponent(provider)}` : ""}`).then((list: AccountInfo[]) => provider ? list.filter((a) => a.provider === provider) : list),
  detectLinks: (text: string) => req("POST", "/api/links/detect", { text }),
  parseShare: (input: { textOrUrl: string; pwd?: string; accountId?: string }) =>
    req("POST", "/api/share/parse", { text: input.textOrUrl, pwd: input.pwd, accountId: input.accountId }),
  listShareChildren: (parseId: string, folderId?: string) => req("POST", "/api/share/children", { parseId, folderId }),
  downloadFromShare: (input: { parseId: string; fileIds: string[]; targetDir?: string }) => req("POST", "/api/share/download", input),
  downloadDirectUrl: (input: { url: string; fileName?: string; targetDir?: string }) => req("POST", "/api/download/url", input),
  saveShareToDrive: (input: { parseId: string; fileIds: string[]; targetAccountId: string; targetDir: string }) => req("POST", "/api/share/save", input),
  listAccountFiles: (accountId: string, folderId?: string) => req("POST", "/api/drive/files", { accountId, folderId }),
  downloadAccountFiles: (input: { accountId: string; fileIds: string[]; targetDir?: string }) =>
    req("POST", "/api/drive/download", input).then((r: any) => r.tasks || r),
  searchAccountFiles: (accountId: string, keyword: string) => req("POST", "/api/drive/search", { accountId, keyword }),
  listDownloads: () => req("GET", "/api/downloads"),
  controlDownload: (taskId: string, action: "pause" | "resume" | "cancel" | "retry" | "remove") =>
    req("POST", `/api/downloads/${encodeURIComponent(taskId)}/control`, { action }),
} as unknown as CoreFacade;

async function main() {
  const server = createMcpServer(() => httpFacade, (entry) => {
    console.error(`[PlumeDrive MCP stdio] ${entry.tool} ok=${entry.ok} ${entry.durationMs}ms`);
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[PlumeDrive MCP stdio] 已启动，桥接本地核心 ${API_BASE}`);
}

main().catch((err) => {
  console.error("[PlumeDrive MCP stdio] 启动失败：", err?.message || err);
  process.exit(1);
});
