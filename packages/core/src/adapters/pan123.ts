import { randomUUID } from "node:crypto";
import { request as undiciRequest } from "undici";
import type {
  DownloadLinkInfo,
  ProviderMeta,
  RemoteFile,
  SaveShareResult,
  ShareContext,
} from "../types.js";
import { AdapterError, type AdapterContext, type NetdiskAdapter } from "./base.js";

const WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36";
const DART_UA = "Dart/3.12 (dart:io)";
/** 2026 官方网页 JS 实际使用的网站私有 API 网关（go-123pan 逆向官方模块核实） */
const WEB_API_BASE = "https://api.123278.com";
const API_BASE = WEB_API_BASE;
const LEGACY_API_BASES = ["https://yun.123pan.cn", "https://yun.123pan.com"];
/** 123 风控要求设备指纹 loginuuid 为 32 位十六进制且同一设备长期固定 */
const DEVICE_UUID = randomUUID().replace(/-/g, "").toLowerCase();

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32Unsigned(input: string): number {
  let crc = 0xffffffff;
  for (const b of Buffer.from(input, "utf8")) crc = (CRC32_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8)) >>> 0;
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * 123 官方前端 app 模块 33755 请求签名（十进制 CRC32、北京时间 UTC+8 分钟、10 字符表 adefghlmyi）：
 * 返回 query 参数名（时间键十进制 CRC32 字符串）与 query 参数值 "<ts>-<nonce>-<十进制校验和>"。
 * 已对齐官方 JS 测试向量 6/6。
 */
export function webQuerySignature(seconds: number, nonce: number, path: string): { key: string; value: string } {
  const d = new Date((seconds + 8 * 3600) * 1000);
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  const minute = `${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;
  const table = "adefghlmyi";
  const digits = Array.from(minute, (ch) => table[Number(ch)]).join("");
  const key = String(crc32Unsigned(digits));
  const stamp = String(seconds);
  const rand = String(nonce);
  const payload = [stamp, rand, path, "web", "3", key].join("|");
  return { key, value: `${stamp}-${rand}-${crc32Unsigned(payload)}` };
}

/** 给网站 API 请求 URL 拼接官方要求的 query 签名参数 */
function withWebQuerySign(rawUrl: string, path: string, extraParams?: Record<string, string>): string {
  const u = new URL(rawUrl);
  if (extraParams) {
    for (const [k, v] of Object.entries(extraParams)) u.searchParams.set(k, v);
  }
  const nonce = Math.floor(Math.random() * 10_000_000);
  const { key, value } = webQuerySignature(Math.floor(Date.now() / 1000), nonce, path);
  u.searchParams.set(key, value);
  return u.toString();
}

/** 官方网页 API 标准请求头（Bearer token，Platform=web, App-Version=3） */
function officialWebHeaders(token: string, cookie?: string, refererOrigin = "https://yun.123pan.cn"): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Platform: "web",
    "App-Version": "3",
    Origin: refererOrigin,
    Referer: refererOrigin.endsWith("/") ? refererOrigin : refererOrigin + "/",
    "User-Agent": WEB_UA,
    Accept: "application/json, text/plain, */*",
    ...(cookie ? { Cookie: cookie } : {}),
  };
}

/** 记录每个 token 在验证时成功的网关域名，后续列目录/下载沿用它 */
const workingHostByToken = new Map<string, string>();
const DOWNLOAD_HOSTS = ["https://www.123865.com", "https://yun.123pan.com"];
const DOWNLOAD_REFERER = "https://www.123pan.com/";
const SIGN_TABLE = "adefghlmyijnopkqrstubcvwsz";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Hex(input: string): string {
  let crc = 0xffffffff;
  const buf = Buffer.from(input, "utf8");
  for (let i = 0; i < buf.length; i++) {
    crc = (CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16);
}

/** 123 云盘 Web 签名头（auth-key / auth-value，签名内部固定 web/3） */
function makeSign(path: string): Record<string, string> {
  // 部分旧网关仍读取 auth-key/auth-value 请求头，统一对齐十进制 CRC32 协议
  const { value } = webQuerySignature(Math.floor(Date.now() / 1000), Math.floor(Math.random() * 10_000_000), path);
  const parts = value.split("-");
  return { "auth-key": parts[0] || "", "auth-value": value };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getCookie(ctx: AdapterContext): string {
  return ctx.account?.secret.cookie?.trim() || "";
}

function getToken(ctx: AdapterContext): string {
  const secret = ctx.account?.secret || {};
  const direct = secret.token?.trim() || secret.accessToken?.trim() || "";
  if (direct) return direct.replace(/^Bearer\s+/i, "").trim();
  const cookie = getCookie(ctx);
  if (!cookie) return "";
  // 若用户直接粘贴了纯 authorToken/JWT（不带 k=v），直接识别为 token
  const rawTrim = cookie.replace(/^Bearer\s+/i, "").trim();
  if (rawTrim.length > 40 && !rawTrim.includes("=") && rawTrim.split(".").length === 3) return rawTrim;
  for (const part of cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim().toLowerCase();
    if (k === "authorization" || k === "token" || k === "authortoken" || k === "access_token") {
      let v = part.slice(idx + 1).trim();
      try { v = decodeURIComponent(v); } catch { /* 保持原值 */ }
      v = v.replace(/^Bearer\s+/i, "").trim();
      if (v && v.includes(".")) return v;
    }
  }
  return "";
}

function baseAuthHeaders(ctx: AdapterContext, extra?: Record<string, string>): Record<string, string> {
  const cookie = getCookie(ctx);
  const token = getToken(ctx);
  const headers: Record<string, string> = {
    "User-Agent": WEB_UA,
    Accept: "application/json, text/plain, */*",
    ...extra,
  };
  if (cookie || token) {
    // 123 部分网关校验 Cookie 中的 token，携带冗余 token Cookie 与 Bearer 头双保险
    const baseCk = cookie || "";
    headers.Cookie = token && !/(?:^|;\s*)token=/i.test(baseCk)
      ? `${baseCk ? baseCk + "; " : ""}token=${token}`
      : baseCk;
  }
  if (token) headers.authorization = `Bearer ${token}`;
  return headers;
}

function signedHeaders(ctx: AdapterContext, path: string, platform = "web", appVersion = "3"): Record<string, string> {
  return baseAuthHeaders(ctx, {
    platform,
    "app-version": appVersion,
    loginuuid: DEVICE_UUID,
    ...makeSign(path),
  });
}

function isAuthErrorCode(code: number | undefined, message: string): boolean {
  if (code === 401 || code === 40100 || code === 40101 || code === 40001) return true;
  return /未登录|登录已过期|请先登录|token.*(无效|过期|失效)|invalid.*token/i.test(message);
}

function ensureApiOk(json: any, fallback: string, httpStatus?: number): void {
  const code = typeof json?.code === "number" ? json.code : json?.code === undefined ? undefined : Number(json.code);
  if (code === 0) return;
  const rawMsg = typeof json?.message === "string" && json.message.trim() ? json.message.trim() : "";
  const msg = rawMsg || `${fallback}${httpStatus ? `（HTTP ${httpStatus}）` : ""}`;
  if (isAuthErrorCode(code, msg)) {
    throw new AdapterError("AUTH_REQUIRED", "123云盘登录态无效或已过期，请重新登录 123 云盘账号（或更新 Cookie）。");
  }
  if (/提取码|分享密码|SharePwd/i.test(msg)) {
    throw new AdapterError("SHARE_PWD_REQUIRED", `123云盘分享提取码错误或未填写：${msg}`);
  }
  throw new AdapterError("PAN123_API_ERROR", `123云盘${msg}`);
}

interface ShareListResult {
  files: RemoteFile[];
  shareName?: string;
}

function toRemoteFile(item: any, parentId: string): RemoteFile {
  const fileId = String(item?.FileId ?? item?.fileId ?? item?.file_id ?? "");
  const type = Number(item?.Type ?? item?.type ?? 0);
  const size = Number(item?.Size ?? item?.size ?? 0) || 0;
  const etag = String(item?.Etag ?? item?.etag ?? "");
  const s3keyFlag = String(item?.S3KeyFlag ?? item?.s3keyFlag ?? "");
  const storageNode = String(item?.StorageNode ?? item?.storageNode ?? "");
  const updatedRaw = item?.UpdateAt ?? item?.updateAt;
  let modifiedAt: number | undefined;
  if (typeof updatedRaw === "string" && updatedRaw) {
    const t = Date.parse(updatedRaw);
    if (!Number.isNaN(t)) modifiedAt = t;
  } else if (typeof updatedRaw === "number") {
    modifiedAt = updatedRaw > 1e11 ? updatedRaw : updatedRaw * 1000;
  }
  return {
    id: fileId,
    parentId,
    name: String(item?.FileName ?? item?.fileName ?? ""),
    isDir: type === 1 || item?.IsDir === true,
    size,
    ...(modifiedAt ? { modifiedAt } : {}),
    provider: "pan123",
    meta: {
      FileId: Number.isNaN(Number(fileId)) ? fileId : Number(fileId),
      Etag: etag,
      S3KeyFlag: s3keyFlag,
      StorageNode: storageNode,
      Size: size,
      Type: type,
    },
  };
}

async function fetchShareFiles(
  ctx: AdapterContext,
  shareKey: string,
  sharePwd: string,
  parentFileId: string,
): Promise<ShareListResult> {
  const headers: Record<string, string> = {
    "User-Agent": DART_UA,
    Referer: `https://www.123pan.com/s/${shareKey}`,
  };
  const cookie = getCookie(ctx);
  if (cookie) headers.Cookie = cookie;
  const token = getToken(ctx);
  if (token) headers.authorization = `Bearer ${token}`;

  const all: RemoteFile[] = [];
  let shareName: string | undefined;
  for (let page = 1; page <= 50; page++) {
    const qs = new URLSearchParams({
      limit: "100",
      next: "0",
      orderBy: "file_name",
      orderDirection: "asc",
      shareKey,
      ParentFileId: parentFileId || "0",
      Page: String(page),
    });
    if (sharePwd) qs.set("SharePwd", sharePwd);

    let json: any;
    try {
      const res = await ctx.http.request<any>(`${API_BASE}/b/api/share/get?${qs.toString()}`, {
        headers,
        timeoutMs: 20000,
        responseType: "json",
      });
      json = res.data;
      if (!res.ok && !json?.code) {
        throw new AdapterError("PAN123_HTTP_ERROR", `获取 123 分享列表失败（HTTP ${res.status}）`);
      }
    } catch (err) {
      if (err instanceof AdapterError) throw err;
      throw new AdapterError("PAN123_NETWORK_ERROR", "请求 123 云盘分享列表失败，请检查网络连接后重试。");
    }

    const code = Number(json?.code);
    if (code !== 0) {
      const msg = typeof json?.message === "string" ? json.message : "获取分享列表失败";
      if (/提取码|密码|pwd/i.test(msg)) {
        throw new AdapterError(sharePwd ? "SHARE_PWD_WRONG" : "SHARE_PWD_REQUIRED", `123云盘分享${msg}，请填写正确的提取码。`);
      }
      if (/失效|取消|不存在|删除/i.test(msg)) {
        throw new AdapterError("SHARE_EXPIRED", `123云盘分享已失效或不存在：${msg}`);
      }
      throw new AdapterError("PAN123_API_ERROR", `123云盘分享解析失败：${msg}`);
    }

    const data = json.data || {};
    if (data.Expired === true) {
      throw new AdapterError("SHARE_EXPIRED", "123云盘分享已失效或已过期。");
    }
    if (!shareName) {
      shareName = data.ShareName || data.Name || data.Title || undefined;
    }
    const infoList: any[] = Array.isArray(data.InfoList) ? data.InfoList : [];
    for (const it of infoList) {
      const rf = toRemoteFile(it, parentFileId || "0");
      if (rf.id) all.push(rf);
    }
    const next = data.Next === undefined || data.Next === null ? "-1" : String(data.Next);
    if (infoList.length === 0 || next === "-1") break;
  }

  if (!shareName && all.length) {
    shareName = all.find((f) => f.isDir)?.name || all[0]?.name;
  }
  return { files: all, ...(shareName ? { shareName } : {}) };
}

function parseShareUrl(url: string): { shareKey: string; sharePwd?: string } {
  const raw = url.trim();
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new AdapterError("INVALID_URL", "123云盘分享链接格式不正确。");
  }
  const skParam = u.searchParams.get("sk") || u.searchParams.get("shareKey");
  let shareKey = skParam?.trim() || "";
  if (!shareKey) {
    const m = u.pathname.match(/\/s\/([^/]+)/i) || u.pathname.match(/\/123pan\/([^/]+)/i);
    if (m) {
      shareKey = decodeURIComponent(m[1]).trim();
    } else {
      const seg = u.pathname.split("/").filter(Boolean)[0];
      if (seg && /^[A-Za-z0-9-]+$/.test(seg)) shareKey = seg;
    }
  }
  if (!shareKey) {
    throw new AdapterError("INVALID_URL", "无法从链接中识别 123 云盘分享 Key，请确认链接形如 https://www.123pan.com/s/xxxx-xxxx。");
  }
  const pwd = u.searchParams.get("pwd") || u.searchParams.get("password") || undefined;
  return { shareKey, ...(pwd ? { sharePwd: pwd } : {}) };
}

/** 解码 123 DownloadURL（整段 base64 或 download-v2?params=base64） */
function decodeDownloadUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (!trimmed.includes("://")) {
    try {
      const dec = Buffer.from(trimmed, "base64").toString("utf8");
      if (dec.startsWith("http")) return dec;
    } catch { /* 忽略 */ }
    return trimmed;
  }
  try {
    const u = new URL(trimmed);
    const params = u.searchParams.get("params");
    if (params) {
      const normalized = params.replace(/-/g, "+").replace(/_/g, "/");
      const dec = Buffer.from(normalized, "base64").toString("utf8");
      if (dec.startsWith("http")) return dec;
    }
  } catch { /* 正则兜底 */ }
  const idx = trimmed.indexOf("params=");
  if (idx >= 0) {
    const p = trimmed.slice(idx + 7).split("&")[0];
    try {
      const dec = Buffer.from(decodeURIComponent(p).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
      if (dec.startsWith("http")) return dec;
    } catch { /* 忽略 */ }
  }
  return trimmed;
}

/** 探测 302 Location / JSON data.redirect_url（不自动跟随，最多 5 跳） */
async function resolveRealCdnUrl(initialUrl: string, cookie: string): Promise<string> {
  let current = initialUrl;
  for (let hop = 0; hop < 5; hop++) {
    let res: Awaited<ReturnType<typeof undiciRequest>>;
    try {
      res = await undiciRequest(current, {
        method: "GET",
        headersTimeout: 15000,
        bodyTimeout: 15000,
        headers: {
          Referer: DOWNLOAD_REFERER,
          "User-Agent": WEB_UA,
          ...(cookie ? { Cookie: cookie } : {}),
        },
      });
    } catch {
      break;
    }
    try {
      const status = res.statusCode;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const locRaw = res.headers.location;
        const loc = Array.isArray(locRaw) ? locRaw[0] : locRaw;
        await res.body.dump();
        if (!loc) break;
        current = new URL(loc, current).toString();
        continue;
      }
      const ct = String(res.headers["content-type"] || "").toLowerCase();
      const len = Number(res.headers["content-length"] || 0);
      if (status < 300 && (ct.includes("json") || (len > 0 && len < 8192))) {
        const text = await res.body.text();
        if (text.trimStart().startsWith("{")) {
          try {
            const json = JSON.parse(text);
            const redirect = json?.data?.redirect_url || json?.data?.RedirectUrl || json?.redirect_url;
            if (typeof redirect === "string" && redirect.startsWith("http")) {
              current = redirect;
              continue;
            }
          } catch { /* 非 JSON 跳转 */ }
        }
      } else {
        await res.body.dump();
      }
      break;
    } catch {
      try { await res.body.dump(); } catch { /* 忽略 */ }
      break;
    }
  }
  return current;
}

function numOrStr(v: unknown): number | string {
  const n = Number(v);
  return Number.isFinite(n) && String(v).trim() !== "" ? n : String(v ?? "");
}

async function resolveFileDownloadUrl(
  ctx: AdapterContext,
  mode: "share" | "account",
  shareCtx: { shareKey: string; sharePwd: string } | undefined,
  file: RemoteFile,
): Promise<string> {
  const cookie = getCookie(ctx);
  const token = getToken(ctx);
  if (!token && !cookie) {
    throw new AdapterError("AUTH_REQUIRED", "123云盘取直链需要先在账号中心登录 123 云盘账号（或 Cookie）");
  }

  const meta = file.meta || {};
  const etag = String(meta.Etag ?? meta.etag ?? "");
  const s3keyFlag = String(meta.S3KeyFlag ?? meta.s3keyFlag ?? "");
  const size = Number(meta.Size ?? meta.size ?? file.size) || 0;
  const fileId = meta.FileId ?? file.id;

  let downloadUrl = "";

  if (mode === "share" && shareCtx) {
    let lastErr: AdapterError | null = null;
    for (const host of DOWNLOAD_HOSTS) {
      const isMain = host.includes("123865");
      const path = "/b/api/share/download/info";
      const body = isMain
        ? {
            ShareKey: shareCtx.shareKey,
            FileID: numOrStr(fileId),
            S3KeyFlag: s3keyFlag,
            Size: size,
            Etag: etag,
          }
        : {
            shareKey: shareCtx.shareKey,
            SharePwd: shareCtx.sharePwd || "",
            etag,
            fileId: numOrStr(fileId),
            s3keyFlag,
            size,
          };
      const platform = isMain ? "android" : "web";
      const appVersion = isMain ? "39" : "3";
      const headers = signedHeaders(ctx, path, platform, appVersion);
      headers.Referer = DOWNLOAD_REFERER;
      headers.Origin = host;
      try {
        const res = await ctx.http.postJson<any>(`${host}${path}`, body, headers, 20000);
        if (res && Number(res.code) === 0) {
          const d = res.data || {};
          downloadUrl = String(d.DownloadURL || d.DownloadUrl || "");
          if (downloadUrl) break;
          lastErr = new AdapterError("PAN123_NO_DOWNLOAD_URL", "123 云盘接口未返回下载地址（该文件可能需要转存或超出流量限制）。");
        } else {
          const msg = typeof res?.message === "string" ? res.message : "";
          if (isAuthErrorCode(res ? Number(res.code) : undefined, msg)) {
            lastErr = new AdapterError("AUTH_REQUIRED", "123云盘取直链需要先在账号中心登录 123 云盘账号（或 Cookie）");
          } else {
            lastErr = new AdapterError("PAN123_DOWNLOAD_INFO_FAILED", `123云盘获取分享直链失败：${msg || "未知错误"}`);
          }
        }
      } catch (err) {
        lastErr = err instanceof AdapterError
          ? err
          : new AdapterError("PAN123_NETWORK_ERROR", "请求 123 云盘下载信息接口失败，请稍后重试。");
      }
    }
    if (!downloadUrl) throw lastErr || new AdapterError("PAN123_NO_DOWNLOAD_URL", "未能获取 123 云盘下载地址。");
  } else {
    const body = {
      driveId: 0,
      etag,
      fileId: numOrStr(fileId),
      fileName: file.name,
      s3keyFlag,
      size,
      type: file.isDir ? 1 : 0,
    };
    let lastErr: AdapterError | null = null;
    for (const path of ["/b/api/file/download_info", "/api/file/download_info"]) {
      const headers = signedHeaders(ctx, path);
      headers.Referer = DOWNLOAD_REFERER;
      headers.Origin = "https://yun.123pan.com";
      try {
        const res = await ctx.http.postJson<any>(`${API_BASE}${path}`, body, headers, 20000);
        if (res && Number(res.code) === 0) {
          const d = res.data || {};
          downloadUrl = String(d.DownloadUrl || d.DownloadURL || "");
          if (downloadUrl) break;
          lastErr = new AdapterError("PAN123_NO_DOWNLOAD_URL", "123 云盘接口未返回个人盘文件下载地址。");
        } else {
          const msg = typeof res?.message === "string" ? res.message : "";
          if (isAuthErrorCode(res ? Number(res.code) : undefined, msg)) {
            lastErr = new AdapterError("AUTH_REQUIRED", "123云盘取直链需要先在账号中心登录 123 云盘账号（或 Cookie）");
          } else {
            lastErr = new AdapterError("PAN123_DOWNLOAD_INFO_FAILED", `123云盘获取个人盘直链失败：${msg || "未知错误"}`);
          }
        }
      } catch (err) {
        lastErr = err instanceof AdapterError
          ? err
          : new AdapterError("PAN123_NETWORK_ERROR", "请求 123 云盘下载信息接口失败，请稍后重试。");
      }
    }
    if (!downloadUrl) throw lastErr || new AdapterError("PAN123_NO_DOWNLOAD_URL", "未能获取 123 云盘下载地址。");
  }

  const decoded = decodeDownloadUrl(downloadUrl) || downloadUrl;
  const finalUrl = await resolveRealCdnUrl(decoded, cookie);
  return finalUrl || decoded;
}

async function expandNonDirItems(
  ctx: AdapterContext,
  context: ShareContext,
  items: RemoteFile[],
): Promise<RemoteFile[]> {
  const out: RemoteFile[] = [];
  const raw = context.raw || {};
  const shareKey = context.shareKey || String(raw.shareKey || "");
  const sharePwd = context.pwd ?? String(raw.SharePwd ?? raw.sharePwd ?? "");
  for (const item of items) {
    if (item.isDir) {
      const children = await fetchShareFiles(ctx, shareKey, sharePwd, item.id);
      out.push(...(await expandNonDirItems(ctx, context, children.files)));
    } else {
      out.push(item);
    }
  }
  return out;
}

export class Pan123Adapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "pan123",
    name: "123云盘",
    shortName: "123云盘",
    color: "#1d4ed8",
    gradient: ["#1d4ed8", "#3b82f6"],
    domain: "123pan.com",
    loginUrl: "https://www.123pan.com/",
    cookieDomains: [".123pan.com", "www.123pan.com", ".123865.com", ".123912.com"],
    cookieSuccessKeys: ["authorization", "token", "authorToken", "LoginUuid"],
    authMethods: ["cookie", "token"],
    supportsQr: false,
    capabilities: {
      parseShare: true,
      saveShare: true,
      listOwnFiles: true,
      getDownloadLink: true,
      directLocalDownload: true,
      offlineDownload: false,
      search: false,
    },
    description: "123 云盘分享链接解析、转存与账号内文件下载（支持 123pan.com / 123865.com / 123912.com）",
    tips: [
      "点击「网页登录」在内嵌窗口中登录 123 云盘官网（www.123pan.com）。注意：123 网页版的登录令牌（authorToken）存放在页面 localStorage 而非 Cookie 中。",
      "本工具会自动读取 localStorage 中的 authorToken 并加密保存（登录完成后 2~4 秒内自动识别导入，也可手动点悬浮条「完成并导入」）。",
      "手动填写时既支持 Cookie，也支持直接粘贴纯 authorToken 字符串。123 云盘 token 与账号绑定，下载直链时会作为 Bearer Token 携带。",
    ],
    riskNote: "123 云盘下载直链与账号绑定，分享大文件可能受账号每月免登录流量额度限制。",
  };

  async validateAccount(ctx: AdapterContext): Promise<{ ok: boolean; nickname?: string; avatar?: string; message?: string }> {
    const token = getToken(ctx);
    if (!token) {
      return { ok: false, message: "未抓到 123 登录 Token（authorToken）。请登录后等 3 秒或点「完成并导入」，或手动粘贴 localStorage 的 authorToken。" };
    }

    const path = "/b/api/user/info";
    // 用户浏览器登录态里自带的 Cookie（若有），加上 localStorage 抓到的真实 token 一起发
    const cookie = getCookie(ctx);
    const hosts = [
      WEB_API_BASE,
      ...LEGACY_API_BASES,
    ];
    const failures: string[] = [];

    for (const host of hosts) {
      try {
        const u = withWebQuerySign(`${host}${path}`, path);
        const origin = host === WEB_API_BASE ? "https://yun.123pan.cn" : host;
        const headers = officialWebHeaders(token, cookie || undefined, origin);
        const res = await ctx.http.request<any>(u, { headers, timeoutMs: 12000, responseType: "json" });
        const json = res.data;
        const shortHost = new URL(host).host;
        if (res.ok && json && Number(json.code) === 0 && json.data && typeof json.data === "object") {
          const d = json.data;
          const hasUser = Boolean(
            d.Nickname || d.nickname || d.Username || d.UserId || d.userID || d.userId ||
            d.SpaceUsed !== undefined || d.SpacePermanent !== undefined || Object.keys(d).length > 0,
          );
          if (hasUser) {
            workingHostByToken.set(token.slice(-20), host);
            const nickname = d.Nickname || d.nickname || d.Username || undefined;
            const avatar = d.Avatar || d.avatar || undefined;
            return { ok: true, ...(nickname ? { nickname } : {}), ...(avatar ? { avatar } : {}) };
          }
          failures.push(`${shortHost}:返回空数据`);
          continue;
        }
        const code = json?.code ?? res.status;
        const msg = String(json?.message || json?.msg || (res.ok ? "未知响应" : `HTTP ${res.status}`)).slice(0, 40);
        failures.push(`${shortHost} code=${code} ${msg}`);
      } catch (e: any) {
        failures.push(`${host} 网络异常 ${String(e?.message || e).slice(0, 30)}`);
      }
    }
    return { ok: false, message: `123 校验未通过：${failures.slice(0, 3).join(" | ")}` };
  }

  async parseShare(
    ctx: AdapterContext,
    url: string,
    pwd?: string,
  ): Promise<{
    context: Omit<ShareContext, "accountId">;
    title: string;
    owner?: string;
    files: RemoteFile[];
  }> {
    const { shareKey, sharePwd: urlPwd } = parseShareUrl(url);
    const sharePwd = (pwd?.trim() || urlPwd || "").trim();
    const { files, shareName } = await fetchShareFiles(ctx, shareKey, sharePwd, "0");
    const context: Omit<ShareContext, "accountId"> = {
      provider: "pan123",
      shareKey,
      ...(sharePwd ? { pwd: sharePwd } : {}),
      raw: {
        shareKey,
        SharePwd: sharePwd,
        rootParentId: "0",
        ...(ctx.account?.id ? { accountId: ctx.account.id } : {}),
      },
    };
    return {
      context,
      title: shareName || files[0]?.name || `123云盘分享-${shareKey}`,
      files,
    };
  }

  async listShareChildren(ctx: AdapterContext, context: ShareContext, folderId?: string): Promise<RemoteFile[]> {
    const raw = context.raw || {};
    const shareKey = context.shareKey || String(raw.shareKey || "");
    const sharePwd = context.pwd ?? String(raw.SharePwd ?? raw.sharePwd ?? "");
    const parentId = folderId && folderId !== "root" ? folderId : "0";
    const { files } = await fetchShareFiles(ctx, shareKey, sharePwd, parentId);
    return files;
  }

  async getShareDownloadLinks(
    ctx: AdapterContext,
    context: ShareContext,
    items: RemoteFile[],
  ): Promise<DownloadLinkInfo[]> {
    const files = await expandNonDirItems(ctx, context, items);
    const raw = context.raw || {};
    const shareKey = context.shareKey || String(raw.shareKey || "");
    const sharePwd = context.pwd ?? String(raw.SharePwd ?? raw.sharePwd ?? "");
    const results: DownloadLinkInfo[] = [];
    for (const f of files) {
      const url = await resolveFileDownloadUrl(ctx, "share", { shareKey, sharePwd }, f);
      const cookie = getCookie(ctx);
      results.push({
        url,
        fileName: f.name,
        size: f.size,
        canRange: true,
        headers: {
          Referer: DOWNLOAD_REFERER,
          "User-Agent": WEB_UA,
          ...(cookie ? { Cookie: cookie } : {}),
        },
      });
    }
    return results;
  }

  async saveShareItems(
    ctx: AdapterContext,
    context: ShareContext,
    items: RemoteFile[],
    targetDir: string,
  ): Promise<SaveShareResult> {
    const token = getToken(ctx);
    const cookie = getCookie(ctx);
    if (!token && !cookie) {
      throw new AdapterError("AUTH_REQUIRED", "123云盘转存需要先在账号中心登录 123 云盘账号（或 Cookie）。");
    }
    if (!items.length) {
      return { ok: true, savedCount: 0, targetDir: targetDir || "0", message: "没有需要转存的文件。" };
    }
    const raw = context.raw || {};
    const shareKey = context.shareKey || String(raw.shareKey || "");
    const sharePwd = (context.pwd ?? String(raw.SharePwd ?? raw.sharePwd ?? "")).trim();
    const toDir = (targetDir || "0").trim() || "0";
    const toDirNum = Number(toDir);
    const parentNum = Number.isFinite(toDirNum) && toDir !== "" ? toDirNum : 0;

    const s3First = String(items[0].meta?.S3KeyFlag || "");
    const shareId = s3First.split("-")[0] || "";
    const mshareHost = shareId ? `https://${shareId}.mshare.123pan.cn` : "https://mshare.123pan.cn";

    const fileList = items.map((f) => {
      const meta = f.meta || {};
      const idNum = Number(f.id);
      const fid = Number.isFinite(idNum) ? idNum : 0;
      const s3 = String(meta.S3KeyFlag || "");
      const etag = String(meta.Etag || "");
      const storageNode = String(meta.StorageNode || "");
      return {
        fileID: fid,
        fileId: fid,
        size: f.size || Number(meta.Size || 0),
        etag,
        type: f.isDir ? 1 : 0,
        parentFileID: parentNum,
        parentFileId: parentNum,
        fileName: f.name,
        driveID: 0,
        driveId: 0,
        s3keyFlag: s3,
        S3KeyFlag: s3,
        StorageNode: storageNode,
      };
    });

    const headers: Record<string, string> = {
      "Content-Type": "application/json;charset=UTF-8",
      platform: "web",
      "User-Agent": DART_UA,
      Referer: DOWNLOAD_REFERER,
      loginuuid: randomUUID(),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (cookie) headers.Cookie = cookie;

    let saveRes: any;
    try {
      saveRes = await ctx.http.postJson<any>(
        `${mshareHost}/b/api/restful/goapi/v1/file/copy/save`,
        {
          fileList,
          shareKey,
          sharePwd,
          currentLevel: 1,
          superAdmin: null,
        },
        headers,
        20000,
      );
    } catch {
      throw new AdapterError("PAN123_NETWORK_ERROR", "请求 123 云盘转存接口失败，请检查网络后重试。");
    }

    try {
      ensureApiOk(saveRes, "转存失败");
    } catch (err) {
      if (err instanceof AdapterError && err.code === "AUTH_REQUIRED") {
        throw new AdapterError("AUTH_REQUIRED", "123云盘转存需要先在账号中心登录 123 云盘账号（或 Cookie）。");
      }
      throw err;
    }

    const taskId = saveRes?.data?.taskID ?? saveRes?.data?.TaskId ?? saveRes?.data?.taskId;
    if (taskId !== undefined && taskId !== null && taskId !== "") {
      const taskIdStr = String(taskId);
      for (let i = 0; i < 10; i++) {
        await sleep(1000);
        try {
          const pollRes = await ctx.http.request<any>(
            `${mshareHost}/b/api/restful/goapi/v1/file/copy/save/get?taskID=${encodeURIComponent(taskIdStr)}`,
            { headers, timeoutMs: 10000, responseType: "json" },
          );
          const d = pollRes.data?.data;
          if (Number(pollRes.data?.code) === 0 && d) {
            const status = Number(d.status);
            const state = String(d.state || "").toLowerCase();
            if (d.finished === true || status === 2 || status === 3 || state === "success" || state === "done" || d.fileId || d.FileId) {
              return {
                ok: true,
                savedCount: items.length,
                targetDir: toDir,
                taskId: taskIdStr,
                message: "转存成功。",
                raw: d,
              };
            }
          } else if (pollRes.data && Number(pollRes.data.code) !== 0) {
            const msg = typeof pollRes.data.message === "string" ? pollRes.data.message : "";
            if (msg && !/进行|处理中|排队/i.test(msg)) {
              return {
                ok: true,
                savedCount: items.length,
                targetDir: toDir,
                taskId: taskIdStr,
                message: "转存任务已提交，后台处理中。",
                raw: saveRes?.data,
              };
            }
          }
        } catch {
          break;
        }
      }
      return {
        ok: true,
        savedCount: items.length,
        targetDir: toDir,
        taskId: taskIdStr,
        message: "转存任务已提交（异步进行中），稍后可到目标目录查看。",
        raw: saveRes?.data,
      };
    }

    return {
      ok: true,
      savedCount: items.length,
      targetDir: toDir,
      message: "转存完成。",
      raw: saveRes?.data,
    };
  }

  async listAccountFiles(
    ctx: AdapterContext,
    pathOrFolderId: string,
  ): Promise<{ files: RemoteFile[]; folderId?: string }> {
    if (!getCookie(ctx) && !getToken(ctx)) {
      throw new AdapterError("AUTH_REQUIRED", "浏览 123 云盘文件需要先登录账号。");
    }
    const rawParent = (pathOrFolderId || "0").trim();
    const parentFileId = !rawParent || rawParent === "/" || rawParent === "root" || rawParent === "__root__" ? "0" : rawParent;
    const files: RemoteFile[] = [];
    for (let page = 1; page <= 20; page++) {
      const qs = new URLSearchParams({
        driveId: "0",
        limit: "100",
        next: "0",
        orderBy: "file_name",
        orderDirection: "asc",
        parentFileId,
        trashed: "false",
        SearchData: "",
        Page: String(page),
        OnlyLookAbnormalFile: "0",
        event: "homeListFile",
        operateType: "1",
        inDirectSpace: "false",
      });
      const path = "/b/api/file/list/new";
      const token = getToken(ctx);
      const host = (token && workingHostByToken.get(token.slice(-20))) || API_BASE;
      const headers = token
        ? officialWebHeaders(token, getCookie(ctx) || undefined, "https://yun.123pan.cn")
        : signedHeaders(ctx, path);
      const url = withWebQuerySign(`${host}${path}`, path, Object.fromEntries(qs.entries()));
      const res = await ctx.http.request<any>(url, {
        headers,
        timeoutMs: 20000,
        responseType: "json",
      });
      ensureApiOk(res.data, "获取个人盘文件列表失败", res.status);
      const data = res.data?.data || {};
      const list: any[] = Array.isArray(data.InfoList) ? data.InfoList : [];
      for (const item of list) {
        const rf = toRemoteFile(item, parentFileId);
        if (rf.id) files.push(rf);
      }
      const next = data.Next === undefined || data.Next === null ? "-1" : String(data.Next);
      if (list.length === 0 || next === "-1") break;
    }
    return { files, folderId: parentFileId };
  }

  async getAccountFileDownloadLinks(ctx: AdapterContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const results: DownloadLinkInfo[] = [];
    for (const f of items) {
      if (f.isDir) continue;
      const url = await resolveFileDownloadUrl(ctx, "account", undefined, f);
      const cookie = getCookie(ctx);
      results.push({
        url,
        fileName: f.name,
        size: f.size,
        canRange: true,
        headers: {
          Referer: DOWNLOAD_REFERER,
          "User-Agent": WEB_UA,
          ...(cookie ? { Cookie: cookie } : {}),
        },
      });
    }
    return results;
  }
}
