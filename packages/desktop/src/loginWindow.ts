/**
 * PlumeDrive 云羽网盘 — 内嵌官方登录窗口与 Cookie 自动抓取桥
 *
 * 流程（算法参考/移植自 YunX-Desktop (https://github.com/tidain/YunX-Desktop, AGPL-3.0)
 * desktop/src/main/kotlin/com/yunx/app/ui/jcef/JcefLoginPane.kt 的「内嵌浏览器登录 + 轮询 Cookie 判断登录态」思路）：
 *   1. 主进程收到 startBrowserLogin → 查 /api/providers 拿到该网盘的 loginUrl / cookieDomains / cookieSuccessKeys；
 *   2. 为每次登录创建独立持久化分区 `persist:plume-login-<provider>-<timestamp>`，防止多账号串号 / 顶号；
 *   3. 子窗口加载官方登录页（现代 Chrome UA，禁止出现 Electron 标识）；
 *   4. 每 1.8 秒读取该分区 Cookie：命中 cookieSuccessKeys 任一且值非空、并连续两次轮询保持不变 → 自动提交后端保存；
 *   5. 用户也可随时点击登录页右下角悬浮条「完成并导入」（loginPreload.ts）手动触发；
 *   6. 后端校验失败时窗口保持打开，悬浮条展示错误摘要，用户继续操作或重试；成功 / 5 分钟超时 / 用户关窗时 resolve。
 * License: AGPL-3.0-or-later
 */
import fs from "node:fs";
import path from "node:path";
import { BrowserWindow, ipcMain, screen, session } from "electron";
import type { BrowserWindowConstructorOptions, IpcMainEvent, Session } from "electron";
import { dt, dtBackend, getDesktopLocale, localizedDesktopProviderName, setDesktopLocale, type DesktopKey, type DesktopParams } from "./desktopI18n";

/** 现代桌面 Chrome UA：不带 Electron 字样，避免夸克/百度等返回访客态或拒绝访问 */
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

const POLL_INTERVAL_MS = 1800;
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const META_FETCH_TIMEOUT_MS = 8000;
const SAVE_TIMEOUT_MS = 95_000;

type StatusTone = "info" | "ok" | "warn" | "error";

export interface AccountInfoLite {
  id: string;
  provider?: string;
  label?: string;
  [key: string]: unknown;
}

export interface BrowserLoginInput {
  provider: string;
  loginUrl?: string;
  label?: string;
  apiBase: string;
  sessionToken?: string;
  locale?: string;
}

export interface BrowserLoginOutput {
  ok: boolean;
  account?: AccountInfoLite;
  message?: string;
  cookiePreview?: string;
}

export interface CaptureCookiesInput {
  url: string;
  cookieDomains?: string[];
  cookieSuccessKeys?: string[];
  locale?: string;
}

export interface CaptureCookiesOutput {
  ok: boolean;
  cookie?: string;
  message?: string;
}

export interface CollectedCookies {
  /** 同名 Cookie 去重后的 name → value（优先非空且较长值） */
  record: Record<string, string>;
  /** 拼好的 `k1=v1; k2=v2` Cookie 头字符串 */
  cookie: string;
  /** 是否命中任一 cookieSuccessKeys（且值非空） */
  hasSuccess: boolean;
  /** 命中的关键键名列表 */
  presentKeys: string[];
  /** 关键键值签名（用于判定连续两次轮询是否保持不变、以及失败后是否已变化） */
  successSig: string;
  /** 从页面 localStorage 提取到的登录 token（如 123 云盘的 authorToken，网页端放在 localStorage 而非 Cookie） */
  token?: string;
}

interface ProviderInfo {
  provider: string;
  shortName: string;
  loginUrl: string;
  cookieDomains: string[];
  cookieSuccessKeys: string[];
}

interface LoginSessionParams {
  provider: string;
  shortName: string;
  loginUrl: string;
  cookieDomains: string[];
  cookieSuccessKeys: string[];
  mode: "save" | "capture";
  label?: string;
  apiBase?: string;
  sessionToken?: string;
  parent?: BrowserWindow | null;
  locale?: string;
}

interface LoginSessionResult {
  ok: boolean;
  message?: string;
  account?: AccountInfoLite;
  cookie?: string;
  cookiePreview?: string;
}

// ───────────────────────────── 通用工具 ─────────────────────────────

/** 登录窗口/弹窗统一使用 PlumeDrive 新图标（而非 Electron 默认原子图标） */
function resolveLoginIconPath(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath, "icon.png"),
    path.resolve(__dirname, "../build/icon.png"),
    path.resolve(__dirname, "../../desktop/build/icon.png"),
  ];
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch {}
  }
  return undefined;
}

/** 判断是否已具备最低限度登录 Cookie（夸克/UC 必须 __pus 和 __puus 同时在场，游客单 token 不触发） */
function hasEnoughLoginCookies(params: LoginSessionParams, col: CollectedCookies): boolean {
  const nonEmpty = (k: string) => Boolean(col.record[k] && String(col.record[k]).trim().length >= 8);
  // 已从 localStorage 抓到有效登录 token（如 123 authorToken）即视为具备候选登录凭证，交后端严格校验
  if (col.token && col.token.length > 30) return true;
  if (params.provider === "quark" || params.provider === "uc") {
    return nonEmpty("__pus") && nonEmpty("__puus");
  }
  if (params.provider === "pan123") {
    // 123 网页登录 token 在 localStorage，不在 Cookie 中；手动完成时也允许携带 Cookie 走后端严格校验
    return Boolean(Object.keys(col.record).length > 0);
  }
  if (params.cookieSuccessKeys.length === 0) return Object.keys(col.record).length > 0;
  return col.hasSuccess;
}

/**
 * 从登录窗口当前页面 localStorage 提取 123 云盘 authorToken（JWT）。
 * 123 网页端把登录 JWT 存于 localStorage（常见键 authorToken / token），仅存 Cookie 无法获得。
 */
async function attachLocalStorageToken(win: BrowserWindow | null | undefined, provider: string, col: CollectedCookies): Promise<CollectedCookies> {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return col;
  if (provider === "aliyun") {
    // 阿里云盘网页端把整段登录 token JSON（refresh_token / access_token）存在 localStorage.token
    // （未勾选「记住登录」时在 sessionStorage.token），不在 Cookie 里；抓到后交给后端存为 secret.token。
    try {
      const rawToken = await win.webContents.executeJavaScript(`(() => {
        try {
          const read = (store) => {
            try {
              return store.getItem('token') || store.getItem('TOKEN') || '';
            } catch (_) { return ''; }
          };
          let raw = read(localStorage) || read(sessionStorage);
          if (!raw) {
            for (const store of [localStorage, sessionStorage]) {
              try {
                for (let i = 0; i < store.length; i++) {
                  const v = store.getItem(store.key(i)) || '';
                  if (v.includes('refresh_token')) { raw = v; break; }
                }
              } catch (_) {}
              if (raw) break;
            }
          }
          if (!raw) return '';
          try {
            const j = JSON.parse(raw);
            if (j && (j.refresh_token || j.access_token)) return JSON.stringify(j);
          } catch (_) {}
          return raw;
        } catch (_) { return ''; }
      })()`, true);
      if (typeof rawToken === "string" && rawToken.trim().length > 20) {
        col.token = rawToken.trim();
        col.hasSuccess = true;
        col.successSig = JSON.stringify({ t: col.token.slice(-24), base: col.successSig });
      }
    } catch {
      /* 页面跳转中执行失败则忽略，下一轮再试 */
    }
    return col;
  }
  if (provider !== "pan123") return col;
  try {
    const token = await win.webContents.executeJavaScript(`(() => {
      try {
        // 最优先：localStorage.getItem('authorToken') 原值（官方文档指定键名，避免抓到无关 JWT）
        const direct = localStorage.getItem('authorToken');
        if (direct) {
          const s = String(direct).trim().replace(/^"|"$/g, '').replace(/^Bearer\\s+/i, '');
          const m = s.match(/eyJ[A-Za-z0-9_-]{6,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{6,}/);
          if (m && m[0]) return m[0];
        }
        const found = [];
        const jwtRe = /eyJ[A-Za-z0-9_-]{6,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{6,}/g;
        const pushAll = (raw) => {
          if (typeof raw !== 'string' || !raw) return;
          const m = raw.match(jwtRe);
          if (m) for (const t of m) if (t.length > 100 && !found.includes(t)) found.push(t);
          const plain = raw.trim().replace(/^"|"$/g, '').replace(/^Bearer\\s+/i, '');
          if (plain.length > 40 && !/[\\r\\n]/.test(plain) && !found.includes(plain)) found.push(plain);
        };
        // 1) 优先精确读取 authorToken / token
        try { pushAll(localStorage.getItem('authorToken') || ''); } catch (_) {}
        try { pushAll(localStorage.getItem('token') || ''); } catch (_) {}
        // 2) 全量扫描 localStorage 与 sessionStorage 的所有值（覆盖嵌套 JSON、任意键名）
        for (const store of [localStorage, sessionStorage]) {
          try {
            for (let i = 0; i < store.length; i++) pushAll(store.getItem(store.key(i)) || '');
          } catch (_) {}
        }
        // 优先返回标准 JWT 形态的第一枚 token（authorToken 排最前则最先被找到）
        const jwts = found.filter(t => t.split('.').length === 3 && t.length > 100);
        return jwts[0] || found[0] || '';
      } catch (_) { return ''; }
    })()`, true);
    if (typeof token === "string" && token.trim().length > 40) {
      col.token = token.trim();
      col.hasSuccess = true;
      col.successSig = JSON.stringify({ t: col.token.slice(-24), base: col.successSig });
    }
  } catch {
    /* 页面跳转中执行失败则忽略，下一轮再试 */
  }
  return col;
}

export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const u = new URL(value.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizeDomain(input: unknown): string {
  return String(input ?? "")
    .trim()
    .toLowerCase()
    .replace(/^\.+/, "")
    .replace(/\/.*$/, "");
}

function normalizeList(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const s = item.trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** 由 URL 推导兜底域名（如 https://pan.quark.cn → ["pan.quark.cn","quark.cn"]） */
function fallbackDomainsFromUrl(url: string): string[] {
  try {
    const host = new URL(url).hostname.toLowerCase();
    const parts = host.split(".");
    const out = [host];
    if (parts.length >= 2) {
      const take = parts.length >= 3 && /^(com|net|org|gov|edu)$/i.test(parts[parts.length - 2]) ? 3 : 2;
      const base = parts.slice(-take).join(".");
      if (base !== host) out.push(base);
    }
    return out;
  } catch {
    return [];
  }
}

/** /api/providers 不可用时的兜底网盘信息（仅保证登录窗口与手动导入可用；自动判定以 后端 meta 为准） */
const FALLBACK_PROVIDERS: Record<string, Omit<ProviderInfo, "provider">> = {
  quark: { shortName: "夸克网盘", loginUrl: "https://pan.quark.cn/", cookieDomains: [".quark.cn"], cookieSuccessKeys: ["__puus", "__pus"] },
  uc: { shortName: "UC网盘", loginUrl: "https://drive.uc.cn/", cookieDomains: [".uc.cn"], cookieSuccessKeys: ["__puus", "__pus"] },
  pan123: { shortName: "123云盘", loginUrl: "https://www.123pan.com/", cookieDomains: [".123pan.com", ".123865.com", ".123912.com"], cookieSuccessKeys: ["authorToken"] },
  pan115: { shortName: "115网盘", loginUrl: "https://115.com/", cookieDomains: [".115.com"], cookieSuccessKeys: ["UID", "SEID"] },
  baidu: { shortName: "百度网盘", loginUrl: "https://pan.baidu.com/", cookieDomains: [".baidu.com"], cookieSuccessKeys: ["BDUSS"] },
  aliyun: { shortName: "阿里云盘", loginUrl: "https://www.alipan.com/", cookieDomains: [".aliyundrive.com", ".alipan.com"], cookieSuccessKeys: ["token", "refresh_token"] },
  aligo: { shortName: "天翼云盘", loginUrl: "https://cloud.189.cn/web/login.html", cookieDomains: [".189.cn"], cookieSuccessKeys: ["COOKIE_LOGIN_USER", "JSESSIONID"] },
  xunlei: { shortName: "迅雷云盘", loginUrl: "https://pan.xunlei.com/", cookieDomains: [".xunlei.com"], cookieSuccessKeys: ["sessionid", "uid"] },
  c139: { shortName: "移动云盘", loginUrl: "https://yun.139.com/", cookieDomains: [".139.com"], cookieSuccessKeys: ["Os_SSo_Sid", "RMKEY", "authorization"] },
  lanzou: { shortName: "蓝奏云", loginUrl: "https://up.woozooo.com/", cookieDomains: [".woozooo.com", ".lanzou.com"], cookieSuccessKeys: ["phpdisk_info"] },
  ilanzou: { shortName: "蓝奏优享", loginUrl: "https://www.ilanzou.com/", cookieDomains: [".ilanzou.com"], cookieSuccessKeys: ["phpdisk_info"] },
  guangya: { shortName: "光鸭云盘", loginUrl: "https://www.guangyapan.com/", cookieDomains: [".guangyapan.com"], cookieSuccessKeys: [] },
  openlist: { shortName: "OpenList", loginUrl: "https://github.com/OpenListTeam/OpenList", cookieDomains: [], cookieSuccessKeys: [] },
};

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function resolveProviderInfo(apiBase: string, provider: string, inputLoginUrl?: string): Promise<ProviderInfo> {
  const fallback = FALLBACK_PROVIDERS[provider];
  let meta: Partial<ProviderInfo> | null = null;
  try {
    const base = (apiBase || "").replace(/\/+$/, "");
    if (base) {
      const res = await fetchWithTimeout(`${base}/api/providers`, { headers: { Accept: "application/json" } }, META_FETCH_TIMEOUT_MS);
      if (res.ok) {
        const list: unknown = await res.json();
        if (Array.isArray(list)) {
          const hit = list.find((p: any) => p && p.id === provider) as any;
          if (hit) {
            meta = {
              provider,
              shortName: typeof hit.shortName === "string" && hit.shortName ? hit.shortName : hit.name || provider,
              loginUrl: typeof hit.loginUrl === "string" ? hit.loginUrl : "",
              cookieDomains: normalizeList(hit.cookieDomains),
              cookieSuccessKeys: normalizeList(hit.cookieSuccessKeys),
            };
          }
        }
      }
    }
  } catch {
    // 后端暂不可达时退回内置兜底
  }

  const loginUrl = (isHttpUrl(inputLoginUrl) && inputLoginUrl.trim()) || (meta && isHttpUrl(meta.loginUrl) && meta.loginUrl.trim()) || (fallback && isHttpUrl(fallback.loginUrl) && fallback.loginUrl) || (!fallback && isHttpUrl(inputLoginUrl) ? inputLoginUrl.trim() : "") || "";
  const cookieDomains = (meta?.cookieDomains?.length ? meta.cookieDomains : fallback?.cookieDomains || []).slice();
  const domains = cookieDomains.length > 0 ? cookieDomains : fallbackDomainsFromUrl(loginUrl);
  const cookieSuccessKeys = (meta?.cookieSuccessKeys?.length ? meta.cookieSuccessKeys : fallback?.cookieSuccessKeys || []).slice();

  return {
    provider,
    shortName: (meta?.shortName || fallback?.shortName || provider).trim(),
    loginUrl,
    cookieDomains: domains,
    cookieSuccessKeys,
  };
}

/**
 * 收集指定分区内目标域名的 Cookie：
 * - 域名匹配：cookie.domain 去掉前导点后等于 domains 项或以其结尾（如 .quark.cn 匹配 .quark.cn 与 pan.quark.cn）；
 *   domains 为空时收集该分区全部 Cookie；
 * - 同名 Cookie 多域并存时按名称去重：只保留非空值，多个非空值取较长者（例如 __puus 在 .quark.cn 与 pan.quark.cn 都下发时取更完整的）。
 */
export async function collectCookies(ses: Session, domains: string[], successKeys: string[]): Promise<CollectedCookies> {
  const all = await ses.cookies.get({});
  const wanted = normalizeList(domains).map(normalizeDomain).filter(Boolean);
  const best = new Map<string, string>();

  for (const c of all) {
    if (!c || typeof c.name !== "string" || !c.name.trim()) continue;
    const value = typeof c.value === "string" ? c.value : "";
    if (!value) continue; // 忽略空值 Cookie（如删除标记 / 访客占位）
    if (wanted.length > 0) {
      const host = normalizeDomain(c.domain);
      if (!host) continue;
      const matched = wanted.some((d) => host === d || host.endsWith("." + d));
      if (!matched) continue;
    }
    const prev = best.get(c.name);
    if (prev === undefined || value.length > prev.length) best.set(c.name, value);
  }

  const record: Record<string, string> = {};
  const cookie = Array.from(best.entries())
    .map(([k, v]) => {
      record[k] = v;
      return `${k}=${v}`;
    })
    .join("; ");

  const keys = normalizeList(successKeys);
  const presentKeys = keys.filter((k) => {
    const v = best.get(k);
    return typeof v === "string" && v.trim().length > 0;
  });
  const successSig = JSON.stringify(presentKeys.map((k) => `${k}=${best.get(k) ?? ""}`));

  return { record, cookie, hasSuccess: presentKeys.length > 0, presentKeys, successSig };
}

function buildCookiePreview(col: CollectedCookies): string {
  const count = Object.keys(col.record).length;
  const sep = /^(zh|ja)/.test(getDesktopLocale()) ? "、" : ", ";
  const keyNote = col.presentKeys.length ? dt("login.cookieKeyNote", { keys: col.presentKeys.join(sep) }) : "";
  return dt("login.cookiePreview", { count, keyNote });
}

function shorten(text: string, maxLen: number): string {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return dt("login.unknownError");
  return clean.length > maxLen ? clean.slice(0, maxLen) + "…" : clean;
}

async function saveCookiesToBackend(
  apiBase: string,
  payload: { provider: string; label?: string; cookies: Record<string, string>; token?: string },
  sessionToken?: string,
): Promise<{ ok: true; account: AccountInfoLite } | { ok: false; message: string }> {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
  try {
    const res = await fetchWithTimeout(
      `${apiBase.replace(/\/+$/, "")}/api/accounts/from-login-cookies`,
      { method: "POST", headers, body: JSON.stringify(payload) },
      SAVE_TIMEOUT_MS,
    );
    const text = await res.text();
    let data: any = undefined;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (res.ok && data && typeof data === "object" && typeof data.id === "string" && data.id) {
      return { ok: true, account: data as AccountInfoLite };
    }
    const backendMsg =
      (data && typeof data === "object" && data.error && typeof data.error.message === "string" && data.error.message) ||
      (typeof data === "string" && data.trim() ? shorten(data, 160) : "");
    const errMsg = backendMsg
      ? dtBackend(backendMsg)
      : (res.ok ? dt("login.saveIncomplete") : dt("login.saveHttpFailed", { status: res.status }));
    return { ok: false, message: errMsg };
  } catch (e: any) {
    if (e?.name === "AbortError") return { ok: false, message: dt("login.saveTimeout") };
    return { ok: false, message: dt("login.backendUnreachable", { error: e?.message || String(e) }) };
  }
}

// ───────────────────────────── 子窗口会话 ─────────────────────────────

const activeLoginRefreshes = new Set<() => void>();

/** 主窗口切换语言时立即同步已打开的登录窗口标题、状态文案与悬浮按钮 */
export function setActiveLoginLocale(locale: unknown): void {
  setDesktopLocale(locale);
  for (const fn of Array.from(activeLoginRefreshes)) {
    try { fn(); } catch { /* ignore */ }
  }
}

function computeChildPosition(parent: BrowserWindow | null | undefined, width: number, height: number): { x: number; y: number } | null {
  if (!parent || parent.isDestroyed()) return null;
  try {
    const b = parent.getBounds();
    let x = Math.round(b.x + (b.width - width) / 2);
    let y = Math.round(b.y + (b.height - height) / 2);
    const area = screen.getDisplayNearestPoint({ x, y }).workArea;
    x = Math.max(area.x, Math.min(x, area.x + area.width - width));
    y = Math.max(area.y, Math.min(y, area.y + area.height - height));
    return { x, y };
  } catch {
    return null;
  }
}

function runLoginSession(params: LoginSessionParams): Promise<LoginSessionResult> {
  return new Promise<LoginSessionResult>((resolve) => {
    const preloadPath = path.join(__dirname, "loginPreload.js");
    // 使用固定持久分区：关闭窗口或重开软件后 123 等网页登录态仍保留，下次登录无需重复扫码
    const partition = `persist:plume-login-${params.provider}`;
    const ses = session.fromPartition(partition);
    ses.setUserAgent(USER_AGENT);

    // 直接监听浏览器官方前端发出的真实 API 请求，录下最权威的凭证（123 的 Authorization 头 / 蓝奏优享的 appToken 参数）
    let sniffedAuthToken = "";
    let sniffedAppToken = "";
    if (params.provider === "pan123" || params.provider === "ilanzou") {
      try {
        ses.webRequest.onBeforeSendHeaders({ urls: ["*://*/*"] }, (details, callback) => {
          try {
            const u = details.url || "";
            if (params.provider === "pan123" &&
                (u.includes("123pan") || u.includes("123278") || u.includes("123865")) &&
                (u.includes("/b/api/") || u.includes("/api/")) &&
                !u.includes("sign_in")) {
              const rh = details.requestHeaders || {};
              const authVal = rh["Authorization"] || rh["authorization"] || "";
              const clean = authVal.replace(/^Bearer\s+/i, "").trim();
              if (clean.length > 40 && clean.split(".").length === 3) {
                sniffedAuthToken = clean;
              }
            } else if (params.provider === "ilanzou" && u.includes("ilanzou.com") && u.includes("appToken=")) {
              const tok = new URL(u).searchParams.get("appToken") || "";
              if (tok.length >= 12 && !/[{};]/.test(tok)) sniffedAppToken = tok;
            }
          } catch {}
          callback({ requestHeaders: details.requestHeaders });
        });
      } catch {}
    }

    const width = 1080;
    const height = 760;
    const computeTitle = () =>
      dt(params.mode === "save" ? "login.titleSave" : "login.titleCapture", { name: params.shortName });

    const tracked = new Set<BrowserWindow>();
    let settled = false;
    let finishing = false;
    let timedOut = false;
    let pollBusy = false;
    let status: { key: DesktopKey; params?: DesktopParams; tone: StatusTone } = { key: "login.listening", tone: "info" };
    let prevSig: string | null = null;
    let stableCount = 0;
    let failedSig: string | null = null;
    let pollTimer: NodeJS.Timeout | null = null;
    let timeoutTimer: NodeJS.Timeout | null = null;
    let mainWinRef: BrowserWindow | null = null;
    let manualReading = false;

    const statusText = () => dt(status.key, status.params);

    function reinject(win: BrowserWindow): void {
      try {
        if (settled || win.isDestroyed() || win.webContents.isDestroyed()) return;
        win.webContents.send("plume-login-reinject", { text: statusText(), tone: status.tone, busy: finishing || manualReading, locale: getDesktopLocale() });
      } catch {
        /* 窗口可能正在销毁 */
      }
    }

    function broadcastStatus(): void {
      for (const w of tracked) reinject(w);
    }

    function pushStatus(key: DesktopKey, tone: StatusTone = "info", paramsData?: DesktopParams): void {
      status = { key, params: paramsData, tone };
      broadcastStatus();
    }

    const refreshLocale = () => {
      try {
        if (!settled && mainWinRef && !mainWinRef.isDestroyed()) mainWinRef.setTitle(computeTitle());
      } catch { /* ignore */ }
      broadcastStatus();
    };
    activeLoginRefreshes.add(refreshLocale);

    function finish(result: LoginSessionResult): void {
      if (settled) return;
      settled = true;
      if (pollTimer) clearInterval(pollTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      ipcMain.removeListener("plume-login-manual-finish", onManualFinish);
      activeLoginRefreshes.delete(refreshLocale);
      for (const w of Array.from(tracked)) {
        try {
          if (!w.isDestroyed()) w.destroy();
        } catch {
          /* ignore */
        }
      }
      tracked.clear();
      resolve(result);
      // 持久分区保留网页登录态（存于本机用户配置目录），仅在内存中释放窗口引用，便于下次免扫码续用
    }

    function finishTimeout(): void {
      pushStatus("login.timeout", "error");
      finish({ ok: false, message: dt("login.timeout") });
    }

    async function submit(col: CollectedCookies): Promise<void> {
      if (settled || finishing) return;
      finishing = true;
      try {
        if (params.mode === "capture") {
          pushStatus("login.capturedReading", "ok");
          finish({ ok: true, cookie: col.cookie, cookiePreview: buildCookiePreview(col) });
          return;
        }
        pushStatus("login.verifyingSaving", "info");
        const res = await saveCookiesToBackend(
          params.apiBase || "",
          { provider: params.provider, label: params.label?.trim() || undefined, cookies: col.record, token: col.token },
          params.sessionToken,
        );
        if (settled) return;
        if (res.ok) {
          finish({
            ok: true,
            account: res.account,
            message: dt("login.loginSuccess"),
            cookiePreview: buildCookiePreview(col),
          });
          return;
        }
        // 后端校验失败：窗口保持打开，提示错误摘要，允许用户继续操作或再次点击「完成并导入」重试
        failedSig = col.successSig || null;
        pushStatus("login.importFailed", "error", { message: shorten(res.message, 110) });
      } catch (e: any) {
        if (settled) return;
        failedSig = col.successSig || null;
        pushStatus("login.importFailed", "error", { message: shorten(e?.message || String(e), 44) });
      } finally {
        finishing = false;
        if (!settled) broadcastStatus();
        if (timedOut && !settled) finishTimeout();
      }
    }

    async function pollTick(): Promise<void> {
      if (settled || pollBusy || finishing) return;
      if (timedOut) {
        finishTimeout();
        return;
      }
      if (params.cookieSuccessKeys.length === 0 && params.provider !== "pan123" && params.provider !== "aliyun") return; // 123 / 阿里云盘同时监听 localStorage token
      pollBusy = true;
      try {
        let col = await collectCookies(ses, params.cookieDomains, params.cookieSuccessKeys);
        col = await attachLocalStorageToken(win, params.provider, col);
        if (sniffedAuthToken) { col.token = sniffedAuthToken; col.hasSuccess = true; }
        if (sniffedAppToken) { col.token = sniffedAppToken; col.hasSuccess = true; col.successSig = JSON.stringify({ ap: sniffedAppToken.slice(-16), s: col.successSig }); }
        if (settled || finishing) return;
        if (!hasEnoughLoginCookies(params, col)) {
          if (prevSig !== null) {
            prevSig = null;
            stableCount = 0;
            if (status.tone === "ok") pushStatus("login.listening", "info");
          }
          return;
        }
        if (col.successSig === prevSig) {
          stableCount += 1;
        } else {
          prevSig = col.successSig;
          stableCount = 1;
          pushStatus("login.detectedConfirming", "ok");
        }
        // 连续两次轮询（间隔 1.8 秒）保持不变 → 自动提交；失败过的签名不再自动重复提交，等用户重登或手动点击
        if (stableCount >= 2 && col.successSig !== failedSig) {
          await submit(col);
        }
      } catch {
        /* Cookie 读取偶发失败忽略，下一轮重试 */
      } finally {
        pollBusy = false;
        if (timedOut && !settled && !finishing) finishTimeout();
      }
    }

    async function handleManualFinish(): Promise<void> {
      if (settled || finishing || manualReading) return;
      manualReading = true;
      failedSig = null;
      try {
        pushStatus("login.readingCreds", "info");
        let col: CollectedCookies;
        try {
          col = await collectCookies(ses, params.cookieDomains, params.cookieSuccessKeys);
          col = await attachLocalStorageToken(win, params.provider, col);
          if (sniffedAuthToken) col.token = sniffedAuthToken; // 优先使用官方前端真实发出的 Authorization 头 token
          if (sniffedAppToken) { col.token = sniffedAppToken; col.hasSuccess = true; } // 蓝奏优享官方请求里的 appToken
        } catch {
          pushStatus("login.readCookieFailed", "warn");
          return;
        }
        if (settled) return;
        if (!hasEnoughLoginCookies(params, col)) {
          pushStatus("login.notLoggedIn", "warn");
          return;
        }
        await submit(col);
      } finally {
        manualReading = false;
        if (!settled) broadcastStatus();
      }
    }

    function onManualFinish(event: IpcMainEvent): void {
      if (settled) return;
      const senderId = event.sender.id;
      let fromThisSession = false;
      for (const w of tracked) {
        if (!w.isDestroyed() && !w.webContents.isDestroyed() && w.webContents.id === senderId) {
          fromThisSession = true;
          break;
        }
      }
      if (!fromThisSession) return; // 只响应当前登录窗口（含其 OAuth 弹窗）发来的事件
      void handleManualFinish();
    }

    function attachWindow(win: BrowserWindow, isMain: boolean): void {
      tracked.add(win);
      const wc = win.webContents;
      if (isMain) {
        // 保留自定义标题，不让页面 document.title 覆盖
        win.on("page-title-updated", (event) => event.preventDefault());
      }
      wc.setUserAgent(USER_AGENT);
      wc.on("dom-ready", () => reinject(win));
      wc.on("did-navigate", () => reinject(win));
      wc.on("did-navigate-in-page", () => reinject(win));
      wc.on("did-fail-load", (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
        if (!isMainFrame || errorCode === -3) return; // -3 = ERR_ABORTED（重定向/主动取消）
        status = { key: "login.pageLoadFailed", params: { error: shorten(errorDescription || String(errorCode), 40) }, tone: "warn" };
        broadcastStatus();
        try {
          if (!win.isDestroyed() && !win.isVisible()) win.show();
        } catch {
          /* ignore */
        }
      });
      // 登录页常通过 window.open 唤起 passport / OAuth 弹窗：共享同一隔离 session 与悬浮条 preload
      wc.setWindowOpenHandler(({ url }) => {
        if (!isHttpUrl(url)) return { action: "deny" };
        const popupOptions: BrowserWindowConstructorOptions = {
          width: 640,
          height: 760,
          show: true,
          ...(resolveLoginIconPath() ? { icon: resolveLoginIconPath() } : {}),
          autoHideMenuBar: true,
          backgroundColor: "#ffffff",
          title: params.shortName,
          ...(win.isDestroyed() ? {} : { parent: win }),
            webPreferences: {
              session: ses,
              preload: preloadPath,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: false,
              spellcheck: false,
              additionalArguments: [`--plume-locale=${getDesktopLocale()}`],
            },
        };
        return { action: "allow", overrideBrowserWindowOptions: popupOptions };
      });
      wc.on("did-create-window", (child) => attachWindow(child, false));
      if (isMain) {
        win.once("ready-to-show", () => {
          try {
            if (!win.isDestroyed()) win.show();
          } catch {
            /* ignore */
          }
        });
        win.on("closed", () => {
          tracked.delete(win);
          if (!settled) finish({ ok: false, message: dt("login.cancelled") });
        });
      } else {
        win.on("closed", () => tracked.delete(win));
      }
    }

    // ── 创建主登录子窗口 ──
    let win: BrowserWindow;
    try {
      const pos = computeChildPosition(params.parent, width, height);
      const options: BrowserWindowConstructorOptions = {
        width,
        height,
        minWidth: 760,
        minHeight: 560,
        show: false,
        title: computeTitle(),
        ...(resolveLoginIconPath() ? { icon: resolveLoginIconPath() } : {}),
        autoHideMenuBar: true,
        backgroundColor: "#ffffff",
        ...(pos ? { x: pos.x, y: pos.y } : {}),
        ...(params.parent && !params.parent.isDestroyed() ? { parent: params.parent } : {}),
        webPreferences: {
          session: ses,
          preload: preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
          spellcheck: false,
          additionalArguments: [`--plume-locale=${getDesktopLocale()}`],
        },
      };
      win = new BrowserWindow(options);
    } catch (e: any) {
      ses.clearStorageData().catch(() => undefined);
      activeLoginRefreshes.delete(refreshLocale);
      resolve({ ok: false, message: dt("login.createWindowFailed", { error: e?.message || String(e) }) });
      return;
    }

    mainWinRef = win;
    attachWindow(win, true);
    ipcMain.on("plume-login-manual-finish", onManualFinish);
    pollTimer = setInterval(() => {
      void pollTick();
    }, POLL_INTERVAL_MS);
    timeoutTimer = setTimeout(() => {
      timedOut = true;
      if (!finishing && !settled) finishTimeout();
    }, LOGIN_TIMEOUT_MS);

    // 首次加载不自动注入状态（preload 自带默认文案）；就绪后开始监听
    win.loadURL(params.loginUrl).catch((e: any) => {
      if (settled) return;
      const code = e?.code || e?.errno;
      if (code === -3 || String(e?.message || "").includes("ERR_ABORTED")) return;
      pushStatus("login.pageLoadFailed", "warn", { error: shorten(e?.message || String(e), 40) });
      try {
        if (!win.isDestroyed()) win.show();
      } catch {
        /* ignore */
      }
    });
  });
}

// ───────────────────────────── 对外入口 ─────────────────────────────

/** 打开内嵌官方登录窗口，扫码/登录后自动抓取 Cookie 并回调后端保存账号 */
export async function runBrowserLogin(input: BrowserLoginInput, parent?: BrowserWindow | null): Promise<BrowserLoginOutput> {
  if (input?.locale) setDesktopLocale(input.locale);
  const provider = typeof input?.provider === "string" ? input.provider.trim() : "";
  if (!provider) return { ok: false, message: dt("login.missingProvider") };
  const apiBase = (typeof input?.apiBase === "string" ? input.apiBase : "").replace(/\/+$/, "");
  if (!isHttpUrl(apiBase)) return { ok: false, message: dt("login.invalidApiBase") };

  const info = await resolveProviderInfo(apiBase, provider, input?.loginUrl);
  const displayName = localizedDesktopProviderName(provider, info.shortName);
  if (!isHttpUrl(info.loginUrl)) {
    return { ok: false, message: dt("login.noLoginUrl", { name: displayName }) };
  }

  const result = await runLoginSession({
    provider,
    shortName: displayName,
    loginUrl: info.loginUrl,
    cookieDomains: info.cookieDomains,
    cookieSuccessKeys: info.cookieSuccessKeys,
    mode: "save",
    label: input.label,
    apiBase,
    sessionToken: input.sessionToken,
    parent,
    locale: getDesktopLocale(),
  });

  if (result.ok) {
    return { ok: true, account: result.account, message: result.message || dt("login.loginSuccess"), cookiePreview: result.cookiePreview };
  }
  return { ok: false, message: result.message || dt("login.loginFailedRetry") };
}

/** 仅打开登录窗口抓取 Cookie 字符串（不建账号，供 OpenList 导入等自定义场景） */
export async function captureCookiesOnly(input: CaptureCookiesInput, parent?: BrowserWindow | null): Promise<CaptureCookiesOutput> {
  if (input?.locale) setDesktopLocale(input.locale);
  const url = typeof input?.url === "string" ? input.url.trim() : "";
  if (!isHttpUrl(url)) return { ok: false, message: dt("login.onlyHttpUrl") };
  let shortName = dt("login.customSite");
  try {
    shortName = new URL(url).hostname;
  } catch {
    /* ignore */
  }
  const result = await runLoginSession({
    provider: "capture",
    shortName,
    loginUrl: url,
    cookieDomains: normalizeList(input?.cookieDomains),
    cookieSuccessKeys: normalizeList(input?.cookieSuccessKeys),
    mode: "capture",
    parent,
    locale: getDesktopLocale(),
  });
  if (result.ok && typeof result.cookie === "string") return { ok: true, cookie: result.cookie };
  return { ok: false, message: result.message || dt("login.noCookieCaptured") };
}
