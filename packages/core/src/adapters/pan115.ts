// 算法参考/移植自 YunX-Desktop (https://github.com/tidain/YunX-Desktop, AGPL-3.0) desktop/src/main/kotlin/com/yunx/app/data/network/Pan115Api.kt、Pan115Constants.kt、Pan115Crypto.kt 与 repository/Pan115ResolveRepository.kt、Pan115AccountRepository.kt
import { randomBytes, randomUUID } from "node:crypto";
import type { HttpClient } from "../http.js";
import type {
  DownloadLinkInfo,
  ProviderMeta,
  QrPollResult,
  QrSession,
  RemoteFile,
  SaveShareResult,
  ShareContext,
} from "../types.js";
import { AdapterError, requireCookie, type AdapterContext, type NetdiskAdapter } from "./base.js";

const API_BASE = "https://webapi.115.com";
const APP_DOWNLOAD_URL = "https://proapi.115.com/app/chrome/downurl";
const APP_VERSION_URL = "https://appversion.115.com/1/web/1.0/api/chrome";
const SHARE_HOST = "https://115cdn.com";
const REFERER = "https://115.com/";
const DOWNLOAD_REFERER = "https://115.com/";
const X_REQUESTED_WITH = "XMLHttpRequest";
const PAGE_LIMIT = 100;
const SHARE_PAGE_LIMIT = 100;
const TEMP_DIR_NAME = "PlumeDrive临时转存";
const TEMP_SUBDIR_PREFIX = "pd_";

const WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36";
const CLIENT_UA_FALLBACK = "Mozilla/5.0 115Browser/36.0.1";

let cachedClientUa = CLIENT_UA_FALLBACK;
let clientVersionPromise: Promise<string> | null = null;

async function refreshClientUa(http: HttpClient): Promise<string> {
  if (!clientVersionPromise) {
    clientVersionPromise = (async () => {
      try {
        const res = await http.request<any>(APP_VERSION_URL, {
          headers: { "User-Agent": WEB_UA, Referer: REFERER },
          timeoutMs: 10000,
          responseType: "json",
        });
        const v = String(res.data?.data?.win?.version_code ?? "").trim();
        if (/^\d+(\.\d+){0,4}$/.test(v) && v.length <= 16) {
          cachedClientUa = `Mozilla/5.0 115Browser/${v}`;
        }
      } catch {
        // 拉取失败时保留兜底版本号
      }
      return cachedClientUa;
    })();
  }
  return clientVersionPromise;
}

// ---------- 115 电脑端下载协议（RSA modPow + 对称 XOR） ----------

const KEY_TABLE = [
  0xf0, 0xe5, 0x69, 0xae, 0xbf, 0xdc, 0xbf, 0x8a,
  0x1a, 0x45, 0xe8, 0xbe, 0x7d, 0xa6, 0x73, 0xb8,
  0xde, 0x8f, 0xe7, 0xc4, 0x45, 0xda, 0x86, 0xc4,
  0x9b, 0x64, 0x8b, 0x14, 0x6a, 0xb4, 0xf1, 0xaa,
  0x38, 0x01, 0x35, 0x9e, 0x26, 0x69, 0x2c, 0x86,
  0x00, 0x6b, 0x4f, 0xa5, 0x36, 0x34, 0x62, 0xa6,
  0x2a, 0x96, 0x68, 0x18, 0xf2, 0x4a, 0xfd, 0xbd,
  0x6b, 0x97, 0x8f, 0x4d, 0x8f, 0x89, 0x13, 0xb7,
  0x6c, 0x8e, 0x93, 0xed, 0x0e, 0x0d, 0x48, 0x3e,
  0xd7, 0x2f, 0x88, 0xd8, 0xfe, 0xfe, 0x7e, 0x86,
  0x50, 0x95, 0x4f, 0xd1, 0xeb, 0x83, 0x26, 0x34,
  0xdb, 0x66, 0x7b, 0x9c, 0x7e, 0x9d, 0x7a, 0x81,
  0x32, 0xea, 0xb6, 0x33, 0xde, 0x3a, 0xa9, 0x59,
  0x34, 0x66, 0x3b, 0xaa, 0xba, 0x81, 0x60, 0x48,
  0xb9, 0xd5, 0x81, 0x9c, 0xf8, 0x6c, 0x84, 0x77,
  0xff, 0x54, 0x78, 0x26, 0x5f, 0xbe, 0xe8, 0x1e,
  0x36, 0x9f, 0x34, 0x80, 0x5c, 0x45, 0x2c, 0x9b,
  0x76, 0xd5, 0x1b, 0x8f, 0xcc, 0xc3, 0xb8, 0xf5,
];

const LONG_KEY = Buffer.from([
  0x78, 0x06, 0xad, 0x4c, 0x33, 0x86, 0x5d, 0x18, 0x4c, 0x01, 0x3f, 0x46,
]);

const RSA_MODULUS = BigInt(
  "0x8686980c0f5a24c4b9d43020cd2c22703ff3f450756529058b1cf88f09b86021" +
    "36477198a6e2683149659bd122c33592fdb5ad47944ad1ea4d36c6b172aad633" +
    "8c3bb6ac6227502d010993ac967d1aef00f0c8e038de2e4d3bc2ec368af2e9f1" +
    "0a6f1eda4f7262f136420c07c331b871bf139f74f3010e3c4fe57df3afb71683",
);
const RSA_EXPONENT = BigInt(0x10001);
const RSA_BLOCK = 128;
const RSA_ENCODE_BLOCK = 117;

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

function bigIntToFixedBytes(value: bigint, size = RSA_BLOCK): Buffer {
  let hex = value.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  let raw = Buffer.from(hex, "hex");
  if (raw.length > size) raw = raw.subarray(raw.length - size);
  if (raw.length === size) return raw;
  const out = Buffer.alloc(size);
  raw.copy(out, size - raw.length);
  return out;
}

function deriveKey(seed: Buffer, size: number): Buffer {
  const out = Buffer.alloc(size);
  for (let i = 0; i < size; i++) {
    const left = KEY_TABLE[size * i];
    const right = KEY_TABLE[size * (size - 1 - i)];
    out[i] = (((seed[i % seed.length] + left) & 0xff) ^ right) & 0xff;
  }
  return out;
}

function xorTransform(data: Buffer, key: Buffer): void {
  const offset = data.length % 4;
  for (let i = 0; i < offset; i++) data[i] ^= key[i % key.length];
  for (let i = offset; i < data.length; i++) data[i] ^= key[(i - offset) % key.length];
}

function symmetricEncode(data: Buffer, key: Buffer): void {
  xorTransform(data, deriveKey(key, 4));
  data.reverse();
  xorTransform(data, LONG_KEY);
}

function symmetricDecode(data: Buffer, key: Buffer, salt: Buffer): void {
  xorTransform(data, deriveKey(salt, 12));
  data.reverse();
  xorTransform(data, deriveKey(key, 4));
}

function rsaEncrypt(input: Buffer): Buffer {
  const blocks: Buffer[] = [];
  for (let offset = 0; offset < input.length; offset += RSA_ENCODE_BLOCK) {
    const size = Math.min(RSA_ENCODE_BLOCK, input.length - offset);
    const block = Buffer.alloc(RSA_BLOCK, 0xff);
    block[0] = 0;
    block[1] = 2;
    const separator = RSA_BLOCK - size - 1;
    block[separator] = 0;
    input.copy(block, separator + 1, offset, offset + size);
    const n = BigInt(`0x${block.toString("hex")}`);
    blocks.push(bigIntToFixedBytes(modPow(n, RSA_EXPONENT, RSA_MODULUS)));
  }
  return Buffer.concat(blocks);
}

function rsaDecrypt(input: Buffer): Buffer {
  const out: Buffer[] = [];
  for (let offset = 0; offset < input.length; offset += RSA_BLOCK) {
    const slice = input.subarray(offset, Math.min(offset + RSA_BLOCK, input.length));
    const block = Buffer.alloc(RSA_BLOCK);
    slice.copy(block);
    const plain = bigIntToFixedBytes(modPow(BigInt(`0x${block.toString("hex")}`), RSA_EXPONENT, RSA_MODULUS));
    const sep = plain.indexOf(0, 2);
    if (sep < 1 || sep >= plain.length) {
      throw new AdapterError("PAN115_CRYPTO_ERROR", "115 下载响应解密失败（缺少 RSA 分隔符）。");
    }
    out.push(plain.subarray(sep + 1));
  }
  return Buffer.concat(out);
}

export function encodePan115Payload(payload: string, key: Buffer): string {
  if (key.length !== 16) throw new AdapterError("PAN115_CRYPTO_ERROR", "115 下载协议要求 16 字节 key。");
  const body = Buffer.from(payload, "utf8");
  symmetricEncode(body, key);
  const plain = Buffer.concat([key, body]);
  return rsaEncrypt(plain).toString("base64");
}

export function decodePan115Payload(data: string, key: Buffer): string {
  if (key.length !== 16) throw new AdapterError("PAN115_CRYPTO_ERROR", "115 下载协议要求 16 字节 key。");
  const decrypted = rsaDecrypt(Buffer.from(data, "base64"));
  if (decrypted.length <= 16) {
    throw new AdapterError("PAN115_CRYPTO_ERROR", "115 下载响应长度异常，解密失败。");
  }
  const salt = decrypted.subarray(0, 16);
  const body = Buffer.from(decrypted.subarray(16));
  symmetricDecode(body, key, salt);
  return body.toString("utf8");
}

// ---------- 工具函数 ----------

function cookieValue(cookie: string, name: string): string | undefined {
  for (const part of cookie.split(";")) {
    const t = part.trim();
    if (t.startsWith(`${name}=`)) {
      const v = t.slice(name.length + 1);
      if (v) return v;
    }
  }
  return undefined;
}

function hasLoginCookie(cookie: string): boolean {
  return Boolean(cookieValue(cookie, "UID"));
}

function shareReferer(shareCode: string, receiveCode: string): string {
  return receiveCode
    ? `${SHARE_HOST}/s/${shareCode}?password=${encodeURIComponent(receiveCode)}&`
    : `${SHARE_HOST}/s/${shareCode}`;
}

function formBody(pairs: Record<string, string>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(pairs)) params.append(k, v);
  return params.toString();
}

function baseHeaders(cookie: string, referer: string, ua: string): Record<string, string> {
  const h: Record<string, string> = {
    "User-Agent": ua,
    Accept: "application/json, text/plain, */*",
    "X-Requested-With": X_REQUESTED_WITH,
    Referer: referer,
  };
  if (cookie.trim()) h.Cookie = cookie.trim();
  return h;
}

/** 从 Set-Cookie 中提取直链 CDN 下发的 900 秒 Cookie（优先带非根 path 属性的那条） */
function extractDownloadCookie(setCookie?: string): string {
  if (!setCookie) return "";
  const chunks = setCookie.split(/;\s*(?=[A-Za-z0-9_-]{16,64}=)/);
  let fallback = "";
  for (const chunk of chunks) {
    const pair = chunk.split(";")[0].trim();
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    if (/^(expires|path|domain)$/i.test(name)) continue;
    if (!fallback) fallback = pair;
    const m = /[;\s]path=([^;\s]+)/i.exec(chunk);
    if (m && m[1] !== "/") return pair;
  }
  return fallback;
}

/** 合并 CDN Cookie 与登录 Cookie（同名键去重，CDN 下发值优先） */
function mergeDownloadCookies(guestCookie: string, loginCookie: string): string {
  const map = new Map<string, string>();
  for (const src of [loginCookie, guestCookie]) {
    for (const part of (src || "").split(";")) {
      const t = part.trim();
      const eq = t.indexOf("=");
      if (eq <= 0) continue;
      const k = t.slice(0, eq).trim();
      const v = t.slice(eq + 1).trim();
      if (k && !/^(path|domain|expires|secure|httponly)$/i.test(k)) map.set(k, v);
    }
  }
  return Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
}

function parseTime(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const s = String(v).trim();
  if (/^\d{10}$/.test(s)) return Number(s) * 1000;
  if (/^\d{13}$/.test(s)) return Number(s);
  const t = Date.parse(s);
  return Number.isNaN(t) ? undefined : t;
}

interface ApiJson {
  state?: boolean | string | number;
  errno?: number | string;
  errNo?: number | string;
  error?: string;
  msg?: string;
  message?: string;
  [key: string]: any;
}

function checkState(json: ApiJson, fallback: string): void {
  if (json && (json.state === true || json.state === "true")) return;
  const errno = Number(json?.errno ?? json?.errNo ?? 0) || 0;
  const raw = String(json?.error || json?.msg || json?.message || "").trim();
  const map: Record<number, string> = {
    990001: "115 登录已过期，请重新登录 115 网盘。",
    4100012: "该分享需要访问码（提取码），请填写提取码后重试。",
    4100008: "分享访问码（提取码）错误，请检查后重试。",
    4100026: "分享链接不存在、已取消或已被删除。",
    4100016: "不允许转存或分享空文件夹。",
    990009: "上一次操作尚未完成，请稍后重试。",
    50028: "115 拒绝向网页端下发该大文件的直链（文件大小超出限制，errno=50028）。",
    50029: "115 判定客户端版本过低或分享直链受限（errno=50029）。",
  };
  let message = map[errno] || raw || fallback;
  if (!map[errno] && errno && !message.includes(String(errno))) {
    message = `${message}（errno=${errno}）`;
  }
  throw new AdapterError(
    errno === 990001 ? "AUTH_EXPIRED" : errno === 4100012 || errno === 4100008 ? "SHARE_PWD_ERROR" : "PAN115_API_ERROR",
    message,
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ShareFileItem {
  fid: string;
  fname: string;
  fsize: number;
  isdir: boolean;
  pdirFid: string;
  fidToken: string;
  modifyTime?: number;
}

interface SharePage {
  files: ShareFileItem[];
  total: number;
  userId: string;
  title: string;
}

interface QrState {
  app: string;
  uid: string;
  sign: string;
  createdAt: number;
  expiresAt: number;
}

const QR_APP = "web";
const QR_LOGIN_UA = WEB_UA;

/** 从响应中提取登录 Cookie（UID/CID/SEID/KID），兼容 Set-Cookie 与 JSON data.cookie 两种下发形式 */
function extractQrLoginCookies(setCookieHeader: string | undefined, json: any): Record<string, string> {
  const found: Record<string, string> = {};
  const wanted = ["UID", "CID", "SEID", "KID"];
  if (setCookieHeader) {
    for (const key of wanted) {
      const re = new RegExp(`(?:^|[,;]\\s*)${key}=([^;\\s,]+)`, "i");
      const m = re.exec(setCookieHeader);
      if (m) found[key] = m[1];
    }
  }
  const dataCookie = json?.data?.cookie;
  if (dataCookie && typeof dataCookie === "object") {
    for (const key of wanted) {
      if (!found[key] && dataCookie[key]) found[key] = String(dataCookie[key]);
    }
  }
  return found;
}

export class Pan115Adapter implements NetdiskAdapter {
  private qrSessions = new Map<string, QrState>();

  readonly meta: ProviderMeta = {
    id: "pan115",
    name: "115网盘",
    shortName: "115",
    color: "#ff6a00",
    gradient: ["#ff6a00", "#ff8533"],
    domain: "115.com",
    loginUrl: "https://115.com/",
    cookieDomains: [".115.com", "115.com"],
    cookieSuccessKeys: ["UID", "SEID", "CID"],
    authMethods: ["cookie", "qr"],
    supportsQr: true,
    capabilities: {
      parseShare: true,
      saveShare: true,
      listOwnFiles: true,
      getDownloadLink: true,
      directLocalDownload: true,
      offlineDownload: false,
      search: false,
    },
    description: "支持 115 分享链接解析、访问码验证、转存、扫码登录与电脑端大文件加密直链下载。",
    tips: [
      "推荐点击「扫码登录」，用手机 115 App 扫码确认即可自动获取登录 Cookie（无需手动复制）。",
      "也可点击「浏览器登录」打开 115.com 登录后自动抓取包含 UID、CID、SEID、KID 的 Cookie；或手动粘贴到 Cookie 输入框。",
      "解析分享链接后可直接取直链下载；若大文件被网页端限制（50029/50028），登录账号后会自动尝试临时转存 + 电脑端加密通道取链。",
    ],
    riskNote: "115 分享直链受账号会员状态与风控策略影响；大文件临时转存会在根目录「PlumeDrive临时转存」下产生临时文件，可稍后手动清理。",
  };

  // ---------- 账号 ----------

  async validateAccount(ctx: AdapterContext): Promise<{ ok: boolean; nickname?: string; avatar?: string; message?: string }> {
    const cookie = ctx.account?.secret.cookie?.trim() || "";
    if (!cookie || !hasLoginCookie(cookie)) {
      return { ok: false, message: "未找到包含 UID 的 115 Cookie，请重新登录或扫码登录。" };
    }
    try {
      const res = await ctx.http.request<ApiJson>(`${API_BASE}/user/info?ct=json`, {
        headers: baseHeaders(cookie, REFERER, WEB_UA),
        timeoutMs: 15000,
        responseType: "json",
      });
      const json = res.data;
      if (json && (json.state === true || json.state === "true")) {
        const raw = json.data;
        let nickname = "115用户";
        if (typeof raw === "string" && raw.trim()) nickname = raw.trim();
        else if (raw && typeof raw === "object") {
          nickname = String(raw.user_name || raw.username || raw.nickname || nickname);
        }
        return { ok: true, nickname };
      }
      const errno = Number(json?.errno ?? json?.errNo ?? 0) || 0;
      return {
        ok: false,
        message: errno === 990001 ? "115 登录 Cookie 已过期（errno=990001），请重新登录。" : `115 登录态校验失败${json?.error || json?.msg ? `：${json.error || json.msg}` : "，请更新 Cookie。"}`,
      };
    } catch (e: any) {
      return { ok: false, message: `连接 115 服务器失败：${e?.message || "网络异常"}`.slice(0, 200) };
    }
  }

  // ---------- 分享解析 ----------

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
    const { shareCode, pwd: parsedPwd } = parse115ShareInput(url);
    if (!shareCode) {
      throw new AdapterError("SHARE_URL_INVALID", "无法从输入中识别 115 分享链接，请确认链接形如 https://115.com/s/swXXXXXX 或 https://115cdn.com/s/swXXXXXX。");
    }
    const receiveCode = (pwd?.trim() || parsedPwd || "").trim();
    const cookie = ctx.account?.secret.cookie?.trim() || "";
    const page = await fetchSharePageAll(ctx.http, shareCode, receiveCode, "0", cookie);
    const ownerUid = page.userId || cookieValue(cookie, "UID")?.split("_")[0] || "";
    const title = page.title || shareCode;
    return {
      context: {
        provider: "pan115",
        shareKey: shareCode,
        ...(receiveCode ? { pwd: receiveCode } : {}),
        raw: {
          shareCode,
          receiveCode,
          userId: page.userId || ownerUid,
          title,
          rootCid: "0",
        },
      },
      title,
      files: page.files.map((f) => toShareRemoteFile(f, "0")),
    };
  }

  async listShareChildren(ctx: AdapterContext, context: ShareContext, folderId?: string): Promise<RemoteFile[]> {
    const shareCode = String(context.raw?.shareCode || context.shareKey || "");
    const receiveCode = String(context.raw?.receiveCode ?? context.pwd ?? "");
    const cid = !folderId || folderId === context.shareKey ? "0" : folderId;
    const cookie = ctx.account?.secret.cookie?.trim() || "";
    const page = await fetchSharePageAll(ctx.http, shareCode, receiveCode, cid, cookie);
    if (page.userId && context.raw) context.raw.userId = page.userId;
    return page.files.map((f) => toShareRemoteFile(f, cid));
  }

  async getShareDownloadLinks(
    ctx: AdapterContext,
    context: ShareContext,
    items: RemoteFile[],
  ): Promise<DownloadLinkInfo[]> {
    const shareCode = String(context.raw?.shareCode || context.shareKey || "");
    const receiveCode = String(context.raw?.receiveCode ?? context.pwd ?? "");
    let userId = String(context.raw?.userId || "");
    const cookie = ctx.account?.secret.cookie?.trim() || "";
    await refreshClientUa(ctx.http);

    if (!userId) {
      const root = await getSharePageOnce(ctx.http, shareCode, receiveCode, "0", cookie, 0, 1);
      userId = root.userId;
      if (context.raw && userId) context.raw.userId = userId;
    }

    const out: DownloadLinkInfo[] = [];
    let lastError: unknown;
    for (const item of items) {
      if (item.isDir) continue;
      try {
        const direct = await getShareWebDownloadLink(ctx.http, shareCode, receiveCode, userId, item.id, cookie);
        out.push({
          url: direct.url,
          fileName: item.name || direct.filename || item.id,
          size: direct.size || item.size || undefined,
          canRange: true,
          headers: buildDownloadHeaders(direct.guestCookie, cookie),
        });
        continue;
      } catch (e: any) {
        lastError = e;
      }

      // 网页端分享直链被拒（如 50029 大文件限制）时，登录态下退回「临时转存 + 电脑端加密接口取链」
      if (hasLoginCookie(cookie)) {
        try {
          const appLink = await downloadShareViaTempTransfer(ctx.http, shareCode, receiveCode, item, cookie);
          out.push(appLink);
          continue;
        } catch (e: any) {
          lastError = e;
          if (e instanceof AdapterError && e.code === "PAN115_QUOTA_FULL") throw e;
        }
      } else {
        const errnoMsg = lastError instanceof Error ? lastError.message : "获取直链失败";
        throw new AdapterError(
          "PAN115_SHARE_LOGIN_REQUIRED",
          `获取「${item.name}」的分享直链失败：${errnoMsg} 115 对大文件或非会员网页端下载有限制，请先在「账号中心」登录 115 账号（支持扫码登录）后重试。`,
        );
      }
    }

    if (items.length > 0 && out.length === 0 && lastError) {
      throw lastError instanceof AdapterError
        ? lastError
        : new AdapterError("PAN115_DOWNLOAD_FAILED", `获取分享下载链接失败：${lastError instanceof Error ? lastError.message : "未知原因"}`);
    }
    return out;
  }

  async saveShareItems(
    ctx: AdapterContext,
    context: ShareContext,
    items: RemoteFile[],
    targetDir: string,
  ): Promise<SaveShareResult> {
    const cookie = requireCookie(ctx.account);
    const shareCode = String(context.raw?.shareCode || context.shareKey || "");
    const receiveCode = String(context.raw?.receiveCode ?? context.pwd ?? "");
    const toCid = !targetDir || targetDir === "/" ? "0" : targetDir;
    if (!items.length) return { ok: true, savedCount: 0, targetDir: toCid, message: "没有需要转存的文件。" };

    let savedCount = 0;
    const errors: string[] = [];
    for (const item of items) {
      try {
        const res = await ctx.http.request<ApiJson>(`${API_BASE}/share/receive`, {
          method: "POST",
          headers: {
            ...baseHeaders(cookie, REFERER, WEB_UA),
            "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
          },
          body: formBody({
            share_code: shareCode,
            receive_code: receiveCode,
            file_id: item.id,
            cid: toCid,
          }),
          timeoutMs: 20000,
          responseType: "json",
        });
        checkState(res.data, `转存「${item.name}」失败`);
        savedCount++;
      } catch (e: any) {
        errors.push(`「${item.name}」：${e?.message || "转存失败"}`);
      }
    }
    if (savedCount === 0 && errors.length) {
      throw new AdapterError("PAN115_SAVE_FAILED", `转存失败：${errors[0]}`);
    }
    return {
      ok: savedCount > 0,
      savedCount,
      targetDir: toCid,
      message: errors.length ? `已转存 ${savedCount} 项，${errors.length} 项失败：${errors[0]}` : `成功转存 ${savedCount} 项到 115 网盘。`,
    };
  }

  // ---------- 个人网盘 ----------

  async listAccountFiles(ctx: AdapterContext, pathOrFolderId: string): Promise<{ files: RemoteFile[]; folderId?: string }> {
    const cookie = requireCookie(ctx.account);
    const cid = !pathOrFolderId || pathOrFolderId === "/" ? "0" : pathOrFolderId;
    const all: ShareFileItem[] = [];
    let offset = 0;
    for (let guard = 0; guard < 200; guard++) {
      const page = await listPersonalFilesOnce(ctx.http, cid, cookie, offset, PAGE_LIMIT);
      all.push(...page.files);
      offset += page.files.length;
      if (!page.files.length || page.files.length < PAGE_LIMIT || (page.total > 0 && all.length >= page.total)) break;
    }
    return {
      folderId: cid,
      files: all.map((f) => ({
        id: f.fid,
        parentId: f.pdirFid || cid,
        name: f.fname,
        isDir: f.isdir,
        size: f.fsize,
        modifiedAt: f.modifyTime,
        provider: "pan115",
        meta: { pickCode: f.fidToken, cid: f.isdir ? f.fid : undefined },
      })),
    };
  }

  async getAccountFileDownloadLinks(ctx: AdapterContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const cookie = requireCookie(ctx.account);
    await refreshClientUa(ctx.http);
    const out: DownloadLinkInfo[] = [];
    for (const item of items) {
      if (item.isDir) continue;
      let pickCode = String(item.meta?.pickCode || item.meta?.pc || "");
      if (!pickCode) {
        const parent = item.parentId || "0";
        const page = await listPersonalFilesOnce(ctx.http, parent, cookie, 0, PAGE_LIMIT).catch(() => null);
        pickCode = page?.files.find((f) => f.fid === item.id)?.fidToken || "";
      }
      if (!pickCode) {
        throw new AdapterError("PAN115_PICKCODE_MISSING", `缺少「${item.name}」的 pickcode，请刷新目录后重试。`);
      }
      try {
        const appLink = await getAppDownloadLink(ctx.http, pickCode, cookie);
        out.push({
          url: appLink.url,
          fileName: appLink.filename || item.name,
          size: appLink.size || item.size || undefined,
          canRange: true,
          headers: buildDownloadHeaders(appLink.guestCookie, cookie),
        });
      } catch (appErr) {
        try {
          const webLink = await getWebDownloadLink(ctx.http, pickCode, cookie);
          out.push({
            url: webLink.url,
            fileName: webLink.filename || item.name,
            size: webLink.size || item.size || undefined,
            canRange: true,
            headers: buildDownloadHeaders(webLink.guestCookie, cookie),
          });
        } catch (webErr: any) {
          throw webErr instanceof AdapterError
            ? webErr
            : new AdapterError("PAN115_DOWNLOAD_FAILED", `获取「${item.name}」下载直链失败：${webErr?.message || "请检查账号权限或会员状态"}`);
        }
      }
    }
    return out;
  }

  // ---------- 扫码登录 ----------

  async createQrSession(ctx: AdapterContext): Promise<QrSession> {
    try {
      const res = await ctx.http.request<any>(`https://qrcodeapi.115.com/api/1.0/${QR_APP}/1.0/token/`, {
        headers: { "User-Agent": QR_LOGIN_UA, Referer: REFERER },
        timeoutMs: 15000,
        responseType: "json",
      });
      const data = res.data?.data;
      const uid = data?.uid ? String(data.uid) : "";
      const sign = data?.sign ? String(data.sign) : "";
      const qrContent = data?.qrcode ? String(data.qrcode) : "";
      if (!uid || !qrContent) {
        throw new AdapterError("PAN115_QR_FAILED", "115 二维码接口未返回有效的 uid 或二维码内容，请稍后重试。");
      }
      const sessionId = randomUUID();
      const expiresAt = Date.now() + 4 * 60 * 1000;
      this.qrSessions.set(sessionId, { app: QR_APP, uid, sign, createdAt: Date.now(), expiresAt });
      if (this.qrSessions.size > 200) {
        const now = Date.now();
        for (const [k, v] of this.qrSessions) {
          if (v.expiresAt < now) this.qrSessions.delete(k);
        }
      }
      return {
        sessionId,
        qrContent,
        message: "请使用手机 115 App 扫码，并在手机上确认登录。",
        expiresAt,
      };
    } catch (e: any) {
      if (e instanceof AdapterError) throw e;
      throw new AdapterError("PAN115_QR_FAILED", `申请 115 登录二维码失败：${e?.message || "网络异常"}`);
    }
  }

  async pollQrSession(ctx: AdapterContext, sessionId: string): Promise<QrPollResult> {
    const session = this.qrSessions.get(sessionId);
    if (!session) {
      return { status: "expired", message: "二维码会话不存在或已失效，请重新获取二维码。" };
    }
    if (Date.now() > session.expiresAt) {
      this.qrSessions.delete(sessionId);
      return { status: "expired", message: "二维码已过期，请重新获取后扫码。" };
    }

    try {
      const ts = Math.floor(Date.now() / 1000);
      const url = `https://qrcodeapi.115.com/api/1.0/${session.app}/1.0/status/?uid=${encodeURIComponent(session.uid)}&time=${ts}&sign=${encodeURIComponent(session.sign)}`;
      const res = await ctx.http.request<any>(url, {
        headers: { "User-Agent": QR_LOGIN_UA, Referer: REFERER },
        timeoutMs: 12000,
        responseType: "json",
      });
      const j = res.data;
      const code = Number(j?.code ?? 0);
      const msg = String(j?.message || "").trim();
      const dataStatus = Number(j?.data?.status ?? -1);
      const confirmed = j?.state === true || dataStatus === 2;

      if (!confirmed) {
        if (/过期|失效|取消/.test(msg) || code === 40199003 || code === 40199004) {
          return { status: "expired", message: msg || "二维码已失效，请重新获取。" };
        }
        if (/已扫|扫码成功/.test(msg) || dataStatus === 1) {
          return { status: "scanned", message: "已扫码，请在手机 115 App 上点击确认登录。" };
        }
        return { status: "waiting", message: msg || "等待扫码…" };
      }

      // 已确认 → 用 uid 换登录 Cookie（UID/CID/SEID/KID 在 Set-Cookie 或 data.cookie 下发）
      const loginRes = await ctx.http.request<any>(
        `https://passportapi.115.com/app/1.0/${session.app}/1.0/login/qrcode/`,
        {
          method: "POST",
          headers: {
            "User-Agent": QR_LOGIN_UA,
            Referer: REFERER,
            "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
          },
          body: formBody({ account: session.uid, app: session.app }),
          timeoutMs: 15000,
          responseType: "json",
        },
      );
      const cookieMap = extractQrLoginCookies(loginRes.headers["set-cookie"], loginRes.data);
      if (!cookieMap.UID || !cookieMap.SEID) {
        // 个别客户端确认后返回的账号 uid 在 data.uid 中，换它再试一次
        const altUid = String(loginRes.data?.data?.uid || "");
        if (altUid && altUid !== session.uid) {
          session.uid = altUid;
          return { status: "waiting", message: "正在完成登录换票，请稍候…" };
        }
        throw new AdapterError("PAN115_QR_COOKIE_FAILED", "扫码已确认，但未获取到完整登录 Cookie（缺少 UID 或 SEID），请重试或改用浏览器登录。");
      }
      const cookieStr = ["UID", "CID", "SEID", "KID"]
        .filter((k) => cookieMap[k])
        .map((k) => `${k}=${cookieMap[k]}`)
        .join("; ");
      this.qrSessions.delete(sessionId);
      return {
        status: "confirmed",
        message: "115 扫码登录成功。",
        secret: { cookie: cookieStr },
      };
    } catch (e: any) {
      return {
        status: "error",
        message: e instanceof AdapterError ? e.message : `轮询扫码状态异常：${e?.message || "网络波动"}`.slice(0, 160),
      };
    }
  }
}

// ---------- 分享 / 下载内部实现 ----------

function parse115ShareInput(input: string): { shareCode: string; pwd: string } {
  const text = input || "";
  const mPath = /115(?:cdn|rc)?\.com\/s\/([A-Za-z0-9]+)/i.exec(text);
  const mCmd = /115(?:cdn|rc)?\.com\/([A-Za-z0-9]{8,})-([A-Za-z0-9]{4,8})/i.exec(text);
  const mQueryCode = /[?&]share_code=([A-Za-z0-9]+)/i.exec(text);
  const shareCode = (mPath?.[1] || mCmd?.[1] || mQueryCode?.[1] || "").trim();
  const mPwdQuery = /[?&](?:password|pwd)=([A-Za-z0-9]{2,16})/i.exec(text);
  const mPwdText = /(?:访问码|提取码|密码)\s*[:：]?\s*([A-Za-z0-9]{4,8})(?![A-Za-z0-9])/.exec(text);
  const pwd = (mPwdQuery?.[1] || mCmd?.[2] || mPwdText?.[1] || "").trim();
  return { shareCode, pwd };
}

function toShareRemoteFile(f: ShareFileItem, parentCid: string): RemoteFile {
  return {
    id: f.fid,
    parentId: f.pdirFid || parentCid,
    name: f.fname,
    isDir: f.isdir,
    size: f.fsize,
    modifiedAt: f.modifyTime,
    provider: "pan115",
    meta: f.fidToken ? { pickCode: f.fidToken } : undefined,
  };
}

function parseShareFileItems(data: any): ShareFileItem[] {
  const list = Array.isArray(data?.list) ? data.list : [];
  const out: ShareFileItem[] = [];
  for (const item of list) {
    const fid = item?.fid != null ? String(item.fid) : "";
    const fc = item?.fc !== undefined ? Number(item.fc) : fid ? 1 : 0;
    const isDir = fc === 0;
    const id = isDir ? String(item?.cid ?? "") : fid;
    if (!id) continue;
    out.push({
      fid: id,
      fname: String(item?.n || "未命名"),
      fsize: isDir ? 0 : Number(item?.s || 0) || 0,
      isdir: isDir,
      pdirFid: String(isDir ? item?.pid ?? "" : item?.cid ?? ""),
      fidToken: item?.pc ? String(item.pc) : "",
      modifyTime: parseTime(item?.t),
    });
  }
  return out;
}

async function getSharePageOnce(
  http: HttpClient,
  shareCode: string,
  receiveCode: string,
  cid: string,
  cookie: string,
  offset: number,
  limit: number,
): Promise<SharePage> {
  const u = new URL(`${API_BASE}/share/snap`);
  u.searchParams.set("share_code", shareCode);
  u.searchParams.set("receive_code", receiveCode);
  u.searchParams.set("offset", String(offset));
  u.searchParams.set("limit", String(limit));
  u.searchParams.set("asc", "0");
  u.searchParams.set("cid", cid || "0");
  u.searchParams.set("format", "json");
  const res = await http.request<ApiJson>(u.toString(), {
    headers: baseHeaders(cookie, shareReferer(shareCode, receiveCode), WEB_UA),
    timeoutMs: 20000,
    responseType: "json",
  });
  checkState(res.data, "获取分享列表失败");
  const data = res.data?.data;
  if (!data) return { files: [], total: 0, userId: "", title: "" };
  const shareInfo = data.shareinfo || {};
  return {
    files: parseShareFileItems(data),
    total: Number(data.count || 0) || 0,
    userId: data.userinfo?.user_id ? String(data.userinfo.user_id) : "",
    title: shareInfo.share_title ? String(shareInfo.share_title) : "",
  };
}

async function fetchSharePageAll(
  http: HttpClient,
  shareCode: string,
  receiveCode: string,
  cid: string,
  cookie: string,
): Promise<SharePage> {
  const all: ShareFileItem[] = [];
  let offset = 0;
  let userId = "";
  let title = "";
  for (let guard = 0; guard < 200; guard++) {
    const page = await getSharePageOnce(http, shareCode, receiveCode, cid, cookie, offset, SHARE_PAGE_LIMIT);
    all.push(...page.files);
    offset += page.files.length;
    if (page.userId) userId = page.userId;
    if (page.title) title = page.title;
    if (!page.files.length || page.files.length < SHARE_PAGE_LIMIT || (page.total > 0 && all.length >= page.total)) break;
  }
  return { files: all, total: all.length, userId, title };
}

function parsePersonalFileItems(json: any): ShareFileItem[] {
  const arr = Array.isArray(json?.data) ? json.data : [];
  const out: ShareFileItem[] = [];
  for (const item of arr) {
    const fid = item?.fid != null ? String(item.fid) : "";
    const isDir = !fid;
    const id = isDir ? String(item?.cid ?? "") : fid;
    if (!id) continue;
    out.push({
      fid: id,
      fname: String(item?.n || "未命名"),
      fsize: isDir ? 0 : Number(item?.s || 0) || 0,
      isdir: isDir,
      pdirFid: String(isDir ? item?.pid ?? "" : item?.cid ?? ""),
      fidToken: item?.pc ? String(item.pc) : "",
      modifyTime: parseTime(item?.t),
    });
  }
  return out;
}

async function listPersonalFilesOnce(
  http: HttpClient,
  cid: string,
  cookie: string,
  offset: number,
  limit: number,
): Promise<{ files: ShareFileItem[]; total: number }> {
  const u = new URL(`${API_BASE}/files`);
  u.searchParams.set("aid", "1");
  u.searchParams.set("cid", cid || "0");
  u.searchParams.set("o", "user_ptime");
  u.searchParams.set("asc", "0");
  u.searchParams.set("offset", String(offset));
  u.searchParams.set("show_dir", "1");
  u.searchParams.set("limit", String(limit));
  u.searchParams.set("snap", "0");
  u.searchParams.set("natsort", "1");
  u.searchParams.set("record_open_time", "1");
  u.searchParams.set("count_folders", "1");
  u.searchParams.set("format", "json");
  const res = await http.request<ApiJson>(u.toString(), {
    headers: baseHeaders(cookie, REFERER, WEB_UA),
    timeoutMs: 20000,
    responseType: "json",
  });
  checkState(res.data, "获取个人网盘文件列表失败");
  return {
    files: parsePersonalFileItems(res.data),
    total: Number(res.data?.count || 0) || 0,
  };
}

function buildDownloadHeaders(guestCookie: string, loginCookie: string): Record<string, string> {
  const h: Record<string, string> = {
    "User-Agent": cachedClientUa,
    Referer: DOWNLOAD_REFERER,
  };
  const merged = mergeDownloadCookies(guestCookie, loginCookie);
  if (merged) h.Cookie = merged;
  return h;
}

interface RawDownloadLink {
  filename: string;
  url: string;
  size: number;
  guestCookie: string;
}

async function getAppDownloadLink(http: HttpClient, pickCode: string, cookie: string): Promise<RawDownloadLink> {
  const key = randomBytes(16);
  const payload = JSON.stringify({ pickcode: pickCode });
  const body = formBody({ data: encodePan115Payload(payload, key) });
  const res = await http.request<ApiJson>(`${APP_DOWNLOAD_URL}?t=${Math.floor(Date.now() / 1000)}`, {
    method: "POST",
    headers: {
      ...baseHeaders(cookie, DOWNLOAD_REFERER, cachedClientUa),
      "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
    },
    body,
    timeoutMs: 20000,
    responseType: "json",
  });
  const guestCookie = extractDownloadCookie(res.headers["set-cookie"]);
  checkState(res.data, "电脑端接口获取下载链接失败");
  const encrypted = res.data?.data ? String(res.data.data) : "";
  if (!encrypted) throw new AdapterError("PAN115_APP_LINK_EMPTY", "电脑端接口未返回加密的下载地址。");
  const decoded = JSON.parse(decodePan115Payload(encrypted, key));
  for (const k of Object.keys(decoded || {})) {
    const info = decoded[k];
    const url = info?.url?.url ? String(info.url.url) : "";
    if (url) {
      return {
        url,
        filename: info.file_name ? String(info.file_name) : "",
        size: Number(info.file_size || 0) || 0,
        guestCookie,
      };
    }
  }
  throw new AdapterError("PAN115_APP_LINK_EMPTY", "电脑端接口响应中未找到可用的下载地址。");
}

async function getWebDownloadLink(http: HttpClient, pickCode: string, cookie: string): Promise<RawDownloadLink> {
  const res = await http.request<ApiJson>(
    `${API_BASE}/files/download?pickcode=${encodeURIComponent(pickCode)}`,
    {
      headers: baseHeaders(cookie, DOWNLOAD_REFERER, cachedClientUa),
      timeoutMs: 20000,
      responseType: "json",
    },
  );
  const guestCookie = extractDownloadCookie(res.headers["set-cookie"]);
  checkState(res.data, "获取下载链接失败");
  const data = res.data?.data;
  const url = String(data?.file_url_302 || data?.file_url || data?.url?.url || "");
  if (!url) throw new AdapterError("PAN115_WEB_LINK_EMPTY", "网页端接口未返回有效的下载地址。");
  return {
    url,
    filename: String(data?.file_name || data?.fn || ""),
    size: Number(data?.file_size || data?.fs || 0) || 0,
    guestCookie,
  };
}

async function getShareWebDownloadLink(
  http: HttpClient,
  shareCode: string,
  receiveCode: string,
  userId: string,
  fileId: string,
  cookie: string,
): Promise<RawDownloadLink> {
  if (!userId) {
    throw new AdapterError("PAN115_NO_OWNER_UID", "缺少分享者 UID，请重新解析分享链接。");
  }
  const u = new URL(`${API_BASE}/share/downurl`);
  u.searchParams.set("dl", "1");
  u.searchParams.set("user_id", userId);
  u.searchParams.set("share_code", shareCode);
  u.searchParams.set("file_id", fileId);
  if (receiveCode) u.searchParams.set("receive_code", receiveCode);
  const res = await http.request<ApiJson>(u.toString(), {
    headers: baseHeaders(cookie, shareReferer(shareCode, receiveCode), cachedClientUa),
    timeoutMs: 20000,
    responseType: "json",
  });
  const guestCookie = extractDownloadCookie(res.headers["set-cookie"]);
  checkState(res.data, "获取分享下载链接失败");
  const data = res.data?.data;
  const url = String(data?.file_url_302 || data?.file_url || data?.url?.url || "");
  if (!url) throw new AdapterError("PAN115_SHARE_LINK_EMPTY", "分享直链接口未返回有效地址。");
  return {
    url,
    filename: String(data?.fn || ""),
    size: Number(data?.fs || 0) || 0,
    guestCookie,
  };
}

async function createDir(http: HttpClient, pid: string, name: string, cookie: string): Promise<string> {
  const res = await http.request<ApiJson>(`${API_BASE}/files/add`, {
    method: "POST",
    headers: {
      ...baseHeaders(cookie, REFERER, WEB_UA),
      "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
    },
    body: formBody({ pid: pid || "0", cname: name }),
    timeoutMs: 20000,
    responseType: "json",
  });
  checkState(res.data, "创建临时目录失败");
  const cid = String(res.data?.cid || res.data?.data?.cid || "");
  if (!cid) throw new AdapterError("PAN115_CREATE_DIR_FAILED", "创建 115 临时目录失败：响应缺少目录 ID。");
  return cid;
}

async function receiveShareToDir(
  http: HttpClient,
  shareCode: string,
  receiveCode: string,
  fileId: string,
  toCid: string,
  cookie: string,
): Promise<void> {
  const res = await http.request<ApiJson>(`${API_BASE}/share/receive`, {
    method: "POST",
    headers: {
      ...baseHeaders(cookie, REFERER, WEB_UA),
      "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
    },
    body: formBody({
      share_code: shareCode,
      receive_code: receiveCode,
      file_id: fileId,
      cid: toCid || "0",
    }),
    timeoutMs: 25000,
    responseType: "json",
  });
  checkState(res.data, "转存分享文件到临时目录失败");
}

function matchesSavedName(actual: string, expected: string): boolean {
  if (actual === expected) return true;
  const dot = expected.lastIndexOf(".");
  const base = dot > 0 ? expected.slice(0, dot) : expected;
  const ext = dot > 0 ? expected.slice(dot + 1) : "";
  if (!actual.startsWith(`${base}(`)) return false;
  return ext ? actual.endsWith(`.${ext}`) : actual.endsWith(")");
}

async function findSavedFile(http: HttpClient, cid: string, name: string, cookie: string): Promise<ShareFileItem | undefined> {
  for (let i = 0; i < 5; i++) {
    if (i > 0) await delay(500);
    const page = await listPersonalFilesOnce(http, cid, cookie, 0, PAGE_LIMIT).catch(() => null);
    const hit = page?.files.find((f) => !f.isdir && matchesSavedName(f.fname, name));
    if (hit) return hit;
  }
  return undefined;
}

async function downloadShareViaTempTransfer(
  http: HttpClient,
  shareCode: string,
  receiveCode: string,
  item: RemoteFile,
  cookie: string,
): Promise<DownloadLinkInfo> {
  const root = await listPersonalFilesOnce(http, "0", cookie, 0, PAGE_LIMIT);
  let tempRoot = root.files.find((f) => f.isdir && f.fname === TEMP_DIR_NAME)?.fid;
  if (!tempRoot) tempRoot = await createDir(http, "0", TEMP_DIR_NAME, cookie);
  const subName = `${TEMP_SUBDIR_PREFIX}${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
  const tempDir = await createDir(http, tempRoot, subName, cookie);

  await receiveShareToDir(http, shareCode, receiveCode, item.id, tempDir, cookie);
  const saved = await findSavedFile(http, tempDir, item.name, cookie);
  if (!saved || !saved.fidToken) {
    throw new AdapterError("PAN115_SAVE_CLAIM_FAILED", `「${item.name}」临时转存后未能在目录中找到文件，请稍后重试。`);
  }
  const appLink = await getAppDownloadLink(http, saved.fidToken, cookie);
  return {
    url: appLink.url,
    fileName: item.name || appLink.filename || saved.fname,
    size: appLink.size || saved.fsize || item.size || undefined,
    canRange: true,
    headers: buildDownloadHeaders(appLink.guestCookie, cookie),
  };
}
