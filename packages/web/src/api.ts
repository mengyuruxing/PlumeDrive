/**
 * PlumeDrive 云羽网盘 — 前端 API 客户端
 * 严格遵循 API_CONTRACT.md 的 REST 路径、方法与返回类型。
 * License: AGPL-3.0-or-later
 */
import type {
  AccountInfo,
  AppSettings,
  AuthKind,
  DownloadTaskInfo,
  McpLogEntry,
  McpToolInfo,
  MonitorRule,
  ParsedUrl,
  ProviderId,
  ProviderMeta,
  QrPollResult,
  QrSession,
  RemoteFile,
  SaveShareResult,
  ServerEvent,
  ShareParseResult,
  SystemOverview,
  TransferTaskInfo,
  WebDavStatus,
} from "../../core/src/types";
import { tGlobal } from "./i18n/core";
import { localizedBackendText } from "./i18n/backendText";

export type DesktopBridgeLike = NonNullable<Window["plumeDesktop"]>;

export interface McpStatusInfo {
  enabled: boolean;
  url: string;
  tokenConfigured: boolean;
  toolCount: number;
  tools: McpToolInfo[];
  logs: McpLogEntry[];
  sessions: number;
}

export interface McpConfigInfo {
  url: string;
  token: string;
  instructions?: string;
  openCode: Record<string, unknown>;
  openCodeStdio?: Record<string, unknown>;
  claudeDesktop: Record<string, unknown>;
  claudeStdio?: Record<string, unknown>;
  cursor: Record<string, unknown>;
}

export interface ApplyOpenCodeResult {
  ok: boolean;
  path: string;
  message: string;
}

export type UpdateMode = "portable" | "installed" | "source" | "dev" | "unsupported";

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  checkedAt: number | null;
  checking: boolean;
  assetName: string;
  assetSize: number;
  hasPackageAsset: boolean;
  assetDigestTrusted?: boolean;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt: string;
  sourceLabel?: string;
  mirrorUsed?: string;
  progress?: number | null;
  downloadedBytes?: number;
  totalBytes?: number;
  speedBps?: number;
  mirrorMode?: string;
  lastResult?: { state: string; version: string; message: string; time: number } | null;
  error: string;
  stage: string;
  mode: UpdateMode;
  canAutoUpdate: boolean;
  autoUpdateReason: string;
  applying: boolean;
}

export interface UpdateApplyResult {
  ok: boolean;
  restarting: boolean;
  version: string;
  mirrorUsed?: string;
  message: string;
}

/** 后端返回的统一错误体 */
export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
  /** 是否属于需要重新登录的鉴权类错误 */
  get isAuth(): boolean {
    return /AUTH|EXPIRED|LOGIN|COOKIE|INVALID_CREDENTIAL|UNAUTHORIZED/i.test(this.code) || /登录|Cookie|凭证|过期/i.test(this.message);
  }
}

/** 推导后端基础地址：Electron 注入 > VITE_API_URL > 同源相对路径（dev 走 Vite proxy） */
export function resolveApiBase(): string {
  const envBase = typeof window !== "undefined" ? window.plumeDesktopEnv?.apiBase : undefined;
  if (envBase) return envBase.replace(/\/+$/, "");
  const viteBase = (import.meta.env as Record<string, string | undefined>).VITE_API_URL;
  if (viteBase) return viteBase.replace(/\/+$/, "");
  return "";
}

type Query = Record<string, string | number | boolean | undefined | null>;

async function request<T>(method: string, path: string, body?: unknown, opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<T> {
  const base = resolveApiBase();
  const ctrl = new AbortController();
  const timeoutMs = opts?.timeoutMs ?? 60000;
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  const onOuterAbort = () => ctrl.abort();
  if (opts?.signal) {
    if (opts.signal.aborted) ctrl.abort();
    else opts.signal.addEventListener("abort", onOuterAbort, { once: true });
  }
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const text = await res.text();
    let data: unknown = undefined;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!res.ok) {
      const errObj = (data as { error?: { code?: string; message?: string } } | undefined)?.error;
      const code = errObj?.code || `HTTP_${res.status}`;
      const serverMessage = errObj?.message || (typeof data === "string" && data.trim() ? data : "");
      const message = serverMessage ? localizedBackendText(serverMessage) : tGlobal("api.httpFailed", { status: res.status });
      throw new ApiError(code, message, res.status);
    }
    return data as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    const err = e as Error;
    if (err?.name === "AbortError") {
      throw new ApiError("TIMEOUT", tGlobal("api.timeout"), 0);
    }
    throw new ApiError("NETWORK_ERROR", tGlobal("api.networkError"), 0);
  } finally {
    window.clearTimeout(timer);
    opts?.signal?.removeEventListener("abort", onOuterAbort);
  }
}

function qs(q?: Query): string {
  if (!q) return "";
  const parts: string[] = [];
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === "") continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

/**
 * 一键更新请求超时：与后端下载总预算对齐。
 * 后端跨所有源的总下载预算为 45 分钟（updater.ts 的 APPLY_DOWNLOAD_TOTAL_BUDGET_MS），
 * 加上元数据解析、解压与拉起替换脚本余量，后端最坏约 55 分钟（APPLY_MAX_BACKEND_DURATION_MS）内结束并返回明确结果；
 * 前端设为 60 分钟（后端 55 分钟上限 + 5 分钟余量），确保慢网下不再出现前端先超时而后端仍在后台下载的情况。
 */
export const UPDATE_APPLY_TIMEOUT_MS = 60 * 60 * 1000;

export const api = {
  base: resolveApiBase,

  // ── 基础信息 ────────────────────────────────────────────────
  health: () => request<{ ok: boolean; name: string; version: string }>("GET", "/health", undefined, { timeoutMs: 6000 }),
  overview: () => request<SystemOverview>("GET", "/api/overview"),
  providers: () => request<ProviderMeta[]>("GET", "/api/providers"),

  // ── 账号 ────────────────────────────────────────────────────
  accounts: () => request<AccountInfo[]>("GET", "/api/accounts"),
  addCookieAccount: (input: { provider: ProviderId; label?: string; cookie: string; extra?: Record<string, unknown> }) =>
    request<AccountInfo>("POST", "/api/accounts/cookie", input, { timeoutMs: 90000 }),
  addSecretAccount: (input: {
    provider: ProviderId;
    label?: string;
    secret: Record<string, string>;
    authMethod?: AuthKind;
    extra?: Record<string, unknown>;
  }) => request<AccountInfo>("POST", "/api/accounts/secret", input, { timeoutMs: 90000 }),
  addAccountFromLoginCookies: (input: {
    provider: ProviderId;
    label?: string;
    cookies: Record<string, string> | Array<{ name: string; value: string }>;
  }) => request<AccountInfo>("POST", "/api/accounts/from-login-cookies", input, { timeoutMs: 90000 }),
  deleteAccount: (id: string) => request<{ ok: true }>("DELETE", `/api/accounts/${encodeURIComponent(id)}`),
  verifyAccount: (id: string) => request<AccountInfo>("POST", `/api/accounts/${encodeURIComponent(id)}/verify`, undefined, { timeoutMs: 60000 }),
  relabelAccount: (id: string, label: string) =>
    request<AccountInfo>("POST", `/api/accounts/${encodeURIComponent(id)}/relabel`, { label }),

  // ── 扫码登录 ────────────────────────────────────────────────
  qrStart: (provider: ProviderId) => request<QrSession>("POST", "/api/auth/qr/start", { provider }, { timeoutMs: 45000 }),
  qrPoll: (provider: ProviderId, sessionId: string, label?: string) =>
    request<QrPollResult & { account?: AccountInfo }>("POST", "/api/auth/qr/poll", { provider, sessionId, label }),

  // ── 解析 / 分享 ──────────────────────────────────────────────
  detectLinks: (text: string, signal?: AbortSignal) => request<ParsedUrl[]>("POST", "/api/links/detect", { text }, { signal }),
  parseShare: (input: { text: string; pwd?: string; accountId?: string }) =>
    request<ShareParseResult>("POST", "/api/share/parse", input, { timeoutMs: 120000 }),
  getShare: (parseId: string) => request<ShareParseResult>("GET", `/api/share/${encodeURIComponent(parseId)}`),
  shareChildren: (parseId: string, folderId?: string) =>
    request<RemoteFile[]>("POST", "/api/share/children", { parseId, folderId }, { timeoutMs: 90000 }),
  shareDownload: (input: { parseId: string; fileIds: string[]; targetDir?: string }) =>
    request<{ tasks: DownloadTaskInfo[]; message?: string }>("POST", "/api/share/download", input, { timeoutMs: 180000 }),
  shareSave: (input: { parseId: string; fileIds: string[]; targetAccountId: string; targetDir: string }) =>
    request<SaveShareResult>("POST", "/api/share/save", input, { timeoutMs: 120000 }),

  // ── 网盘文件 ────────────────────────────────────────────────
  driveFiles: (accountId: string, folderId?: string) =>
    request<{ files: RemoteFile[]; folderId?: string }>("POST", "/api/drive/files", { accountId, folderId }, { timeoutMs: 90000 }),
  driveSearch: (accountId: string, keyword: string) =>
    request<RemoteFile[]>("POST", "/api/drive/search", { accountId, keyword }, { timeoutMs: 60000 }),
  driveDownload: (input: { accountId: string; fileIds: string[]; targetDir?: string }) =>
    request<{ tasks: DownloadTaskInfo[] }>("POST", "/api/drive/download", input, { timeoutMs: 180000 }),
  downloadUrl: (input: { url: string; fileName?: string; targetDir?: string; headers?: Record<string, string> }) =>
    request<DownloadTaskInfo>("POST", "/api/download/url", input, { timeoutMs: 60000 }),

  // ── 下载管理 ────────────────────────────────────────────────
  downloads: () => request<DownloadTaskInfo[]>("GET", "/api/downloads"),
  controlDownload: (id: string, action: "pause" | "resume" | "cancel" | "retry" | "remove", deleteFile?: boolean) =>
    request<DownloadTaskInfo | { ok: true }>("POST", `/api/downloads/${encodeURIComponent(id)}/control`, { action, deleteFile }, { timeoutMs: 30000 }),
  clearCompleted: () => request<{ ok: true }>("POST", "/api/downloads/clear-completed"),

  // ── 转存记录 ────────────────────────────────────────────────
  transfers: () => request<TransferTaskInfo[]>("GET", "/api/transfers"),

  // ── 设置 / WebDAV ───────────────────────────────────────────
  settings: () => request<AppSettings>("GET", "/api/settings"),
  updateSettings: (patch: Partial<AppSettings>) => request<AppSettings>("PUT", "/api/settings", patch, { timeoutMs: 45000 }),
  webdavStatus: () => request<WebDavStatus>("GET", "/api/webdav"),
  toggleWebdav: (enabled: boolean) => request<WebDavStatus>("POST", "/api/webdav/toggle", { enabled }, { timeoutMs: 30000 }),

  // ── 链接监控 ────────────────────────────────────────────────
  monitors: () => request<MonitorRule[]>("GET", "/api/monitors"),
  saveMonitor: (rule: MonitorRule) => request<MonitorRule>("POST", "/api/monitors", rule, { timeoutMs: 30000 }),
  deleteMonitor: (id: string) => request<{ ok: true }>("DELETE", `/api/monitors/${encodeURIComponent(id)}`),
  runMonitor: (id: string) => request<TransferTaskInfo>("POST", `/api/monitors/${encodeURIComponent(id)}/run`, undefined, { timeoutMs: 180000 }),

  // ── MCP ─────────────────────────────────────────────────────
  mcpStatus: () => request<McpStatusInfo>("GET", "/api/mcp/status"),
  mcpToggle: (enabled: boolean) => request<McpStatusInfo>("POST", "/api/mcp/toggle", { enabled }, { timeoutMs: 45000 }),
  mcpConfig: () => request<McpConfigInfo>("GET", "/api/mcp/config"),
  applyOpenCode: (scope: "global" | "project" = "global") =>
    request<ApplyOpenCodeResult>("POST", "/api/mcp/apply-opencode", { scope }, { timeoutMs: 30000 }),

  // ── 版本与在线更新 ──────────────────────────────────────────
  updateCheck: (force = false) =>
    request<{ ok: boolean; updateInfo: UpdateInfo }>("GET", `/api/update/check${force ? "?force=1" : ""}`, undefined, { timeoutMs: 45000 }),
  updateStatus: () =>
    request<{ ok: boolean; updateInfo: UpdateInfo }>("GET", "/api/update/status", undefined, { timeoutMs: 8000 }),
  updateApply: () =>
    request<UpdateApplyResult>("POST", "/api/update/apply", { confirmed: true }, { timeoutMs: UPDATE_APPLY_TIMEOUT_MS }),

  // ── 加密备份 ────────────────────────────────────────────────
  backupExport: (passphrase: string) => request<{ data: string }>("POST", "/api/backup/export", { passphrase }, { timeoutMs: 45000 }),
  backupImport: (data: string, passphrase: string) =>
    request<{ imported: number }>("POST", "/api/backup/import", { data, passphrase }, { timeoutMs: 60000 }),

  // ── SSE 事件流 ──────────────────────────────────────────────
  eventsUrl: () => `${resolveApiBase()}/api/events`,
};

/** 供界面展示的「后端未连接/重连中」状态 */
export function isNetworkError(e: unknown): boolean {
  return e instanceof ApiError && (e.code === "NETWORK_ERROR" || e.code === "TIMEOUT");
}

export function errorMessage(e: unknown, fallback?: string): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return String(e ?? fallback ?? tGlobal("common.unknownError"));
}

export type { ServerEvent, McpLogEntry };
