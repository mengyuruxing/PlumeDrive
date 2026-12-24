import { randomBytes } from "node:crypto";
import type { DownloadLinkInfo, ProviderMeta, RemoteFile, SaveShareResult } from "../types.js";
import { AdapterError, requireCookie, type AdapterContext, type NetdiskAdapter } from "./base.js";

const CLIENT_ID = "aMe-8VSlkrbQXpUR";
const API_BASE = "https://api.guangyapan.com";
const ACCOUNT_BASE = "https://account.guangyapan.com";
const WEB_SITE = "https://www.guangyapan.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const PAGE_SIZE = 100;

function hex(n: number): string {
  return randomBytes(Math.ceil(n / 2)).toString("hex").slice(0, n);
}

function traceparent(): string {
  return `00-${hex(32)}-${hex(16)}-01`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pickStr(obj: any, keys: string[]): string {
  for (const k of keys) {
    const v = obj?.[k];
    if (v !== undefined && v !== null && String(v).trim() !== "") return String(v).trim();
  }
  return "";
}

function isSuccess(j: any): boolean {
  if (!j || typeof j !== "object") return false;
  if (j.success === false || (j.error && String(j.error).trim() !== "")) return false;
  const code = j.code;
  return code === undefined || code === null || String(code).trim() === "" || String(code) === "0";
}

function parseTime(s: string): number | undefined {
  if (!s) return undefined;
  const n = Number(s);
  if (Number.isFinite(n) && n > 100000000000) return n;
  if (Number.isFinite(n) && n > 1000000000) return n * 1000;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : undefined;
}

function toRemote(item: any, parentId: string): RemoteFile | null {
  const fid = pickStr(item, ["fileId", "file_id", "id", "resId", "resourceId"]);
  const name = pickStr(item, ["fileName", "name", "filename", "dirName", "title"]) || fid || "未命名";
  if (!fid) return null;
  const resType = item.resType !== undefined && item.resType !== null ? String(item.resType) : "";
  const dirType = item.dirType !== undefined && item.dirType !== null ? String(item.dirType) : "";
  let isDir: boolean;
  if (resType === "2") isDir = true;
  else if (resType === "1") isDir = false;
  else {
    isDir = Boolean(
      item.isDir || item.isdir || item.dir || item.isFolder || item.folder ||
      item.dirName ||
      ["folder", "dir", "directory", "0"].includes(String(item.type || "").toLowerCase()) ||
      ["folder", "dir", "directory", "0"].includes(String(item.fileType || "").toLowerCase()) ||
      (!name.includes(".") && dirType === "1"),
    );
  }
  return {
    id: fid,
    parentId: pickStr(item, ["parentId", "parentFileId", "parent_id"]) || parentId,
    name,
    isDir,
    size: isDir ? 0 : Number(pickStr(item, ["fileSize", "size", "file_size"])) || 0,
    modifiedAt: parseTime(pickStr(item, ["updatedAt", "updateAt", "updated_at", "updateTime", "mtime", "utime", "createdAt", "createTime", "ctime"])),
    provider: "guangya",
    meta: { fileId: fid },
  };
}

function listArray(data: any): any[] {
  for (const k of ["list", "items", "files", "records", "content"]) {
    if (Array.isArray(data?.[k])) return data[k];
  }
  return [];
}

export class GuangyaAdapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "guangya",
    name: "光鸭云盘",
    shortName: "光鸭",
    color: "#a855f7",
    gradient: ["#a855f7", "#6366f1"],
    domain: "guangyapan.com",
    loginUrl: "https://www.guangyapan.com/",
    cookieDomains: [".guangyapan.com"],
    cookieSuccessKeys: ["access_token", "accessToken"],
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
    description: "光鸭云盘分享解析与免登录直链下载；受限分享支持登录后自动转存下载",
    tips: [
      "解析公开分享无需登录：直接粘贴 https://www.guangyapan.com/s/xxxx 链接。",
      "带提取码的分享填写提取码（可自动从 ?pwd= 或分享文案识别）。",
      "遇到分享者限制「仅登录用户下载」时，添加光鸭 Token（accessToken）账号即可自动转存下载。",
    ],
  };

  private publicDeviceId = hex(32);

  private accountToken(ctx: AdapterContext): string {
    const s = ctx.account?.secret || {};
    const direct = (s.accessToken || s.token || "").trim();
    if (direct) return direct.replace(/^Bearer\s+/i, "");
    const ck = s.cookie || "";
    const m = ck.match(/(?:^|;\s*)(?:access_token|accessToken|token)=([^;]+)/);
    if (m) return m[1].trim();
    if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\./.test(ck.trim())) return ck.trim();
    return "";
  }

  private async business(ctx: AdapterContext, path: string, bodyObj: Record<string, unknown>, token?: string): Promise<any> {
    const headers: Record<string, string> = {
      Accept: "application/json, text/plain, */*",
      "Content-Type": "application/json",
      "User-Agent": UA,
      Origin: WEB_SITE,
      Referer: `${WEB_SITE}/`,
      dt: "4",
      traceparent: traceparent(),
      did: String(ctx.account?.extra?.deviceId || "") || this.publicDeviceId,
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await ctx.http.request<any>(`${API_BASE}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(bodyObj),
      responseType: "json",
      timeoutMs: 25000,
    });
    const j = res.data;
    if (!j || typeof j !== "object") {
      throw new AdapterError("GUANGYA_BAD_RESPONSE", `光鸭接口请求失败（HTTP ${res.status}）。`);
    }
    return j;
  }

  private checkBusiness(j: any, fallback: string): void {
    if (isSuccess(j)) return;
    const code = String(j.code ?? "");
    const msg = String(j.msg || j.message || j.error_description || "").trim();
    const mapped: Record<string, string> = {
      "209": "光鸭分享提取码错误或缺失，请填写正确提取码。",
      "200": "光鸭分享已取消、过期或不可访问。",
      "201": "光鸭分享已取消、过期或不可访问。",
      "202": "光鸭分享已取消、过期或不可访问。",
      "157": "光鸭网盘空间不足，无法转存。",
    };
    throw new AdapterError("GUANGYA_API_ERROR", mapped[code] || `${msg || fallback}（code=${code}）`);
  }

  private downloadHeaders(): Record<string, string> {
    return { "User-Agent": UA, Referer: `${WEB_SITE}/` };
  }

  private extractUrl(data: any): string {
    return pickStr(data, ["signedURL", "signedUrl", "downloadUrl", "download_url", "url", "cdnUrl"]);
  }

  private async listShareAll(ctx: AdapterContext, shareToken: string, parentId: string): Promise<RemoteFile[]> {
    const all: RemoteFile[] = [];
    const seen = new Set<string>();
    let cursor = "";
    for (let page = 0; page < 500; page++) {
      const body: Record<string, unknown> = { parentId, pageSize: PAGE_SIZE, orderBy: 0, sortType: 0, accessToken: shareToken };
      if (cursor) body.cursor = cursor;
      const j = await this.business(ctx, "/userres/v1/get_share_page_files_list", body);
      this.checkBusiness(j, "获取分享文件列表失败");
      const data = j.data && typeof j.data === "object" ? j.data : {};
      const items = listArray(data);
      let added = 0;
      for (const it of items) {
        const r = toRemote(it, parentId);
        if (r && !seen.has(r.id)) {
          seen.add(r.id);
          all.push(r);
          added++;
        }
      }
      const next = pickStr(data, ["cursor"]);
      const hasMore = Boolean(data.hasMore);
      if (!hasMore || !next || added === 0) break;
      cursor = next;
    }
    return all;
  }

  async validateAccount(ctx: AdapterContext) {
    const token = this.accountToken(ctx);
    if (!token) return { ok: true, nickname: "光鸭云盘（匿名分享解析）" };
    try {
      const headers: Record<string, string> = {
        "X-Client-Id": CLIENT_ID,
        "X-Client-Version": "0.0.1",
        "X-Device-Model": "chrome%2F131.0.0.0",
        "X-Device-Name": "PC-Chrome",
        "X-Os-Version": "Win32",
        "X-Platform-Version": "1",
        "X-Protocol-Version": "301",
        "X-Sdk-Version": "9.1.3",
        Accept: "application/json, text/plain, */*",
        "User-Agent": UA,
      };
      headers.Authorization = `Bearer ${token}`;
      const res = await ctx.http.request<any>(`${ACCOUNT_BASE}/v1/user/me`, { headers, responseType: "json", timeoutMs: 15000 });
      const j = res.data;
      if (res.ok && isSuccess(j)) {
        const nick = pickStr(j, ["nickname", "nick_name", "name", "username"]) || "光鸭云盘用户";
        return { ok: true, nickname: nick };
      }
      return { ok: false, message: "光鸭账号 Token 无效或已过期，请重新获取。" };
    } catch {
      return { ok: false, message: "光鸭账号验证请求失败，请稍后重试。" };
    }
  }

  async parseShare(ctx: AdapterContext, url: string, pwd?: string) {
    const m =
      url.match(/guangyapan\.com\/s\/([A-Za-z0-9_-]+)/i) ||
      url.match(/[?&](?:shareId|share_id)=([A-Za-z0-9_-]+)/i);
    const shareId = m?.[1] || "";
    if (!shareId) throw new AdapterError("INVALID_URL", "无法识别光鸭云盘分享链接，应为 guangyapan.com/s/xxxx 格式。");
    const code = pwd?.trim() ||
      url.match(/[?&]pwd=([A-Za-z0-9]+)/i)?.[1] ||
      url.match(/(?:提取码|访问码|密码)\s*[：:]\s*([A-Za-z0-9]{4,8})/)?.[1] || "";

    const tokenRes = await this.business(ctx, "/userres/v1/get_share_access_token", { shareId, code });
    if (!isSuccess(tokenRes)) this.checkBusiness(tokenRes, "获取分享访问令牌失败");
    const shareToken = pickStr(tokenRes.data, ["accessToken", "access_token"]);
    if (!shareToken) throw new AdapterError("GUANGYA_TOKEN_EMPTY", "光鸭分享链接无效或未返回访问令牌。");

    let title = "光鸭分享";
    try {
      const sum = await this.business(ctx, "/userres/v1/get_share_summary", { shareId });
      if (isSuccess(sum)) {
        title = pickStr(sum.data || sum, ["title", "shareName"]) || title;
      }
    } catch { /* 标题失败不阻断 */ }

    const files = await this.listShareAll(ctx, shareToken, "");
    return {
      context: {
        provider: "guangya",
        shareKey: shareId,
        pwd: code || undefined,
        raw: { shareId, shareToken },
      },
      title,
      files,
    };
  }

  async listShareChildren(ctx: AdapterContext, context: { shareKey: string; raw: Record<string, unknown> }, folderId?: string): Promise<RemoteFile[]> {
    const shareToken = String(context.raw?.shareToken || "");
    if (!shareToken) throw new AdapterError("PARSE_NOT_FOUND", "光鸭分享会话已失效，请重新解析。");
    const parentId = !folderId || folderId === "__root__" || folderId === "root" ? "" : folderId;
    return this.listShareAll(ctx, shareToken, parentId);
  }

  private async restoreShare(ctx: AdapterContext, accountToken: string, shareToken: string, fileIds: string[], parentId: string): Promise<void> {
    const j = await this.business(ctx, "/userres/v1/restore_share", { accessToken: shareToken, fileIds, parentId }, accountToken);
    this.checkBusiness(j, "转存失败");
    const taskId = pickStr(j.data, ["taskId"]);
    if (taskId) {
      await sleep(750);
      for (let i = 0; i < 40; i++) {
        const tj = await this.business(ctx, "/userres/v1/get_task_status", { taskId }, accountToken);
        this.checkBusiness(tj, "转存任务查询失败");
        const status = Number(tj.data?.status ?? 0);
        const detailCode = Number(tj.data?.detail?.code ?? 0);
        if (status === 2 && detailCode === 0) return;
        if (status === 3 || (status === 2 && detailCode !== 0)) throw new AdapterError("GUANGYA_TASK_FAILED", "光鸭转存任务执行失败。");
        await sleep(750);
      }
    }
  }

  private async transferAndDownload(ctx: AdapterContext, accountToken: string, shareToken: string, item: RemoteFile): Promise<DownloadLinkInfo> {
    const create = await this.business(
      ctx,
      "/userres/v1/file/create_dir",
      { parentId: "", dirName: `PlumeDrive临时_${hex(10)}`, failIfNameExist: true },
      accountToken,
    );
    this.checkBusiness(create, "新建临时文件夹失败");
    const folderId = pickStr(create.data, ["fileId", "id"]);
    if (!folderId) throw new AdapterError("GUANGYA_DIR_FAILED", "光鸭未创建临时转存目录。");
    try {
      await this.restoreShare(ctx, accountToken, shareToken, [item.id], folderId);
      let targetId = "";
      for (let i = 0; i < 20; i++) {
        await sleep(750);
        const lj = await this.business(
          ctx,
          "/userres/v1/file/get_file_list",
          { parentId: folderId, pageSize: PAGE_SIZE, orderBy: 0, sortType: 0, page: 0 },
          accountToken,
        );
        if (!isSuccess(lj)) continue;
        const data = lj.data || {};
        const matches = listArray(data)
          .map((x: any) => toRemote(x, folderId))
          .filter((x: RemoteFile | null): x is RemoteFile => Boolean(x && !x.isDir && x.name === item.name));
        if (matches.length > 0) {
          targetId = matches[0].id;
          break;
        }
      }
      if (!targetId) throw new AdapterError("GUANGYA_TRANSFER_TIMEOUT", "光鸭转存后文件暂未就绪，请稍后重试。");
      const dj = await this.business(ctx, "/userres/v1/get_res_download_url", { fileId: targetId }, accountToken);
      this.checkBusiness(dj, "获取个人盘下载地址失败");
      const url = this.extractUrl(dj.data);
      if (!url) throw new AdapterError("GUANGYA_NO_URL", "光鸭未返回有效下载地址。");
      const timer = setTimeout(() => {
        this.business(ctx, "/userres/v1/file/delete_file", { fileIds: [folderId] }, accountToken).catch(() => {});
      }, 30 * 60 * 1000);
      timer.unref?.();
      return {
        url,
        fileName: item.name,
        size: Number(dj.data?.size || item.size || 0) || undefined,
        headers: this.downloadHeaders(),
        canRange: true,
      };
    } catch (e) {
      await this.business(ctx, "/userres/v1/file/delete_file", { fileIds: [folderId] }, accountToken).catch(() => {});
      throw e;
    }
  }

  async getShareDownloadLinks(ctx: AdapterContext, context: { shareKey: string; raw: Record<string, unknown> }, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const shareToken = String(context.raw?.shareToken || "");
    if (!shareToken) throw new AdapterError("PARSE_NOT_FOUND", "光鸭分享会话已失效，请重新解析。");
    const accountToken = this.accountToken(ctx);
    const out: DownloadLinkInfo[] = [];
    for (const f of items) {
      if (f.isDir) continue;
      const j = await this.business(ctx, "/userres/v1/get_share_download_url", { fileId: f.id, accessToken: shareToken });
      const code = String(j.code ?? "");
      if (code === "207" || code === "205" || code === "206") {
        if (!accountToken) {
          throw new AdapterError("AUTH_REQUIRED", "该光鸭分享未开启免登录下载，请先在「账号中心」登录光鸭云盘后再下载（将自动转存）。");
        }
        out.push(await this.transferAndDownload(ctx, accountToken, shareToken, f));
        continue;
      }
      this.checkBusiness(j, "获取下载地址失败");
      const url = this.extractUrl(j.data);
      if (!url) throw new AdapterError("GUANGYA_NO_URL", "光鸭未返回有效下载地址，请确认分享下载权限。");
      out.push({
        url,
        fileName: f.name,
        size: Number(j.data?.size || f.size || 0) || undefined,
        headers: this.downloadHeaders(),
        canRange: true,
      });
    }
    return out;
  }

  async saveShareItems(ctx: AdapterContext, context: { shareKey: string; raw: Record<string, unknown> }, items: RemoteFile[], targetDir: string): Promise<SaveShareResult> {
    const accountToken = this.accountToken(ctx);
    if (!accountToken) throw new AdapterError("AUTH_REQUIRED", "转存光鸭分享需要登录账号，请先在「账号中心」添加光鸭 Token。");
    const shareToken = String(context.raw?.shareToken || "");
    await this.restoreShare(ctx, accountToken, shareToken, items.map((x) => x.id), targetDir || "");
    return { ok: true, savedCount: items.length, targetDir: targetDir || "", message: "已转存到光鸭云盘" };
  }

  async listAccountFiles(ctx: AdapterContext, pathOrFolderId: string) {
    const accountToken = this.accountToken(ctx);
    if (!accountToken) requireCookie(undefined);
    const parentId = pathOrFolderId || "";
    const all: RemoteFile[] = [];
    const seen = new Set<string>();
    for (let page = 0; page < 200; page++) {
      const j = await this.business(
        ctx,
        "/userres/v1/file/get_file_list",
        { parentId, pageSize: PAGE_SIZE, orderBy: 0, sortType: 0, page },
        accountToken,
      );
      this.checkBusiness(j, "获取个人盘文件列表失败");
      const data = j.data || {};
      const items = listArray(data);
      let added = 0;
      for (const it of items) {
        const r = toRemote(it, parentId);
        if (r && !seen.has(r.id)) {
          seen.add(r.id);
          all.push(r);
          added++;
        }
      }
      const total = Number(data.total || 0);
      if (added === 0) break;
      if (total > 0 && all.length >= total) break;
      if (total <= 0 && items.length < PAGE_SIZE) break;
    }
    return { files: all, folderId: parentId };
  }

  async getAccountFileDownloadLinks(ctx: AdapterContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const accountToken = this.accountToken(ctx);
    if (!accountToken) requireCookie(undefined);
    const out: DownloadLinkInfo[] = [];
    for (const f of items) {
      if (f.isDir) continue;
      const j = await this.business(ctx, "/userres/v1/get_res_download_url", { fileId: f.id }, accountToken);
      this.checkBusiness(j, "获取个人盘下载地址失败");
      const url = this.extractUrl(j.data);
      if (!url) throw new AdapterError("GUANGYA_NO_URL", `未能获取「${f.name}」的下载地址。`);
      out.push({ url, fileName: f.name, size: f.size || undefined, headers: this.downloadHeaders(), canRange: true });
    }
    return out;
  }
}
