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
  if (/AccessTokenInvalid|TokenExpired|InvalidParameter\.AccessToken|need_login|UserNotLogin/i.test(c)) {
    return "阿里云盘登录态无效或已过期，请重新登录阿里云盘账号（或更新 refresh_token）。";
  }
  if (/ShareLinkNumberLimit/i.test(c)) return "该分享访问次数已达上限，请稍后再试。";
  if (/TooManyRequests|Throttling/i.test(c)) return "阿里云盘请求过于频繁，已触发限流，请稍后重试。";
  if (/Forbidden|NoPermission|ShareLinkForbidden/i.test(c)) return "分享者未开放在线查看或下载权限。";
  if (/PasswordWrong|SharePwdWrong|IncorrectPassword/i.test(c)) return "提取码错误，请核对后重试。";
  return fallback;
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
  const code = json.code !== undefined && json.code !== null ? String(json.code) : "";
  if (code === "" || code === "0" || code === "200" || code === "OK" || code === "success") return null;
  if (/^\d+$/.test(code)) {
    const n = Number(code);
    if (n === 0 || n === 200) return null;
    return httpStatus >= 400 ? code : code;
  }
  return code;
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

  /** 从账号里取出 refresh_token / access_token / Cookie */
  private credentials(ctx: AdapterContext): { refreshToken: string; accessToken: string; cookie: string } {
    const s = ctx.account?.secret || {};
    const cookie = (s.cookie || "").trim();
    const cookieToken = (() => {
      const m = /(?:^|;\s*)(?:token|TOKEN|access_token|refresh_token)=([^;]+)/.exec(cookie);
      if (!m) return "";
      try {
        return decodeURIComponent(m[1]);
      } catch {
        return m[1];
      }
    })();
    // 用户可能把整段 token JSON（{ refresh_token, access_token }）粘到 accessToken / token 字段
    const rawToken = (s.refreshToken || s.refresh_token || s.accessToken || s.token || "").trim();
    let refreshToken = "";
    let accessToken = "";
    const tryParseJson = (text: string): boolean => {
      const t = text.trim();
      if (!t.startsWith("{")) return false;
      try {
        const j = JSON.parse(t);
        refreshToken = String(j.refresh_token || j.refreshToken || "").trim();
        accessToken = String(j.access_token || j.accessToken || "").trim();
        return Boolean(refreshToken || accessToken);
      } catch {
        return false;
      }
    };
    if (rawToken && !tryParseJson(rawToken)) {
      if (s.refreshToken || s.refresh_token) refreshToken = rawToken;
      else accessToken = rawToken;
    }
    if (!refreshToken && !accessToken && cookieToken) {
      if (!tryParseJson(cookieToken)) accessToken = cookieToken;
    }
    return { refreshToken, accessToken, cookie };
  }

  /** 用 refresh_token 换 access_token（每进程缓存到过期前 5 分钟） */
  private async accessToken(ctx: AdapterContext): Promise<string> {
    const { refreshToken, accessToken } = this.credentials(ctx);
    if (refreshToken) {
      const key = `rt:${refreshToken.slice(-16)}`;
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
      // access_token 过期时强制清缓存重试一次
      if (!retried && e instanceof AdapterError && e.code === "AUTH_REQUIRED") {
        for (const [k] of this.tokenCache) this.tokenCache.delete(k);
        return this.withAccessToken(ctx, fn, true);
      }
      throw e;
    }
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
      const info = await this.withAccessToken(ctx, async (token) => {
        const res = await ctx.http.request<any>(`${API_BASE}/v2/user/get`, {
          method: "POST",
          headers: this.staticHeaders({ Authorization: `Bearer ${token}`, "X-Canary": CANARY }),
          body: "{}",
          timeoutMs: 20000,
          responseType: "json",
        });
        const err = apiErrorCode(res.data, res.status);
        if (err) throw new AdapterError("AUTH_REQUIRED", messageForCode(err, "账号信息读取失败"));
        return res.data;
      });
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
    try {
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      const m = /\/s\/([A-Za-z0-9_-]+)/.exec(u.pathname);
      if (m) return m[1];
      const q = u.searchParams.get("share_id") || u.searchParams.get("shareId");
      if (q) return q.trim();
    } catch {
      /* 落到正则兜底 */
    }
    const m = /\/s\/([A-Za-z0-9_-]{4,64})/.exec(raw);
    if (m) return m[1];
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

  /** 一次性拉完某个目录的全部分页 */
  private async listShareAll(ctx: AdapterContext, shareKey: string, shareToken: string, parentFileId: string): Promise<any[]> {
    const out: any[] = [];
    let marker = "";
    for (let page = 0; page < 30; page++) {
      const { items, nextMarker } = await this.listSharePage(ctx, shareKey, shareToken, parentFileId, marker || undefined);
      out.push(...items);
      if (!nextMarker || items.length === 0) break;
      marker = nextMarker;
    }
    return out;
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
    const rawItems = await this.listShareAll(ctx, shareKey, shareToken, "root");
    const items = this.normalizeShareRoot(rawItems);
    const files = items.map((it) => this.mapItem(it, "root", this.meta.id));

    const context: Omit<ShareContext, "accountId"> = {
      provider: "aliyun",
      shareKey,
      ...(passcode ? { pwd: passcode } : {}),
      raw: {
        shareToken,
        shareTokenExpiresAt: expiresAt,
        driveId: String(info?.drive_id || rawItems[0]?.drive_id || ""),
        title,
        owner: owner || "",
        pwd: passcode,
      },
    };
    return { context, title, ...(owner ? { owner } : {}), files };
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
    const items = await this.listShareAll(ctx, context.shareKey, shareToken, parent);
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
    await this.accessToken(ctx);
    if (!items.length) {
      return { ok: true, savedCount: 0, targetDir: targetDir || "root", message: "没有需要转存的文件。" };
    }
    const shareToken = await this.ensureShareToken(ctx, context);
    const toDir = (targetDir || "root").trim() || "root";
    const rawDrive = String(context.raw.driveId || "");

    let savedCount = 0;
    const failures: string[] = [];
    await this.withAccessToken(ctx, async (token) => {
      // 目标盘 ID 需要从用户自己的账号里取（转存要求 to_drive_id）
      let toDriveId = "";
      const driveRes = await ctx.http.request<any>(`${API_BASE}/v2/user/get`, {
        method: "POST",
        headers: this.staticHeaders({ Authorization: `Bearer ${token}`, "X-Canary": CANARY }),
        body: "{}",
        timeoutMs: 20000,
        responseType: "json",
      });
      const driveErr = apiErrorCode(driveRes.data, driveRes.status);
      if (driveErr) throw new AdapterError("AUTH_REQUIRED", messageForCode(driveErr, "读取阿里云盘账号信息失败"));
      toDriveId = String(driveRes.data?.default_drive_id || driveRes.data?.resource_drive_id || "");
      if (!toDriveId) throw new AdapterError("ALIYUN_NO_DRIVE", "无法确定阿里云盘默认存储空间，暂时无法转存。");

      for (const item of items) {
        const body: Record<string, unknown> = {
          share_id: context.shareKey,
          file_id: String(item.meta?.fileId || item.id),
          to_drive_id: toDriveId,
          to_parent_file_id: toDir,
          auto_rename: true,
        };
        if (rawDrive) body.share_drive_id = rawDrive;
        const res = await ctx.http.request<any>(`${API_BASE}/v2/file/copy`, {
          method: "POST",
          headers: this.staticHeaders({ Authorization: `Bearer ${token}`, "X-Canary": CANARY, "x-share-token": shareToken }),
          body: JSON.stringify(body),
          timeoutMs: 25000,
          responseType: "json",
        });
        const err = apiErrorCode(res.data, res.status);
        if (err) {
          failures.push(`${item.name}：${messageForCode(err, "转存失败")}`);
          continue;
        }
        savedCount += 1;
      }
      return savedCount;
    });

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
      const driveId = String(ctx.account?.extra?.driveId || "resource");
      const files: RemoteFile[] = [];
      let marker = "";
      for (let page = 0; page < 30; page++) {
        const res = await this.listDrivePage(ctx, token, driveId, folderId, marker || undefined);
        for (const it of res.items) files.push(this.mapItem(it, folderId, this.meta.id));
        if (!res.nextMarker || res.items.length === 0) break;
        marker = res.nextMarker;
      }
      return { files, folderId };
    });
  }

  async getAccountFileDownloadLinks(ctx: AdapterContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    return this.withAccessToken(ctx, async (token) => {
      const out: DownloadLinkInfo[] = [];
      for (const item of items) {
        if (item.isDir) continue;
        const driveId = String(item.meta?.driveId || ctx.account?.extra?.driveId || "resource");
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
