import { createCipheriv } from "node:crypto";
import { fetch as undiciFetch } from "undici";
import { getProxyAgent } from "../http.js";
import type { DownloadLinkInfo, ProviderMeta, RemoteFile } from "../types.js";
import { AdapterError, type AdapterContext, type NetdiskAdapter } from "./base.js";

const WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const DOWN_IP_COOKIE = "down_ip=1";
const ACW_COOKIE = "acw_sc__v2";
const ACW_POS = [
  15, 35, 29, 24, 33, 16, 1, 38, 10, 9, 19, 31, 40, 27, 22, 23, 25, 13, 6, 11,
  39, 18, 20, 8, 14, 21, 32, 26, 2, 30, 7, 4, 17, 5, 3, 28, 34, 37, 12, 36,
];
const ACW_MASK = "3000176000856006061501533003690027800375";

function acwScV2(arg1: string): string {
  const q = new Array<string>(40).fill("0");
  for (let x = 0; x < arg1.length; x++) {
    const z = ACW_POS.indexOf(x + 1);
    if (z >= 0) q[z] = arg1[x];
  }
  const u = q.join("");
  let out = "";
  for (let i = 0; i + 2 <= u.length && i + 2 <= ACW_MASK.length; i += 2) {
    out += (parseInt(u.slice(i, i + 2), 16) ^ parseInt(ACW_MASK.slice(i, i + 2), 16))
      .toString(16)
      .padStart(2, "0");
  }
  return out;
}

function challengeCookie(html: string): string | null {
  const m = html.match(/\barg1\s*=\s*'([0-9A-Fa-f]{40})'/);
  return m ? acwScV2(m[1]) : null;
}

function isLanzouHost(host: string): boolean {
  if (/ilanzou\./i.test(host)) return false;
  return /^(?:[a-z0-9-]+\.)*(?:lanzou[a-z0-9-]*|lan[zs]o[ux])\.(?:com|net|org|cn)$/i.test(host);
}

function parseSize(text?: string): number {
  if (!text) return 0;
  const m = String(text).trim().match(/([\d.]+)\s*([KMGT]?)/i);
  if (!m) return 0;
  const factor = { "": 1, K: 1024, M: 1048576, G: 1073741824, T: 1099511627776 }[m[2].toUpperCase() as ""] ?? 1;
  return Math.round(parseFloat(m[1]) * factor) || 0;
}

function jsVar(html: string, name: string): string | undefined {
  return html.match(new RegExp(`(?:(?:var|let|const)\\s+)?${name}\\s*=\\s*['"]([^'"]*)['"]`))?.[1];
}

function jsVarRaw(html: string, name: string): string | undefined {
  return html.match(new RegExp(`(?:var|let|const)\\s+${name}\\s*=\\s*([^;,\\n\\r]+)`))?.[1]
    ?.trim().replace(/^['"]|['"]$/g, "");
}

function inputVal(html: string, name: string): string | undefined {
  // 兼容 name / value 任意属性顺序、单双引号或无引号
  const tags = html.match(/<input\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const nm = tag.match(/\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const key = nm?.[1] ?? nm?.[2] ?? nm?.[3] ?? "";
    if (key === name) {
      const vm = tag.match(/\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const v = vm?.[1] ?? vm?.[2] ?? vm?.[3];
      if (v !== undefined) return v;
    }
  }
  return undefined;
}

function extractTitle(html: string): string {
  const t = html.match(/<title>([^<]*)<\/title>/i)?.[1];
  if (t) {
    const clean = t.replace(/ - 蓝奏云/g, "").replace(/蓝奏云/g, "").trim();
    if (clean && !clean.includes("密码")) return clean;
  }
  return (
    html.match(/class=["']n["']>([^<]+)</)?.[1]?.trim() ||
    html.match(/var\s+filename\s*=\s*['"]([^'"]+)['"]/)?.[1] ||
    ""
  );
}

function absolutize(base: string, target: string): string {
  try { return new URL(target, base).toString(); } catch { return target; }
}

function hostOrigin(u: string): string {
  try { const x = new URL(u); return `${x.protocol}//${x.host}`; } catch { return ""; }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pickPwd(input: string, pwd?: string): string {
  if (pwd?.trim()) return pwd.trim();
  const m =
    input.match(/[?&](?:pwd|pass|passcode|password)=([A-Za-z0-9]+)/i) ||
    input.match(/(?:提取码|访问码|密码)\s*[：:]\s*([A-Za-z0-9]{4,8})/);
  return m?.[1] || "";
}

function normalizeShareUrl(input: string): string {
  const m = input.trim().match(/https?:\/\/[^\s"'<>]+/i);
  const raw = (m ? m[0] : input.trim()).replace(/[。，,；;)\]]+$/, "");
  const u = new URL(raw);
  if (u.protocol === "http:") u.protocol = "https:";
  return u.toString().split("#")[0].replace(/\/+$/, "");
}

interface FolderParams {
  lx: string;
  fid: string;
  t: string;
  k: string;
  /** 2026 新版 data:{...} 中的附加字段（uid/puid/up/rep 等，原样透传） */
  extra?: Record<string, string>;
  /** 页面真实请求路径（如 /filemoreajax.php?file=1618657） */
  urlPath?: string;
}
interface SharePage {
  shareUrl: string;
  baseUrl: string;
  title: string;
  isFolder: boolean;
  needsPwd: boolean;
  iframeUrl?: string;
  fileId?: string;
  folderParams?: FolderParams;
  html: string;
}

export class LanzouAdapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "lanzou",
    name: "蓝奏云",
    shortName: "蓝奏",
    color: "#38bdf8",
    gradient: ["#38bdf8", "#2563eb"],
    domain: "lanzou.com",
    loginUrl: "https://pc.woozooo.com/",
    cookieDomains: [".lanzou.com", ".woozooo.com", ".lanzoui.com", ".lanzoux.com"],
    cookieSuccessKeys: ["phpdisk_info", "ylogin"],
    authMethods: ["none", "cookie"],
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
    description: "蓝奏云公开分享免登录解析与直链获取（支持单文件与文件夹分页）",
    tips: [
      "免登录使用：直接粘贴 lanzou 系列域名的 /b/ 或 /i/ 分享链接，无需添加账号。",
      "带提取码的分享可附 ?pwd=xxxx，或直接在提取码输入框填写。",
      "若遇到蓝奏人机校验限制，请稍后重试或更换网络后重新解析。",
    ],
  };

  private jar = new Map<string, Map<string, string>>();

  private jarCookie(host: string, extra?: string): string {
    const map = this.jar.get(host);
    const base = map ? Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join("; ") : "";
    return [base, extra].filter(Boolean).join("; ");
  }

  private absorb(host: string, setCookie?: string): void {
    if (!setCookie) return;
    const names = [ACW_COOKIE, "down_ip", "PHPSESSID", "acw_tc", "uag", "pgv_pvid"];
    for (const n of names) {
      const m = setCookie.match(new RegExp(`(?:^|;\\s*)${n}=([^;]*)`));
      if (m) {
        if (!this.jar.has(host)) this.jar.set(host, new Map());
        this.jar.get(host)!.set(n, m[1]);
      }
    }
  }

  private async req(
    ctx: AdapterContext,
    url: string,
    opts: { method?: string; fields?: Record<string, string>; referer?: string; origin?: string; xhr?: boolean; extraCookie?: string } = {},
  ): Promise<{ text: string; url: string; status: number; headers: Record<string, string> }> {
    let current = url;
    const challenged = new Map<string, number>();
    for (let attempt = 0; attempt < 6; attempt++) {
      const u = new URL(current);
      const headers: Record<string, string> = {
        "User-Agent": WEB_UA,
        Referer: opts.referer || current,
        Accept: opts.xhr ? "application/json, text/javascript, */*; q=0.01" : "text/html,application/xhtml+xml,*/*;q=0.8",
      };
      let body: URLSearchParams | undefined;
      if (opts.fields) {
        body = new URLSearchParams(opts.fields);
        headers["Content-Type"] = "application/x-www-form-urlencoded";
      }
      if (opts.xhr) {
        headers["X-Requested-With"] = "XMLHttpRequest";
        if (opts.origin) headers["Origin"] = opts.origin;
      }
      const ck = this.jarCookie(u.host, opts.extraCookie);
      if (ck) headers["Cookie"] = ck;
      const res = await ctx.http.request<string>(current, {
        method: opts.method || (body ? "POST" : "GET"),
        headers,
        body,
        responseType: "text",
        timeoutMs: 25000,
      });
      const finalHost = hostOrigin(res.url || current).replace(/^https?:\/\//, "");
      this.absorb(u.host, res.headers["set-cookie"]);
      if (finalHost && finalHost !== u.host) this.absorb(finalHost, res.headers["set-cookie"]);
      const text = typeof res.data === "string" ? res.data : String(res.data ?? "");
      const acw = challengeCookie(text);
      if (acw) {
        const n = (challenged.get(u.host) || 0) + 1;
        challenged.set(u.host, n);
        if (n > 2) throw new AdapterError("LANZOU_CHALLENGE", "蓝奏云触发人机安全验证，请稍后再试或更换网络。");
        if (!this.jar.has(u.host)) this.jar.set(u.host, new Map());
        this.jar.get(u.host)!.set(ACW_COOKIE, acw);
        current = res.url || current;
        continue;
      }
      return { text, url: res.url || current, status: res.status, headers: res.headers };
    }
    throw new AdapterError("LANZOU_REDIRECT", "蓝奏云页面跳转次数过多，请稍后重试。");
  }

  private async formJson(ctx: AdapterContext, url: string, fields: Record<string, string>, referer: string, origin: string): Promise<any> {
    const r = await this.req(ctx, url, { fields, referer, origin, xhr: true });
    try {
      return JSON.parse(r.text);
    } catch {
      if (r.text.trimStart().startsWith("<")) {
        throw new AdapterError("LANZOU_VERIFY_PAGE", "蓝奏云返回了验证页面，请稍后重试或重新解析。");
      }
      throw new AdapterError("LANZOU_BAD_JSON", "蓝奏云解析接口响应异常，请稍后重试。");
    }
  }

  async validateAccount(ctx: AdapterContext) {
    const cookie = ctx.account?.secret.cookie?.trim();
    if (!cookie) return { ok: true, nickname: "蓝奏云（免登录解析）" };
    try {
      const res = await ctx.http.request<string>("https://pc.woozooo.com/mydisk.php?item=files&action=index", {
        headers: { "User-Agent": WEB_UA, Referer: "https://pc.woozooo.com/mydisk.php", Cookie: cookie },
        responseType: "text",
        timeoutMs: 15000,
      });
      const html = typeof res.data === "string" ? res.data : "";
      const ok = /uid['"]?\s*[=:]\s*['"]?\d{1,20}/.test(html) && /vei['"]?\s*[=:]\s*['"]?[A-Za-z0-9_\-+/=]{1,256}/.test(html);
      return ok ? { ok: true, nickname: "蓝奏云用户" } : { ok: false, message: "蓝奏云 Cookie 已失效，请重新登录。" };
    } catch {
      return { ok: false, message: "蓝奏云登录态校验失败。" };
    }
  }

  private parsePage(html: string, finalUrl: string): SharePage {
    const u = new URL(finalUrl);
    const origin = `${u.protocol}//${u.host}`;
    const title = extractTitle(html) || "蓝奏云分享";
    const needsPwd = html.includes("请输入密码") || html.includes('id="pwbox"') || html.includes("input_password") || html.includes("密码不正确");
    const isFolder = html.includes("filemoreajax") || html.includes('class="filemore"') || html.includes("file_more");
    const rawIframe = html.match(/<iframe[^>]+src=["']([^"']+)["']/i)?.[1];
    const iframeUrl = rawIframe ? absolutize(finalUrl, rawIframe) : undefined;
    const fileId =
      html.match(/(?:ajaxm|ajaxfile)\.php\?file=(\d+)/)?.[1] ||
      (iframeUrl ? iframeUrl.match(/file=(\d+)/)?.[1] : undefined) ||
      inputVal(html, "file");
    let folderParams: FolderParams | undefined;
    if (isFolder) {
      // 1) 新版（2026）：参数写在 $.ajax 的 data : { 'lx':2, 'fid':..., 't':iblwdp, 'k':_hk8fi } 中
      const dataBlock = html.match(/filemoreajax[\s\S]{0,600}?data\s*:\s*\{([\s\S]*?)\}/)?.[1];
      const fields: Record<string, string> = {};
      if (dataBlock) {
        for (const kv of dataBlock.matchAll(/['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?\s*:\s*('([^']*)'|"([^"]*)"|(-?\d+)|([A-Za-z_$][A-Za-z0-9_$]*))/g)) {
          const key = kv[1];
          let val = kv[3] ?? kv[4] ?? kv[5];
          if (val === undefined && kv[6]) val = jsVar(html, kv[6]) || kv[6];
          if (val !== undefined) fields[key] = String(val);
        }
      }
      // 2) 兼容旧版 var lx=...; var t=...; var k=... 格式（数字/引号混写）
      const numOrStrVar = (name: string) => jsVar(html, name) ?? html.match(new RegExp(`(?:var|let|const)\\s+${name}\\s*=\\s*(-?\\d+)`))?.[1] ?? html.match(new RegExp(`['"]${name}['"]\\s*:\\s*['"]?([^'";,\\s]+)`))?.[1];
      const lx = fields.lx || numOrStrVar("lx");
      const fid = fields.fid || numOrStrVar("fid") || u.pathname.split("/").filter(Boolean).pop() || "";
      const t = fields.t || numOrStrVar("t");
      const k = fields.k || numOrStrVar("k");
      if (lx && t && k) {
        const { pg: _pg, pwd: _pwd, lx: _lx, fid: _fid, t: _t, k: _k, ...extra } = fields;
        const urlPath = html.match(/url\s*:\s*['"](\/filemoreajax\.php[^'"]*)['"]/)?.[1] || "/filemoreajax.php";
        folderParams = { lx, fid, t, k, extra, urlPath };
      }
    }
    return { shareUrl: finalUrl, baseUrl: origin, title, isFolder, needsPwd, iframeUrl, fileId, folderParams, html };
  }

  private async listFolder(ctx: AdapterContext, page: SharePage, pwd: string, paramsOverride?: FolderParams): Promise<RemoteFile[]> {
    const params = paramsOverride || page.folderParams;
    if (!params) throw new AdapterError("LANZOU_FOLDER_PARAMS", "蓝奏云分享分页参数解析失败，请重新解析分享。");
    const out: RemoteFile[] = [];
    const seen = new Set<string>();
    for (let pg = 1; pg <= 200; pg++) {
      let body: any = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const r = await this.jarFetch(
          ctx,
          `${page.baseUrl}${params.urlPath || "/filemoreajax.php"}`,
          { fields: { ...(params.extra || {}), lx: params.lx, fid: params.fid, t: params.t, k: params.k, pwd, pg: String(pg), kd: "1" }, referer: page.shareUrl, origin: page.baseUrl, xhr: true },
        );
        try { body = JSON.parse(r.text); } catch { throw new AdapterError("LANZOU_LIST_FAILED", "蓝奏文件夹接口返回非 JSON，请稍后重试。"); }
        const infoStr = String(body?.info || "");
        if ((Number(body?.zt) === 4 || (Number(body?.zt) === 0 && infoStr.includes("请刷新"))) && attempt < 2) {
          await sleep(600);
          continue;
        }
        break;
      }
      const zt = Number(body?.zt ?? 0);
      if (zt === 2) break;
      if (zt === 3) throw new AdapterError("SHARE_PWD_INVALID", "蓝奏云提取码错误，请检查后重新解析。");
      if (zt !== 1) {
        // 若前面页已成功拿到文件，后续页异常直接停止并返回已收集结果，避免丢失首页数据
        if (out.length > 0) break;
        throw new AdapterError("LANZOU_LIST_FAILED", `蓝奏云文件夹列表获取失败（${String(body?.info || body?.msg || `状态 ${zt}`)}）。`);
      }
      const arr: any[] = Array.isArray(body.text) ? body.text : [];
      if (!arr.length) break;
      let added = 0;
      for (const it of arr) {
        const rawId = String(it.id || it.folder_id || "");
        if (!rawId || rawId === "-1") continue; // 跳过蓝奏广告占位项
        const isDir = Boolean(it.isFolder || it.folder === true || Number(it.type) === 2 || Number(it.isdir) === 1);
        const key = `${isDir ? "d" : "f"}:${rawId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        added++;
        const fid = isDir ? String(it.folder_id || rawId) : rawId;
        out.push({
          id: key,
          name: String(it.name_all || it.name || it.folder_name || "未命名").replace(/<[^>]+>/g, "").trim(),
          isDir,
          size: isDir ? 0 : parseSize(it.size),
          provider: "lanzou",
          meta: {
            fileId: fid,
            kind: isDir ? "lanzou-subfolder" : "lanzou-file",
            lx: isDir && it.lx ? String(it.lx) : undefined,
            t: isDir && it.t ? String(it.t) : undefined,
            k: isDir && it.k ? String(it.k) : undefined,
          },
        });
      }
      // 蓝奏官方网页规则：单页不足 50 条即为最后一页，不再请求下一页
      if (added === 0 || arr.length < 50) break;
    }
    return out;
  }

  async parseShare(ctx: AdapterContext, url: string, pwd?: string) {
    let normalized: string;
    try { normalized = normalizeShareUrl(url); } catch {
      throw new AdapterError("INVALID_URL", "蓝奏云分享链接格式不正确，请检查链接。");
    }
    const u = new URL(normalized);
    if (!isLanzouHost(u.hostname)) {
      throw new AdapterError("INVALID_URL", "该域名不属于蓝奏云（请勿与蓝奏优享 ilanzou 混淆）。");
    }
    const pass = pickPwd(url, pwd);
    const fetched = await this.jarFetch(ctx, normalized);
    const html = fetched.text;
    if (html.includes("文件已取消") || html.includes("分享已取消") || html.includes("文件不存在") ||
        html.includes("文件链接失效") || html.includes("链接失效") || html.includes("分享已过期") || html.includes("分享已被删除") ||
        html.includes("文件取消分享") || html.includes("来晚啦")) {
      throw new AdapterError("SHARE_NOT_FOUND", "蓝奏云文件已取消分享、链接已失效或文件不存在。");
    }
    if (html.includes("请求过于频繁") || html.includes("稍后再试")) {
      throw new AdapterError("RATE_LIMITED", "蓝奏云请求过于频繁，请稍后再试。");
    }
    const finalUrl = fetched.url.split("#")[0].replace(/\/+$/, "") || normalized;
    const page = this.parsePage(html, finalUrl);
    if (page.needsPwd && !pass && page.isFolder) {
      // 文件夹可能需密码换取列表，下面请求时会明确报 3；提前给出清晰提示
    }
    if (page.isFolder && !page.folderParams) {
      throw new AdapterError("LANZOU_FOLDER_PARAMS", "蓝奏云文件夹分页参数缺失，请确认提取码是否正确。");
    }
    if (!page.isFolder && !page.iframeUrl && !page.fileId && !/ajaxm\.php|ajaxfile\.php|wp_sign\s*=/.test(html)) {
      throw new AdapterError("SHARE_NOT_FOUND", "蓝奏云分享页未包含有效下载内容，链接可能已失效或需要人机验证。");
    }
    if (!page.isFolder && page.needsPwd && !pass) {
      throw new AdapterError("SHARE_PWD_REQUIRED", "该蓝奏云分享需要提取码，请在链接后附上提取码或重新输入提取码。");
    }
    const files: RemoteFile[] = page.isFolder
      ? await this.listFolder(ctx, page, pass)
      : [{
          id: page.fileId || inputVal(html, "file") || u.pathname.split("/").pop() || "file",
          name: page.title,
          isDir: false,
          size: parseSize(html.match(/(?:文件大小|大小)\s*[:：][\s\S]{0,60}?([\d.]+\s*[KMGT]?(?:i?B)?)/i)?.[1]),
          provider: "lanzou",
          meta: { kind: "lanzou-file", fileId: page.fileId || inputVal(html, "file"), pageUrl: page.shareUrl },
        }];
    return {
      context: {
        provider: "lanzou",
        shareKey: page.shareUrl,
        pwd: pass || undefined,
        raw: { page, baseUrl: page.baseUrl },
      },
      title: page.title,
      files,
    };
  }

  async listShareChildren(ctx: AdapterContext, context: { shareKey: string; pwd?: string; raw: Record<string, unknown> }, folderId?: string): Promise<RemoteFile[]> {
    const page = context.raw?.page as SharePage | undefined;
    const pass = context.pwd || "";
    if (!page) throw new AdapterError("PARSE_NOT_FOUND", "蓝奏云分享会话已失效，请重新解析。");
    if (!page.isFolder) return [];
    if (!folderId || folderId === "__root__" || folderId === "root") return this.listFolder(ctx, page, pass);
    const rawFid = folderId.replace(/^[df]:/, "");
    const base = page.folderParams!;
    const override: FolderParams = {
      lx: "2",
      fid: rawFid,
      t: base.t,
      k: base.k,
      extra: base.extra,
      urlPath: base.urlPath,
    };
    try {
      return await this.listFolder(ctx, page, pass, override);
    } catch {
      return [];
    }
  }

  private resolveAjaxUrl(html: string, origin: string, fileId: string, withPwd: boolean): string {
    const candidate =
      (jsVar(html, "domain1")?.includes("/ajax") ? jsVar(html, "domain1") : undefined) ||
      (jsVar(html, "domain2")?.includes("/ajax") ? jsVar(html, "domain2") : undefined) ||
      html.match(/https?:\/\/[^'"\s]+\/(?:ajaxm|ajaxfiles|ajaxfile)\.php\?file=[^\s'"]+/)?.[0] ||
      (() => {
        const rel = html.match(/url\s*:\s*['"]((?:\/|https?:\/\/)[^'"]*ajax[^'"]*\.php[^'"]*)['"]/)?.[1];
        return rel ? new URL(rel, origin).toString() : undefined;
      })();
    if (candidate) return candidate;
    return `${origin}/${withPwd ? "ajaxfile.php" : "ajaxm.php"}?file=${encodeURIComponent(fileId)}`;
  }

  /**
   * 带按域 Cookie 罐、手动逐跳跟随 302（保留中间 Set-Cookie）并自动计算 acw_sc__v2 挑战的请求器。
   * 与蓝奏网页在浏览器中的会话行为一致，避免 undici 自动 redirect:"follow" 丢失中间 Cookie。
   */
  private async jarFetch(
    ctx: AdapterContext,
    url: string,
    opts: { method?: string; fields?: Record<string, string>; referer?: string; origin?: string; xhr?: boolean; extraCookie?: string; readBody?: boolean } = {},
  ): Promise<{ text: string; url: string; status: number; headers: Record<string, string> }> {
    let method = opts.method || (opts.fields ? "POST" : "GET");
    let bodyStr: string | undefined = opts.fields ? new URLSearchParams(opts.fields).toString() : undefined;
    let cur = url;
    const dispatcher = getProxyAgent((ctx.http as any).defaultProxy);
    let acwCount = 0;

    for (let hop = 0; hop < 12; hop++) {
      const u = new URL(cur);
      const ck = this.jarCookie(u.host, opts.extraCookie);
      const headers: Record<string, string> = {
        "User-Agent": WEB_UA,
        Referer: opts.referer || url,
        Accept: opts.xhr || opts.fields ? "application/json, text/javascript, */*; q=0.01" : "text/html,application/xhtml+xml,*/*;q=0.8",
      };
      if (method !== "HEAD") {
        if (opts.xhr || opts.fields) headers["X-Requested-With"] = "XMLHttpRequest";
      }
      if (opts.fields) headers["Content-Type"] = "application/x-www-form-urlencoded";
      if (opts.origin && hop === 0) headers["Origin"] = opts.origin;
      if (ck) headers.Cookie = ck;

      const res = await undiciFetch(cur, {
        method: method === "HEAD" ? "HEAD" : method,
        headers,
        body: method === "HEAD" ? undefined : bodyStr,
        redirect: "manual",
        dispatcher,
        signal: AbortSignal.timeout(30000),
      });
      this.absorbCookieList(u.host, res.headers.getSetCookie?.() || []);

      // 当前跳若是 acw_sc__v2 挑战页，计算 Cookie 后重发同一 hop（保留 method 与 body）
      let ct = String(res.headers.get("content-type") || "");
      if (res.status === 200 && (ct.includes("html") || ct.includes("text"))) {
        const text = await res.text();
        const m = text.match(/\barg1\s*=\s*'([0-9A-Fa-f]{40})'/);
        if (m && acwCount < 3) {
          acwCount++;
          if (!this.jar.has(u.host)) this.jar.set(u.host, new Map());
          this.jar.get(u.host)!.set(ACW_COOKIE, acwScV2(m[1]));
          continue;
        }
        const hMap: Record<string, string> = {};
        res.headers.forEach((v, k) => { hMap[k.toLowerCase()] = v; });
        return { text, url: cur, status: res.status, headers: hMap };
      }

      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        const next = new URL(res.headers.get("location")!, cur).toString();
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
          method = "GET";
          bodyStr = undefined;
        }
        cur = next;
        continue;
      }

      const hMap: Record<string, string> = {};
      res.headers.forEach((v, k) => { hMap[k.toLowerCase()] = v; });
      if (opts.readBody === false || method === "HEAD" || (res.status === 200 || res.status === 206)) {
        try { await res.body?.cancel(); } catch {}
        return { text: "", url: cur, status: res.status, headers: hMap };
      }
      const text = await res.text();
      return { text, url: cur, status: res.status, headers: hMap };
    }
    throw new AdapterError("LANZOU_REDIRECT", "蓝奏云下载页跳转次数过多，请稍后重试。");
  }

  private absorbCookieList(host: string, setCookies: string[]): void {
    for (const sc of setCookies || []) {
      const first = sc.split(";")[0];
      const i = first.indexOf("=");
      if (i <= 0) continue;
      const k = first.slice(0, i).trim();
      const v = first.slice(i + 1).trim();
      if (!k || !v || v === "deleted") continue;
      if (!this.jar.has(host)) this.jar.set(host, new Map());
      this.jar.get(host)!.set(k, v);
    }
  }

  private async resolveOneLink(ctx: AdapterContext, page: SharePage, item: RemoteFile, pwd: string): Promise<DownloadLinkInfo> {
    const metaFileId = String(item.meta?.fileId || item.id.replace(/^f:/, ""));
    const candidates: string[] = [];
    if (typeof item.meta?.pageUrl === "string") candidates.push(item.meta.pageUrl);
    if (page.isFolder) {
      candidates.push(`${page.baseUrl}/${metaFileId}`, `${page.baseUrl}/i/${metaFileId}`, `${page.baseUrl}/b/${metaFileId}`);
    } else {
      candidates.push(page.shareUrl);
    }

    let lastErr: AdapterError | undefined;
    for (const cand of Array.from(new Set(candidates))) {
      try {
        const f = await this.jarFetch(ctx, cand, { referer: page.baseUrl });
        const p = this.parsePage(f.text, f.url);
        let html = f.text;
        if (p.iframeUrl) {
          const ih = hostOrigin(p.iframeUrl);
          if (ih && isLanzouHost(new URL(ih).hostname)) {
            const ir = await this.jarFetch(ctx, p.iframeUrl, { referer: p.shareUrl });
            html = ir.text;
          }
        }

        const ajaxFileId =
          html.match(/(?:ajaxm|ajaxfiles|ajaxfile)\.php\?file=([A-Za-z0-9]+)/)?.[1] ||
          inputVal(html, "file") ||
          p.fileId;
        const sign = jsVar(html, "wp_sign") || jsVar(html, "sign") || inputVal(html, "sign");
        if (!ajaxFileId || !sign) throw new AdapterError("LANZOU_NO_SIGN", "蓝奏分享页缺少下载签名参数，请重新解析。");

        const withPwd = Boolean(pwd);
        const ajaxUrl = this.resolveAjaxUrl(html, new URL(p.shareUrl).origin, ajaxFileId, withPwd);
        const fields: Record<string, string> = { action: "downprocess", sign };
        if (withPwd) {
          fields.p = pwd;
          fields.kd = "1";
        } else {
          const key = jsVar(html, "ajaxdata") || jsVar(html, "websignkey") || inputVal(html, "websignkey") || "";
          fields.signs = jsVar(html, "signs") || key;
          fields.websignkey = key;
          fields.websign = jsVar(html, "websign") || "";
          fields.kd = jsVarRaw(html, "kdns") || "1";
          fields.ves = "1";
        }

        const ajRes = await this.jarFetch(ctx, ajaxUrl, {
          fields, referer: p.shareUrl, origin: hostOrigin(p.shareUrl) || page.baseUrl, xhr: true,
        });
        let ajax: any = null;
        try { ajax = JSON.parse(ajRes.text); } catch {
          throw new AdapterError("LANZOU_BAD_JSON", "蓝奏取链接口未返回有效 JSON。");
        }
        if (Number(ajax?.zt) !== 1) {
          const inf = String(ajax?.inf || ajax?.url || "获取下载参数失败");
          if (inf.includes("密码") || inf.includes("提取码")) {
            throw new AdapterError("SHARE_PWD_INVALID", "蓝奏云提取码错误或缺失，请检查后重新解析。");
          }
          if (/不存在|取消|过期|删除|失效/.test(inf)) throw new AdapterError("SHARE_NOT_FOUND", "蓝奏云文件已取消分享或已删除。");
          throw new AdapterError("LANZOU_DOWNPROCESS", `蓝奏云取链失败：${inf}`);
        }

        const dom = String(ajax.dom || "");
        const rel = String(ajax.url || "");
        if (!dom || !rel) throw new AdapterError("LANZOU_NO_DOM", "蓝奏云未返回有效下载节点。");
        const domOrigin = hostOrigin(dom);
        let cur: string;
        if (/^https?:\/\//i.test(rel)) cur = rel;
        else if (rel.startsWith("/")) cur = `${domOrigin}${rel}`;
        else cur = `${domOrigin}/file/${rel}`;

        const jumpHost = new URL(cur).host;
        if (!this.jar.has(jumpHost)) this.jar.set(jumpHost, new Map());
        this.jar.get(jumpHost)!.set("down_ip", "1");

        // 跟随跳板直至遇到真实二进制直链或「验证并下载」确认页
        for (let step = 0; step < 8; step++) {
          const r = await this.jarFetch(ctx, cur, { referer: p.shareUrl });
          const ct = String(r.headers["content-type"] || "").toLowerCase();

          if (r.text && r.text.includes("验证并下载")) {
            const dm = r.text.match(/data\s*:\s*\{([\s\S]*?)\}/)?.[1] || "";
            const fileV = dm.match(/['"]?file['"]?\s*:\s*['"]([^'"]+)['"]/)?.[1] || inputVal(r.text, "file") || "";
            const signV = dm.match(/['"]?sign['"]?\s*:\s*['"]([^'"]+)['"]/)?.[1] || jsVar(r.text, "sign") || "";
            const uPath = r.text.match(/url\s*:\s*['"]([^'"]*ajax\.php[^'"]*)['"]/)?.[1] || "ajax.php";
            const submitUrl = new URL(uPath, r.url).toString();
            if (!fileV || !signV) throw new AdapterError("LANZOU_VERIFY_PAGE", "验证页缺少校验参数，请稍后重试。");
            await sleep(2000); // 页面内置 2 秒验证倒计时
            const vRes = await this.jarFetch(ctx, submitUrl, {
              fields: { file: fileV, el: "2", sign: signV },
              referer: r.url,
              origin: hostOrigin(r.url),
              xhr: true,
            });
            let vj: any = null;
            try { vj = JSON.parse(vRes.text); } catch { vj = null; }
            if (Number(vj?.zt) === 1 && vj?.url) {
              // msg.url 是最终预签名 CDN 直链（如 exe*.webgetstore.com），直接交给多线程下载器下载，不再预探测消耗
              const finalCdnUrl = new URL(String(vj.url), r.url).toString();
              return {
                url: finalCdnUrl,
                fileName: item.name || String(ajax.inf || "蓝奏云文件"),
                size: item.size || undefined,
                canRange: true,
                headers: {
                  "User-Agent": WEB_UA,
                  Referer: `${new URL(r.url).origin}/`,
                },
              };
            }
            throw new AdapterError("LANZOU_VERIFY_PAGE", `验证未通过：${String(vj?.url || "请稍后重试").slice(0, 30)}`);
          }

          if (r.status === 403 || r.status === 404 || r.status === 410) {
            throw new AdapterError("LINK_EXPIRED", "蓝奏云下载跳板已失效，请重新解析分享链接。");
          }
          if (!ct.includes("html") && (r.status === 200 || r.status === 206)) {
            const cr = r.headers["content-range"];
            const sz = cr ? Number(cr.split("/").pop()) || undefined : Number(r.headers["content-length"]) || undefined;
            return {
              url: r.url,
              fileName: item.name || String(ajax.inf || "蓝奏云文件"),
              size: sz || item.size || undefined,
              canRange: true,
              headers: {
                "User-Agent": WEB_UA,
                Referer: `${new URL(r.url).origin}/`,
              },
            };
          }
          // 其他 HTML 页（如未识别的提示页）直接报清晰错误，绝不当作直链返回
          throw new AdapterError("LANZOU_PROBE_FAILED", "蓝奏下载节点返回了未识别的验证或错误页面，请稍后重试。");
        }
        throw new AdapterError("LANZOU_PROBE_FAILED", "蓝奏云下载地址探测超时，请稍后重试。");
      } catch (e) {
        lastErr = e instanceof AdapterError ? e : new AdapterError("LANZOU_LINK_ERROR", `蓝奏云直链解析失败：${String((e as any)?.message || e).slice(0, 40)}`);
        if (lastErr.code === "SHARE_PWD_INVALID" || lastErr.code === "SHARE_NOT_FOUND") throw lastErr;
      }
    }
    throw lastErr || new AdapterError("LANZOU_LINK_ERROR", "蓝奏云未能解析出可用直链，请重新解析分享。");
  }

  async getShareDownloadLinks(ctx: AdapterContext, context: { shareKey: string; pwd?: string; raw: Record<string, unknown> }, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const page = context.raw?.page as SharePage | undefined;
    if (!page) throw new AdapterError("PARSE_NOT_FOUND", "蓝奏云分享会话已失效，请重新解析。");
    const pwd = context.pwd || "";
    const out: DownloadLinkInfo[] = [];
    for (const item of items) {
      if (item.isDir) continue;
      out.push(await this.resolveOneLink(ctx, page, item, pwd));
    }
    return out;
  }
}

const IL = {
  API_BASE: "https://apis.ilanzou.com",
  SHARE_API_BASE: "https://apix.ilanzou.com",
  WEB_SITE: "https://www.ilanzou.com",
  DEV_TYPE: "6",
  DEV_MODEL: "chrome",
  SHARE_DEV_MODEL: "Chrome",
  DEV_VERSION: "125",
  PAGE_SIZE: 60,
  AES_KEY: "lanZouY-disk-app",
};

function ilAesHex(plain: string): string {
  const c = createCipheriv("aes-128-ecb", Buffer.from(IL.AES_KEY, "utf8"), null);
  return Buffer.concat([c.update(plain, "utf8"), c.final()]).toString("hex");
}

function ilEncode(v: string): string {
  return encodeURIComponent(v).replace(/%3A/gi, ":");
}

function safeDecodeIl(v: string): string {
  try { return decodeURIComponent(v); } catch { return v; }
}

/** 从 secret 中解析蓝奏优享 appToken：优先 token 字段，其次 Cookie 中的 appToken（需 decodeURIComponent），绝不整串塞 Cookie */
function getIlToken(ctx: AdapterContext): string {
  const s = ctx.account?.secret || {};
  const direct = (s.token || s.accessToken || "").trim().replace(/^Bearer\s+/i, "");
  if (direct && !direct.includes("=")) return safeDecodeIl(direct.replace(/^"|"$/g, ""));
  const ck = (s.cookie || "").trim();
  if (ck && !ck.includes("=") && ck.length > 20) return safeDecodeIl(ck.replace(/^"|"$/g, ""));
  for (const part of ck.split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    const k = part.slice(0, i).trim();
    if (k === "appToken" || k === "appTken" || k === "app_token") {
      const v = safeDecodeIl(part.slice(i + 1).trim().replace(/^"|"$/g, ""));
      if (v) return v;
    }
  }
  return "";
}

/** 校验时记录每个 appToken 对应的 userId，供个人盘/分享直链计算 downloadId 使用 */
const ilUserIdByToken = new Map<string, string>();

function parseIlTime(v: unknown): number | undefined {
  if (!v) return undefined;
  if (typeof v === "number") return v > 1e12 ? v : v > 1e9 ? v * 1000 : undefined;
  const s = String(v).trim();
  if (/^\d{10,13}$/.test(s)) { const n = Number(s); return n < 1e12 ? n * 1000 : n; }
  const t = Date.parse(s.replace(/-/g, "/"));
  return Number.isFinite(t) ? t : undefined;
}

export class ILanzouAdapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "ilanzou",
    name: "蓝奏云优享",
    shortName: "蓝奏优享",
    color: "#60a5fa",
    gradient: ["#60a5fa", "#4f46e5"],
    domain: "ilanzou.com",
    loginUrl: "https://www.ilanzou.com/",
    cookieDomains: [".ilanzou.com"],
    cookieSuccessKeys: ["appToken", "app_token"],
    authMethods: ["none", "token", "cookie"],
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
    description: "蓝奏云优享版分享免登录解析、账号网页登录与个人盘直链下载",
    tips: [
      "免登录解析：直接粘贴 ilanzou.com/s/xxxx 格式的分享链接。",
      "网页登录：登录 www.ilanzou.com 后，工具自动读取 Cookie 中的 appToken（并监听官方 API 请求参数）。",
      "登录后可在「网盘文件」浏览个人盘目录、直接下载到本地。",
    ],
  };

  private cachedUuid?: string;

  private headers(json = false): Record<string, string> {
    const h: Record<string, string> = {
      "User-Agent": WEB_UA,
      Origin: IL.WEB_SITE,
      Referer: `${IL.WEB_SITE}/`,
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "zh-CN,zh;q=0.9",
      "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
      "sec-ch-ua-mobile": "?0",
      "sec-ch-ua-platform": '"Windows"',
      "sec-fetch-dest": "empty",
      "sec-fetch-mode": "cors",
      "sec-fetch-site": "same-site",
    };
    if (json) h["Content-Type"] = "application/json; charset=utf-8";
    return h;
  }

  private buildQuery(pairs: Array<[string, string]>): string {
    return pairs.map(([k, v]) => `${k}=${ilEncode(v)}`).join("&");
  }

  private async getUuid(ctx: AdapterContext): Promise<string> {
    if (this.cachedUuid) return this.cachedUuid;
    const ts = ilAesHex(String(Date.now()));
    const q = this.buildQuery([
      ["uuid", ""], ["devType", IL.DEV_TYPE], ["devCode", ""], ["devModel", IL.DEV_MODEL],
      ["devVersion", IL.DEV_VERSION], ["appVersion", ""], ["timestamp", ts], ["extra", "2"],
    ]);
    const r = await ctx.http.request<any>(`${IL.API_BASE}/unproved/getUuid?${q}`, {
      headers: this.headers(false), responseType: "json", timeoutMs: 15000,
    });
    const uuid = String(r.data?.uuid || "");
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(uuid)) {
      throw new AdapterError("ILANZOU_UUID", "蓝奏优享未返回有效设备标识，请稍后重试。");
    }
    this.cachedUuid = uuid;
    return uuid;
  }

  private async shareList(ctx: AdapterContext, shareId: string, folderId: string | undefined, uuid: string): Promise<RemoteFile[]> {
    const all: RemoteFile[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= 1000; page++) {
      const pairs: Array<[string, string]> = [
        ["uuid", uuid], ["devType", IL.DEV_TYPE], ["devCode", uuid], ["devModel", IL.SHARE_DEV_MODEL],
        ["devVersion", IL.DEV_VERSION], ["appVersion", ""], ["timestamp", ilAesHex(String(Date.now()))],
        ["extra", "2"], ["shareId", shareId],
      ];
      if (folderId) pairs.push(["folderId", folderId]);
      pairs.push(["offset", String(page)], ["limit", String(IL.PAGE_SIZE)]);
      const url = `${IL.SHARE_API_BASE}/unproved/share/list?${this.buildQuery(pairs)}`;
      let data: any = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const r = await ctx.http.request<any>(url, { headers: this.headers(false), responseType: "json", timeoutMs: 20000 });
        data = r.data;
        if (r.status === 409 && typeof data === "string") continue;
        break;
      }
      if (!data || typeof data !== "object" || Number(data.code) !== 200) {
        throw new AdapterError("ILANZOU_LIST_FAILED", `蓝奏优享分享列表获取失败：${data?.msg || "分享不存在或链接无效"}`);
      }
      const list: any[] = Array.isArray(data.list) ? data.list : [];
      if (!list.length) break;
      let added = 0;
      for (const it of list) {
        if (Number(it.fileType || 0) === 2) {
          const fid = String(it.folderId ?? "");
          if (!fid || fid === "0" || seen.has(`d:${fid}`)) continue;
          seen.add(`d:${fid}`);
          added++;
          all.push({
            id: `d:${fid}`,
            name: String(it.folderName || "未命名文件夹"),
            isDir: true,
            size: 0,
            provider: "ilanzou",
            meta: { folderId: fid },
          });
        } else {
          const fid = String(it.fileId ?? "");
          if (!fid || fid === "0" || seen.has(`f:${fid}`)) continue;
          seen.add(`f:${fid}`);
          added++;
          all.push({
            id: `f:${fid}`,
            name: String(it.fileName || "未命名文件"),
            isDir: false,
            size: Number(it.fileSize || 0) * 1024,
            provider: "ilanzou",
            meta: { fileId: fid },
          });
        }
      }
      const totalPage = Number(data.totalPage || 0);
      if (added === 0) break;
      if (totalPage > 0 && page >= totalPage) break;
      if (totalPage <= 0 && list.length < IL.PAGE_SIZE) break;
    }
    return all;
  }

  async validateAccount(ctx: AdapterContext) {
    const token = getIlToken(ctx);
    if (!token) {
      if (ctx.account?.authMethod === "none") return { ok: true, nickname: "蓝奏优享（免登录解析）" };
      return { ok: false, message: "未抓到蓝奏优享 appToken（Cookie 或 API 参数中应含 appToken），请确认网页已登录后重试。" };
    }
    try {
      const uuid = await this.getUuid(ctx);
      const q = this.buildQuery([
        ["uuid", uuid], ["devType", IL.DEV_TYPE], ["devCode", uuid], ["devModel", IL.DEV_MODEL],
        ["devVersion", IL.DEV_VERSION], ["appVersion", ""], ["timestamp", ilAesHex(String(Date.now()))],
        ["appToken", token], ["extra", "2"],
      ]);
      const r = await ctx.http.request<any>(`${IL.API_BASE}/proved/user/account/map?${q}`, {
        headers: this.headers(false), responseType: "json", timeoutMs: 15000,
      });
      const map = r.data?.map || r.data?.data?.map;
      if (Number(r.data?.code) === 200 && map && (map.userId || map.account || map.nickName)) {
        if (map.userId) ilUserIdByToken.set(token.slice(-24), String(map.userId));
        return {
          ok: true,
          nickname: map.nickName || map.nickname || (map.account ? String(map.account).replace(/^(\d{3})\d{4}(\d{4})$/, "$1****$2") : "蓝奏优享用户"),
          avatar: map.headImg || map.avatar || undefined,
        };
      }
      const code = r.data?.code ?? r.status;
      const msg = r.data?.msg || r.data?.message || "返回数据非账号资料";
      return { ok: false, message: `蓝奏优享校验未通过（code=${code} ${msg}），请在网页确认已登录后重试。` };
    } catch (e: any) {
      return { ok: false, message: `蓝奏优享账号校验请求失败：${String(e?.message || e).slice(0, 50)}` };
    }
  }

  async listAccountFiles(ctx: AdapterContext, pathOrFolderId: string): Promise<{ files: RemoteFile[]; folderId?: string }> {
    const token = getIlToken(ctx);
    if (!token) throw new AdapterError("ILANZOU_NO_TOKEN", "蓝奏优享缺少登录 appToken，请先在账号中心登录。");
    let folderId = String(pathOrFolderId || "/").trim();
    if (!folderId || folderId === "/" || folderId === "root" || folderId === "__root__") folderId = "0";
    folderId = folderId.replace(/^d:/, "");

    const uuid = await this.getUuid(ctx);
    const all: RemoteFile[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= 200; page++) {
      const q = this.buildQuery([
        ["uuid", uuid], ["devType", IL.DEV_TYPE], ["devCode", uuid], ["devModel", IL.DEV_MODEL],
        ["devVersion", IL.DEV_VERSION], ["appVersion", ""], ["timestamp", ilAesHex(String(Date.now()))],
        ["appToken", token], ["extra", "2"],
        ["folderId", folderId], ["offset", String(page)], ["limit", String(IL.PAGE_SIZE)], ["type", "0"],
      ]);
      const r = await ctx.http.request<any>(`${IL.API_BASE}/proved/record/file/list?${q}`, {
        headers: this.headers(false), responseType: "json", timeoutMs: 20000,
      });
      const list: any[] = Array.isArray(r.data?.list) ? r.data.list : Array.isArray(r.data?.data?.list) ? r.data.data.list : [];
      if (Number(r.data?.code) !== 200 && !list.length) {
        throw new AdapterError("ILANZOU_LIST_FAILED", `蓝奏优享目录获取失败：${r.data?.msg || "Token 可能已失效，请重新登录"}`);
      }
      if (!list.length) break;
      let added = 0;
      for (const it of list) {
        if (Number(it.fileType || 0) === 2 || it.folderId !== undefined) {
          const fid = String(it.folderId ?? "");
          if (!fid || fid === "0" || seen.has(`d:${fid}`)) continue;
          seen.add(`d:${fid}`); added++;
          all.push({
            id: `d:${fid}`,
            parentId: `d:${folderId}`,
            name: String(it.folderName || it.fileName || "未命名文件夹"),
            isDir: true,
            size: 0,
            provider: "ilanzou",
            modifiedAt: parseIlTime(it.updTime || it.addTime),
            meta: { folderId: fid, isFolder: true },
          });
        } else {
          const fid = String(it.fileId ?? "");
          if (!fid || fid === "0" || seen.has(`f:${fid}`)) continue;
          seen.add(`f:${fid}`); added++;
          all.push({
            id: `f:${fid}`,
            parentId: `d:${folderId}`,
            name: String(it.fileName || "未命名文件"),
            isDir: false,
            size: Number(it.fileSize || 0) * 1024,
            provider: "ilanzou",
            modifiedAt: parseIlTime(it.updTime || it.addTime),
            meta: { fileId: fid },
          });
        }
      }
      if (added === 0 || list.length < IL.PAGE_SIZE) break;
    }
    return { files: all, folderId };
  }

  async getAccountFileDownloadLinks(ctx: AdapterContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const token = getIlToken(ctx);
    if (!token) throw new AdapterError("ILANZOU_NO_TOKEN", "蓝奏优享缺少登录 appToken。");
    const uuid = await this.getUuid(ctx);
    let userId = ctx.account?.extra?.userId ? String(ctx.account.extra.userId) : (ilUserIdByToken.get(token.slice(-24)) || "");
    if (!userId) {
      // 尝试补查一次账号信息拿 userId
      try { await this.validateAccount(ctx); userId = ilUserIdByToken.get(token.slice(-24)) || ""; } catch { /* 忽略 */ }
    }
    const out: DownloadLinkInfo[] = [];
    for (const f of items) {
      if (f.isDir) continue;
      const fileId = String(f.meta?.fileId || f.id.replace(/^f:/, ""));
      const ts = String(Date.now());
      const q = this.buildQuery([
        ["uuid", uuid], ["devType", IL.DEV_TYPE], ["devCode", uuid], ["devModel", IL.DEV_MODEL],
        ["devVersion", IL.DEV_VERSION], ["appVersion", ""], ["timestamp", ilAesHex(ts)],
        ["appToken", token],
        ["enable", "1"],
        ["downloadId", ilAesHex(`${fileId}|${userId}`)],
        ["auth", ilAesHex(`${fileId}|${ts}`)],
      ]);
      const r = await ctx.http.request<string>(`${IL.API_BASE}/unproved/file/redirect?${q}`, {
        headers: { ...this.headers(false), Range: "bytes=0-0" },
        responseType: "text",
        timeoutMs: 25000,
      });
      let link = "";
      try {
        const u = new URL(r.url || "");
        if (u.host !== "apis.ilanzou.com" || !u.pathname.startsWith("/unproved/file/redirect")) link = u.toString();
      } catch { /* ignore */ }
      const loc = r.headers["location"];
      if (!link && loc) link = String(loc).startsWith("http") ? String(loc) : new URL(String(loc), IL.API_BASE).toString();
      if (!link) {
        let json: any = null;
        try { json = typeof r.data === "string" ? JSON.parse(r.data) : r.data; } catch { json = null; }
        const rawLink = String(json?.url || json?.data?.url || "");
        if (rawLink) link = rawLink.startsWith("http") ? rawLink : new URL(rawLink, IL.API_BASE).toString();
      }
      if (!link) throw new AdapterError("ILANZOU_LINK_FAILED", `文件「${f.name}」获取下载地址失败（可能超出当天下载次数限制）`);
      out.push({
        url: link,
        fileName: f.name,
        size: f.size || undefined,
        canRange: true,
        headers: { "User-Agent": WEB_UA, Referer: `${IL.WEB_SITE}/`, Origin: IL.WEB_SITE },
      });
    }
    return out;
  }

  async parseShare(ctx: AdapterContext, url: string, pwd?: string) {
    const m = url.match(/ilanzou\.(?:com|net|org|cn)\/s\/([A-Za-z0-9_-]+)/i) || url.match(/\/s\/([A-Za-z0-9_-]+)/);
    const shareId = m?.[1] || (/^[A-Za-z0-9_-]{4,64}$/.test(url.trim()) ? url.trim() : "");
    if (!shareId) throw new AdapterError("INVALID_URL", "无法识别蓝奏优享分享链接，应为 ilanzou.com/s/xxxx 格式。");
    const uuid = await this.getUuid(ctx);
    const files = await this.shareList(ctx, shareId, undefined, uuid);
    void pwd;
    return {
      context: {
        provider: "ilanzou",
        shareKey: shareId,
        raw: { shareId, uuid },
      },
      title: files.length === 1 && !files[0].isDir ? files[0].name : "蓝奏云优享版分享",
      files,
    };
  }

  async listShareChildren(ctx: AdapterContext, context: { shareKey: string; raw: Record<string, unknown> }, folderId?: string): Promise<RemoteFile[]> {
    const shareId = String(context.raw?.shareId || context.shareKey);
    const uuid = String(context.raw?.uuid || (await this.getUuid(ctx)));
    const fid = folderId && !["0", "__root__", "root"].includes(folderId) ? folderId.replace(/^d:/, "") : undefined;
    return this.shareList(ctx, shareId, fid, uuid);
  }

  private async shareDownload(ctx: AdapterContext, shareId: string, fileId: string, userId: string, uuid: string): Promise<string> {
    const ts = String(Date.now());
    const q = this.buildQuery([
      ["downloadId", ilAesHex(`${fileId}|${userId}`)],
      ["enable", "1"],
      ["devType", IL.DEV_TYPE],
      ["uuid", uuid],
      ["timestamp", ilAesHex(ts)],
      ["auth", ilAesHex(`${fileId}|${ts}`)],
      ["shareId", shareId],
    ]);
    const url = `${IL.SHARE_API_BASE}/unproved/file/redirect?${q}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await ctx.http.request<string>(url, {
        headers: { ...this.headers(false), Range: "bytes=0-0" },
        responseType: "text",
        timeoutMs: 25000,
      });
      const finalUrl = r.url || url;
      try {
        const u = new URL(finalUrl);
        if (u.host !== "apix.ilanzou.com" || !u.pathname.startsWith("/unproved/file/redirect")) {
          return finalUrl;
        }
      } catch { /* ignore */ }
      const loc = r.headers["location"];
      if (loc && /^https?:\/\//i.test(loc)) return loc;
      if (r.status === 409) continue;
      let json: any = null;
      try { json = typeof r.data === "string" ? JSON.parse(r.data) : r.data; } catch { json = null; }
      const link = String(json?.url || json?.data?.url || "");
      if (link) return link.startsWith("http") ? link : new URL(link, IL.SHARE_API_BASE).toString();
      throw new AdapterError("ILANZOU_LINK_FAILED", `蓝奏优享未返回下载地址：${json?.msg || "请检查文件分享权限"}`);
    }
    throw new AdapterError("ILANZOU_CHALLENGE", "蓝奏优享接口触发访问验证，请稍后重试。");
  }

  async getShareDownloadLinks(ctx: AdapterContext, context: { shareKey: string; raw: Record<string, unknown> }, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const shareId = String(context.raw?.shareId || context.shareKey);
    const uuid = String(context.raw?.uuid || (await this.getUuid(ctx)));
    const ilTok = getIlToken(ctx);
    const userId = String(ctx.account?.extra?.userId || ctx.account?.secret?.userId || (ilTok ? ilUserIdByToken.get(ilTok.slice(-24)) || "" : ""));
    const out: DownloadLinkInfo[] = [];
    for (const f of items) {
      if (f.isDir) continue;
      const fileId = String(f.meta?.fileId || f.id.replace(/^f:/, ""));
      const url = await this.shareDownload(ctx, shareId, fileId, userId, uuid);
      out.push({
        url,
        fileName: f.name,
        size: f.size || undefined,
        canRange: true,
        headers: {
          "User-Agent": WEB_UA,
          Referer: `${IL.WEB_SITE}/`,
          Origin: IL.WEB_SITE,
        },
      });
    }
    return out;
  }
}
