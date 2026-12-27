/**
 * PlumeDrive 云羽网盘 — 全局共享类型契约
 * 所有子代理必须严格依据本文件定义类型，不得擅自改动字段名。
 * License: AGPL-3.0-or-later
 */

export type ProviderId =
  | "quark"
  | "uc"
  | "pan123"
  | "pan115"
  | "baidu"
  | "aliyun"
  | "aligo"
  | "xunlei"
  | "c139"
  | "lanzou"
  | "ilanzou"
  | "guangya"
  | "gdrive"
  | "onedrive"
  | "direct"
  | "openlist"
  | "webdav";

export type AuthKind = "cookie" | "qr" | "oauth" | "password" | "token" | "none";

export interface ProviderCapabilities {
  parseShare: boolean;
  saveShare: boolean;
  listOwnFiles: boolean;
  getDownloadLink: boolean;
  /** 是否可以直接把分享内容下载到本地（无需先转存到自己网盘） */
  directLocalDownload: boolean;
  offlineDownload: boolean;
  search: boolean;
  mkdir?: boolean;
  delete?: boolean;
}

export interface ProviderMeta {
  id: ProviderId;
  name: string;
  shortName: string;
  color: string;
  gradient: [string, string];
  domain: string;
  /** 官方登录/网页端地址（供内嵌浏览器登录与外部跳转） */
  loginUrl: string;
  /** Electron 内嵌浏览器抓取 Cookie 时关注的域名后缀，如 [".quark.cn", ".quark.com"] */
  cookieDomains: string[];
  /** 任一命中即认为可能已登录的 Cookie 键名，如 ["__puus", "__pus", "kps"] */
  cookieSuccessKeys: string[];
  authMethods: AuthKind[];
  supportsQr: boolean;
  capabilities: ProviderCapabilities;
  description: string;
  /** 在添加账号弹窗中展示的分步操作指引 */
  tips: string[];
  riskNote?: string;
}

export type AccountStatus = "active" | "expired" | "checking" | "unknown";

export interface AccountInfo {
  id: string;
  provider: ProviderId;
  /** 用户备注，如「主账号 SVIP」「工作号」 */
  label: string;
  nickname?: string;
  avatar?: string;
  maskedCredential: string;
  authMethod: AuthKind;
  createdAt: number;
  updatedAt: number;
  lastVerifiedAt?: number;
  status: AccountStatus;
  statusMessage?: string;
  /** 非敏感附加信息（如 OpenList 挂载前缀、WebDAV 根地址、网盘容量） */
  extra?: Record<string, unknown>;
}

/** 仅后端内部使用；绝不可通过公开 API 原样返回给前端 */
export interface StoredAccount extends AccountInfo {
  secret: Record<string, string>;
}

export interface RemoteFile {
  id: string;
  parentId?: string;
  name: string;
  isDir: boolean;
  size: number;
  mimeType?: string;
  modifiedAt?: number;
  provider: string;
  /** 下载/转存所需的非敏感句柄（后端会话缓存也会保存一份） */
  meta?: Record<string, unknown>;
}

export interface ParsedUrl {
  raw: string;
  url: string;
  provider: ProviderId | "magnet" | "ed2k" | "direct" | "video" | "unknown";
  pwd?: string;
  valid: boolean;
  hint?: string;
}

export interface ShareContext {
  provider: string;
  /** 分享主键：夸克 pwd_id / 123 shareKey / 115 share_code / 百度短链 key 等 */
  shareKey: string;
  pwd?: string;
  accountId?: string;
  /** 后端会话内部句柄（如 stoken、share_token、根目录 fid、bdstoken 等），不回传给前端 */
  raw: Record<string, unknown>;
}

export interface ShareParseResult {
  /** 后端解析会话 ID，下载/列子目录/转存都凭它 + fileIds 操作 */
  id: string;
  provider: string;
  url: string;
  pwd?: string;
  title: string;
  owner?: string;
  /** 顶层文件/文件夹 */
  files: RemoteFile[];
  totalCount?: number;
  totalSize?: number;
  accountId?: string;
  createdAt: number;
  expiresAt: number;
  warnings?: string[];
}

export interface DownloadLinkInfo {
  url: string;
  /** 下载时必须携带的请求头（UA/Referer/Cookie 等，仅后端下载器使用，不外泄） */
  headers?: Record<string, string>;
  fileName: string;
  size?: number;
  canRange?: boolean;
  expiresAt?: number;
  /** 若返回磁力/离线下载任务而非直链，可标记 */
  kind?: "http" | "magnet" | "ed2k";
}

export interface SaveShareResult {
  ok: boolean;
  savedCount: number;
  targetDir?: string;
  message: string;
  taskId?: string;
  raw?: unknown;
}

export interface QrSession {
  sessionId: string;
  /** 需要前端生成二维码的内容字符串 */
  qrContent?: string;
  /** 或直接返回 data:image/... 图片 */
  qrImageDataUrl?: string;
  message?: string;
  expiresAt?: number;
}

export interface QrPollResult {
  status: "waiting" | "scanned" | "confirmed" | "expired" | "error";
  message?: string;
  /** status=confirmed 时给出可用于保存账号的凭证，如 { cookie: "..." } */
  secret?: Record<string, string>;
  accountLabelHint?: string;
}

export type TaskStatus =
  | "queued"
  | "downloading"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export interface DownloadTaskInfo {
  id: string;
  fileName: string;
  urlHost: string;
  provider: string;
  accountId?: string;
  savePath: string;
  totalBytes: number;
  receivedBytes: number;
  speedBps: number;
  status: TaskStatus;
  error?: string;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  finishedAt?: number;
  chunkCount: number;
  activeChunks: number;
  /** 最近几次速度采样（KB/s 原始数值即 B/s，供前端画曲线） */
  speedHistory: number[];
}

export interface TransferTaskInfo {
  id: string;
  kind: "save-share" | "cross-copy" | "offline" | "upload";
  status: "queued" | "running" | "completed" | "failed";
  title: string;
  progress: number; // 0..100
  detail?: string;
  error?: string;
  createdAt: number;
  finishedAt?: number;
}

export interface MonitorRule {
  id: string;
  name: string;
  url: string;
  pwd?: string;
  provider: string;
  targetAccountId: string;
  targetDir: string;
  intervalMinutes: number;
  enabled: boolean;
  lastCheckedAt?: number;
  lastStatus?: string;
  knownFileIds: string[];
}

export interface WebDavStatus {
  enabled: boolean;
  host: string;
  port: number;
  rootDir: string;
  username: string;
  url?: string;
}

export interface AppSettings {
  downloadDir: string;
  /** 单文件分片并发连接数（1-64，默认 8） */
  threadCount: number;
  /** 同时下载任务数（1-8，默认 2） */
  maxConcurrentTasks: number;
  /** 分片大小 MB（默认 16） */
  chunkSizeMb: number;
  /** 单连接超时秒数（默认 30） */
  timeoutSeconds: number;
  /** 全局 HTTP/HTTPS 代理（可选，形如 http://127.0.0.1:7890） */
  proxy?: string;
  /**
   * 是否允许「通用直链」访问本机 / 内网 / 链路本地地址（默认 false）。
   * 默认拒绝可防止本地 API 被利用探测内网或云元数据地址；需要下载 NAS 等内网直链时可显式开启。
   */
  allowPrivateDirect?: boolean;
  webdav: {
    enabled: boolean;
    host: string;
    port: number;
    username: string;
    password: string;
  };
  mcp: {
    enabled: boolean;
    host: string;
    port: number;
    /** 非空时要求 Authorization: Bearer <token> */
    token: string;
  };
  theme: "system" | "light" | "dark";
  accent: "aurora" | "sky" | "violet" | "peach" | "emerald";
  glassIntensity: number; // 0.6 - 1.4
  autoParseClipboard: boolean;
  /** 一键更新下载源偏好：'auto'（自动测速选镜像，默认） | 'official'（仅 GitHub 官方直连） | 自定义 HTTPS 镜像前缀 */
  updateMirror?: string;
  /** 界面语言（zh-CN / zh-TW / en / ja / ko / es / fr / de / ru / pt-BR）；未设置时前端跟随浏览器/系统语言 */
  language?: string;
}

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema?: unknown;
}

export interface McpLogEntry {
  id: string;
  time: number;
  tool: string;
  summary: string;
  ok: boolean;
  durationMs: number;
}

export interface SystemOverview {
  version: string;
  platform: string;
  arch: string;
  nodeVersion: string;
  isElectron: boolean;
  dataDir: string;
  downloadDir: string;
  accountCount: number;
  activeAccounts: number;
  providerCount: number;
  activeDownloads: number;
  completedDownloads: number;
  mcpEnabled: boolean;
  mcpUrl: string;
  uptimeSec: number;
}

/** SSE 推送到前端的事件包：GET /api/events */
export type ServerEvent =
  | { type: "tasks"; tasks: DownloadTaskInfo[] }
  | { type: "transfers"; transfers: TransferTaskInfo[] }
  | { type: "mcp-log"; entry: McpLogEntry }
  | { type: "accounts"; accounts: AccountInfo[] }
  | { type: "settings"; settings: AppSettings }
  | { type: "toast"; level: "info" | "success" | "warning" | "error"; message: string };

/** 解析会话对外展示的详情（隐藏 ShareContext.raw 内部字段） */
export interface ParseSessionView extends ShareParseResult {}

/** 统一 API 响应封装：成功直接返回数据或 { ok: true, ... }；失败 HTTP 4xx/5xx + { error: { code, message, details? } } */
export interface ApiErrorShape {
  error: { code: string; message: string; details?: unknown };
}

/** Electron preload 暴露给前端的桥（浏览器环境下 window.plumeDesktop 为 undefined） */
export interface DesktopBridge {
  isElectron: true;
  platform: string;
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  pickDirectory(defaultPath?: string): Promise<string | null>;
  openPath(targetPath: string): Promise<void>;
  showItemInFolder(targetPath: string): Promise<void>;
  openExternal(url: string): Promise<void>;
  /** 打开内嵌官方登录窗口，用户登录后自动抓取 Cookie 并回调后端保存账号 */
  startBrowserLogin(input: {
    provider: ProviderId;
    loginUrl?: string;
    label?: string;
    apiBase: string;
    sessionToken: string;
    locale?: string;
  }): Promise<{ ok: boolean; account?: AccountInfo; message?: string; cookiePreview?: string }>;
  /** 仅抓取 Cookie 字符串（供 OpenList 导入等自定义场景），不直接建账号 */
  captureCookiesOnly(input: {
    url: string;
    cookieDomains: string[];
    cookieSuccessKeys: string[];
    locale?: string;
  }): Promise<{ ok: boolean; cookie?: string; message?: string }>;
  setTrafficLightVisibility?(visible: boolean): Promise<void>;
  setTitleBarOverlay?(opts: { color: string; symbolColor: string }): Promise<void>;
  /** 同步界面语言到桌面壳（托盘菜单、系统对话框、登录子窗口）并持久化 */
  setLanguage?(locale: string): void;
}
