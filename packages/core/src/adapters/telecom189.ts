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
      directLocalDownload: true,
      offlineDownload: false,
      search: false,
    },
    description: "天翼云盘（中国电信 189）分享解析与目录浏览：分享码即链接里的 code= 参数，支持 4 位提取码",
    tips: [
      "解析分享无需登录：粘贴 https://cloud.189.cn/web/share?code=xxxx 形式的链接。",
      "带提取码的分享把 4 位提取码一起粘贴（分享文案里的「提取码: xxxx」会被自动识别）。",
      "浏览自己的网盘或下载个人盘文件时，在账号中心添加天翼云盘账号（登录网页后复制整段 Cookie）。",
    ],
    riskNote: "天翼云盘对分享与个人盘直链有较强的会话/防盗链校验：未登录时通常只能浏览目录、拿不到下载地址；一键转存暂未支持。",
  };

  /** 分享信息缓存：同一 shareCode 反复解析时少发一次请求 */
  private infoCache = new Map<string, { data: any; ts: number }>();

  shareCodeFromUrl(url: string): string {
    const raw = String(url || "").trim();
    try {
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      const code = (u.searchParams.get("code") || "").trim();
      if (code) return code;
      const m = /\/t\/([A-Za-z0-9_-]+)/.exec(u.pathname);
      if (m) return m[1];
    } catch {
      /* 落到正则兜底 */
    }
    const m = /[?&]code=([A-Za-z0-9_-]+)/.exec(raw) || /cloud\.189\.cn\/t\/([A-Za-z0-9_-]+)/.exec(raw);
    if (m) return m[1];
    throw new AdapterError("INVALID_URL", "无法从链接中识别天翼云盘分享码，链接应形如 https://cloud.189.cn/web/share?code=xxxx。");
  }

  async validateAccount(ctx: AdapterContext) {
    const cookie = requireCookie(ctx.account);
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
      if (json && typeof json === "object" && (json.res_code === 0 || json.res_code === undefined)) {
        const u = json.userInfo || json;
        const nickname = String(u?.nickName || u?.userName || u?.loginName || "").trim();
        return { ok: true, ...(nickname ? { nickname } : {}) };
      }
      return { ok: false, message: messageFor(String(json?.res_message || ""), "天翼云盘登录态校验失败") };
    } catch {
      return { ok: false, message: "天翼云盘登录态校验请求失败，请稍后重试。" };
    }
  }

  private async shareInfo(ctx: AdapterContext, code: string): Promise<any> {    const cached = this.infoCache.get(code);
    if (cached && Date.now() - cached.ts < 10 * 60 * 1000) return cached.data;
    let res: Awaited<ReturnType<typeof ctx.http.request<any>>>;
    try {
      res = await ctx.http.request<any>(
        `${SITE}/api/open/share/getShareInfoByCodeV2.action?shareCode=${encodeURIComponent(code)}`,
        { headers: baseHeaders(), timeoutMs: 20000, responseType: "json" },
      );
    } catch {
      throw new AdapterError("TELECOM_NETWORK_ERROR", "请求天翼云盘分享信息失败，请检查网络连接后重试。");
    }
    const json: any = res.data;
    // 分享码在 data.shareId 里；顶层 res_code !== 0 视为业务失败
    if (!json || typeof json !== "object" || (json.res_code !== undefined && Number(json.res_code) !== 0)) {
      const text = String(json?.res_message || json?.errorMsg || json?.message || "");
      throw new AdapterError("TELECOM_SHARE_NOT_FOUND", messageFor(text, "读取天翼云盘分享信息失败"));
    }
    this.infoCache.set(code, { data: json, ts: Date.now() });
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
        headers: { ...baseHeaders(), "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: form.toString(),
        timeoutMs: 25000,
        responseType: "json",
      });
    } catch {
      throw new AdapterError("TELECOM_NETWORK_ERROR", "请求天翼云盘分享目录失败，请检查网络连接后重试。");
    }
    const json: any = res.data;
    if (json && typeof json === "object" && (json.res_code === 0 || json.res_code === undefined)) {
      const list: any[] = Array.isArray(json.fileListAO?.fileList) ? json.fileListAO.fileList : [];
      const folders: any[] = Array.isArray(json.fileListAO?.folderList) ? json.fileListAO.folderList : [];
      const total = Number(json.fileListAO?.count || list.length + folders.length) || 0;
      return { items: [...folders, ...list], total };
    }
    const text = String(json?.res_message || json?.errorMsg || json?.message || "");
    // 天翼云盘对「缺提取码 / 提取码错误」有文案与 res_code 两套提示，这里都归到提取码错误，
    // 由调用方根据「本次是否带了提取码」区分「需要提取码」和「提取码错误」。
    if (/提取码|提取碼|访问码|訪問碼|密码|口令|accessCode|passcode/i.test(text) || /accessCode/i.test(String(json?.error || ""))) {
      throw new AdapterError(passcode ? "SHARE_PWD_WRONG" : "SHARE_PWD_REQUIRED", passcode ? "天翼云盘提取码错误，请核对后重试。" : "该分享需要提取码，请在链接后加上「提取码：xxxx」。");
    }
    throw new AdapterError("TELECOM_LIST_FAIL", messageFor(text, "读取天翼云盘分享目录失败"));
  }

  private async listShareAll(ctx: AdapterContext, shareId: string, parentId: string, passcode: string): Promise<any[]> {
    const out: any[] = [];
    for (let page = 1; page <= 30; page++) {
      const { items, total } = await this.listShareDir(ctx, shareId, parentId, passcode, page);
      out.push(...items);
      if (items.length === 0 || out.length >= total) break;
    }
    return out;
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
    const items = await this.listShareAll(ctx, shareId, "-11", passcode);
    const files = items.map((it) => this.mapItem(it, "root", this.meta.id));
    const context: Omit<ShareContext, "accountId"> = {
      provider: "aligo",
      shareKey: code,
      ...(passcode ? { pwd: passcode } : {}),
      raw: { shareId, shareCode: code, pwd: passcode, title, owner: owner || "" },
    };
    return { context, title, ...(owner ? { owner } : {}), files };
  }

  async listShareChildren(ctx: AdapterContext, context: ShareContext, folderId?: string): Promise<RemoteFile[]> {
    const shareId = String(context.raw.shareId || "");
    const passcode = String(context.pwd || context.raw.pwd || "");
    const parent = folderId && folderId !== "root" ? folderId : "-11";
    const items = await this.listShareAll(ctx, shareId, parent, passcode);
    return items.map((it) => this.mapItem(it, parent, this.meta.id));
  }

  /** 取直链：仅对用户自己的网盘有效（getFileInfo 需要登录态） */
  private async fileDownloadUrl(ctx: AdapterContext, fileId: string): Promise<string> {
    const cookie = String(ctx.account?.secret.cookie || context_cookie(ctx));
    if (!cookie) {
      throw new AdapterError(
        "AUTH_REQUIRED",
        "天翼云盘分享直链需要登录账号（官方对分享下载做了会话校验），请先在账号中心添加天翼云盘账号后重试。",
      );
    }
    const res = await ctx.http.request<any>(
      `${SITE}/api/portal/getFileInfo.action?fileId=${encodeURIComponent(fileId)}&dt=3`,
      { headers: { ...baseHeaders(cookie), "X-Requested-With": "XMLHttpRequest" }, timeoutMs: 25000, responseType: "json" },
    );
    const json: any = res.data;
    const url = String(json?.fileDownloadUrl || json?.fileInfo?.fileDownloadUrl || "").trim();
    if (!url) {
      throw new AdapterError("TELECOM_NO_DOWNLOAD_URL", messageFor(String(json?.res_message || ""), "天翼云盘未返回下载地址"));
    }
    return url;
  }

  async getShareDownloadLinks(ctx: AdapterContext, context: ShareContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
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
        headers: {
          "User-Agent": WEB_UA,
          Referer: `${SITE}/`,
          ...(ctx.account?.secret.cookie ? { Cookie: ctx.account.secret.cookie } : {}),
        },
      });
    }
    return out;
  }

  async saveShareItems(): Promise<SaveShareResult> {
    throw new AdapterError("NOT_SUPPORTED", "天翼云盘暂不支持一键转存到个人盘，请先在天翼云盘网页端转存后再下载。");
  }

  async listAccountFiles(ctx: AdapterContext, pathOrFolderId: string) {
    const cookie = requireCookie(ctx.account);
    const folderId = (pathOrFolderId || "").trim();
    const parent = !folderId || folderId === "/" || folderId === "root" ? "-11" : folderId;
    const files: RemoteFile[] = [];
    for (let page = 1; page <= 30; page++) {
      const res = await ctx.http.request<any>(
        `${SITE}/api/open/file/listFiles.action?folderId=${encodeURIComponent(parent)}&mediaType=0&pageNum=${page}&pageSize=${PAGE_SIZE}` +
          `&orderBy=filename&desc=false&iconOption=1&accessToken=&familyId=`,
        { headers: baseHeaders(cookie), timeoutMs: 25000, responseType: "json" },
      );
      const json: any = res.data;
      if (!json || typeof json !== "object" || (json.res_code !== undefined && Number(json.res_code) !== 0)) {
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
    requireCookie(ctx.account);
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
        headers: { "User-Agent": WEB_UA, Referer: `${SITE}/`, Cookie: ctx.account!.secret.cookie },
      });
    }
    return out;
  }
}

/** 分享上下文里可能带着解析时的 Cookie（部分分享需要） */
function context_cookie(ctx: AdapterContext): string {
  return ctx.account?.secret.cookie || "";
}
