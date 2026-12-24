import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import type { DownloadLinkInfo, ProviderMeta, RemoteFile } from "../types.js";
import { AdapterError, requireCookie, type AdapterContext, type NetdiskAdapter } from "./base.js";

const SHARE_BASE = "https://share-kd-njs.yun.139.com";
const LIST_URL = `${SHARE_BASE}/yun-share/richlifeApp/devapp/IOutLink/getOutLinkInfoV6`;
const LINK_URL = `${SHARE_BASE}/yun-share/richlifeApp/devapp/IOutLink/dlFromOutLinkV3`;
const GENERAL_URL = `${SHARE_BASE}/yun-share/richlifeApp/devapp/IOutLink/getOutLinkGeneral`;
const CLOUD_BASE = "https://personal-kd-njs.yun.139.com";
const AES_KEY = Buffer.from("PVGDwmcvfs1uV3d1", "utf8");
const SHARE_UA =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const PC_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

function md5(s: string): string {
  return createHash("md5").update(s, "utf8").digest("hex");
}

function encUri(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

function signHeader(plain: string): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  const pool = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let rand = "";
  for (const b of randomBytes(16)) rand += pool[b % pool.length];
  const sorted = Array.from(encUri(plain)).sort().join("");
  const b64 = Buffer.from(sorted, "utf8").toString("base64");
  return `${ts},${rand},${md5(md5(b64) + md5(`${ts}:${rand}`)).toUpperCase()}`;
}

function encryptBody(plain: string): string {
  const iv = randomBytes(16);
  const c = createCipheriv("aes-128-cbc", AES_KEY, iv);
  return Buffer.concat([iv, c.update(plain, "utf8"), c.final()]).toString("base64");
}

function decryptBody(b64: string): any {
  const raw = Buffer.from(b64.trim(), "base64");
  const d = createDecipheriv("aes-128-cbc", AES_KEY, raw.subarray(0, 16));
  let out = Buffer.concat([d.update(raw.subarray(16)), d.final()]);
  if (out.length > 2 && out[0] === 0x1f && out[1] === 0x8b) out = gunzipSync(out);
  return JSON.parse(out.toString("utf8"));
}

function cookieVal(cookie: string, key: string): string {
  for (const kv of cookie.split(";")) {
    const t = kv.trim();
    if (t.startsWith(key + "=")) return t.slice(key.length + 1);
  }
  return "";
}

function extractAuthorization(cookie: string): string {
  return cookieVal(cookie, "authorization");
}

function extractAccountFull(cookie: string): string {
  const enc = cookieVal(cookie, "ORCHES-I-ACCOUNT-ENCRYPT");
  if (enc) {
    const decoded = Buffer.from(enc, "base64").toString("utf8");
    if (decoded.trim()) return decoded.trim();
  }
  const auth = extractAuthorization(cookie);
  if (auth) {
    try {
      const parts = Buffer.from(auth.replace(/^Basic\s+/i, "").trim(), "base64").toString("utf8").split(":");
      if (parts[1]?.trim()) return parts[1].trim();
    } catch { /* ignore */ }
  }
  return cookieVal(cookie, "Login_UserNumber");
}

function extractLinkId(input: string): { linkId: string; pwd?: string } {
  const text = input.trim();
  const urlMatch = text.match(/https?:\/\/[^\s"'<>]+/i);
  const url = (urlMatch ? urlMatch[0] : text).replace(/[。，,；;)\]]+$/, "");
  const m =
    url.match(/\/w\/i\/([A-Za-z0-9_-]+)/i) ||
    url.match(/[?&#](?:linkID|linkId|linkid)=([A-Za-z0-9_-]+)/i) ||
    url.match(/(?:caiyun|yun)\.139\.com\/(?:s|share)\/([A-Za-z0-9_-]+)/i);
  let linkId = m?.[1] || "";
  if (!linkId) {
    try {
      const u = new URL(url);
      if (/(?:^|\.)139\.com$/i.test(u.hostname) || /caiyun\.139\.com$/i.test(u.hostname)) {
        const segs = u.pathname.split("/").filter(Boolean);
        const last = segs[segs.length - 1];
        if (last && /^[A-Za-z0-9_-]{6,}$/.test(last)) linkId = last;
      }
    } catch { /* ignore */ }
  }
  const pwd =
    (url.match(/[?&#](?:pwd|password)=([A-Za-z0-9]+)/i)?.[1]) ||
    (text.match(/(?:提取码|访问码|密码)\s*[：:]\s*([A-Za-z0-9]{4,8})/)?.[1]);
  if (!linkId) throw new AdapterError("INVALID_URL", "无法从链接中识别 139 移动云分享 linkID，请检查链接。");
  return { linkId, pwd };
}

function parseTime(s?: string): number | undefined {
  if (!s) return undefined;
  const t = Date.parse(s.replace(/-/g, "/"));
  return Number.isFinite(t) ? t : undefined;
}

export class C139Adapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "c139",
    name: "移动云盘 139",
    shortName: "139云盘",
    color: "#f59e0b",
    gradient: ["#f59e0b", "#ea580c"],
    domain: "139.com",
    loginUrl: "https://yun.139.com/m/#/login",
    cookieDomains: [".139.com", ".caiyun.139.com", ".10086.cn"],
    cookieSuccessKeys: ["authorization", "Os_SSo_Sid", "RMKEY"],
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
    description: "中国移动云盘（和彩云）分享解析，免登录浏览目录，下载直链按账号权限获取",
    tips: [
      "免登录解析：直接粘贴 yun.139.com/shareweb 或 caiyun.139.com 分享链接及提取码即可浏览。",
      "下载直链：在「账号中心」通过浏览器登录移动云盘（yun.139.com）并抓取 Cookie。",
      "若 Cookie 内缺少 authorization，请确认已在 yun.139.com 网页版登录后再导入。",
    ],
  };

  private async sharePost(ctx: AdapterContext, url: string, plain: string, signed: boolean, authorization?: string): Promise<any> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json;charset=UTF-8",
      "User-Agent": SHARE_UA,
      Origin: "https://yun.139.com",
      Referer: "https://yun.139.com/",
      Accept: "application/json, text/plain, */*",
      "hcy-cool-flag": "1",
      "x-deviceinfo": "||3|12.27.0|||||chrome 150.0.0.0|360X444|zh-cn|||",
      "x-huawei-channelsrc": "10245500",
      "x-mm-source": "0002",
    };
    if (signed) headers["mcloud-sign"] = signHeader(plain);
    if (authorization) headers["Authorization"] = authorization;
    const res = await ctx.http.request<string>(url, {
      method: "POST",
      headers,
      body: encryptBody(plain),
      responseType: "text",
      timeoutMs: 25000,
    });
    const text = typeof res.data === "string" ? res.data.trim() : "";
    let json: any;
    try {
      json = decryptBody(text);
    } catch {
      try {
        json = JSON.parse(text);
      } catch {
        throw new AdapterError("C139_BAD_RESPONSE", "139 分享接口返回异常（响应非预期格式），请稍后重试。");
      }
    }
    if (!json) throw new AdapterError("C139_BAD_RESPONSE", "139 分享接口返回为空，请稍后重试。");
    return json;
  }

  private async generalInfo(ctx: AdapterContext, linkId: string): Promise<{ title: string; passwd: string }> {
    const plain = JSON.stringify({ getOutLinkGeneralReq: { linkID: linkId, isPasswd: 1, account: "" } });
    try {
      const json = await this.sharePost(ctx, GENERAL_URL, plain, false);
      if ((String(json.resultCode ?? "0") === "0") && json.success !== false) {
        const first = json.data?.getOutLinkGeneralResp?.outLinkGeneral?.[0];
        return { title: first?.lkName || linkId, passwd: first?.passwd || "" };
      }
    } catch { /* 标题与明文密码失败不阻断 */ }
    return { title: linkId, passwd: "" };
  }

  private async listShare(ctx: AdapterContext, linkId: string, pcaId: string, passwd: string): Promise<RemoteFile[]> {
    const all: RemoteFile[] = [];
    let begin = 1;
    for (let page = 0; page < 100; page++) {
      const plain = JSON.stringify({
        getOutLinkInfoReq: {
          account: "",
          linkID: linkId,
          passwd,
          caSrt: 1,
          coSrt: 1,
          srtDr: 0,
          bNum: begin,
          pCaID: pcaId,
          eNum: begin + 199,
        },
      });
      const json = await this.sharePost(ctx, LIST_URL, plain, false);
      const code = String(json.resultCode ?? "0");
      if (code !== "0" || json.success === false) {
        const desc = String(json.desc || "获取文件列表失败");
        if (code === "9188") throw new AdapterError("SHARE_PWD_INVALID", "139 分享提取码错误或缺失，请填写正确提取码后重试。");
        throw new AdapterError("C139_LIST_FAILED", `139 分享列表获取失败：${desc}（${code}）`);
      }
      const data = json.data || {};
      const ca: any[] = Array.isArray(data.caLst) ? data.caLst : [];
      const co: any[] = Array.isArray(data.coLst) ? data.coLst : [];
      for (const it of ca) {
        const id = String(it.caID || "");
        if (!id) continue;
        all.push({
          id,
          parentId: pcaId,
          name: String(it.caName || "未命名文件夹"),
          isDir: true,
          size: 0,
          modifiedAt: parseTime(it.udTime || it.ctTime),
          provider: "c139",
          meta: { pcaId: id, kind: "ca" },
        });
      }
      for (const it of co) {
        const id = String(it.coID || "");
        if (!id) continue;
        const isDir = typeof it.isdir === "boolean" ? it.isdir : Number(it.coType ?? 1) === 2;
        all.push({
          id,
          parentId: pcaId,
          name: String(it.coName || "未命名文件"),
          isDir,
          size: isDir ? 0 : Number(it.coSize || 0),
          modifiedAt: parseTime(it.udTime || it.ctTime),
          provider: "c139",
          meta: { pcaId: id, kind: isDir ? "coDir" : "co" },
        });
      }
      if (ca.length + co.length < 200) break;
      begin += 200;
    }
    return all;
  }

  async validateAccount(ctx: AdapterContext) {
    const cookie = requireCookie(ctx.account);
    const auth = extractAuthorization(cookie);
    if (!auth) {
      const account = extractAccountFull(cookie);
      if (cookieVal(cookie, "Os_SSo_Sid") && cookieVal(cookie, "RMKEY")) {
        return { ok: true, nickname: account || "139 移动云用户" };
      }
      return { ok: false, nickname: undefined, message: "Cookie 缺少 authorization，请在 yun.139.com 网页版登录后重新抓取。" };
    }
    return { ok: true, nickname: extractAccountFull(cookie) || "139 移动云用户" };
  }

  async parseShare(ctx: AdapterContext, url: string, pwd?: string) {
    const { linkId, pwd: urlPwd } = extractLinkId(url);
    const info = await this.generalInfo(ctx, linkId);
    const passwd = pwd?.trim() || urlPwd || info.passwd || "";
    const files = await this.listShare(ctx, linkId, "root", passwd);
    return {
      context: {
        provider: "c139",
        shareKey: linkId,
        pwd: passwd || undefined,
        raw: { linkId, passwd, rootTitle: info.title },
      },
      title: info.title || linkId,
      files,
    };
  }

  async listShareChildren(ctx: AdapterContext, context: { shareKey: string; pwd?: string; raw: Record<string, unknown> }, folderId?: string): Promise<RemoteFile[]> {
    const linkId = String(context.raw?.linkId || context.shareKey);
    const passwd = String(context.raw?.passwd ?? context.pwd ?? "");
    const pcaId = !folderId || folderId === "root" || folderId === "0" || folderId === "__root__" ? "root" : folderId;
    return this.listShare(ctx, linkId, pcaId, passwd);
  }

  async getShareDownloadLinks(ctx: AdapterContext, context: { shareKey: string; raw: Record<string, unknown> }, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const linkId = String(context.raw?.linkId || context.shareKey);
    const cookie = ctx.account?.secret.cookie?.trim() || "";
    const account = cookie ? extractAccountFull(cookie) : "";
    const authorization = cookie ? extractAuthorization(cookie) : "";
    const out: DownloadLinkInfo[] = [];
    for (const f of items) {
      if (f.isDir) continue;
      const reqV3: Record<string, unknown> = {
        account,
        linkID: linkId,
        coIDLst: { item: [f.id] },
        commonAccountInfo: { account, accountType: 1 },
      };
      const plain = JSON.stringify({ dlFromOutLinkReqV3: reqV3 });
      const json = await this.sharePost(ctx, LINK_URL, plain, true, authorization || undefined);
      const code = String(json.resultCode ?? "0");
      const data = json.data || {};
      const url = data.redrUrl ? String(data.redrUrl) : "";
      if (!url || (code !== "0") || json.success === false) {
        if (!account) {
          throw new AdapterError("AUTH_REQUIRED", "139 移动云当前分享下载直链需要登录账号，请在「账号中心」登录 139 账号后重试。");
        }
        throw new AdapterError("C139_LINK_FAILED", `139 获取「${f.name}」下载链接失败：${json.desc || code}`);
      }
      out.push({
        url,
        fileName: f.name || String(data.fileName || f.id),
        size: Number(data.coSize || data.size || f.size || 0) || undefined,
        headers: { "User-Agent": PC_UA },
        canRange: true,
        expiresAt: Date.now() + 800_000,
      });
    }
    return out;
  }

  private async cloudPost(ctx: AdapterContext, path: string, bodyObj: Record<string, unknown>): Promise<any> {
    const cookie = requireCookie(ctx.account);
    const authz = extractAuthorization(cookie);
    if (!authz) throw new AdapterError("AUTH_REQUIRED", "139 Cookie 中缺少 authorization，请重新登录移动云盘。");
    const plain = JSON.stringify(bodyObj);
    const headers: Record<string, string> = {
      Authorization: authz,
      "mcloud-sign": signHeader(plain),
      "x-yun-channel-source": "10000034",
      "x-yun-app-channel": "10000034",
      "x-huawei-channelSrc": "10000034",
      "mcloud-version": "7.17.9",
      "mcloud-client": "10701",
      "mcloud-channel": "1000101",
      "mcloud-route": "001",
      "x-yun-module-type": "100",
      "x-yun-api-version": "v1",
      "x-yun-svc-type": "1",
      "x-SvcType": "1",
      caller: "web",
      "x-inner-ntwk": "2",
      "CMS-DEVICE": "default",
      "x-m4c-src": "10002",
      "x-m4c-caller": "PC",
      "X-Deviceinfo": "||9|7.17.9|chrome|116.0.0.0|2cdaf7ada9e353c70eba99092e177991||windows 10||zh-CN|||",
      "x-yun-client-info": "||9|7.17.9|chrome|116.0.0.0|2cdaf7ada9e353c70eba99092e177991||windows 10||zh-CN|||dW5kZWZpbmVk||",
      "INNER-HCY-ROUTER-HTTPS": "1",
      "Content-Type": "application/json;charset=UTF-8",
      "User-Agent": PC_UA,
      Origin: "https://yun.139.com",
      Referer: "https://yun.139.com/",
      Accept: "application/json, text/plain, */*",
    };
    const res = await ctx.http.request<any>(`${CLOUD_BASE}${path}`, {
      method: "POST",
      headers,
      body: plain,
      responseType: "json",
      timeoutMs: 25000,
    });
    const json = res.data || {};
    if (json.success !== false && (json.code === "0000" || json.code === "0")) return json.data || {};
    throw new AdapterError("C139_CLOUD_ERROR", `${json.message || "139 网盘接口请求失败"}（code=${json.code ?? "未知"}）`);
  }

  async listAccountFiles(ctx: AdapterContext, pathOrFolderId: string) {
    const folderId = pathOrFolderId?.trim() || "/";
    const all: RemoteFile[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 200; page++) {
      const data = await this.cloudPost(ctx, "/hcy/file/list", {
        pageInfo: { pageSize: 100, pageCursor: cursor },
        orderBy: "updated_at",
        orderDirection: "DESC",
        parentFileId: folderId,
        imageThumbnailStyleList: ["Small", "Large"],
      });
      const items: any[] = Array.isArray(data.items) ? data.items : [];
      for (const it of items) {
        const id = String(it.fileId || "");
        if (!id) continue;
        const isDir = it.type === "folder";
        all.push({
          id,
          parentId: folderId,
          name: String(it.name || id),
          isDir,
          size: isDir ? 0 : Number(it.size || 0),
          modifiedAt: parseTime(it.updatedAt),
          provider: "c139",
          meta: { fileId: id },
        });
      }
      cursor = data.nextPageCursor ? String(data.nextPageCursor) : null;
      if (!cursor || items.length === 0) break;
    }
    return { files: all, folderId };
  }

  async getAccountFileDownloadLinks(ctx: AdapterContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const out: DownloadLinkInfo[] = [];
    for (const f of items) {
      if (f.isDir) continue;
      const data = await this.cloudPost(ctx, "/hcy/file/getDownloadUrl", { fileId: String(f.meta?.fileId || f.id) });
      if (!data.url) throw new AdapterError("C139_LINK_FAILED", `未能获取「${f.name}」的下载地址。`);
      out.push({
        url: String(data.url),
        fileName: f.name,
        size: Number(data.size || f.size || 0) || undefined,
        headers: { "User-Agent": PC_UA },
        canRange: true,
      });
    }
    return out;
  }
}
