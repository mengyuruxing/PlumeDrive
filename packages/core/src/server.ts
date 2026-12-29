import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { serve } from "@hono/node-server";
import QRCode from "qrcode";
import type { CoreFacade, McpStatusInfo } from "./facade.js";
import { HttpClient } from "./http.js";
import type {
  AccountInfo,
  AppSettings,
  AuthKind,
  DownloadLinkInfo,
  DownloadTaskInfo,
  MonitorRule,
  ParsedUrl,
  ProviderId,
  QrPollResult,
  QrSession,
  RemoteFile,
  SaveShareResult,
  ServerEvent,
  ShareContext,
  ShareParseResult,
  StoredAccount,
  SystemOverview,
  TransferTaskInfo,
  WebDavStatus,
  McpLogEntry,
} from "./types.js";
import { AdapterError, type AdapterContext, type NetdiskAdapter } from "./adapters/base.js";
import { createAdapterRegistry, listProviderMetas } from "./adapters/index.js";
import { normalizeDirectUrl } from "./adapters/direct.js";
import { Vault } from "./vault.js";
import { AccountStore } from "./accounts.js";
import { detectLinks, extractPwd, stripToShareUrl } from "./detector.js";
import { DownloadManager } from "./downloader/manager.js";
import { WebDavServer } from "./services/webdav.js";
import { PlumeMcpServer } from "./mcp/server.js";
import { listPlumeMcpTools, PLUME_MCP_INSTRUCTIONS } from "./mcp/tools.js";
import { Updater, DEFAULT_VERSION, normalizeMirrorPref, type UpdateMode } from "./services/updater.js";
import { resolveLanguageSetting } from "./language.js";

const VERSION = DEFAULT_VERSION;

export interface StartPlumeServerOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  webDistDir?: string;
  isElectron?: boolean;
  safeStorage?: { encryptString(s: string): string; decryptString(s: string): string } | null;
  /** 桌面端 app.getVersion() 或环境变量 PLUME_APP_VERSION；不传时使用 DEFAULT_VERSION */
  appVersion?: string;
  /** 在线更新运行环境（桌面主进程传入；Web / 源码模式不传则只支持检查更新） */
  update?: {
    mode?: UpdateMode;
    installRoot?: string;
    resourcesDir?: string;
    exePath?: string;
    pidToStop?: number;
    relaunchArgs?: string[];
  };
  /** 一键更新就绪后由桌面主进程优雅退出（关闭核心、销毁窗口并退出，外部更新脚本随后替换文件并重启） */
  onRequestRestart?: () => void | Promise<void>;
}

interface ParseRecord {
  id: string;
  view: ShareParseResult;
  context: ShareContext;
  adapter: NetdiskAdapter;
  account?: StoredAccount;
  filesById: Map<string, RemoteFile>;
  childrenCache: Map<string, RemoteFile[]>;
  lastAccess: number;
}

function defaultSettings(): AppSettings {
  return {
    downloadDir: path.join(os.homedir(), "Downloads", "PlumeDrive"),
    threadCount: 8,
    maxConcurrentTasks: 2,
    chunkSizeMb: 16,
    timeoutSeconds: 30,
    proxy: "",
    allowPrivateDirect: false,
    webdav: { enabled: false, host: "127.0.0.1", port: 19090, username: "plume", password: "" },
    mcp: { enabled: true, host: "127.0.0.1", port: 18923, token: "" },
    theme: "dark",
    accent: "aurora",
    glassIntensity: 1,
    autoParseClipboard: false,
    updateMirror: "auto",
  };
}

function mergeSettings(base: AppSettings, patch: Partial<AppSettings>): AppSettings {
  const next: AppSettings = {
    ...base,
    ...patch,
    webdav: { ...base.webdav, ...(patch.webdav || {}) },
    mcp: { ...base.mcp, ...(patch.mcp || {}) },
  };
  next.threadCount = Math.min(64, Math.max(1, Math.floor(Number(next.threadCount) || 8)));
  next.maxConcurrentTasks = Math.min(8, Math.max(1, Math.floor(Number(next.maxConcurrentTasks) || 2)));
  next.chunkSizeMb = Math.min(128, Math.max(1, Math.floor(Number(next.chunkSizeMb) || 16)));
  next.timeoutSeconds = Math.min(180, Math.max(5, Math.floor(Number(next.timeoutSeconds) || 30)));
  next.glassIntensity = Math.min(1.5, Math.max(0.5, Number(next.glassIntensity) || 1));
  next.allowPrivateDirect = next.allowPrivateDirect === true;
  next.webdav.port = Math.min(65535, Math.max(1024, Math.floor(Number(next.webdav.port) || 19090)));
  next.mcp.port = Math.min(65535, Math.max(1024, Math.floor(Number(next.mcp.port) || 18923)));
  const lang = resolveLanguageSetting(base.language, patch.language);
  if (lang) next.language = lang;
  else delete next.language;
  return next;
}

function sanitizeSegment(name: string): string {
  const clean = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/g, "").trim();
  const reserved = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;
  return (!clean || reserved.test(clean) ? "_file" : clean).slice(0, 120);
}

function joinSafe(root: string, relSegments: string[]): string {
  const base = path.resolve(root);
  const target = path.resolve(base, ...relSegments.map(sanitizeSegment));
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error("非法的目标保存路径");
  }
  return target;
}

/**
 * 把请求路径解析为前端构建目录内的文件；越界、目录或非法编码统一回退到 index.html（SPA 路由）。
 * - 非法 % 序列的 decodeURIComponent 会抛错，这里必须回退而不是把 500 抛给用户。
 * - 越界判断带 path.sep，避免 webDist 的同前缀兄弟目录（如 dist-old）被当成目录内部路径。
 */
export function resolveWebAssetPath(webDist: string | undefined | null, reqPath: string): string | null {
  if (!webDist) return null;
  const root = path.resolve(webDist);
  let rel = "";
  try {
    rel = decodeURIComponent(String(reqPath || "/")).replace(/^\/+/, "");
  } catch {
    rel = "";
  }
  const index = path.join(root, "index.html");
  const candidate = path.resolve(root, rel || "index.html");
  const inside = candidate === root || candidate.startsWith(root + path.sep);
  try {
    if (inside && fs.existsSync(candidate) && !fs.statSync(candidate).isDirectory()) return candidate;
  } catch {
    // stat 失败（权限、路径过长等）按未命中处理，回退到 index.html
  }
  try {
    if (fs.existsSync(index)) return index;
  } catch {
    // 忽略
  }
  return null;
}

/** 去除 JSONC 注释（保留字符串内部的斜杠与星号） */
function stripJsonComments(input: string): string {
  let out = "";
  let inStr = false;
  let quote = '"';
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];
    if (inStr) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) inStr = false;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = true;
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < input.length && input[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) i++;
      i++;
      continue;
    }
    out += ch;
  }
  return out;
}

function httpStatusForError(err: unknown): number {
  if (err instanceof AdapterError) {
    if (err.code === "AUTH_REQUIRED" || err.code.includes("AUTH") || err.code.includes("INVALID")) return 401;
    if (err.code === "NOT_SUPPORTED" || err.code === "UNSUPPORTED_PROVIDER") return 400;
    if (err.code.includes("NOT_FOUND")) return 404;
    return 400;
  }
  return 500;
}

export async function startPlumeServer(opts: StartPlumeServerOptions = {}) {
  const host = opts.host || "127.0.0.1";
  const dataDir = opts.dataDir || process.env.PLUME_DATA_DIR || path.join(os.homedir(), ".plumedrive");
  fs.mkdirSync(dataDir, { recursive: true });
  const appVersion = String(opts.appVersion || process.env.PLUME_APP_VERSION || VERSION).replace(/^v/i, "");
  const isElectronRuntime = Boolean(opts.isElectron || process.versions.electron);

  const vault = new Vault(dataDir, opts.safeStorage || null);
  const accounts = new AccountStore(vault);
  let settings: AppSettings = mergeSettings(defaultSettings(), vault.getSetting("settings", {} as Partial<AppSettings>));
  const updater = new Updater({
    currentVersion: appVersion,
    dataDir,
    isElectron: isElectronRuntime,
    mode: opts.update?.mode,
    installRoot: opts.update?.installRoot,
    resourcesDir: opts.update?.resourcesDir,
    exePath: opts.update?.exePath,
    pidToStop: opts.update?.pidToStop,
    relaunchArgs: opts.update?.relaunchArgs,
    getMirrorPref: () => settings.updateMirror || "auto",
    onRequestRestart: opts.onRequestRestart,
  });
  const registry = await createAdapterRegistry();
  const webdav = new WebDavServer();
  fs.mkdirSync(settings.downloadDir, { recursive: true });

  const mcpLogs: McpLogEntry[] = [];
  let transfers: TransferTaskInfo[] = vault.getSetting<TransferTaskInfo[]>("transfers", []);
  if (!Array.isArray(transfers)) transfers = [];
  let monitors: MonitorRule[] = vault.getSetting<MonitorRule[]>("monitors", []);
  if (!Array.isArray(monitors)) monitors = [];

  const sseClients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();
  const emit = (event: ServerEvent) => {
    const payload = encoder.encode(`data: ${JSON.stringify(event)}\n\n`);
    for (const controller of Array.from(sseClients)) {
      try { controller.enqueue(payload); } catch { sseClients.delete(controller); }
    }
  };

  let lastTasksEmit = 0;
  let pendingTasksTimer: NodeJS.Timeout | null = null;
  const downloadManager = new DownloadManager({
    getThreadCount: () => settings.threadCount,
    getMaxConcurrent: () => settings.maxConcurrentTasks,
    getChunkSizeMb: () => settings.chunkSizeMb,
    getTimeoutMs: () => settings.timeoutSeconds * 1000,
    getProxy: () => settings.proxy || undefined,
    onChange: (tasks: DownloadTaskInfo[]) => {
      const now = Date.now();
      const push = () => {
        lastTasksEmit = Date.now();
        emit({ type: "tasks", tasks });
      };
      if (now - lastTasksEmit >= 650) {
        push();
      } else if (!pendingTasksTimer) {
        pendingTasksTimer = setTimeout(() => {
          pendingTasksTimer = null;
          push();
        }, 650 - (now - lastTasksEmit));
      }
    },
  });

  const recordMcpLog = (entry: McpLogEntry) => {
    mcpLogs.unshift(entry);
    if (mcpLogs.length > 200) mcpLogs.length = 200;
    emit({ type: "mcp-log", entry });
  };

  const mcpServer = new PlumeMcpServer({
    getFacade: () => facade,
    onLog: recordMcpLog,
  });
  let actualMcpUrl = `http://${settings.mcp.host}:${settings.mcp.port}/mcp`;

  async function startMcpWithFallback(): Promise<void> {
    for (let i = 0; i < 12; i++) {
      try {
        const p = settings.mcp.port + i;
        actualMcpUrl = await mcpServer.start({ host: settings.mcp.host, port: p, token: settings.mcp.token });
        if (settings.mcp.port !== p) {
          settings.mcp.port = p;
          vault.setSetting("settings", settings);
        }
        return;
      } catch (e: any) {
        const msg = String(e?.message || e);
        if (!/EADDRINUSE|占用|address already in use/i.test(msg) || i === 11) throw e;
      }
    }
  }

  const makeCtx = (account?: StoredAccount): AdapterContext => ({
    http: new HttpClient({
      proxy: settings.proxy || undefined,
      scopeKey: account ? `${account.provider}:${account.id}` : undefined,
      minIntervalMs: account ? 120 : 80,
    }),
    account,
    allowPrivateNetwork: settings.allowPrivateDirect === true,
  });

  function getAdapter(provider: string): NetdiskAdapter {
    const ad = registry.get(provider as ProviderId);
    if (!ad) {
      throw new AdapterError("UNSUPPORTED_PROVIDER", `暂不支持的网盘类型：${provider}`);
    }
    return ad;
  }

  // 解析会话缓存
  const parseSessions = new Map<string, ParseRecord>();
  const accountFileCache = new Map<string, Map<string, RemoteFile>>();
  setInterval(() => {
    const now = Date.now();
    for (const [id, rec] of parseSessions) {
      if (now - rec.lastAccess > 12 * 3600 * 1000) parseSessions.delete(id);
    }
  }, 10 * 60 * 1000).unref();

  function findProviderByUrl(textOrUrl: string): { provider: ProviderId; cleanUrl: string; pwd?: string } | null {
    const cleanUrl = stripToShareUrl(textOrUrl);
    const pwd = extractPwd(textOrUrl);
    const detected = detectLinks(textOrUrl);
    const known = detected.find((d: ParsedUrl) => d.valid && d.url === cleanUrl && d.provider in Object.fromEntries(registry));
    if (known) return { provider: known.provider as ProviderId, cleanUrl: known.url, pwd: known.pwd || pwd };
    if (detected.length && (detected[0].provider in Object.fromEntries(registry))) {
      return { provider: detected[0].provider as ProviderId, cleanUrl: detected[0].url, pwd: detected[0].pwd || pwd };
    }
    try {
      const host = new URL(cleanUrl).hostname.toLowerCase();
      for (const ad of registry.values()) {
        const meta = ad.meta;
        const domains = [meta.domain, ...meta.cookieDomains.map((d) => d.replace(/^\./, ""))].filter(Boolean).map((d) => d.toLowerCase());
        if (domains.some((d) => host === d || host.endsWith("." + d) || (d.includes(".") && host.includes(d)))) {
          return { provider: meta.id, cleanUrl, pwd };
        }
      }
      // OpenList / WebDAV 不用于分享解析
    } catch {}
    return null;
  }

  async function expandShareSelection(rec: ParseRecord, fileIds: string[]): Promise<{ files: RemoteFile[]; dirOf: Map<string, string[]>; truncated: boolean }> {
    const wantAll = fileIds.includes("*") || fileIds.includes("all");
    const rootFiles = rec.view.files;
    const selected: RemoteFile[] = [];
    if (wantAll) selected.push(...rootFiles);
    else {
      for (const id of fileIds) {
        const f = rec.filesById.get(id) || rootFiles.find((x) => x.id === id);
        if (f) selected.push(f);
      }
    }

    const files: RemoteFile[] = [];
    const dirOf = new Map<string, string[]>();
    const seen = new Set<string>();
    const MAX_FILES = 300;
    let truncated = false;

    const walk = async (node: RemoteFile, parentRel: string[], depth: number): Promise<void> => {
      if (files.length >= MAX_FILES || depth > 12) {
        if (files.length >= MAX_FILES) truncated = true;
        return;
      }
      if (!node.isDir) {
        if (!seen.has(node.id)) {
          seen.add(node.id);
          files.push(node);
          dirOf.set(node.id, parentRel);
        }
        return;
      }
      const key = `dir:${node.id}`;
      let children = rec.childrenCache.get(key);
      if (!children) {
        children = await rec.adapter.listShareChildren(makeCtx(rec.account), rec.context, node.id);
        rec.childrenCache.set(key, children);
        for (const c of children) rec.filesById.set(c.id, c);
      }
      const nextRel = [...parentRel, node.name];
      for (const c of children) {
        await walk(c, nextRel, depth + 1);
      }
    };

    for (const item of selected) await walk(item, [], 0);
    return { files, dirOf, truncated };
  }

  const facade: CoreFacade = {
    getOverview(): SystemOverview {
      const allAccounts = accounts.list();
      return {
        version: appVersion,
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.version,
        isElectron: isElectronRuntime,
        dataDir,
        downloadDir: settings.downloadDir,
        accountCount: allAccounts.length,
        activeAccounts: allAccounts.filter((a: AccountInfo) => a.status === "active").length,
        providerCount: registry.size,
        activeDownloads: downloadManager.list().filter((t: DownloadTaskInfo) => t.status === "downloading" || t.status === "queued").length,
        completedDownloads: downloadManager.list().filter((t: DownloadTaskInfo) => t.status === "completed").length,
        mcpEnabled: mcpServer.isRunning(),
        mcpUrl: actualMcpUrl,
        uptimeSec: Math.floor(process.uptime()),
      };
    },
    listProviders: () => listProviderMetas(registry),
    getProvider: (id) => registry.get(id as ProviderId)?.meta,
    listAccounts: (provider) => accounts.list(provider),

    async createAccountFromSecret(input) {
      const provider = input.provider;
      const ad = getAdapter(provider);
      const label = (input.label || "").trim() || `${ad.meta.shortName} 账号`;
      const authMethod: AuthKind = input.authMethod || (input.secret.cookie ? "cookie" : ad.meta.authMethods[0] || "cookie");
      const tempStored: StoredAccount = {
        id: "temp",
        provider,
        label,
        maskedCredential: "",
        authMethod,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        status: "checking",
        secret: input.secret,
        extra: input.extra,
      };
      const ctx = makeCtx(tempStored);
      const check = await ad.validateAccount(ctx);
      if (!check.ok) {
        throw new AdapterError("INVALID_CREDENTIAL", check.message || "登录凭证无效或已过期，请重新获取后重试。");
      }
      const created = accounts.create({ provider, label, secret: input.secret, authMethod, extra: input.extra });
      const updated = accounts.update(created.id, {
        status: "active",
        nickname: check.nickname || undefined,
        avatar: check.avatar || undefined,
        lastVerifiedAt: Date.now(),
        statusMessage: undefined,
      }) || created;
      emit({ type: "accounts", accounts: accounts.list() });
      emit({ type: "toast", level: "success", message: `${ad.meta.shortName}「${label}」连接成功` });
      return publicAccount(updated);
    },

    async deleteAccount(id) {
      accounts.remove(id);
      emit({ type: "accounts", accounts: accounts.list() });
    },

    async verifyAccount(id) {
      const stored = accounts.get(id);
      if (!stored) throw new AdapterError("ACCOUNT_NOT_FOUND", "账号不存在。");
      accounts.update(id, { status: "checking" });
      try {
        const ad = getAdapter(stored.provider);
        const res = await ad.validateAccount(makeCtx(stored));
        const updated = accounts.update(id, {
          status: res.ok ? "active" : "expired",
          nickname: res.nickname || stored.nickname,
          avatar: res.avatar || stored.avatar,
          lastVerifiedAt: Date.now(),
          statusMessage: res.message,
        })!;
        emit({ type: "accounts", accounts: accounts.list() });
        return publicAccount(updated);
      } catch (e: any) {
        const updated = accounts.update(id, {
          status: "expired",
          lastVerifiedAt: Date.now(),
          statusMessage: e?.message || "凭证已失效或网络异常",
        })!;
        emit({ type: "accounts", accounts: accounts.list() });
        return publicAccount(updated);
      }
    },

    async startQrLogin(provider) {
      const ad = getAdapter(provider);
      if (!ad.createQrSession) throw new AdapterError("QR_UNSUPPORTED", `${ad.meta.shortName} 暂不支持二维码登录，请使用网页登录或 Cookie 方式。`);
      const session: QrSession = await ad.createQrSession(makeCtx(undefined));
      if (!session.qrImageDataUrl && session.qrContent) {
        try {
          session.qrImageDataUrl = await QRCode.toDataURL(session.qrContent, {
            margin: 2,
            width: 280,
            errorCorrectionLevel: "M",
            color: { dark: "#161a2b", light: "#ffffff" },
          });
        } catch {}
      }
      return session;
    },

    async pollQrLogin(provider, sessionId, label) {
      const ad = getAdapter(provider);
      if (!ad.pollQrSession) throw new AdapterError("QR_UNSUPPORTED", "该网盘不支持扫码登录。");
      const res: QrPollResult = await ad.pollQrSession(makeCtx(undefined), sessionId);
      if (res.status === "confirmed" && res.secret) {
        // 部分 provider 扫码返回 token 而非完整 cookie
        const cookie = res.secret.cookie || (res.secret.accessToken ? `token=${res.secret.accessToken}` : "");
        try {
          const account = await facade.createAccountFromSecret({
            provider: provider as ProviderId,
            label: label || res.accountLabelHint,
            secret: res.secret,
            authMethod: res.secret.accessToken && !res.secret.cookie ? "token" : "cookie",
          });
          return { status: "confirmed", message: "登录成功", account };
        } catch (e: any) {
          // 若 validateAccount 接口暂未实现但 cookie 已拿到，保留账号并标 unknown
          const created = accounts.create({
            provider: provider as ProviderId,
            label: (label || res.accountLabelHint || `${ad.meta.shortName} 扫码账号`).trim(),
            secret: res.secret,
            authMethod: cookie ? "cookie" : "token",
          });
          const updated = accounts.update(created.id, { status: "unknown", statusMessage: e?.message })!;
          emit({ type: "accounts", accounts: accounts.list() });
          return { status: "confirmed", message: "已获取登录凭证（待验证状态）", account: publicAccount(updated) };
        }
      }
      return res;
    },

    detectLinks(text) { return detectLinks(text); },

    async parseShare(input) {
      const text = input.textOrUrl;
      const cleanUrl = stripToShareUrl(text);
      const pwd = input.pwd || extractPwd(text);
      let found = findProviderByUrl(text);
      if (!found) {
        // 兜底：识别不出网盘、但确实是 http(s) 地址时，走通用直链适配器，
        // 让「任意文件直链」也能解析（重命名为真实文件名、探测大小与断点续传能力）。
        const detectedList = detectLinks(text);
        // 按 cleanUrl 找到对应的识别结果，避免混合文本里 magnet 排在前面时把合法的 http 直链误判掉
        const detected = detectedList.find((d) => d.url === cleanUrl) || detectedList.find((d) => cleanUrl.startsWith(d.url));
        const looksLikeHttpUrl = /^https?:\/\//i.test(cleanUrl);
        const isDirectLike = !detected || detected.provider === "direct" || detected.provider === "video" || detected.provider === "unknown";
        if (registry.has("direct") && looksLikeHttpUrl && isDirectLike) {
          found = { provider: "direct" as ProviderId, cleanUrl, pwd };
        }
      }
      if (!found) {
        throw new AdapterError("UNSUPPORTED_URL", `无法识别该链接属于哪家网盘，或链接格式不完整：${cleanUrl.slice(0, 120)}`);
      }
      const ad = getAdapter(found.provider);
      if (!ad.meta.capabilities.parseShare) {
        throw new AdapterError("SHARE_UNSUPPORTED", `${ad.meta.shortName} 暂不支持分享链接解析，请在「网盘文件」中直接浏览下载。`);
      }
      let acc: StoredAccount | undefined;
      if (input.accountId) {
        const picked = accounts.get(input.accountId);
        if (!picked) {
          throw new AdapterError(
            "ACCOUNT_NOT_FOUND",
            "所选网盘账号不存在或已被删除，请重新选择账号，或清空账号后按匿名方式解析。",
          );
        }
        if (picked.provider !== found.provider) {
          throw new AdapterError(
            "ACCOUNT_PROVIDER_MISMATCH",
            `所选账号属于「${picked.provider}」，不能用于解析「${found.provider}」分享；请选择同一家网盘的账号或留空。`,
          );
        }
        acc = picked;
      } else {
        acc = accounts.findDefault(found.provider);
      }
      const ctx = makeCtx(acc || undefined);
      const parsed = await ad.parseShare(ctx, found.cleanUrl, pwd);
      const id = crypto.randomUUID();
      const now = Date.now();
      const files = parsed.files.map((f) => ({ ...f, provider: f.provider || found.provider }));
      const context: ShareContext = { ...parsed.context, accountId: acc?.id, pwd: parsed.context.pwd || pwd };
      const view: ShareParseResult = {
        id,
        provider: found.provider,
        url: found.cleanUrl,
        pwd: context.pwd,
        title: parsed.title || `${ad.meta.shortName} 分享`,
        owner: parsed.owner,
        files,
        totalCount: files.length,
        totalSize: files.reduce((s, f) => s + (f.size || 0), 0),
        accountId: acc?.id,
        createdAt: now,
        expiresAt: now + 12 * 3600 * 1000,
        ...(parsed.warnings?.length ? { warnings: parsed.warnings } : {}),
      };
      const rec: ParseRecord = {
        id,
        view,
        context,
        adapter: ad,
        account: acc || undefined,
        filesById: new Map(files.map((f) => [f.id, f])),
        childrenCache: new Map(),
        lastAccess: now,
      };
      parseSessions.set(id, rec);
      return view;
    },

    async listShareChildren(parseId, folderId) {
      const rec = parseSessions.get(parseId);
      if (!rec) throw new AdapterError("PARSE_NOT_FOUND", "解析会话已过期或不存在，请重新解析链接。");
      rec.lastAccess = Date.now();
      if (!folderId || folderId === "__root__") {
        return rec.view.files;
      }
      const key = `dir:${folderId}`;
      const cached = rec.childrenCache.get(key);
      if (cached) return cached;
      const children = await rec.adapter.listShareChildren(makeCtx(rec.account), rec.context, folderId);
      rec.childrenCache.set(key, children);
      for (const c of children) rec.filesById.set(c.id, c);
      return children;
    },

    async downloadFromShare(input) {
      const rec = parseSessions.get(input.parseId);
      if (!rec) throw new AdapterError("PARSE_NOT_FOUND", "解析会话已过期或不存在，请重新解析链接。");
      rec.lastAccess = Date.now();
      const rootTarget = input.targetDir?.trim() || settings.downloadDir;
      const { files, dirOf, truncated } = await expandShareSelection(rec, input.fileIds);
      if (!files.length) throw new AdapterError("NO_FILES", "没有可下载的文件（所选内容可能均为空文件夹）。");
      const tasks: DownloadTaskInfo[] = [];
      const batchSize = 12;
      for (let i = 0; i < files.length; i += batchSize) {
        const batch = files.slice(i, i + batchSize);
        const links = await rec.adapter.getShareDownloadLinks(makeCtx(rec.account), rec.context, batch);
        for (const l of links) {
          if (l.kind && l.kind !== "http") continue;
          // 尝试把链接对应回原文件以匹配子目录结构
          const matched = findMatchingFile(l, batch) || batch[0];
          const rel = (matched && dirOf.get(matched.id)) || [];
          const saveDir = joinSafe(rootTarget, rel);
          // 通用直链分享的下载地址同样受内网限制约束；其它网盘/本地存储（WebDAV/OpenList）保持既有行为
          const allowPrivate = rec.view.provider === "direct" ? settings.allowPrivateDirect === true : true;
          const safeUrl = rec.view.provider === "direct" ? normalizeDirectUrl(l.url, { allowPrivate }) : l.url;
          const task = downloadManager.enqueue(
            { ...l, url: safeUrl, fileName: l.fileName || matched?.name || "download.bin" },
            saveDir,
            {
              provider: rec.view.provider,
              accountId: rec.view.accountId,
              allowPrivateNetwork: allowPrivate,
              refreshLink: matched ? async () => {
                const freshAccount = (rec.view.accountId ? accounts.get(rec.view.accountId) : undefined) || rec.account;
                const freshLinks = await rec.adapter.getShareDownloadLinks(makeCtx(freshAccount), rec.context, [matched]);
                const picked = findMatchingFileBySource(l, freshLinks) || freshLinks[0];
                return picked ? { ...picked, fileName: picked.fileName || matched.name } : null;
              } : undefined,
            },
          );
          tasks.push(task);
        }
      }
      if (tasks.length === 0) {
        throw new AdapterError("NO_LINKS", "未能解析出可下载的直链（可能触发了网盘的会员/转存限制或登录要求）。");
      }
      return {
        tasks,
        message: truncated ? `为保护网盘接口与账号安全，单次最多展开前 ${tasks.length} 个文件，其余可分批选择下载。` : undefined,
      };
    },

    async saveShareToDrive(input) {
      const rec = parseSessions.get(input.parseId);
      if (!rec) throw new AdapterError("PARSE_NOT_FOUND", "解析会话已过期或不存在，请重新解析链接。");
      const ad = rec.adapter;
      if (!ad.saveShareItems || !ad.meta.capabilities.saveShare) {
        throw new AdapterError("SAVE_UNSUPPORTED", `${ad.meta.shortName} 当前不支持直接转存到本账号，可改用「下载到本地」或搭配 OpenList 使用。`);
      }
      const targetAccount = accounts.get(input.targetAccountId);
      if (!targetAccount) throw new AdapterError("ACCOUNT_NOT_FOUND", "请先选择或登录用于接收转存的网盘账号。");
      if (targetAccount.provider !== rec.view.provider) {
        throw new AdapterError(
          "ACCOUNT_PROVIDER_MISMATCH",
          `转存目标账号属于「${targetAccount.provider}」，与当前分享的网盘「${rec.view.provider}」不一致；请选择同一家网盘的账号接收转存。`,
        );
      }

      const t: TransferTaskInfo = {
        id: crypto.randomUUID(),
        kind: "save-share",
        status: "running",
        title: `转存 ${rec.view.title} → ${targetAccount.label}`,
        progress: 15,
        detail: "正在准备分享上下文…",
        createdAt: Date.now(),
      };
      transfers.unshift(t);
      saveTransfers();
      emit({ type: "transfers", transfers });

      let saveResult: SaveShareResult | undefined;
      try {
        // 用目标接收账号重建分享上下文，避免 stoken 归属解析账号导致转存鉴权失败
        const targetCtx = makeCtx(targetAccount);
        let saveContext = rec.context;
        let saveItems: RemoteFile[] = [];

        if (targetAccount.id !== rec.account?.id || input.fileIds.includes("*") || input.fileIds.includes("all")) {
          t.detail = "正在以目标账号身份读取分享…";
          saveTransfers(); emit({ type: "transfers", transfers });
          const fresh = await ad.parseShare(targetCtx, rec.view.url, rec.view.pwd);
          saveContext = { ...fresh.context, accountId: targetAccount.id, pwd: rec.view.pwd };
          const freshByName = new Map<string, RemoteFile>();
          for (const f of fresh.files) freshByName.set(f.name, f);
          if (input.fileIds.includes("*") || input.fileIds.includes("all")) {
            saveItems = fresh.files;
          } else {
            for (const id of input.fileIds) {
              const oldItem = rec.filesById.get(id) || rec.view.files.find((x) => x.id === id);
              if (oldItem && freshByName.get(oldItem.name)) saveItems.push(freshByName.get(oldItem.name)!);
              else {
                const direct = rec.filesById.get(id);
                if (direct) saveItems.push(direct);
              }
            }
          }
        } else {
          const selected = input.fileIds
            .map((id) => rec.filesById.get(id) || rec.view.files.find((x) => x.id === id))
            .filter((x): x is RemoteFile => Boolean(x));
          saveItems = selected;
        }

        t.progress = 45;
        t.detail = `正在转存 ${saveItems.length} 个条目…`;
        saveTransfers(); emit({ type: "transfers", transfers });

        const result: SaveShareResult = await ad.saveShareItems(targetCtx, saveContext, saveItems, input.targetDir || "0");
        saveResult = result;
        t.status = result.ok ? "completed" : "failed";
        t.progress = 100;
        t.detail = result.message;
        if (!result.ok) t.error = result.message;
        t.finishedAt = Date.now();
      } catch (e: any) {
        t.status = "failed";
        t.progress = 100;
        t.error = e?.message || "转存失败";
        t.finishedAt = Date.now();
        saveTransfers();
        emit({ type: "transfers", transfers });
        throw e;
      }
      saveTransfers();
      emit({ type: "transfers", transfers });
      return {
        ok: t.status === "completed",
        savedCount: t.status === "completed" ? (input.fileIds.includes("*") ? rec.view.totalCount || 1 : input.fileIds.length) : 0,
        targetDir: saveResult?.targetDir || input.targetDir,
        message: t.detail || "",
        taskId: t.id,
      };
    },

    async downloadDirectUrl(input) {
      const url = input.url.trim();
      if (!/^https?:\/\//i.test(url)) {
        if (url.startsWith("magnet:") || url.startsWith("ed2k:")) {
          throw new AdapterError("P2P_HINT", "检测到磁力/ed2k 链接：可在已登录的 115 或夸克账号中使用网盘「离线下载」转存后再下载，或直接配置本地下载引擎处理。");
        }
        throw new AdapterError("BAD_URL", "请输入有效的 http(s) 下载链接。");
      }
      // 下载接口与解析接口共用同一套直链安全校验（协议、凭据、默认拒绝本机/内网地址）
      const allowPrivate = settings.allowPrivateDirect === true;
      const safeUrl = normalizeDirectUrl(url, { allowPrivate });
      return downloadManager.enqueue(
        { url: safeUrl, fileName: input.fileName || guessFileNameFromUrl(safeUrl) || "download.bin", headers: input.headers, canRange: true },
        input.targetDir?.trim() || settings.downloadDir,
        { provider: input.provider || "direct", allowPrivateNetwork: allowPrivate },
      );
    },

    async downloadAccountFiles(input) {
      const stored = accounts.get(input.accountId);
      if (!stored) throw new AdapterError("ACCOUNT_NOT_FOUND", "所选网盘账号不存在，请重新登录。");
      const ad = getAdapter(stored.provider);
      if (!ad.getAccountFileDownloadLinks) {
        throw new AdapterError("LIST_UNSUPPORTED", `${ad.meta.shortName} 暂不支持账号内文件下载。`);
      }
      const rootTarget = input.targetDir?.trim() || settings.downloadDir;
      const cache = accountFileCache.get(input.accountId) || new Map<string, RemoteFile>();
      accountFileCache.set(input.accountId, cache);

      const initial: RemoteFile[] = [];
      for (const id of input.fileIds) {
        const f = cache.get(id);
        if (f) initial.push(f);
      }
      if (!initial.length) {
        // 尝试列根目录找一次
        if (ad.listAccountFiles) {
          const root = await ad.listAccountFiles(makeCtx(stored), "/");
          for (const f of root.files) cache.set(f.id, f);
          for (const id of input.fileIds) {
            const f = cache.get(id);
            if (f) initial.push(f);
          }
        }
      }
      if (!initial.length) throw new AdapterError("FILE_NOT_FOUND", "未在缓存中找到所选文件，请先刷新一下目录列表再下载。");

      const leaves: RemoteFile[] = [];
      const dirOf = new Map<string, string[]>();
      const walk = async (node: RemoteFile, rel: string[], depth: number) => {
        if (leaves.length >= 300 || depth > 10) return;
        if (!node.isDir) {
          leaves.push(node);
          dirOf.set(node.id, rel);
          return;
        }
        if (!ad.listAccountFiles) return;
        const sub = await ad.listAccountFiles(makeCtx(stored), node.id);
        for (const f of sub.files) cache.set(f.id, f);
        for (const c of sub.files) await walk(c, [...rel, node.name], depth + 1);
      };
      for (const f of initial) await walk(f, [], 0);

      const tasks: DownloadTaskInfo[] = [];
      for (let i = 0; i < leaves.length; i += 12) {
        const batch = leaves.slice(i, i + 12);
        const links = await ad.getAccountFileDownloadLinks(makeCtx(stored), batch);
        for (const l of links) {
          if (l.kind && l.kind !== "http") continue;
          const matched = findMatchingFile(l, batch) || batch[0];
          const saveDir = joinSafe(rootTarget, (matched && dirOf.get(matched.id)) || []);
          tasks.push(downloadManager.enqueue({ ...l, fileName: l.fileName || matched?.name || "file.bin" }, saveDir, {
            provider: stored.provider,
            accountId: stored.id,
            refreshLink: matched && ad.getAccountFileDownloadLinks ? async () => {
              const freshStored = accounts.get(stored.id) || stored;
              const freshLinks = await ad.getAccountFileDownloadLinks!(makeCtx(freshStored), [matched]);
              return freshLinks[0] || null;
            } : undefined,
          }));
        }
      }
      return tasks;
    },

    async listAccountFiles(accountId, folderId) {
      const stored = accounts.get(accountId);
      if (!stored) throw new AdapterError("ACCOUNT_NOT_FOUND", "账号不存在。");
      const ad = getAdapter(stored.provider);
      if (!ad.listAccountFiles) throw new AdapterError("LIST_UNSUPPORTED", `${ad.meta.shortName} 不支持目录浏览。`);
      const res = await ad.listAccountFiles(makeCtx(stored), folderId || "/");
      const cache = accountFileCache.get(accountId) || new Map<string, RemoteFile>();
      for (const f of res.files) cache.set(f.id, f);
      accountFileCache.set(accountId, cache);
      return res;
    },

    async searchAccountFiles(accountId, keyword) {
      const stored = accounts.get(accountId);
      if (!stored) throw new AdapterError("ACCOUNT_NOT_FOUND", "账号不存在。");
      const ad = getAdapter(stored.provider);
      if (!ad.searchAccountFiles) throw new AdapterError("SEARCH_UNSUPPORTED", `${ad.meta.shortName} 暂不支持在线搜索。`);
      const files = await ad.searchAccountFiles(makeCtx(stored), keyword);
      const cache = accountFileCache.get(accountId) || new Map<string, RemoteFile>();
      for (const f of files) cache.set(f.id, f);
      accountFileCache.set(accountId, cache);
      return files;
    },

    listDownloads: () => downloadManager.list(),
    async controlDownload(taskId, action) {
      if (action === "pause") downloadManager.pause(taskId);
      else if (action === "resume") await downloadManager.resume(taskId);
      else if (action === "cancel") downloadManager.cancel(taskId);
      else if (action === "retry") await downloadManager.retry(taskId);
      else if (action === "remove") await downloadManager.remove(taskId, false);
    },
    listTransfers: () => transfers,

    getSettings: () => settings,
    async updateSettings(patch) {
      // 下载源偏好：'auto' | 'official' | 自定义 HTTPS 镜像前缀（仅回环地址允许 HTTP）；非法值直接拒绝保存
      let nextPatch = patch;
      if (patch && patch.updateMirror !== undefined) {
        try {
          const norm = normalizeMirrorPref(String(patch.updateMirror));
          nextPatch = { ...patch, updateMirror: norm.mode === "custom" ? norm.prefix : norm.mode };
        } catch (e: any) {
          throw new AdapterError("BAD_SETTING", e?.message || "无效的下载源设置");
        }
      }
      const prevMcp = JSON.stringify(settings.mcp);
      const prevDav = JSON.stringify(settings.webdav);
      settings = mergeSettings(settings, nextPatch);
      vault.setSetting("settings", settings);
      fs.mkdirSync(settings.downloadDir, { recursive: true });

      if (JSON.stringify(settings.webdav) !== prevDav) {
        await applyWebDavState();
      }
      if (JSON.stringify(settings.mcp) !== prevMcp) {
        await mcpServer.stop();
        if (settings.mcp.enabled) {
          try { await startMcpWithFallback(); } catch (e: any) {
            emit({ type: "toast", level: "error", message: `MCP 启动失败：${e?.message}` });
          }
        }
      }
      emit({ type: "settings", settings });
      return settings;
    },

    getWebDavStatus() {
      return {
        enabled: webdav.isRunning(),
        host: settings.webdav.host,
        port: settings.webdav.port,
        rootDir: settings.downloadDir,
        username: settings.webdav.username,
        url: webdav.url(),
      } satisfies WebDavStatus;
    },

    async toggleWebDav(enabled) {
      settings.webdav.enabled = enabled;
      vault.setSetting("settings", settings);
      await applyWebDavState();
      return facade.getWebDavStatus();
    },

    listMonitors: () => monitors,
    saveMonitor(rule) {
      if (rule.id) {
        const idx = monitors.findIndex((r) => r.id === rule.id);
        if (idx >= 0) { monitors[idx] = rule; saveMonitors(); return rule; }
      }
      const next = { ...rule, id: rule.id || crypto.randomUUID() };
      monitors.push(next);
      saveMonitors();
      return next;
    },
    deleteMonitor(id) {
      monitors = monitors.filter((r) => r.id !== id);
      saveMonitors();
    },
    async runMonitorNow(id) {
      const rule = monitors.find((r) => r.id === id);
      if (!rule) throw new AdapterError("NOT_FOUND", "监控规则不存在。");
      const t: TransferTaskInfo = {
        id: crypto.randomUUID(),
        kind: "offline",
        status: "running",
        title: `链接监控：${rule.name}`,
        progress: 20,
        detail: "正在检查分享更新…",
        createdAt: Date.now(),
      };
      transfers.unshift(t);
      saveTransfers(); emit({ type: "transfers", transfers });
      rule.lastCheckedAt = Date.now();
      try {
        const parsed = await facade.parseShare({ textOrUrl: rule.url, pwd: rule.pwd, accountId: rule.targetAccountId });
        const sigs = parsed.files.map((f) => `${f.id}:${f.size}`);
        const known = new Set(rule.knownFileIds || []);
        const addedIds = parsed.files.filter((f) => !known.has(`${f.id}:${f.size}`)).map((f) => f.id);
        if (addedIds.length && parsed.files.length) {
          const result = await facade.saveShareToDrive({
            parseId: parsed.id,
            fileIds: rule.knownFileIds.length === 0 && known.size === 0 ? addedIds : addedIds,
            targetAccountId: rule.targetAccountId,
            targetDir: rule.targetDir || "0",
          });
          t.status = result.ok ? "completed" : "failed";
          t.detail = `发现 ${addedIds.length} 项更新：${result.message}`;
        } else {
          t.status = "completed";
          t.detail = "暂无新增文件";
        }
        rule.knownFileIds = Array.from(new Set([...(rule.knownFileIds || []), ...sigs])).slice(-2000);
        rule.lastStatus = t.detail;
      } catch (e: any) {
        t.status = "failed";
        t.error = e?.message || "检查失败";
        t.detail = t.error;
        rule.lastStatus = t.error;
      }
      t.progress = 100;
      t.finishedAt = Date.now();
      saveMonitors();
      saveTransfers();
      emit({ type: "transfers", transfers });
      return t;
    },

    getMcpStatus(): McpStatusInfo {
      return {
        enabled: mcpServer.isRunning(),
        url: actualMcpUrl,
        tokenConfigured: Boolean(settings.mcp.token),
        toolCount: listPlumeMcpTools().length,
        tools: listPlumeMcpTools(),
        logs: mcpLogs.slice(0, 100),
        sessions: mcpServer.sessionCount(),
      };
    },

    async setMcpEnabled(enabled) {
      settings.mcp.enabled = enabled;
      vault.setSetting("settings", settings);
      if (enabled && !mcpServer.isRunning()) {
        await startMcpWithFallback();
      } else if (!enabled) {
        await mcpServer.stop();
      }
      emit({ type: "settings", settings });
      return facade.getMcpStatus();
    },
  };

  function publicAccount(acc: StoredAccount): AccountInfo {
    const { secret: _secret, ...rest } = acc;
    return rest;
  }

  function findMatchingFileBySource(orig: DownloadLinkInfo, fresh: DownloadLinkInfo[]): DownloadLinkInfo | undefined {
    return fresh.find((x) => x.fileName === orig.fileName) || fresh[0];
  }

  function findMatchingFile(l: DownloadLinkInfo, batch: RemoteFile[]): RemoteFile | undefined {
    const base = l.fileName;
    if (!base) return undefined;
    return batch.find((f) => f.name === base) || batch.find((f) => base.includes(f.name)) || undefined;
  }

  function guessFileNameFromUrl(url: string): string | undefined {
    try {
      const p = decodeURIComponent(new URL(url).pathname);
      const last = p.split("/").filter(Boolean).pop();
      return last || undefined;
    } catch { return undefined; }
  }

  function saveTransfers() {
    transfers = transfers.slice(0, 100);
    vault.setSetting("transfers", transfers);
  }
  function saveMonitors() {
    vault.setSetting("monitors", monitors);
  }

  async function applyWebDavState() {
    try {
      if (settings.webdav.enabled && !webdav.isRunning()) {
        await webdav.start({
          host: settings.webdav.host,
          port: settings.webdav.port,
          rootDir: settings.downloadDir,
          username: settings.webdav.username,
          password: settings.webdav.password,
        });
      } else if (!settings.webdav.enabled && webdav.isRunning()) {
        await webdav.stop();
      }
    } catch (e: any) {
      emit({ type: "toast", level: "error", message: `WebDAV 启动失败：${e?.message || e}` });
    }
  }

  // 启动 MCP（默认可开）与 WebDAV
  if (settings.mcp.enabled) {
    try { await startMcpWithFallback(); } catch (e: any) {
      console.error("[PlumeDrive] MCP 启动失败：", e?.message || e);
    }
  }
  if (settings.webdav.enabled) {
    try { await applyWebDavState(); } catch {}
  }

  // 链接监控定时器（每分钟扫描到期任务）
  const monitorTimer = setInterval(() => {
    const now = Date.now();
    for (const rule of monitors) {
      if (!rule.enabled) continue;
      if (now - (rule.lastCheckedAt || 0) >= rule.intervalMinutes * 60 * 1000) {
        void facade.runMonitorNow(rule.id).catch(() => {});
      }
    }
  }, 60 * 1000);
  monitorTimer.unref();

  // Hono 应用
  let boundPort = opts.port ?? 8787;
  const app = new Hono();
  app.use("*", cors({
    origin: (origin) => {
      if (!origin) return "http://127.0.0.1";
      // 只放行本机回环页面。此前额外放行 "null"，等于允许任意网页用沙盒 iframe
      // （或本地 file:// 页面）以不透明源读写本机 API；本机 API 没有额外令牌，
      // Origin 校验是唯一边界，因此不再放行 "null"。
      if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return origin;
      return "";
    },
    allowHeaders: ["Content-Type", "Authorization", "Mcp-Session-Id", "MCP-Protocol-Version"],
    exposeHeaders: ["Content-Length", "Mcp-Session-Id"],
    maxAge: 86400,
  }));

  // 防 DNS Rebinding：仅允许本机 Host 头访问
  app.use("*", async (c, next) => {
    const h = (c.req.header("host") || "").toLowerCase();
    if (h && !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(h)) {
      return c.json({ error: { code: "FORBIDDEN_HOST", message: "仅允许从本机访问" } }, 403);
    }
    await next();
  });

  app.onError((err, c) => {
    const msg = (err as Error)?.message || "服务器内部错误";
    console.error("[PlumeDrive API Error]", msg);
    return c.json({ error: { code: (err as AdapterError)?.code || "INTERNAL_ERROR", message: msg } }, httpStatusForError(err) as any);
  });

  app.get("/health", (c) => c.json({ ok: true, name: "PlumeDrive", version: appVersion }));
  app.get("/api/update/check", async (c) => {
    const forceRaw = (c.req.query("force") || "").toLowerCase();
    const force = forceRaw === "1" || forceRaw === "true";
    const updateInfo = await updater.check({ force });
    return c.json({ ok: true, updateInfo });
  });
  app.get("/api/update/status", (c) => c.json({ ok: true, updateInfo: updater.snapshot() }));
  app.post("/api/update/apply", async (c) => {
    // 一键更新属于高敏感本机操作：拒绝任何非回环 Origin 的跨站请求
    const origin = (c.req.header("origin") || "").trim();
    if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
      return c.json({ error: { code: "FORBIDDEN_ORIGIN", message: "仅允许本机 PlumeDrive 页面发起在线更新" } }, 403);
    }
    const body = await c.req.json<any>().catch(() => ({}));
    const result = await updater.apply({
      confirmed: body?.confirmed === true,
      onRestartScheduled: opts.onRequestRestart,
    });
    return c.json(result);
  });
  app.get("/api/overview", (c) => c.json(facade.getOverview()));
  app.get("/api/providers", (c) => c.json(facade.listProviders()));
  app.get("/api/accounts", (c) => c.json(facade.listAccounts()));

  app.post("/api/accounts/cookie", async (c) => {
    const b = await c.req.json<any>();
    const raw = String(b.cookie || "").trim();
    // 123 支持直接粘贴纯 authorToken（JWT）
    if (b.provider === "pan123" && raw.length > 40 && !raw.includes("=") && raw.split(".").length === 3) {
      const acc = await facade.createAccountFromSecret({
        provider: b.provider,
        label: b.label,
        secret: { token: raw.replace(/^Bearer\s+/i, "") },
        authMethod: "token",
        extra: b.extra,
      });
      return c.json(acc);
    }
    const acc = await facade.createAccountFromSecret({
      provider: b.provider,
      label: b.label,
      secret: { cookie: raw },
      authMethod: "cookie",
      extra: b.extra,
    });
    return c.json(acc);
  });

  app.post("/api/accounts/secret", async (c) => {
    const b = await c.req.json<any>();
    const acc = await facade.createAccountFromSecret({
      provider: b.provider,
      label: b.label,
      secret: b.secret || {},
      authMethod: b.authMethod,
      extra: b.extra,
    });
    return c.json(acc);
  });

  app.post("/api/accounts/from-login-cookies", async (c) => {
    const b = await c.req.json<any>();
    let cookieStr = "";
    if (Array.isArray(b.cookies)) {
      const map = new Map<string, string>();
      for (const c of b.cookies) if (c?.name) map.set(c.name, String(c.value ?? ""));
      cookieStr = Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
    } else if (b.cookies && typeof b.cookies === "object") {
      cookieStr = Object.entries(b.cookies).map(([k, v]) => `${k}=${v}`).join("; ");
    } else if (typeof b.cookie === "string") {
      cookieStr = b.cookie;
    }
    const tokenStr = typeof b.token === "string" ? b.token.trim().replace(/^Bearer\s+/i, "") : "";
    if (!cookieStr.trim() && !tokenStr) return c.json({ error: { code: "EMPTY_COOKIE", message: "未抓取到有效 Cookie 或 Token，请确认已在网页中完成登录。" } }, 400);
    const secretObj: Record<string, string> = {};
    if (cookieStr.trim()) secretObj.cookie = cookieStr.trim();
    if (tokenStr) secretObj.token = tokenStr;
    const acc = await facade.createAccountFromSecret({
      provider: b.provider,
      label: b.label,
      secret: secretObj,
      authMethod: tokenStr ? "token" : "cookie",
      extra: b.extra,
    });
    return c.json(acc);
  });

  app.delete("/api/accounts/:id", async (c) => {
    await facade.deleteAccount(c.req.param("id"));
    return c.json({ ok: true });
  });
  app.post("/api/accounts/:id/verify", async (c) => c.json(await facade.verifyAccount(c.req.param("id"))));
  app.post("/api/accounts/:id/relabel", async (c) => {
    const b = await c.req.json<any>();
    const u = accounts.update(c.req.param("id"), { label: String(b.label || "").trim() || undefined });
    if (!u) return c.json({ error: { code: "NOT_FOUND", message: "账号不存在" } }, 404);
    emit({ type: "accounts", accounts: accounts.list() });
    const { secret: _s, ...pub } = u;
    return c.json(pub);
  });

  app.post("/api/auth/qr/start", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await facade.startQrLogin(b.provider as ProviderId));
  });
  app.post("/api/auth/qr/poll", async (c) => {
    const b = await c.req.json<any>();
    const res = await facade.pollQrLogin(b.provider, String(b.sessionId || ""), b.label) as any;
    return c.json(res);
  });

  app.post("/api/links/detect", async (c) => {
    const b = await c.req.json<any>();
    return c.json(facade.detectLinks(String(b.text || "")));
  });
  app.post("/api/share/parse", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await facade.parseShare({ textOrUrl: String(b.text || b.url || b.textOrUrl || ""), pwd: b.pwd, accountId: b.accountId }));
  });
  app.get("/api/share/:parseId", (c) => {
    const rec = parseSessions.get(c.req.param("parseId"));
    if (!rec) return c.json({ error: { code: "PARSE_NOT_FOUND", message: "解析会话不存在或已过期" } }, 404);
    return c.json(rec.view);
  });
  app.post("/api/share/children", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await facade.listShareChildren(String(b.parseId || ""), b.folderId));
  });
  app.post("/api/share/download", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await facade.downloadFromShare({ parseId: String(b.parseId || ""), fileIds: Array.isArray(b.fileIds) ? b.fileIds.map(String) : ["*"], targetDir: b.targetDir }));
  });
  app.post("/api/share/save", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await facade.saveShareToDrive({
      parseId: String(b.parseId || ""),
      fileIds: Array.isArray(b.fileIds) && b.fileIds.length ? b.fileIds.map(String) : ["*"],
      targetAccountId: String(b.targetAccountId || ""),
      targetDir: String(b.targetDir || "0"),
    }));
  });

  app.post("/api/drive/files", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await facade.listAccountFiles(String(b.accountId || ""), b.folderId));
  });
  app.post("/api/drive/search", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await facade.searchAccountFiles(String(b.accountId || ""), String(b.keyword || "")));
  });
  app.post("/api/drive/download", async (c) => {
    const b = await c.req.json<any>();
    return c.json({ tasks: await facade.downloadAccountFiles({ accountId: String(b.accountId || ""), fileIds: Array.isArray(b.fileIds) ? b.fileIds.map(String) : [], targetDir: b.targetDir }) });
  });
  app.post("/api/download/url", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await facade.downloadDirectUrl({ url: String(b.url || ""), fileName: b.fileName, targetDir: b.targetDir, headers: b.headers }));
  });

  app.get("/api/downloads", (c) => c.json(facade.listDownloads()));
  app.post("/api/downloads/:id/control", async (c) => {
    const b = await c.req.json<any>();
    const id = c.req.param("id");
    const action = String(b.action || "");
    if (action === "remove") {
      await downloadManager.remove(id, Boolean(b.deleteFile));
      return c.json({ ok: true });
    }
    await facade.controlDownload(id, action as any);
    const found = downloadManager.list().find((t: DownloadTaskInfo) => t.id === id);
    return c.json(found || { ok: true });
  });
  app.post("/api/downloads/clear-completed", (c) => {
    downloadManager.clearCompleted();
    emit({ type: "tasks", tasks: downloadManager.list() });
    return c.json({ ok: true });
  });
  app.get("/api/transfers", (c) => c.json(facade.listTransfers()));

  app.get("/api/settings", (c) => c.json(facade.getSettings()));
  app.put("/api/settings", async (c) => c.json(await facade.updateSettings(await c.req.json<any>())));
  app.get("/api/webdav", (c) => c.json(facade.getWebDavStatus()));
  app.post("/api/webdav/toggle", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await facade.toggleWebDav(Boolean(b.enabled)));
  });

  app.get("/api/monitors", (c) => c.json(facade.listMonitors()));
  app.post("/api/monitors", async (c) => {
    const b = await c.req.json<any>();
    const rule = facade.saveMonitor(b as MonitorRule);
    emit({ type: "toast", level: "success", message: `已保存监控规则「${rule.name}」` });
    return c.json(rule);
  });
  app.delete("/api/monitors/:id", (c) => {
    facade.deleteMonitor(c.req.param("id"));
    return c.json({ ok: true });
  });
  app.post("/api/monitors/:id/run", async (c) => c.json(await facade.runMonitorNow(c.req.param("id"))));

  app.get("/api/mcp/status", (c) => c.json(facade.getMcpStatus()));
  app.post("/api/mcp/toggle", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await facade.setMcpEnabled(Boolean(b.enabled)));
  });

  const getStdioScriptPath = () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const compiled = path.resolve(here, "mcp", "stdio.js");
    if (fs.existsSync(compiled)) return { command: ["node", compiled] };
    const tsFile = path.resolve(here, "mcp", "stdio.ts");
    const tsxCli = path.resolve(here, "../../../node_modules/.bin/tsx");
    if (fs.existsSync(tsFile)) {
      // Windows 下用 node --import tsx 启动最稳
      const tsxImport = path.resolve(here, "../../../node_modules/tsx/dist/loader.mjs");
      if (fs.existsSync(tsxImport)) return { command: ["node", "--import", tsxImport, tsFile] };
      return { command: ["node", "--import", "tsx", tsFile] };
    }
    return { command: ["node", compiled] };
  };

  app.get("/api/mcp/config", (c) => {
    const url = actualMcpUrl;
    const token = settings.mcp.token;
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    // OpenCode V2 官方规范：mcp.servers.<name>，codemode:false 让工具直接以 plumedrive_* 出现在工具列表
    const openCodeRemote: Record<string, unknown> = { type: "remote", url, oauth: false, codemode: false };
    if (headers) openCodeRemote.headers = headers;
    const openCodeConfig = { mcp: { servers: { plumedrive: openCodeRemote } } };
    const claudeDesktop = token
      ? { mcpServers: { plumedrive: { type: "http", url, headers } } }
      : { mcpServers: { plumedrive: { type: "http", url } } };
    const cursor = token
      ? { mcpServers: { plumedrive: { url, headers } } }
      : { mcpServers: { plumedrive: { url } } };
    const stdioSpec = getStdioScriptPath();
    const apiBase = `http://${host}:${boundPort}`;
    const stdioEnv: Record<string, string> = { PLUME_API_URL: apiBase };
    if (token) stdioEnv.PLUME_MCP_TOKEN = token;
    const openCodeStdio = {
      mcp: { servers: { plumedrive: { type: "local", command: stdioSpec.command, environment: stdioEnv, codemode: false } } },
    };
    const claudeStdio = { mcpServers: { plumedrive: { command: stdioSpec.command[0], args: stdioSpec.command.slice(1), env: stdioEnv } } };
    return c.json({ url, token: token || "", instructions: PLUME_MCP_INSTRUCTIONS, openCode: openCodeConfig, openCodeStdio, claudeDesktop, claudeStdio, cursor });
  });

  app.post("/api/mcp/apply-opencode", async (c) => {
    const b = await c.req.json<any>().catch(() => ({}));
    const scope = b.scope === "project" ? "project" : "global";
    let target: string;
    if (scope === "global") {
      const baseCfg = process.env.XDG_CONFIG_HOME
        ? path.join(process.env.XDG_CONFIG_HOME, "opencode")
        : path.join(os.homedir(), ".config", "opencode");
      const jsonPath = path.join(baseCfg, "opencode.json");
      const jsoncPath = path.join(baseCfg, "opencode.jsonc");
      target = fs.existsSync(jsonPath) ? jsonPath : fs.existsSync(jsoncPath) ? jsoncPath : jsonPath;
    } else {
      const cwd = b.cwd || process.cwd();
      const jsonPath = path.join(cwd, "opencode.json");
      const jsoncPath = path.join(cwd, "opencode.jsonc");
      target = fs.existsSync(jsonPath) ? jsonPath : fs.existsSync(jsoncPath) ? jsoncPath : jsonPath;
    }

    const url = actualMcpUrl;
    const token = settings.mcp.token;
    const serverEntry: Record<string, unknown> = { type: "remote", url, oauth: false, codemode: false };
    if (token) serverEntry.headers = { Authorization: `Bearer ${token}` };

    fs.mkdirSync(path.dirname(target), { recursive: true });
    let existing: Record<string, any> = {};
    if (fs.existsSync(target)) {
      const raw = fs.readFileSync(target, "utf8");
      try {
        existing = JSON.parse(stripJsonComments(raw)) || {};
      } catch (e: any) {
        return c.json({ error: { code: "CONFIG_PARSE_FAILED", message: `现有配置文件解析失败，未覆盖。请手动添加以下配置：${JSON.stringify(serverEntry)}` } }, 400);
      }
      const bak = target + ".bak-plumedrive";
      if (!fs.existsSync(bak)) fs.copyFileSync(target, bak);
    }
    if (!existing.mcp || typeof existing.mcp !== "object") existing.mcp = {};
    // 兼容 V1/V2：OpenCode V2 读 mcp.servers
    if (!existing.mcp.servers || typeof existing.mcp.servers !== "object") existing.mcp.servers = {};
    existing.mcp.servers.plumedrive = serverEntry;

    fs.writeFileSync(target, JSON.stringify(existing, null, 2) + "\n", "utf8");
    return c.json({
      ok: true,
      path: target,
      message: `已写入 ${target}（已备份原文件）。OpenCode 会自动热加载，无需重启；输入 /mcps 查看连接状态即可。`,
    });
  });

  app.post("/api/backup/export", async (c) => {
    const b = await c.req.json<any>();
    const data = vault.exportEncryptedBackup(String(b.passphrase || ""));
    return c.json({ data });
  });
  app.post("/api/backup/import", async (c) => {
    const b = await c.req.json<any>();
    const imported = vault.importEncryptedBackup(String(b.data || ""), String(b.passphrase || ""));
    emit({ type: "accounts", accounts: accounts.list() });
    return c.json({ imported });
  });

  // SSE 事件流
  app.get("/api/events", (c) => {
    let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        ctrl = controller;
        sseClients.add(controller);
        try {
          controller.enqueue(encoder.encode(`: connected\n\n`));
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "tasks", tasks: downloadManager.list() } satisfies ServerEvent)}\n\n`));
        } catch {}
        const ping = setInterval(() => {
          try { controller.enqueue(encoder.encode(`: ping\n\n`)); } catch {}
        }, 15000);
        const cleanup = () => {
          clearInterval(ping);
          sseClients.delete(controller);
          try { controller.close(); } catch {}
        };
        c.req.raw.signal.addEventListener("abort", cleanup, { once: true });
      },
      cancel() {
        if (ctrl) sseClients.delete(ctrl);
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  });

  // 静态托管前端构建产物（生产/Electron 同源访问）
  const hereDir = path.dirname(fileURLToPath(import.meta.url));
  const candidateWebDirs = [
    opts.webDistDir,
    path.resolve(hereDir, "../../web/dist"),
    path.resolve(hereDir, "../../../web/dist"),
    path.resolve(process.cwd(), "packages/web/dist"),
  ].filter((x): x is string => Boolean(x));
  const webDist = candidateWebDirs.find((d) => fs.existsSync(path.join(d, "index.html")));

  const MIME: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".json": "application/json",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8",
  };

  app.get("*", (c) => {
    const reqPath = c.req.path;
    if (reqPath.startsWith("/api/")) return c.json({ error: { code: "NOT_FOUND", message: "接口不存在" } }, 404);
    if (!webDist) {
      return c.text("PlumeDrive 后端核心已运行。前端尚未构建：请先运行 pnpm --filter @plumedrive/web build，或访问开发服务器 http://127.0.0.1:5173", 200);
    }
    const filePath = resolveWebAssetPath(webDist, reqPath);
    if (!filePath) return c.json({ error: { code: "NOT_FOUND", message: "前端资源不存在" } }, 404);
    const ext = path.extname(filePath).toLowerCase();
    const buf = fs.readFileSync(filePath);
    return new Response(new Uint8Array(buf), { headers: { "Content-Type": MIME[ext] || "application/octet-stream" } });
  });

  const server = serve({ fetch: app.fetch, hostname: host, port: opts.port ?? 8787 });
  await new Promise<void>((resolve, reject) => {
    const onListening = () => { server.off("error", onErr); resolve(); };
    const onErr = (e: Error) => { server.off("listening", onListening); reject(e); };
    server.once("listening", onListening);
    server.once("error", onErr);
    if (server.listening) { server.off("listening", onListening); resolve(); }
  });
  const addr = server.address();
  boundPort = typeof addr === "object" && addr ? addr.port : (opts.port ?? 8787);
  const url = `http://${host}:${boundPort}`;

  // 更新一次 overview 引用（闭包内 boundPort 已初始化）
  const close = async () => {
    clearInterval(monitorTimer);
    if (pendingTasksTimer) clearTimeout(pendingTasksTimer);
    await mcpServer.stop();
    await webdav.stop();
    (server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return { port: boundPort, url, close };
}
