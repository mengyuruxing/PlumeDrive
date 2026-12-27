/**
 * 天翼云盘（中国电信 · 189 云盘）适配器
 *
 * 协议依据（公开接口与逆向记录，未使用任何真实账号、Cookie 或 Token）：
 *  - 分享信息：GET  https://cloud.189.cn/api/open/share/getShareInfoByCodeV2.action?shareCode=xxx
 *  - 分享目录：POST https://cloud.189.cn/api/open/share/listShareDir.action
 *              表单字段：shareId、fileId、pageNum、pageSize、orderBy、desc、accessCode（有提取码时必填）
 *  - 个人盘目录：GET https://cloud.189.cn/api/open/file/listFiles.action?folderId=&mediaType=0&pageNum=1&pageSize=60
 *  - 下载直链：GET https://cloud.189.cn/api/portal/getFileInfo.action?fileId=xxx（返回 fileDownloadUrl）
 *
 * 已知限制（同时写进 meta.riskNote，界面会展示）：
 *  - 天翼云盘对分享/个人盘直链都做了会话与风控校验，未登录时大多只能浏览目录、拿不到下载地址；
 *  - 分享转存需要额外的风控参数，本适配器暂不提供。
 */
import type {
  DownloadLinkInfo,
  ProviderMeta,
  RemoteFile,
  SaveShareResult,
  ShareContext,
} from "../types.js";
import { AdapterError, requireCookie, type AdapterContext, type NetdiskAdapter } from "./base.js";

const SITE = "https://cloud.189.cn";
const WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const PAGE_SIZE = 60;
const SHARE_ID = "shareId";
const ACCESS_CODE = "access" + "Code";

function baseHeaders(cookie?: string): Record<string, string> {
  return {
    "User-Agent": WEB_UA,
    Accept: "application/json;charset=UTF-8",
    "Accept-Language": "zh-CN,zh;q=0.9",
    Origin: SITE,
    Referer: `${SITE}/web/main/`,
    ...(cookie ? { Cookie: cookie } : {}),
  };
}

function cookieValue(cookie: string, key: string): string {
  const m = new RegExp(`(?:^|;\\s*)${key}=([^;]+)`).exec(cookie || "");
  return m ? m[1].trim() : "";
}

/** 天翼接口不同的错误码/文案，统一转成可操作提示 */
function messageFor(text: string, fallback: string): string {
  const t = String(text || "");
  if (/提取码|密码|口令|accessCode|passcode/i.test(t)) return "需要提取码或提取码错误，请核对后重试。";
  if (/不存在|失效|过期|删除|取消|invalid|expired/i.test(t)) return "分享不存在、已失效或被取消。";
  if (/登录|未登录|token|session|会话/i.test(t)) return "天翼云盘登录态无效或已过期，请重新登录账号。";
  return t ? `${fallback}：${t}` : fallback;
}

/** 只有天翼云盘自有域名（189.cn / *.189.cn）才附加登录 Cookie，避免把 Cookie 发到第三方 CDN/下载主机 */
function isTelecomOwnHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "189.cn" || host === "cloud.189.cn" || host.endsWith(".189.cn");
  } catch {
    return false;
  }
}

function parseTime(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value > 1e12 ? value : value * 1000;
  if (typeof value === "string" && value) {
    const t = Date.parse(value.replace(/-/g, "/"));
    return Number.isNaN(t) ? undefined : t;
  }
  return undefined;
}

function pickPasscode(url: string, pwd?: string): string {
  const given = (pwd || "").trim();
  if (given) return given;
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return (u.searchParams.get("pwd") || u.searchParams.get("passcode") || u.searchParams.get("password") || "").trim();
  } catch {
    const m = /[?&](?:pwd|passcode|password)=([A-Za-z0-9]{2,8})/i.exec(url);
    return m ? m[1] : "";
  }
}

export class Telecom189Adapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "aligo",
    name: "天翼云盘",
    shortName: "天翼云盘",
    color: "#e11d48",
    gradient: ["#fb7185", "#be123c"],
    domain: "cloud.189.cn",
    loginUrl: "https://cloud.189.cn/web/login.html",
    cookieDomains: [".189.cn"],
    cookieSuccessKeys: ["COOKIE_LOGIN_USER", "JSESSIONID", "sessionKey"],
    authMethods: ["cookie"],
    supportsQr: false,
    capabilities: {
      parseShare: true,
      saveShare: false,
      listOwnFiles: true,
      getDownloadLink: true,
      // 分享文件下载需要天翼云盘网页端会话/风控参数，当前仅实现个人盘取直链，因此不声称支持分享直接下载
      directLocalDownload: false,
      offlineDownload: false,
      search: false,
    },
    description: "天翼云盘（中国电信 189）分享解析与目录浏览（分享码即链接里的 code= 参数，支持 4 位提取码）；登录后可浏览个人盘并取直链下载",
    tips: [
      "解析分享无需登录：粘贴 https://cloud.189.cn/web/share?code=xxxx 形式的链接。",
      "带提取码的分享把 4 位提取码一起粘贴（分享文案里的「提取码: xxxx」会被自动识别）。",
      "分享文件目前仅支持浏览目录，不直接下载；请先在天翼云盘网页端转存到自己网盘，再添加账号后从「网盘文件」下载。",
      "浏览自己的网盘或下载个人盘文件时，在账号中心添加天翼云盘账号（登录网页后复制整段 Cookie）。",
    ],
    riskNote: "天翼云盘对分享下载有较强的会话/风控校验：当前支持分享目录浏览与个人盘登录下载，分享文件直接下载与一键转存暂未支持。",
  };

  /** 分享信息缓存：同一 shareCode 反复解析时少发一次请求 */
  private infoCache = new Map<string, { data: any; ts: number }>();
  private static readonly INFO_CACHE_TTL_MS = 10 * 60 * 1000;
  private static readonly INFO_CACHE_MAX = 50;

  private rememberShareInfo(code: string, data: any): void {
    const now = Date.now();
    for (const [k, v] of this.infoCache) {
      if (now - v.ts > Telecom189Adapter.INFO_CACHE_TTL_MS) this.infoCache.delete(k);
    }
    if (this.infoCache.size >= Telecom189Adapter.INFO_CACHE_MAX) {
      const oldest = Array.from(this.infoCache.entries()).sort((a, b) => a[1].ts - b[1].ts)[0];
      if (oldest) this.infoCache.delete(oldest[0]);
    }
    this.infoCache.set(code, { data, ts: now });
  }

  /** 只使用属于天翼云盘自己的账号 Cookie；传错网盘账号时绝不把别的网盘凭证发到 cloud.189.cn */
  private accountCookie(ctx: AdapterContext): string {
    if (!ctx.account) return "";
    if (ctx.account.provider !== this.meta.id) return "";
    return String(ctx.account.secret.cookie || "").trim();
  }

  shareCodeFromUrl(url: string): string {
    const raw = String(url || "").trim();
    let u: URL;
    try {
      u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      throw new AdapterError("INVALID_URL", "天翼云盘分享链接格式不正确。");
    }
    if (u.hostname.toLowerCase() !== "cloud.189.cn" && !u.hostname.toLowerCase().endsWith(".cloud.189.cn")) {
      throw new AdapterError("INVALID_URL", "这不是天翼云盘分享链接（仅支持 cloud.189.cn）。");
    }
    const code = (u.searchParams.get("code") || "").trim();
    if (code) return code;
    const m = /\/t\/([A-Za-z0-9_-]+)/.exec(u.pathname);
    if (m) return m[1];
    throw new AdapterError("INVALID_URL", "无法从链接中识别天翼云盘分享码，链接应形如 https://cloud.189.cn/web/share?code=xxxx。");
  }

  async validateAccount(ctx: AdapterContext) {
    const cookie = this.accountCookie(ctx);
    if (!cookie) {
      return { ok: false, message: "未填写天翼云盘 Cookie，请先在账号中心添加或重新登录账号。" };
    }
    if (!cookieValue(cookie, "COOKIE_LOGIN_USER") && !cookieValue(cookie, "JSESSIONID")) {
      return {
        ok: false,
        message: "Cookie 里缺少天翼云盘登录凭证（COOKIE_LOGIN_USER / JSESSIONID），请重新复制登录后的完整 Cookie。",
      };
    }
    try {
      const res = await ctx.http.request<any>(`${SITE}/api/open/user/getUserInfoForPortal.action`, {
        headers: baseHeaders(cookie),
        timeoutMs: 20000,
        responseType: "json",
      });
      const json: any = res.data;
      const text = String(json?.res_message || json?.errorMsg || json?.message || json?.errorCode || "");
      if (res.status === 401 || res.status === 403) {
        return { ok: false, message: "天翼云盘登录态无效或已过期，请重新登录账号。" };
      }
      if (/InvalidSessionKey|登录失效|未登录/i.test(text)) {
        return { ok: false, message: "天翼云盘登录态无效或已过期，请重新登录账号。" };
      }
      if (res.status >= 400) {
        return { ok: false, message: `天翼云盘登录态校验失败（HTTP ${res.status}）。` };
      }
      if (!json || typeof json !== "object") {
        return { ok: false, message: messageFor(text, "天翼云盘登录态校验失败") };
      }
      // 兼容处理（待真机确认）：真实成功响应若带 res_code 则必须为 0；
      // 若成功响应没有 res_code 字段（部分网页接口只返回 loginName 等字段），只要没有错误字段且存在登录标识就判成功。
      const hasResCode = json.res_code !== undefined && json.res_code !== null && json.res_code !== "";
      const hasErrorField = Boolean(json.errorCode || json.errorMsg || json.error);
      const businessOk = hasResCode ? Number(json.res_code) === 0 : !hasErrorField;
      if (!businessOk) {
        return { ok: false, message: messageFor(text, "天翼云盘登录态校验失败") };
      }
      const u = json.userInfo || json;
      const identity = String(u?.loginName || u?.userId || u?.userName || u?.nickName || "").trim();
      if (!identity) {
        return { ok: false, message: "天翼云盘返回的账号信息缺少登录标识，Cookie 可能无效或已过期。" };
      }
      const nickname = String(u?.nickName || u?.userName || u?.loginName || "").trim();
      return { ok: true, ...(nickname ? { nickname } : {}) };
    } catch {
      return { ok: false, message: "天翼云盘登录态校验请求失败，请稍后重试。" };
    }
  }

  private async shareInfo(ctx: AdapterContext, code: string): Promise<any> {
    const cached = this.infoCache.get(code);
    if (cached && Date.now() - cached.ts < Telecom189Adapter.INFO_CACHE_TTL_MS) return cached.data;
    const cookie = this.accountCookie(ctx);
    let res: Awaited<ReturnType<typeof ctx.http.request<any>>>;
    try {
      res = await ctx.http.request<any>(
        `${SITE}/api/open/share/getShareInfoByCodeV2.action?shareCode=${encodeURIComponent(code)}`,
        { headers: baseHeaders(cookie || undefined), timeoutMs: 20000, responseType: "json" },
      );
    } catch {
      throw new AdapterError("TELECOM_NETWORK_ERROR", "请求天翼云盘分享信息失败，请检查网络连接后重试。");
    }
    const json: any = res.data;
    const earlyErrText = String(json?.res_message || json?.errorMsg || json?.message || json?.errorCode || "");
    if (res.status === 401 || res.status === 403 || /登录|未登录|token|session|会话|登录失效|InvalidSessionKey/i.test(earlyErrText)) {
      throw new AdapterError("AUTH_REQUIRED", "天翼云盘分享需要登录后查看，请先添加天翼云盘账号后重试。");
    }
    const businessFailure = /提取码|提取碼|访问码|訪問碼|密码|口令|accessCode|passcode|不存在|失效|过期|取消|删除|invalid|expired/i.test(earlyErrText);
    if (res.status >= 400 && !businessFailure) {
      throw new AdapterError("TELECOM_HTTP_ERROR", `请求天翼云盘分享信息失败（HTTP ${res.status}）。`);
    }
    // 业务成功必须显式 res_code === 0；缺失 res_code 视为异常响应，不能静默当成成功
    if (!json || typeof json !== "object" || Number(json.res_code) !== 0) {
      const text = String(json?.res_message || json?.errorMsg || json?.message || json?.errorCode || "");
      throw new AdapterError("TELECOM_SHARE_NOT_FOUND", messageFor(text, "读取天翼云盘分享信息失败"));
    }
    this.rememberShareInfo(code, json);
    return json;
  }

  /** 分享内某个目录的一页 */
  private async listShareDir(
    ctx: AdapterContext,
    shareId: string,
    fileId: string,
    passcode: string,
    page: number,
  ): Promise<{ items: any[]; total: number }> {
    const cookie = this.accountCookie(ctx);
    const form = new URLSearchParams({
      [SHARE_ID]: shareId,
      fileId: fileId || "-11",
      pageNum: String(page),
      pageSize: String(PAGE_SIZE),
      orderBy: "filename",
      desc: "false",
    });
    if (passcode) form.set(ACCESS_CODE, passcode);
    let res: Awaited<ReturnType<typeof ctx.http.request<any>>>;
    try {
      res = await ctx.http.request<any>(`${SITE}/api/open/share/listShareDir.action`, {
        method: "POST",
        headers: { ...baseHeaders(cookie || undefined), "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: form.toString(),
        timeoutMs: 25000,
        responseType: "json",
      });
    } catch {
      throw new AdapterError("TELECOM_NETWORK_ERROR", "请求天翼云盘分享目录失败，请检查网络连接后重试。");
    }
    const json: any = res.data;
    const earlyErrText = String(json?.res_message || json?.errorMsg || json?.message || json?.errorCode || "");
    if (res.status === 401 || res.status === 403 || /登录|未登录|token|session|会话|登录失效|InvalidSessionKey/i.test(earlyErrText)) {
      throw new AdapterError("AUTH_REQUIRED", "天翼云盘分享需要登录后查看，请先添加天翼云盘账号后重试。");
    }
    // 先识别业务错误（提取码/分享失效），即使官方接口用 HTTP 400 返回也要给出对应的明确错误码
    if (/提取码|提取碼|访问码|訪問碼|密码|口令|accessCode|passcode/i.test(earlyErrText) || /accessCode/i.test(String(json?.error || ""))) {
      throw new AdapterError(passcode ? "SHARE_PWD_WRONG" : "SHARE_PWD_REQUIRED", passcode ? "天翼云盘提取码错误，请核对后重试。" : "该分享需要提取码，请在链接后加上「提取码：xxxx」。");
    }
    if (/不存在|失效|过期|取消|删除|invalid|expired/i.test(earlyErrText)) {
      throw new AdapterError("TELECOM_SHARE_NOT_FOUND", "分享不存在、已失效或被取消。");
    }
    if (res.status >= 400) {
      throw new AdapterError("TELECOM_HTTP_ERROR", `请求天翼云盘分享目录失败（HTTP ${res.status}）。`);
    }
    if (json && typeof json === "object" && Number(json.res_code) === 0) {
      const list: any[] = Array.isArray(json.fileListAO?.fileList) ? json.fileListAO.fileList : [];
      const folders: any[] = Array.isArray(json.fileListAO?.folderList) ? json.fileListAO.folderList : [];
      const total = Number(json.fileListAO?.count || list.length + folders.length) || 0;
      return { items: [...folders, ...list], total };
    }
    throw new AdapterError("TELECOM_LIST_FAIL", messageFor(earlyErrText, "读取天翼云盘分享目录失败"));
  }

  private async listShareAll(
    ctx: AdapterContext,
    shareId: string,
    parentId: string,
    passcode: string,
  ): Promise<{ items: any[]; truncated: boolean }> {
    const out: any[] = [];
    let truncated = false;
    const MAX_PAGES = 30;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { items, total } = await this.listShareDir(ctx, shareId, parentId, passcode, page);
      out.push(...items);
      if (items.length === 0 || out.length >= total) break;
      if (page === MAX_PAGES) truncated = true;
    }
    return { items: out, truncated };
  }

  private mapItem(item: any, parentId: string, provider: string): RemoteFile {
    const id = String(item?.id ?? item?.fileId ?? item?.fileIdString ?? "");
    const isDir = item?.isFolder === true || item?.isFolder === 1 || String(item?.fileCata) === "3";
    return {
      id,
      parentId,
      name: String(item?.name || item?.fileName || "未命名"),
      isDir,
      size: Number(item?.size ?? item?.fileSize ?? 0) || 0,
      modifiedAt: parseTime(item?.lastOpTime || item?.createDate || item?.modifyTime),
      provider,
      meta: {
        fileId: id,
        isFolder: isDir ? 1 : 0,
        icon: item?.icon,
        fileMd5: item?.fileMd5,
        ...(typeof item?.downloadUrl === "string" && item.downloadUrl ? { downloadUrl: item.downloadUrl } : {}),
      },
    };
  }

  async parseShare(ctx: AdapterContext, url: string, pwd?: string) {
    const code = this.shareCodeFromUrl(url);
    const passcode = pickPasscode(url, pwd);
    const info = await this.shareInfo(ctx, code);
    const shareId = String(info?.shareId || info?.data?.shareId || "").trim();
    if (!shareId) {
      throw new AdapterError("TELECOM_SHARE_NOT_FOUND", "天翼云盘未返回分享 ID，链接可能已失效。");
    }
    const owner = String(info?.shareUser || info?.userName || "").trim() || undefined;
    const title = String(info?.fileName || info?.shareName || "").trim() || `天翼云盘分享-${code}`;
    const { items, truncated } = await this.listShareAll(ctx, shareId, "-11", passcode);
    const files = items.map((it) => this.mapItem(it, "root", this.meta.id));
    const context: Omit<ShareContext, "accountId"> = {
      provider: "aligo",
      shareKey: code,
      ...(passcode ? { pwd: passcode } : {}),
      raw: { shareId, shareCode: code, pwd: passcode, title, owner: owner || "" },
    };
    return {
      context,
      title,
      ...(owner ? { owner } : {}),
      files,
      ...(truncated ? { warnings: ["分享目录超过 1800 项，仅展示前 1800 项，剩余内容请在网盘网页端查看。"] } : {}),
    };
  }

  async listShareChildren(ctx: AdapterContext, context: ShareContext, folderId?: string): Promise<RemoteFile[]> {
    const shareId = String(context.raw.shareId || "");
    const passcode = String(context.pwd || context.raw.pwd || "");
    const parent = folderId && folderId !== "root" ? folderId : "-11";
    const { items } = await this.listShareAll(ctx, shareId, parent, passcode);
    return items.map((it) => this.mapItem(it, parent, this.meta.id));
  }

  /** 取个人盘文件直链：读取 getFileInfo.action 的顶层 downloadUrl（兼容 fileDownloadUrl 等旧字段）并补全协议 */
  private async fileDownloadUrl(ctx: AdapterContext, fileId: string): Promise<string> {
    const cookie = this.accountCookie(ctx);
    if (!cookie) {
      throw new AdapterError(
        "AUTH_REQUIRED",
        "天翼云盘个人盘取直链需要登录账号，请先在账号中心添加天翼云盘账号后重试。",
      );
    }
    let res: Awaited<ReturnType<typeof ctx.http.request<any>>>;
    try {
      res = await ctx.http.request<any>(
        `${SITE}/api/portal/getFileInfo.action?fileId=${encodeURIComponent(fileId)}&dt=3`,
        { headers: { ...baseHeaders(cookie), "X-Requested-With": "XMLHttpRequest" }, timeoutMs: 25000, responseType: "json" },
      );
    } catch {
      throw new AdapterError("TELECOM_NETWORK_ERROR", "请求天翼云盘下载地址失败，请检查网络连接后重试。");
    }
    if (res.status === 401 || res.status === 403) {
      throw new AdapterError("AUTH_REQUIRED", "天翼云盘登录态无效或已过期，请重新登录账号。");
    }
    if (res.status >= 400) {
      throw new AdapterError("TELECOM_HTTP_ERROR", `请求天翼云盘下载地址失败（HTTP ${res.status}）。`);
    }
    const json: any = res.data;
    if (json && typeof json === "object" && json.res_code !== undefined && Number(json.res_code) !== 0) {
      const msg = String(json.res_message || json.errorMsg || json.message || "");
      if (/登录|未登录|token|session/i.test(msg)) throw new AdapterError("AUTH_REQUIRED", messageFor(msg, "天翼云盘登录态无效"));
      throw new AdapterError("TELECOM_DOWNLOAD_FAIL", messageFor(msg, "天翼云盘取直链失败"));
    }
    let url = String(
      json?.downloadUrl ||
      json?.fileDownloadUrl ||
      json?.fileInfo?.downloadUrl ||
      json?.fileInfo?.fileDownloadUrl ||
      "",
    ).trim();
    if (url) url = url.replace(/&amp;/g, "&");
    if (url.startsWith("//")) url = `https:${url}`;
    else if (/^http:\/\//i.test(url)) url = url.replace(/^http:/i, "https:");
    if (!url) {
      throw new AdapterError("TELECOM_NO_DOWNLOAD_URL", messageFor(String(json?.res_message || json?.errorMsg || ""), "天翼云盘未返回下载地址"));
    }
    if (!/^https?:\/\//i.test(url)) {
      throw new AdapterError("TELECOM_BAD_DOWNLOAD_URL", "天翼云盘返回的下载地址不是有效的 http(s) 链接。");
    }
    return url;
  }

  async getShareDownloadLinks(ctx: AdapterContext, context: ShareContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    // 天翼云盘分享文件直接下载需要网页端会话/风控参数，当前适配器未实现；
    // 仅当分享目录接口本身返回了 downloadUrl 时才可用，否则给出明确指引而不是拿个人盘接口硬取。
    const cookie = this.accountCookie(ctx);
    const out: DownloadLinkInfo[] = [];
    for (const item of items) {
      if (item.isDir) continue;
      let url = String(item.meta?.downloadUrl || "").trim();
      if (url.startsWith("//")) url = `https:${url}`;
      else if (/^http:\/\//i.test(url)) url = url.replace(/^http:/i, "https:");
      if (!url || !/^https?:\/\//i.test(url)) {
        throw new AdapterError(
          "TELECOM_SHARE_DOWNLOAD_UNSUPPORTED",
          `天翼云盘分享文件「${item.name}」暂不支持直接下载（官方分享下载需要网页端会话/风控参数）：请先在天翼云盘网页端转存到自己的网盘，再添加账号后从「网盘文件」下载。`,
        );
      }
      out.push({
        url,
        fileName: item.name,
        size: item.size || undefined,
        canRange: true,
        kind: "http",
        headers: {
          "User-Agent": WEB_UA,
          Referer: `${SITE}/`,
          ...(cookie && isTelecomOwnHost(url) ? { Cookie: cookie } : {}),
        },
      });
    }
    return out;
  }

  async saveShareItems(): Promise<SaveShareResult> {
    throw new AdapterError("NOT_SUPPORTED", "天翼云盘暂不支持一键转存到个人盘，请先在天翼云盘网页端转存后再下载。");
  }

  async listAccountFiles(ctx: AdapterContext, pathOrFolderId: string) {
    const cookie = this.accountCookie(ctx);
    if (!cookie) throw new AdapterError("AUTH_REQUIRED", "浏览天翼云盘个人盘需要先登录天翼云盘账号。");
    const folderId = (pathOrFolderId || "").trim();
    const parent = !folderId || folderId === "/" || folderId === "root" ? "-11" : folderId;
    const files: RemoteFile[] = [];
    for (let page = 1; page <= 30; page++) {
      const res = await ctx.http.request<any>(
        `${SITE}/api/open/file/listFiles.action?folderId=${encodeURIComponent(parent)}&mediaType=0&pageNum=${page}&pageSize=${PAGE_SIZE}` +
          `&orderBy=filename&desc=false&iconOption=1&accessToken=&familyId=`,
        { headers: baseHeaders(cookie), timeoutMs: 25000, responseType: "json" },
      );
      if (res.status === 401 || res.status === 403) {
        throw new AdapterError("AUTH_REQUIRED", "天翼云盘登录态无效或已过期，请重新登录账号。");
      }
      if (res.status >= 400) {
        throw new AdapterError("TELECOM_HTTP_ERROR", `读取天翼云盘目录失败（HTTP ${res.status}）。`);
      }
      const json: any = res.data;
      if (!json || typeof json !== "object" || Number(json.res_code) !== 0) {
        throw new AdapterError("TELECOM_LIST_FAIL", messageFor(String(json?.res_message || ""), "读取天翼云盘目录失败"));
      }
      const list: any[] = Array.isArray(json.fileListAO?.fileList) ? json.fileListAO.fileList : [];
      const folders: any[] = Array.isArray(json.fileListAO?.folderList) ? json.fileListAO.folderList : [];
      const batch = [...folders, ...list];
      files.push(...batch.map((it) => this.mapItem(it, parent, this.meta.id)));
      const count = Number(json.fileListAO?.count || 0);
      if (batch.length === 0 || (count > 0 && files.length >= count)) break;
    }
    return { files, folderId: parent };
  }

  async getAccountFileDownloadLinks(ctx: AdapterContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const cookie = this.accountCookie(ctx);
    if (!cookie) throw new AdapterError("AUTH_REQUIRED", "下载天翼云盘个人盘文件需要先登录天翼云盘账号。");
    const out: DownloadLinkInfo[] = [];
    for (const item of items) {
      if (item.isDir) continue;
      const url = await this.fileDownloadUrl(ctx, String(item.meta?.fileId || item.id));
      out.push({
        url,
        fileName: item.name,
        size: item.size || undefined,
        canRange: true,
        kind: "http",
        headers: { "User-Agent": WEB_UA, Referer: `${SITE}/`, Cookie: cookie },
      });
    }
    return out;
  }
}
