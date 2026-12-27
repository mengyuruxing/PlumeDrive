/**
 * OneDrive 公开分享适配器（provider id = "onedrive"）
 *
 * 协议依据（Microsoft Graph 公开分享接口，未使用任何真实账号、Cookie 或 Token）：
 *  - 短链解析：GET https://1drv.ms/... 跟随重定向拿到完整的 onedrive.live.com 分享地址；
 *  - 分享标识：Graph 使用 `u!` + base64url(分享 URL) 作为 shareId；
 *  - 分享根条目：GET https://graph.microsoft.com/v1.0/shares/<shareId>/driveItem
 *  - 子目录列表：GET https://graph.microsoft.com/v1.0/drives/<driveId>/items/<itemId>/children（支持 @odata.nextLink 分页）
 *  - 下载地址：条目上的 @microsoft.graph.downloadUrl（旧接口为 @content.downloadUrl）；
 *    缺失时回退到 /drives/<driveId>/items/<itemId>/content 或 /shares/<shareId>/driveItem/content。
 *
 * 设计边界：
 *  - 只支持「知道链接的任何人」可查看的公开分享；仅限组织/特定人员的分享会提示需要登录；
 *  - 不保存任何 Microsoft 账号凭证，validateAccount 直接返回无需登录；
 *  - 下载由现有下载引擎完成，适配器只负责产出直链与请求头。
 */
import type { DownloadLinkInfo, ProviderMeta, RemoteFile, ShareContext } from "../types.js";
import { AdapterError, type AdapterContext, type NetdiskAdapter } from "./base.js";

const GRAPH_BASE = "https://graph.microsoft.com/v1.0";
const WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const SHORT_HOSTS = new Set(["1drv.ms", "1drv.live.com"]);
const PAGE_SIZE = 200;

/** 判断域名是否属于 OneDrive 分享链接（1drv.ms 短链、1drv.live.com、onedrive.live.com / onedrive.com） */
export function isOneDriveHost(host: string): boolean {
  const h = String(host || "").toLowerCase();
  if (!h) return false;
  if (SHORT_HOSTS.has(h)) return true;
  return h === "onedrive.live.com" || h.endsWith(".onedrive.live.com") || h === "onedrive.com" || h.endsWith(".onedrive.com");
}

export function isOneDriveShortHost(host: string): boolean {
  return SHORT_HOSTS.has(String(host || "").toLowerCase());
}

/** 规范化并校验 OneDrive 分享链接（不做网络请求，方便单测） */
export function normalizeOneDriveShareUrl(input: string): string {
  const raw = String(input || "").trim();
  if (!raw) throw new AdapterError("INVALID_URL", "OneDrive 分享链接不能为空。");
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new AdapterError("INVALID_URL", "OneDrive 分享链接格式不正确。");
  }
  if (!/^https?:$/.test(u.protocol)) throw new AdapterError("INVALID_URL", "只支持 http / https 的 OneDrive 分享链接。");
  if (!isOneDriveHost(u.hostname)) {
    throw new AdapterError("INVALID_URL", "这不是 OneDrive 分享链接（支持 1drv.ms 与 onedrive.live.com）。");
  }
  if (u.protocol === "http:") u.protocol = "https:";
  return u.toString();
}

/** Graph 分享 ID：u! + base64url(分享 URL) */
export function encodeOneDriveShareId(shareUrl: string): string {
  return "u!" + Buffer.from(String(shareUrl), "utf8").toString("base64url");
}

function parseTime(value: unknown): number | undefined {
  if (typeof value !== "string" || !value) return undefined;
  const t = Date.parse(value);
  return Number.isNaN(t) ? undefined : t;
}

function graphErrorCode(data: any): string {
  const code = data?.error?.code || data?.code || "";
  const msg = data?.error?.message || data?.message || "";
  return `${code} ${msg}`.trim();
}

export class OneDriveAdapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "onedrive",
    name: "OneDrive",
    shortName: "OneDrive",
    color: "#0078d4",
    gradient: ["#2b88d8", "#005a9e"],
    domain: "onedrive.live.com",
    loginUrl: "",
    cookieDomains: [],
    cookieSuccessKeys: [],
    authMethods: ["none"],
    supportsQr: false,
    capabilities: {
      parseShare: true,
      saveShare: false,
      listOwnFiles: false,
      getDownloadLink: true,
      directLocalDownload: true,
      offlineDownload: false,
      search: false,
    },
    description: "OneDrive 公开分享解析（1drv.ms 短链 / onedrive.live.com，支持文件与文件夹）与直链下载，无需登录账号",
    tips: [
      "只支持「知道链接的任何人」可查看的公开分享：在 OneDrive 里右键文件/文件夹 → 共享 → 链接设置选「知道链接的任何人」。",
      "把分享链接直接粘贴到「极速解析」：1drv.ms 短链和 onedrive.live.com 链接都会被识别，短链会自动解析到真实分享地址。",
      "解析文件夹会列出其中的文件与子目录，选中后即可多线程下载。",
    ],
    riskNote: "仅支持公开分享，仅限组织内或特定人员的链接会提示需要登录；Microsoft Graph 匿名接口有调用频率限制，短时间大量解析可能触发限流。",
  };

  private graphHeaders(): Record<string, string> {
    return {
      "User-Agent": WEB_UA,
      Accept: "application/json",
    };
  }

  async validateAccount() {
    return { ok: true, message: "OneDrive 公开分享解析无需登录账号，可直接粘贴分享链接。" };
  }

  /** 短链（1drv.ms / 1drv.live.com）跟随重定向解析成完整的分享地址 */
  async resolveShareUrl(ctx: AdapterContext, input: string): Promise<string> {
    const normalized = normalizeOneDriveShareUrl(input);
    let u: URL;
    try {
      u = new URL(normalized);
    } catch {
      return normalized;
    }
    if (!isOneDriveShortHost(u.hostname)) return normalized;

    let res: Awaited<ReturnType<typeof ctx.http.request<any>>>;
    try {
      res = await ctx.http.request<any>(normalized, {
        method: "GET",
        headers: { "User-Agent": WEB_UA, Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
        timeoutMs: 20000,
        responseType: "text",
      });
    } catch {
      throw new AdapterError("ONEDRIVE_NETWORK_ERROR", "解析 OneDrive 短链接失败，请检查网络连接后重试。");
    }
    const finalUrl = String(res.url || "").trim();
    if (!finalUrl || !/^https?:\/\//i.test(finalUrl) || finalUrl === normalized) {
      throw new AdapterError("ONEDRIVE_SHORT_LINK_FAILED", "无法解析 OneDrive 短链接（可能已失效），请改用完整的 onedrive.live.com 分享链接。");
    }
    return finalUrl;
  }

  private async graphGet(ctx: AdapterContext, url: string): Promise<any> {
    let res: Awaited<ReturnType<typeof ctx.http.request<any>>>;
    try {
      res = await ctx.http.request<any>(url, { method: "GET", headers: this.graphHeaders(), timeoutMs: 25000, responseType: "json" });
    } catch {
      throw new AdapterError("ONEDRIVE_NETWORK_ERROR", "请求 OneDrive 分享接口失败，请检查网络连接后重试。");
    }
    const data: any = res.data;
    if (res.status === 404) throw new AdapterError("SHARE_NOT_FOUND", "OneDrive 分享不存在、已被取消或文件已被删除。");
    if (res.status === 401 || res.status === 403) {
      throw new AdapterError("SHARE_FORBIDDEN", "该 OneDrive 分享不是公开链接（需要登录 Microsoft 账号或没有访问权限）。");
    }
    if (res.status === 429) throw new AdapterError("ONEDRIVE_RATE_LIMITED", "OneDrive 接口触发限流，请稍后重试。");
    if (res.status >= 400 || data?.error) {
      const detail = graphErrorCode(data);
      if (/itemNotFound/i.test(detail)) throw new AdapterError("SHARE_NOT_FOUND", "OneDrive 分享不存在、已被取消或文件已被删除。");
      if (/accessDenied|unauthenticated/i.test(detail)) {
        throw new AdapterError("SHARE_FORBIDDEN", "该 OneDrive 分享不是公开链接（需要登录 Microsoft 账号或没有访问权限）。");
      }
      throw new AdapterError("ONEDRIVE_API_ERROR", `OneDrive 接口请求失败（HTTP ${res.status}）${detail ? `：${detail}` : ""}`);
    }
    if (!data || typeof data !== "object") throw new AdapterError("ONEDRIVE_BAD_RESPONSE", "OneDrive 返回了无法识别的响应。");
    return data;
  }

  private mapItem(item: any, parentId: string): RemoteFile {
    const id = String(item?.id || "");
    const isDir = Boolean(item?.folder);
    const downloadUrl = String(item?.["@microsoft.graph.downloadUrl"] || item?.["@content.downloadUrl"] || "");
    const modifiedAt = parseTime(item?.lastModifiedDateTime || item?.fileSystemInfo?.lastModifiedDateTime || item?.createdDateTime);
    const meta: Record<string, unknown> = {
      kind: isDir ? "folder" : "file",
      itemId: id,
      driveId: String(item?.parentReference?.driveId || ""),
      downloadUrl,
      webUrl: typeof item?.webUrl === "string" ? item.webUrl : "",
    };
    return {
      id,
      parentId,
      name: String(item?.name || "未命名"),
      isDir,
      size: Number(item?.size || 0) || 0,
      ...(typeof item?.file?.mimeType === "string" && item.file.mimeType ? { mimeType: item.file.mimeType } : {}),
      ...(modifiedAt !== undefined ? { modifiedAt } : {}),
      provider: "onedrive",
      meta,
    };
  }

  /** 分页拉取某个目录的全部子项；达到页数上限时标记 truncated 供上层提示 */
  private async fetchChildren(
    ctx: AdapterContext,
    raw: Record<string, unknown>,
    parentId: string,
  ): Promise<{ files: RemoteFile[]; truncated: boolean }> {
    const driveId = String(raw.driveId || "");
    const shareId = String(raw.shareId || "");
    let next: string | null = null;
    if (driveId && parentId) {
      next = `${GRAPH_BASE}/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(parentId)}/children?$top=${PAGE_SIZE}`;
    } else if (shareId) {
      next = `${GRAPH_BASE}/shares/${shareId}/driveItem/children?$top=${PAGE_SIZE}`;
    }
    if (!next) return { files: [], truncated: false };
    const out: RemoteFile[] = [];
    let truncated = false;
    const MAX_PAGES = 20;
    for (let page = 0; page < MAX_PAGES && next; page++) {
      const data = await this.graphGet(ctx, next);
      const items: any[] = Array.isArray(data?.value) ? data.value : [];
      for (const it of items) {
        if (!it || !it.id) continue;
        out.push(this.mapItem(it, parentId || "root"));
      }
      const link = data?.["@odata.nextLink"];
      next = typeof link === "string" && link ? link : null;
      if (page === MAX_PAGES - 1 && next) truncated = true;
    }
    return { files: out, truncated };
  }

  async parseShare(ctx: AdapterContext, url: string, _pwd?: string) {
    const resolved = await this.resolveShareUrl(ctx, url);
    const shareId = encodeOneDriveShareId(resolved);
    const root = await this.graphGet(ctx, `${GRAPH_BASE}/shares/${shareId}/driveItem`);
    const rootId = String(root?.id || "");
    if (!rootId) throw new AdapterError("ONEDRIVE_BAD_RESPONSE", "OneDrive 未返回分享条目的 ID，链接可能已失效。");

    const driveId = String(root?.parentReference?.driveId || "");
    const rootIsFile = !root?.folder;
    const title = String(root?.name || "OneDrive 分享");
    const owner =
      String(root?.createdBy?.user?.displayName || root?.shared?.owner?.user?.displayName || "").trim() || undefined;

    const raw: Record<string, unknown> = {
      shareId,
      driveId,
      rootItemId: rootId,
      rootIsFile,
      title,
      shareUrl: resolved,
    };

    let files: RemoteFile[];
    let warnings: string[] | undefined;
    if (rootIsFile) {
      files = [this.mapItem(root, "root")];
    } else {
      const page = await this.fetchChildren(ctx, raw, rootId);
      files = page.files;
      if (page.truncated) warnings = ["OneDrive 目录超过 4000 项，仅展示前 4000 项，剩余内容请在网盘网页端查看。"];
    }

    const context: Omit<ShareContext, "accountId"> = {
      provider: "onedrive",
      shareKey: shareId,
      raw,
    };
    return { context, title, ...(owner ? { owner } : {}), files, ...(warnings ? { warnings } : {}) };
  }

  async listShareChildren(ctx: AdapterContext, context: ShareContext, folderId?: string): Promise<RemoteFile[]> {
    const rootId = String(context.raw.rootItemId || "");
    const parent = folderId && folderId !== "root" ? folderId : rootId;
    if (!parent) return [];
    const page = await this.fetchChildren(ctx, context.raw, parent);
    return page.files;
  }

  async getShareDownloadLinks(_ctx: AdapterContext, context: ShareContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const out: DownloadLinkInfo[] = [];
    for (const item of items) {
      if (item.isDir) continue;
      const itemId = String(item.meta?.itemId || item.id);
      let url = String(item.meta?.downloadUrl || "");
      if (!url) {
        const shareId = String(context.raw.shareId || "");
        const driveId = String(context.raw.driveId || item.meta?.driveId || "");
        if (context.raw.rootIsFile && itemId === String(context.raw.rootItemId || "")) {
          url = `${GRAPH_BASE}/shares/${shareId}/driveItem/content`;
        } else if (driveId && itemId) {
          url = `${GRAPH_BASE}/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(itemId)}/content`;
        } else {
          url = `${GRAPH_BASE}/shares/${shareId}/driveItem/items/${encodeURIComponent(itemId)}/content`;
        }
      }
      out.push({
        url,
        fileName: item.name,
        size: item.size || undefined,
        canRange: true,
        kind: "http",
        headers: { "User-Agent": WEB_UA },
      });
    }
    return out;
  }
}
