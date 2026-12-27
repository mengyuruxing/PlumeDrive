/**
 * 阿里云盘（阿里云盘 / 新版「阿里云盘」alipan）适配器
 *
 * 协议依据（均为公开可查的官方/开放文档与逆向记录，未使用任何真实账号、Cookie 或 Token）：
 *  - 官方开放平台分享接口：POST /v2/share_link/get_by_anonymous、/v2/share_link/get_share_token、
 *    /v2/file/list（x-share-token 头）、/v2/file/copy（分享转存）
 *  - 网页端分享接口：POST /adrive/v2/file/list_by_share、/v2/file/get_share_link_download_url
 *  - 网页端账号接口：/adrive/v3/share_link/get_share_by_anonymous、/v2/user/get、/adrive/v2/file/list
 *
 * 设计要点：
 *  1) 免登录可解析分享目录（匿名接口 + 提取码换 share_token），保存/直链/个人盘需要登录账号。
 *  2) 所有请求统一走 ctx.http，测试里注入 mock HttpClient 即可离线跑契约测试。
 *  3) 阿里云盘的提取码是 4 位字母数字，share_id 是大小写敏感的字符串，不能做小写归一化。
 */
import { mergeCookieString } from "../http.js";
import type {
  DownloadLinkInfo,
  ProviderMeta,
  RemoteFile,
  SaveShareResult,
  ShareContext,
} from "../types.js";
import { AdapterError, type AdapterContext, type NetdiskAdapter } from "./base.js";

const WEB_SITE = "https://www.aliyundrive.com";
const API_BASE = "https://api.aliyundrive.com";
const WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
/** 网页端分享接口要求的 X-Canary 客户端标识 */
const CANARY = "client=web,app=share,version=v2.3.1";
/** 单次列表请求的页大小 */
const PAGE_SIZE = 100;
/** share_token 有效期按 7200 秒计，提前 5 分钟过期，避免卡在边界 */
const SHARE_TOKEN_TTL_MS = (7200 - 300) * 1000;

/** 把生硬的阿里错误码翻译成可操作的中文提示 */
function messageForCode(code: string, fallback: string): string {
  const c = String(code || "");
  if (/NotFound\.ShareLink|ShareLinkNotExist|ShareLinkNotFound/i.test(c)) {
    return "分享链接不存在或已被取消，请确认链接完整。";
  }
  if (/ShareLinkExpired|Expired/i.test(c)) return "分享链接已过期。";
  if (/ShareLinkCancelled|Cancelled|ForbiddenFileInTheShareLink/i.test(c)) return "分享已被取消或内容被屏蔽。";
  if (/ShareLinkTokenInvalid|InvalidShareToken/i.test(c)) return "分享令牌无效或过期，请重新解析分享链接。";
  if (/AccessTokenInvalid|TokenExpired|InvalidParameter\.AccessToken|InvalidParameter\.RefreshToken|need_login|UserNotLogin|HTTP_401|HTTP_403/i.test(c)) {
    return "阿里云盘登录态无效或已过期，请重新登录阿里云盘账号（或更新 refresh_token）。";
  }
  if (/InvalidParameter\.DriveId|InvalidDriveId/i.test(c)) return "阿里云盘存储空间 ID 无效，请重新登录账号后再试。";
  if (/ShareLinkNumberLimit/i.test(c)) return "该分享访问次数已达上限，请稍后再试。";
  if (/TooManyRequests|Throttling|HTTP_429/i.test(c)) return "阿里云盘请求过于频繁，已触发限流，请稍后重试。";
  if (/Forbidden|NoPermission|ShareLinkForbidden/i.test(c)) return "分享者未开放在线查看或下载权限。";
  if (/PasswordWrong|SharePwdWrong|IncorrectPassword/i.test(c)) return "提取码错误，请核对后重试。";
  return fallback;
}

/** 只有「令牌失效 / 需要重新登录」类错误才应清空 token 缓存并让账号标记为过期，限流/5xx 等瞬时错误不能误伤 */
function isTokenInvalidCode(code: string): boolean {
  return /AccessTokenInvalid|TokenExpired|InvalidParameter\.AccessToken|InvalidParameter\.RefreshToken|need_login|UserNotLogin|HTTP_401|HTTP_403/i.test(String(code || ""));
}

/**
 * 解析阿里 API 的两种响应形态：
 *  - 官方开放接口：{ code: "xxx", message } 或 200 + 业务字段
 *  - 网页接口：业务字段直接在顶层（如 file_infos / share_token），错误时 { code, message }
 * 返回 null 表示业务成功，返回字符串表示错误码（调用方负责 generate 提示）。
 */
function apiErrorCode(json: any, httpStatus: number): string | null {
  if (!json || typeof json !== "object") {
    return httpStatus >= 400 ? `HTTP_${httpStatus}` : null;
  }
  const rawCode = json.code;
  const hasCode = rawCode !== undefined && rawCode !== null && String(rawCode) !== "";
  const code = hasCode ? String(rawCode) : "";
  const successCode = !hasCode || code === "0" || code === "200" || code === "OK" || code === "success";
  if (successCode) {
    // JSON 没有错误码但 HTTP 状态是 4xx/5xx（网关/代理错误页等）绝不能当作成功
    return httpStatus >= 400 ? `HTTP_${httpStatus}` : null;
  }
  return code;
}

/** 阿里云盘根目录 ID 是 "root"；全应用默认转存目标为 "0" / "/" / 空，需要统一归一化 */
export function normalizeAliyunTargetDir(targetDir?: string): string {
  const t = String(targetDir || "").trim();
  if (!t || t === "0" || t === "/" || t === "root" || t === "__root__") return "root";
  return t;
}

const ALIYUN_SHARE_HOSTS = ["aliyundrive.com", "alipan.com", "aliyundrive.cn", "alipan.cn"];

export function isAliyunShareHost(hostname: string): boolean {
  const host = String(hostname || "").toLowerCase();
  return ALIYUN_SHARE_HOSTS.some((h) => host === h || host.endsWith("." + h));
}

function parseTime(text: unknown): number | undefined {
  if (typeof text !== "string" || !text) return undefined;
  const t = Date.parse(text);
  return Number.isNaN(t) ? undefined : t;
}

/** 阿里云盘分享链接里 ?code= 是提取码，但有的文案把 pwd 写在链接里，统一在适配器侧再兜一次 */
function pickPasscode(url: string, pwd?: string): string {
  const given = (pwd || "").trim();
  if (given) return given;
  try {
    const u = new URL(url);
    return (u.searchParams.get("code") || u.searchParams.get("pwd") || u.searchParams.get("password") || "").trim();
  } catch {
    const m = /[?&](?:code|pwd|password)=([A-Za-z0-9]{2,8})/i.exec(url);
    return m ? m[1] : "";
  }
}

export class AliyunAdapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "aliyun",
    name: "阿里云盘",
    shortName: "阿里云盘",
    color: "#7c3aed",
    gradient: ["#8b5cf6", "#5b21b6"],
    domain: "aliyundrive.com",
    loginUrl: "https://www.alipan.com/",
    cookieDomains: [".aliyundrive.com", ".alipan.com"],
    cookieSuccessKeys: ["token", "TOKEN", "refresh_token", "refreshToken", "access_token"],
    authMethods: ["token", "cookie"],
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
    description: "阿里云盘分享解析（支持 4 位提取码）、免登录浏览目录、登录后转存到自己网盘与取直链下载",
    tips: [
      "解析公开分享无需登录：直接粘贴 https://www.alipan.com/s/xxxx 或 https://www.aliyundrive.com/s/xxxx。",
      "需要提取码的分享把 4 位提取码一起粘贴（文案里的「提取码: xxxx」或链接上的 ?code= 都会被自动识别）。",
      "要下载到本机或转存到自己网盘，请在账号中心添加阿里云盘账号：推荐登录网页后在 F12 → Application → Local Storage 里复制 token 的 refresh_token 值。",
    ],
    riskNote: "阿里云盘对分享直链有防盗链与频控策略：短时间大量解析可能触发限流（请降低并发），部分分享仅允许在线预览而不允许下载。",
  };

  /** 同一 token 的 access_token 与刷新结果在进程内共享（避免每个文件都刷新一次） */
  private tokenCache = new Map<string, { accessToken: string; expiresAt: number }>();
  /** 账号 drive_id 缓存（来自 /v2/user/get），避免个人盘列表/下载误用不存在的 "resource" */
  private driveCache = new Map<string, { defaultDriveId: string; resourceDriveId: string; ts: number }>();

  private staticHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return {
      "User-Agent": WEB_UA,
      Origin: WEB_SITE,
      Referer: `${WEB_SITE}/`,
      Accept: "application/json, text/plain, */*",
      "Content-Type": "application/json",
      ...extra,
    };
  }

  /**
   * 从账号里取出 refresh_token / access_token / Cookie。
   * 兼容所有常见粘贴方式：
   *  - 结构化字段 refreshToken / refresh_token / accessToken / access_token / token；
   *  - secret.token 为整段 token JSON（网页登录 localStorage 抓取）；
   *  - Cookie 字段是 refresh_token=xxx / access_token=xxx / token=xxx；
   *  - Cookie 字段直接是整段 token JSON、裸 refresh_token（非 JWT）或裸 access_token（JWT）。
   */
  private credentials(ctx: AdapterContext): { refreshToken: string; accessToken: string; cookie: string } {
    // 防御性边界：只使用属于阿里云盘自己的账号凭证，避免调用方传错账号时把其它网盘 Cookie/Token 发到阿里云盘
    const s = ctx.account && ctx.account.provider === this.meta.id ? ctx.account.secret || {} : {};
    const cookie = String(s.cookie || "").trim();
    let refreshToken = "";
    let accessToken = "";
    const setRefresh = (v: unknown) => {
      const t = String(v ?? "").trim();
      if (t && !refreshToken) refreshToken = t;
    };
    const setAccess = (v: unknown) => {
      const t = String(v ?? "").trim();
      if (t && !accessToken) accessToken = t;
    };
    const looksJwt = (v: string) => /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v.trim());
    const tryParseJson = (text: string): boolean => {
      const t = String(text || "").trim();
      if (!t.startsWith("{")) return false;
      try {
        const j = JSON.parse(t);
        if (!j || typeof j !== "object") return false;
        const rt = String(j.refresh_token || j.refreshToken || "").trim();
        const at = String(j.access_token || j.accessToken || "").trim();
        if (!rt && !at) return false;
        if (rt) setRefresh(rt);
        if (at) setAccess(at);
        return true;
      } catch {
        return false;
      }
    };
    const ingestValue = (raw: string, hint: "refresh" | "access" | "auto") => {
      const val = String(raw || "").trim();
      if (!val) return;
      if (tryParseJson(val)) return;
      let decoded = val;
      try {
        decoded = decodeURIComponent(val);
      } catch {
        /* 保留原值 */
      }
      if (tryParseJson(decoded)) return;
      const bare = decoded.replace(/^Bearer\s+/i, "").trim();
      if (!bare) return;
      if (hint === "refresh") setRefresh(bare);
      else if (hint === "access") setAccess(bare);
      else if (looksJwt(bare)) setAccess(bare);
      else setRefresh(bare);
    };

    if (s.refreshToken) ingestValue(s.refreshToken, "refresh");
    if (s.refresh_token) ingestValue(s.refresh_token, "refresh");
    if (s.accessToken) ingestValue(s.accessToken, "access");
    if (s.access_token) ingestValue(s.access_token, "access");
    if (s.token) ingestValue(s.token, "auto");

    if (cookie && !refreshToken && !accessToken) {
      if (!tryParseJson(cookie)) {
        let matchedPair = false;
        for (const part of cookie.split(";")) {
          const idx = part.indexOf("=");
          if (idx <= 0) continue;
          const key = part.slice(0, idx).trim().toLowerCase();
          const val = part.slice(idx + 1).trim();
          if (!val) continue;
          if (key === "refresh_token" || key === "refreshtoken") {
            matchedPair = true;
            ingestValue(val, "refresh");
          } else if (key === "access_token" || key === "accesstoken" || key === "token" || key === "authorization") {
            matchedPair = true;
            ingestValue(val, "access");
          }
        }
        // 只有整段 Cookie 本身就是一枚「裸 token」时才按 token 处理；
        // 普通 Cookie 串（如 ctoken=...; foo=bar）不能拿去请求 /v2/account/token。
        if (!matchedPair && /^[A-Za-z0-9._~+/=-]{20,}$/.test(cookie) && !cookie.includes(";")) {
          ingestValue(cookie, "auto");
        }
      }
    }
    return { refreshToken, accessToken, cookie };
  }

  private tokenCacheKey(ctx: AdapterContext): string {
    const { refreshToken, accessToken } = this.credentials(ctx);
    if (refreshToken) return `rt:${refreshToken.slice(-16)}`;
    if (accessToken) return `at:${accessToken.slice(-16)}`;
    return "none";
  }

  /** 用 refresh_token 换 access_token（每进程缓存到过期前 5 分钟） */
  private async accessToken(ctx: AdapterContext): Promise<string> {
    const { refreshToken, accessToken } = this.credentials(ctx);
    if (refreshToken) {
      const key = this.tokenCacheKey(ctx);
      const cached = this.tokenCache.get(key);
      if (cached && cached.expiresAt > Date.now()) return cached.accessToken;
      const res = await ctx.http.request<any>(`${API_BASE}/v2/account/token`, {
        method: "POST",
        headers: this.staticHeaders(),
        body: JSON.stringify({ refresh_token: refreshToken, grant_type: "refresh_token" }),
        timeoutMs: 20000,
        responseType: "json",
      });
      const err = apiErrorCode(res.data, res.status);
      if (err || !res.data?.access_token) {
        throw new AdapterError(
          "AUTH_REQUIRED",
          `阿里云盘登录态刷新失败：${messageForCode(err || "", "refresh_token 无效或已过期")} 请重新登录阿里云盘账号。`,
        );
      }
      const ttl = Number(res.data.expires_in || 7200) * 1000 - 5 * 60 * 1000;
      this.tokenCache.set(key, { accessToken: String(res.data.access_token), expiresAt: Date.now() + Math.max(ttl, 60_000) });
      return String(res.data.access_token);
    }
    if (accessToken) return accessToken;
    throw new AdapterError("AUTH_REQUIRED", "该操作需要登录阿里云盘账号，请在「账号中心」添加账号（refresh_token 或 access_token）。");
  }

  private async withAccessToken<T>(ctx: AdapterContext, fn: (token: string) => Promise<T>, retried = false): Promise<T> {
    const token = await this.accessToken(ctx);
    try {
      return await fn(token);
    } catch (e) {
      // access_token 过期时只清当前账号的 token 缓存并重试一次（不误伤其它账号）
      if (!retried && e instanceof AdapterError && e.code === "AUTH_REQUIRED") {
        this.tokenCache.delete(this.tokenCacheKey(ctx));
        return this.withAccessToken(ctx, fn, true);
      }
      throw e;
    }
  }

  /** 调用 /v2/user/get 读取用户信息；区分登录失效与限流/服务端等瞬时错误 */
  private async fetchUserInfo(ctx: AdapterContext, token: string): Promise<any> {
    const res = await ctx.http.request<any>(`${API_BASE}/v2/user/get`, {
      method: "POST",
      headers: this.staticHeaders({ Authorization: `Bearer ${token}`, "X-Canary": CANARY }),
      body: "{}",
      timeoutMs: 20000,
      responseType: "json",
    });
    const err = apiErrorCode(res.data, res.status);
    if (err) {
      if (isTokenInvalidCode(err)) throw new AdapterError("AUTH_REQUIRED", messageForCode(err, "账号信息读取失败"));
      throw new AdapterError("ALIYUN_API_ERROR", messageForCode(err, "读取阿里云盘账号信息失败"));
    }
    return res.data;
  }

  /** 读取并缓存真实 drive_id：resource_drive_id 对应网页「全部文件」，default_drive_id 用于转存目标 */
  private async getDriveInfo(ctx: AdapterContext, token: string): Promise<{ defaultDriveId: string; resourceDriveId: string }> {
    const key = this.tokenCacheKey(ctx);
    const cached = this.driveCache.get(key);
    if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
      return { defaultDriveId: cached.defaultDriveId, resourceDriveId: cached.resourceDriveId };
    }
    const info = await this.fetchUserInfo(ctx, token);
    return this.cacheDriveInfo(ctx, info);
  }

  private cacheDriveInfo(ctx: AdapterContext, info: any): { defaultDriveId: string; resourceDriveId: string } {
    const defaultDriveId = String(info?.default_drive_id || info?.defaultDriveId || "").trim();
    const resourceDriveId = String(info?.resource_drive_id || info?.resourceDriveId || "").trim() || defaultDriveId;
    const resolvedDefault = defaultDriveId || resourceDriveId;
    if (!resolvedDefault) {
      throw new AdapterError("ALIYUN_NO_DRIVE", "无法确定阿里云盘默认存储空间（drive_id 为空），请重新登录账号后再试。");
    }
    this.driveCache.set(this.tokenCacheKey(ctx), {
      defaultDriveId: resolvedDefault,
      resourceDriveId: resourceDriveId || resolvedDefault,
      ts: Date.now(),
    });
    return { defaultDriveId: resolvedDefault, resourceDriveId: resourceDriveId || resolvedDefault };
  }

  async validateAccount(ctx: AdapterContext) {
    const { refreshToken, accessToken, cookie } = this.credentials(ctx);
    if (!refreshToken && !accessToken) {
      return {
        ok: false,
        message: cookie
          ? "Cookie 里没有可用的阿里云盘登录令牌，请复制 Local Storage 中 token 的 refresh_token 或 access_token。"
          : "未填写阿里云盘登录凭证：请粘贴 refresh_token（推荐）或 access_token。",
      };
    }
    try {
      const info = await this.withAccessToken(ctx, (token) => this.fetchUserInfo(ctx, token));
      const hasIdentity = Boolean(
        String(info?.nick_name || info?.nickname || info?.user_name || info?.name || "").trim() ||
        info?.default_drive_id || info?.resource_drive_id || info?.user_id || info?.member_id,
      );
      if (!hasIdentity) {
        return { ok: false, message: "阿里云盘返回了空账号信息，请确认登录凭证有效后重试。" };
      }
      // 校验通过时顺手缓存 drive_id，供后续个人盘列表/下载直接使用
      try {
        this.cacheDriveInfo(ctx, info);
      } catch {
        /* 没有 drive_id 时延迟到具体操作再报错 */
      }
      const nickname = String(info?.nick_name || info?.nickname || info?.user_name || info?.name || "").trim();
      return {
        ok: true,
        ...(nickname ? { nickname } : {}),
        ...(typeof info?.avatar === "string" && info.avatar ? { avatar: info.avatar } : {}),
      };
    } catch (e: any) {
      return { ok: false, message: String(e?.message || e || "阿里云盘账号校验失败") };
    }
  }

  /** 从分享链接里取 share_id（4~64 位字母数字） */
  shareKeyFromUrl(url: string): string {
    const raw = String(url || "").trim();
    let u: URL;
    try {
      u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      throw new AdapterError("INVALID_URL", "阿里云盘分享链接格式不正确。");
    }
    if (!isAliyunShareHost(u.hostname)) {
      throw new AdapterError("INVALID_URL", "这不是阿里云盘分享链接（仅支持 alipan.com / aliyundrive.com）。");
    }
    const m = /\/s\/([A-Za-z0-9_-]+)/.exec(u.pathname);
    if (m) return m[1];
    const q = u.searchParams.get("share_id") || u.searchParams.get("shareId");
    if (q && /^[A-Za-z0-9_-]{4,64}$/.test(q.trim())) return q.trim();
    throw new AdapterError("INVALID_URL", "无法从链接中识别阿里云盘分享 ID，链接应形如 https://www.alipan.com/s/xxxxxxxx。");
  }

  /** 匿名读取分享基本信息（无需登录，也无需提取码） */
  async getShareInfo(ctx: AdapterContext, shareKey: string): Promise<any> {
    const attempts: Array<{ path: string; body: unknown }> = [
      { path: "/adrive/v3/share_link/get_share_by_anonymous", body: { share_id: shareKey } },
      { path: "/adrive/v2/share_link/get_share_by_anonymous", body: { share_id: shareKey } },
    ];
    let lastErr: string = "";
    for (const attempt of attempts) {
      const res = await ctx.http.request<any>(`${API_BASE}${attempt.path}`, {
        method: "POST",
        headers: this.staticHeaders({ "X-Canary": CANARY }),
        body: JSON.stringify(attempt.body),
        timeoutMs: 20000,
        responseType: "json",
      });
      const err = apiErrorCode(res.data, res.status);
      if (!err) return res.data;
      lastErr = err;
      // 只有「接口不存在」才换下一个路径重试，其余错误直接按业务错误报出
      if (!/NotFound|uri\(.*\) not exist|HTTP_404/i.test(err)) break;
    }
    throw new AdapterError("ALIYUN_SHARE_NOT_FOUND", messageForCode(lastErr, "读取阿里云盘分享信息失败。"));
  }

  /** 用提取码换 share_token（提取码错误会明确抛 SHARE_PWD_WRONG） */
  private async shareToken(ctx: AdapterContext, shareKey: string, pwd: string): Promise<{ shareToken: string; expiresAt: number }> {
    const res = await ctx.http.request<any>(`${API_BASE}/v2/share_link/get_share_token`, {
      method: "POST",
      headers: this.staticHeaders({ "X-Canary": CANARY }),
      body: JSON.stringify({ share_id: shareKey, "share_pwd": pwd || "" }),
      timeoutMs: 20000,
      responseType: "json",
    });
    const err = apiErrorCode(res.data, res.status);
    if (err) {
      if (/PasswordWrong|SharePwdWrong|IncorrectPassword|password/i.test(err)) {
        throw new AdapterError("SHARE_PWD_WRONG", "阿里云盘提取码错误，请核对后重试。");
      }
      throw new AdapterError("ALIYUN_SHARE_TOKEN_FAIL", messageForCode(err, "获取分享令牌失败。"));
    }
    const token = String(res.data?.share_token || "").trim();
    if (!token) {
      throw new AdapterError("ALIYUN_SHARE_TOKEN_FAIL", "阿里云盘未返回分享令牌（share_token），请稍后重试。");
    }
    const ttl = Number(res.data?.expires_in || 7200) * 1000;
    return { shareToken: token, expiresAt: Date.now() + Math.max(ttl - 300_000, 60_000) };
  }

  /** 分享内某目录的一页（网页端分享接口） */
  private async listSharePage(
    ctx: AdapterContext,
    shareKey: string,
    shareToken: string,
    parentFileId: string,
    marker?: string,
  ): Promise<{ items: any[]; nextMarker: string; driveId?: string }> {
    const body: Record<string, unknown> = {
      share_id: shareKey,
      parent_file_id: parentFileId || "root",
      limit: PAGE_SIZE,
      order_by: "name",
      order_direction: "ASC",
      fields: "*",
      url_expire_sec: 14400,
      image_thumbnail_process: "image/resize,w_400/format,jpeg",
      image_url_process: "image/resize,w_1920/format,jpeg",
      video_thumbnail_process: "video/snapshot,t_1000,f_jpg,ar_auto,w_300",
    };
    if (marker) body.marker = marker;
    let res: Awaited<ReturnType<typeof ctx.http.request<any>>>;
    try {
      res = await ctx.http.request<any>(`${API_BASE}/adrive/v2/file/list_by_share`, {
        method: "POST",
        headers: this.staticHeaders({ "X-Canary": CANARY, "x-share-token": shareToken }),
        body: JSON.stringify(body),
        timeoutMs: 25000,
        responseType: "json",
      });
    } catch {
      throw new AdapterError("ALIYUN_NETWORK_ERROR", "请求阿里云盘分享目录失败，请检查网络连接后重试。");
    }
    const err = apiErrorCode(res.data, res.status);
    if (err) {
      if (/ShareLinkTokenInvalid|InvalidShareToken/i.test(err)) {
        throw new AdapterError("SHARE_TOKEN_EXPIRED", "阿里云盘分享令牌已过期，请重新解析该分享。");
      }
      throw new AdapterError("ALIYUN_LIST_FAIL", messageForCode(err, "读取阿里云盘分享目录失败。"));
    }
    const items: any[] = Array.isArray(res.data?.items) ? res.data.items : [];
    return { items, nextMarker: String(res.data?.next_marker || ""), driveId: String(res.data?.drive_id || "") };
  }

  /** 一次性拉完某个目录的全部分页；达到页数上限时标记 truncated 供上层提示 */
  private async listShareAll(
    ctx: AdapterContext,
    shareKey: string,
    shareToken: string,
    parentFileId: string,
  ): Promise<{ items: any[]; truncated: boolean; driveId: string }> {
    const out: any[] = [];
    let marker = "";
    let driveId = "";
    let truncated = false;
    const MAX_PAGES = 30;
    for (let page = 0; page < MAX_PAGES; page++) {
      const { items, nextMarker, driveId: pageDriveId } = await this.listSharePage(ctx, shareKey, shareToken, parentFileId, marker || undefined);
      if (!driveId && pageDriveId) driveId = pageDriveId;
      out.push(...items);
      if (!nextMarker || items.length === 0) break;
      if (page === MAX_PAGES - 1) truncated = true;
      marker = nextMarker;
    }
    return { items: out, truncated, driveId };
  }

  private mapItem(item: any, parentId: string, provider: string): RemoteFile {
    const fileId = String(item?.file_id || item?.fileId || "");
    const isDir = String(item?.type || "") === "folder";
    return {
      id: fileId,
      parentId,
      name: String(item?.name || "未命名"),
      isDir,
      size: Number(item?.size || 0) || 0,
      mimeType: typeof item?.mime_type === "string" ? item.mime_type : undefined,
      modifiedAt: parseTime(item?.updated_at),
      provider,
      meta: {
        fileId,
        shareId: String(item?.share_id || ""),
        driveId: String(item?.drive_id || ""),
        type: isDir ? "folder" : "file",
        category: item?.category,
      },
    };
  }

  private normalizeShareRoot(items: any[]): any[] {
    const cleaned = items.filter((it) => {
      const type = String(it?.type || "");
      // 安卓备份目录在上层不可见，列表里偶尔会出现一个特殊撑位条目
      return Boolean(it?.file_id) && type !== "folder_set_hidden" && String(it?.name || "") !== "The hidden folder";
    });
    // 分享只有 1 个文件夹时，阿里云盘的网页端直接展示文件夹内的内容，这里保持「展示分享根」的语义：
    // 直接返回该文件夹本身，用户点进去即可，避免静默展开导致层级丢失。
    return cleaned;
  }

  async parseShare(ctx: AdapterContext, url: string, pwd?: string) {
    const shareKey = this.shareKeyFromUrl(url);
    const passcode = pickPasscode(url, pwd);
    const info = await this.getShareInfo(ctx, shareKey);
    const title = String(info?.share_name || info?.display_name || "").trim() || `阿里云盘分享-${shareKey}`;
    const owner = String(info?.creator_name || "").trim() || undefined;

    const { shareToken, expiresAt } = await this.shareToken(ctx, shareKey, passcode);
    const { items: rawItems, truncated, driveId: listDriveId } = await this.listShareAll(ctx, shareKey, shareToken, "root");
    const items = this.normalizeShareRoot(rawItems);
    const files = items.map((it) => this.mapItem(it, "root", this.meta.id));

    const context: Omit<ShareContext, "accountId"> = {
      provider: "aliyun",
      shareKey,
      ...(passcode ? { pwd: passcode } : {}),
      raw: {
        shareToken,
        shareTokenExpiresAt: expiresAt,
        driveId: String(info?.drive_id || listDriveId || rawItems[0]?.drive_id || ""),
        title,
        owner: owner || "",
        pwd: passcode,
      },
    };
    return {
      context,
      title,
      ...(owner ? { owner } : {}),
      files,
      ...(truncated ? { warnings: ["分享目录超过 3000 项，仅展示前 3000 项，剩余内容请在网盘网页端查看。"] } : {}),
    };
  }

  /** 分享令牌可能过期：过期前自动用原提取码重新换取 */
  private async ensureShareToken(ctx: AdapterContext, context: ShareContext): Promise<string> {
    const cached = String(context.raw.shareToken || "");
    const expiresAt = Number(context.raw.shareTokenExpiresAt || 0);
    if (cached && expiresAt > Date.now() + 60_000) return cached;
    const passcode = String(context.pwd || context.raw.pwd || "");
    const { shareToken, expiresAt: next } = await this.shareToken(ctx, context.shareKey, passcode);
    context.raw.shareToken = shareToken;
    context.raw.shareTokenExpiresAt = next;
    return shareToken;
  }

  async listShareChildren(ctx: AdapterContext, context: ShareContext, folderId?: string): Promise<RemoteFile[]> {
    const shareToken = await this.ensureShareToken(ctx, context);
    const parent = folderId && folderId !== "root" ? folderId : "root";
    const { items } = await this.listShareAll(ctx, context.shareKey, shareToken, parent);
    return this.normalizeShareRoot(items).map((it) => this.mapItem(it, parent, this.meta.id));
  }

  private async shareDownloadUrl(
    ctx: AdapterContext,
    context: ShareContext,
    item: RemoteFile,
    shareToken: string,
  ): Promise<string> {
    const fieldErr = (code: string) => messageForCode(code, "获取阿里云盘分享直链失败。");
    const body: Record<string, unknown> = {
      share_id: context.shareKey,
      file_id: String(item.meta?.fileId || item.id),
      expire_sec: 900,
    };
    const driveId = String(item.meta?.driveId || context.raw.driveId || "");
    if (driveId) body.drive_id = driveId;
    let res: Awaited<ReturnType<typeof ctx.http.request<any>>>;
    try {
      res = await ctx.http.request<any>(`${API_BASE}/v2/file/get_share_link_download_url`, {
        method: "POST",
        headers: this.staticHeaders({ "X-Canary": CANARY, "x-share-token": shareToken }),
        body: JSON.stringify(body),
        timeoutMs: 25000,
        responseType: "json",
      });
    } catch {
      throw new AdapterError("ALIYUN_NETWORK_ERROR", "请求阿里云盘分享直链接口失败，请稍后重试。");
    }
    const err = apiErrorCode(res.data, res.status);
    if (err) {
      if (/ShareLinkTokenInvalid|InvalidShareToken/i.test(err)) {
        throw new AdapterError("SHARE_TOKEN_EXPIRED", "阿里云盘分享令牌已过期，请重新解析该分享。");
      }
      throw new AdapterError("ALIYUN_DOWNLOAD_URL_FAILED", fieldErr(err));
    }
    const url = String(res.data?.download_url || res.data?.url || "").trim();
    if (!url) {
      throw new AdapterError(
        "ALIYUN_NO_DOWNLOAD_URL",
        `「${item.name}」未返回下载地址：分享者可能关闭了在线下载权限，或该文件需要先转存到自己网盘。`,
      );
    }
    return url;
  }

  async getShareDownloadLinks(ctx: AdapterContext, context: ShareContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const out: DownloadLinkInfo[] = [];
    for (const item of items) {
      if (item.isDir) continue;
      const shareToken = await this.ensureShareToken(ctx, context);
      const url = await this.shareDownloadUrl(ctx, context, item, shareToken);
      out.push({
        url,
        fileName: item.name,
        size: item.size || undefined,
        canRange: true,
        kind: "http",
        headers: {
          // 阿里云盘 CDN 做 Referer 防盗链，空 Referer 也可用；这里统一带官网 Referer 更稳
          "User-Agent": WEB_UA,
          Referer: `${WEB_SITE}/`,
        },
      });
    }
    return out;
  }

  async saveShareItems(
    ctx: AdapterContext,
    context: ShareContext,
    items: RemoteFile[],
    targetDir: string,
  ): Promise<SaveShareResult> {
    const toDir = normalizeAliyunTargetDir(targetDir);
    if (!items.length) {
      return { ok: true, savedCount: 0, targetDir: toDir, message: "没有需要转存的文件。" };
    }
    const shareToken = await this.ensureShareToken(ctx, context);
    const rawDrive = String(context.raw.driveId || "");

    let savedCount = 0;
    const failures: string[] = [];
    // 目标盘 ID 需要从用户自己的账号里取（转存要求 to_drive_id）；优先用缓存的真实 drive_id
    let token = await this.accessToken(ctx);
    let driveInfo: { defaultDriveId: string; resourceDriveId: string };
    try {
      driveInfo = await this.getDriveInfo(ctx, token);
    } catch (e) {
      if (e instanceof AdapterError && e.code === "AUTH_REQUIRED") {
        this.tokenCache.delete(this.tokenCacheKey(ctx));
        token = await this.accessToken(ctx);
        driveInfo = await this.getDriveInfo(ctx, token);
      } else {
        throw e;
      }
    }
    const toDriveId = driveInfo.defaultDriveId || driveInfo.resourceDriveId;
    if (!toDriveId) throw new AdapterError("ALIYUN_NO_DRIVE", "无法确定阿里云盘默认存储空间，暂时无法转存。");

    type CopyAttempt = { ok?: boolean; authError?: string; failure?: string; networkError?: boolean };
    for (const item of items) {
      const body: Record<string, unknown> = {
        share_id: context.shareKey,
        file_id: String(item.meta?.fileId || item.id),
        to_drive_id: toDriveId,
        to_parent_file_id: toDir,
        auto_rename: true,
      };
      if (rawDrive) body.share_drive_id = rawDrive;
      const copyOnce = async (): Promise<CopyAttempt> => {
        let res: Awaited<ReturnType<typeof ctx.http.request<any>>>;
        try {
          res = await ctx.http.request<any>(`${API_BASE}/v2/file/copy`, {
            method: "POST",
            headers: this.staticHeaders({ Authorization: `Bearer ${token}`, "X-Canary": CANARY, "x-share-token": shareToken }),
            body: JSON.stringify(body),
            timeoutMs: 25000,
            responseType: "json",
          });
        } catch {
          return { networkError: true };
        }
        const err = apiErrorCode(res.data, res.status);
        if (!err) return { ok: true };
        if (isTokenInvalidCode(err)) return { authError: err };
        return { failure: messageForCode(err, "转存失败") };
      };

      let attempt = await copyOnce();
      if (attempt.authError) {
        // token 在批量中途过期：只刷新一次 token 并重试当前项，绝不重跑整批（否则已成功的文件会被重复 copy、计数也会翻倍）
        this.tokenCache.delete(this.tokenCacheKey(ctx));
        token = await this.accessToken(ctx);
        attempt = await copyOnce();
      }
      if (attempt.ok) {
        savedCount += 1;
      } else if (attempt.authError) {
        failures.push(`${item.name}：${messageForCode(attempt.authError, "阿里云盘登录态已失效")}`);
      } else if (attempt.failure) {
        failures.push(`${item.name}：${attempt.failure}`);
      } else {
        failures.push(`${item.name}：网络异常，请稍后重试`);
      }
    }

    const ok = savedCount > 0 && failures.length === 0;
    return {
      ok,
      savedCount,
      targetDir: toDir,
      message: failures.length
        ? `已转存 ${savedCount} 项，${failures.length} 项失败：${failures.slice(0, 3).join("；")}`
        : `已转存 ${savedCount} 项到目标目录。`,
    };
  }

  /** 个人盘列表（需要 access_token） */
  private async listDrivePage(
    ctx: AdapterContext,
    token: string,
    driveId: string,
    parentFileId: string,
    marker?: string,
  ): Promise<{ items: any[]; nextMarker: string }> {
    const body: Record<string, unknown> = {
      drive_id: driveId,
      parent_file_id: parentFileId || "root",
      limit: PAGE_SIZE,
      all: false,
      image_thumbnail_process: "image/resize,w_400/format,jpeg",
      image_url_process: "image/resize,w_1920/format,jpeg",
      video_thumbnail_process: "video/snapshot,t_1000,f_jpg,ar_auto,w_300",
      fields: "*",
      order_by: "name",
      order_direction: "ASC",
    };
    if (marker) body.marker = marker;
    const res = await ctx.http.request<any>(`${API_BASE}/adrive/v2/file/list`, {
      method: "POST",
      headers: this.staticHeaders({ Authorization: `Bearer ${token}`, "X-Canary": CANARY }),
      body: JSON.stringify(body),
      timeoutMs: 25000,
      responseType: "json",
    });
    const err = apiErrorCode(res.data, res.status);
    if (err) throw new AdapterError("ALIYUN_LIST_FAIL", messageForCode(err, "读取阿里云盘目录失败。"));
    return {
      items: Array.isArray(res.data?.items) ? res.data.items : [],
      nextMarker: String(res.data?.next_marker || ""),
    };
  }

  async listAccountFiles(ctx: AdapterContext, pathOrFolderId: string) {
    const parentFileId = (pathOrFolderId || "").trim();
    const folderId = !parentFileId || parentFileId === "/" || parentFileId === "0" ? "root" : parentFileId;
    return this.withAccessToken(ctx, async (token) => {
      const driveInfo = await this.getDriveInfo(ctx, token);
      const driveId = String(ctx.account?.extra?.driveId || driveInfo.resourceDriveId || driveInfo.defaultDriveId);
      if (!driveId) throw new AdapterError("ALIYUN_NO_DRIVE", "无法确定阿里云盘存储空间 ID，请重新登录账号后再试。");
      const files: RemoteFile[] = [];
      let marker = "";
      for (let page = 0; page < 30; page++) {
        const res = await this.listDrivePage(ctx, token, driveId, folderId, marker || undefined);
        for (const it of res.items) {
          const mapped = this.mapItem(it, folderId, this.meta.id);
          if (!mapped.meta?.driveId) mapped.meta = { ...(mapped.meta || {}), driveId };
          files.push(mapped);
        }
        if (!res.nextMarker || res.items.length === 0) break;
        marker = res.nextMarker;
      }
      return { files, folderId };
    });
  }

  async getAccountFileDownloadLinks(ctx: AdapterContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    return this.withAccessToken(ctx, async (token) => {
      const driveInfo = await this.getDriveInfo(ctx, token);
      const fallbackDriveId = String(ctx.account?.extra?.driveId || driveInfo.resourceDriveId || driveInfo.defaultDriveId);
      const out: DownloadLinkInfo[] = [];
      for (const item of items) {
        if (item.isDir) continue;
        const driveId = String(item.meta?.driveId || fallbackDriveId);
        if (!driveId) throw new AdapterError("ALIYUN_NO_DRIVE", "无法确定阿里云盘存储空间 ID，请重新登录账号后再试。");
        const res = await ctx.http.request<any>(`${API_BASE}/v2/file/get_download_url`, {
          method: "POST",
          headers: this.staticHeaders({ Authorization: `Bearer ${token}`, "X-Canary": CANARY }),
          body: JSON.stringify({ drive_id: driveId, file_id: String(item.meta?.fileId || item.id), expire_sec: 900 }),
          timeoutMs: 25000,
          responseType: "json",
        });
        const err = apiErrorCode(res.data, res.status);
        if (err) throw new AdapterError("ALIYUN_DOWNLOAD_URL_FAILED", messageForCode(err, `获取「${item.name}」下载地址失败`));
        const url = String(res.data?.url || res.data?.download_url || "").trim();
        if (!url) throw new AdapterError("ALIYUN_NO_DOWNLOAD_URL", `「${item.name}」未返回下载地址。`);
        out.push({
          url,
          fileName: item.name,
          size: item.size || undefined,
          canRange: true,
          kind: "http",
          headers: { "User-Agent": WEB_UA, Referer: `${WEB_SITE}/` },
        });
      }
      return out;
    });
  }
}

/** 供测试和其他模块复用的 Cookie 合并小工具（阿里云盘网页登录后可能下发 token cookie） */
export function mergeAliyunCookies(existing: string, setCookie: string[]): string {
  return mergeCookieString(existing, setCookie);
}
