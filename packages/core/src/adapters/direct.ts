/**
 * 通用直链适配器（provider id = "direct"）
 *
 * 干什么：把「任何 http(s) 链接」当作一次 HEAD/GET 探测，取回文件名、大小、是否支持 Range，
 * 生成下载器可直接使用的 DownloadLinkInfo。它让以前只识别不支持的直链（比如媒体直链、静态站点、
 * 自建 CDN 链接）真正走通「识别 → 预览 → 下载」全链路，也让 monitor/CLI 能用统一的 provider 名。
 *
 * 安全边界：
 *  - 只接受 http / https，拒绝明文凭据（user:pass@）与非 HTTP scheme；
 *  - 默认拒绝回环 / 私有 / 链路本地 / 组播地址（含 localhost、127.0.0.1、10/8、192.168/16、169.254.169.254、::1 等），
 *    如确实需要访问 NAS 等内网地址，需在设置中显式开启 allowPrivateDirect；
 *  - 重定向手动逐跳处理，每一跳都重新做协议 / 凭据 / 私网校验；
 *  - 探测响应体最多读取 2KB 即取消，绝不把整个文件读进内存；
 *  - HEAD 返回 HTML 与 GET 返回 HTML 一样判定为网页而不是文件。
 */
import type { DownloadLinkInfo, ProviderMeta, RemoteFile, ShareContext } from "../types.js";
import { probeWithHttpContext, type HttpResponse } from "../http.js";
import { AdapterError, type AdapterContext, type NetdiskAdapter } from "./base.js";

const WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
/** 探测时只读这么多字节来判断是不是 HTML 页面 */
const PROBE_BYTES = 2048;
const MAX_REDIRECTS = 5;

const MIME_BY_EXT: Record<string, string> = {
  mp4: "video/mp4", mkv: "video/x-matroska", webm: "video/webm", m3u8: "application/vnd.apple.mpegurl",
  zip: "application/zip", rar: "application/vnd.rar", "7z": "application/x-7z-compressed",
  pdf: "application/pdf", apk: "application/vnd.android.package-archive", exe: "application/vnd.microsoft.portable-executable",
  mp3: "audio/mpeg", flac: "audio/flac", txt: "text/plain", json: "application/json", png: "image/png", jpg: "image/jpeg",
  jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", iso: "application/x-iso9660-image",
};

/** 链接打开的是网页而不是文件时的统一报错 */
function htmlError(): AdapterError {
  return new AdapterError(
    "DIRECT_IS_HTML",
    "该链接返回的是网页而不是文件：它可能是需要登录/提取码的分享页，请改用对应网盘解析；若确实是文件请直接使用文件真实地址。",
  );
}

/** 从 URL / Content-Disposition 推断文件名（无扩展名的动词路径如 /download 也保留，避免全都叫 download.bin） */
export function guessFileName(url: string, contentDisposition?: string): string {
  const fromHeader = (() => {
    if (!contentDisposition) return "";
    // 优先 RFC 5987 的 filename*=UTF-8''xxx
    const star = /filename\*\s*=\s*(?:UTF-8|utf-8)?''([^;]+)/i.exec(contentDisposition);
    if (star) {
      try {
        return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
      } catch {
        return star[1].trim().replace(/^"|"$/g, "");
      }
    }
    const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(contentDisposition);
    return plain ? plain[1].trim() : "";
  })();
  if (fromHeader) return sanitizeName(fromHeader);
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || "");
    if (last) return sanitizeName(last);
  } catch {
    /* 忽略 */
  }
  return "download.bin";
}

/** 去掉路径里的非法字符，避免落盘失败 */
export function sanitizeName(name: string): string {
  const cleaned = String(name || "")
    .replace(/[\\/:*?"<>|\r\n\t]/g, "_")
    .replace(/^\.+$/, "")
    .trim();
  return cleaned || "download.bin";
}

/** 判断主机名是否属于本机 / 内网 / 链路本地 / 组播等不应被任意直链访问的地址（IP 字面量与常见本地主机名） */
export function isPrivateHostname(hostname: string): boolean {
  const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "metadata" || h === "metadata.google.internal") return true;

  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((n) => n > 255)) return false; // 非法 IPv4 交给 fetch 报错
    const [a, b, c] = octets;
    if (a === 0 || a === 10 || a === 127) return true; // 本网络 / 私有 / 回环
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
    if (a === 169 && b === 254) return true; // 链路本地 / 云元数据 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
    if (a === 192 && b === 168) return true; // 192.168/16
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0/24, 192.0.2/24
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18/15
    if (a === 198 && b === 51 && c === 100) return true; // 198.51.100/24
    if (a === 203 && b === 0 && c === 113) return true; // 203.0.113/24
    if (a >= 224) return true; // 组播与保留地址
    return false;
  }

  if (h.includes(":")) {
    if (h === "::" || h === "::1") return true;
    const mapped = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(h);
    if (mapped) return isPrivateHostname(mapped[1]);
    if (/^f[cd][0-9a-f]{0,2}:/.test(h)) return true; // fc00::/7 唯一本地地址
    if (/^fe[89ab][0-9a-f]?:/.test(h)) return true; // fe80::/10 链路本地
    if (/^ff[0-9a-f]{2}:/.test(h)) return true; // 组播
    return false;
  }
  return false;
}

/** 校验并规范化直链；默认拒绝本机/内网地址（allowPrivate=true 时放行，供设置显式开启） */
export function normalizeDirectUrl(input: string, opts: { allowPrivate?: boolean } = {}): string {
  const raw = String(input || "").trim();
  if (!raw) throw new AdapterError("INVALID_URL", "直链不能为空。");
  // 显式写了 ftp:// / file:// 等其它协议的链接直接拒绝（裸域名才允许自动补 https://）
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw);
  if (scheme && !/^https?$/i.test(scheme[1])) {
    throw new AdapterError("INVALID_URL", "只支持 http / https 直链。");
  }
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new AdapterError("INVALID_URL", "链接格式不正确，请粘贴完整的 http(s) 地址。");
  }
  if (!/^https?:$/.test(u.protocol)) {
    throw new AdapterError("INVALID_URL", "只支持 http / https 直链。");
  }
  if (u.username || u.password) {
    throw new AdapterError("INVALID_URL", "链接里不允许携带账号密码，请只用公开链接。");
  }
  if (!opts.allowPrivate && isPrivateHostname(u.hostname)) {
    throw new AdapterError(
      "DIRECT_BLOCKED_HOST",
      "出于安全考虑，默认不允许直链访问本机、内网或链路本地地址；如确实需要下载 NAS 等内网地址，请在「扩展与设置」中开启「允许直链访问内网地址」。",
    );
  }
  return u.toString();
}

/** 根据响应体前几个字节判断是否其实是 HTML 页面（防止服务端漏写 Content-Type） */
function looksLikeHtmlBody(data: unknown): boolean {
  let bytes: Uint8Array | null = null;
  if (data instanceof Uint8Array) bytes = data;
  else if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
  if (!bytes || bytes.length === 0) return false;
  const head = Buffer.from(bytes.subarray(0, 512)).toString("utf8").trimStart().toLowerCase();
  return head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<head") || head.startsWith("<body");
}

export class DirectAdapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "direct",
    name: "直链下载",
    shortName: "直链",
    color: "#0ea5e9",
    gradient: ["#38bdf8", "#0369a1"],
    domain: "http",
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
    description: "任意 HTTP/HTTPS 直链（GitHub、对象存储、自建 CDN、Web 静态文件等）直接探测并下载，支持断点续传",
    tips: [
      "把任意文件直链粘进解析框即可：会自动识别文件名、文件大小、是否支持断点续传。",
      "若链接返回的是网页而不是文件（需要登录 / 提取码），请改用对应网盘的解析。",
      "默认不允许访问本机/内网地址；需要下载 NAS 等内网直链时请在「扩展与设置」开启「允许直链访问内网地址」。",
    ],
  };

  /** 手动逐跳跟随重定向，每一跳都重新校验协议、凭据与私网限制 */
  private async guardedRequest(
    ctx: AdapterContext,
    url: string,
    opts: { method: string; headers: Record<string, string>; timeoutMs: number; responseType?: "auto" | "arraybuffer"; maxBytes?: number },
  ): Promise<{ res: HttpResponse<any>; finalUrl: string }> {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await ctx.http.request<any>(current, { ...opts, redirect: "manual" });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = String(res.headers.location || res.headers.Location || "").trim();
        if (!loc) return { res, finalUrl: current };
        let next: string;
        try {
          next = new URL(loc, current).toString();
        } catch {
          throw new AdapterError("DIRECT_BAD_REDIRECT", "直链返回了无法解析的重定向地址。");
        }
        current = normalizeDirectUrl(next, { allowPrivate: ctx.allowPrivateNetwork === true });
        continue;
      }
      return { res, finalUrl: current };
    }
    throw new AdapterError("DIRECT_TOO_MANY_REDIRECTS", "直链重定向次数过多，已中止。");
  }

  /** 探测一个直链：返回 fileName / size / canRange / contentType */
  async probe(
    ctx: AdapterContext,
    url: string,
    headers?: Record<string, string>,
  ): Promise<{ url: string; fileName: string; size: number; canRange: boolean; contentType: string; finalUrl: string }> {
    const allowPrivate = ctx.allowPrivateNetwork === true;
    const target = normalizeDirectUrl(url, { allowPrivate });
    const reqHeaders: Record<string, string> = { "User-Agent": WEB_UA, ...(headers || {}) };

    // 测试注入 fetch 时只取响应头（不下载内容），让解析在离线环境也能完整走通
    const probed = await probeWithHttpContext(target, reqHeaders);
    if (probed) {
      const r = probed.headers["content-range"] || "";
      const rm = /\/(\d+)\s*$/.exec(r);
      const size = probed.status === 206 && rm ? Number(rm[1]) || 0 : Number(probed.headers["content-length"] || 0) || 0;
      if (probed.status === 401 || probed.status === 403) {
        throw new AdapterError("DIRECT_FORBIDDEN", "直链返回 401/403：链接可能已过期、需要登录或做了防盗链限制。");
      }
      if (probed.status === 404) {
        throw new AdapterError("DIRECT_NOT_FOUND", "直链返回 404：文件不存在或链接已失效。");
      }
      if (probed.status >= 400) throw new AdapterError("DIRECT_HTTP_ERROR", `直链请求失败（HTTP ${probed.status}）。`);
      const contentType = String(probed.headers["content-type"] || "");
      if (/text\/html/i.test(contentType)) throw htmlError();
      return {
        url: target,
        fileName: guessFileName(probed.url || target, probed.headers["content-disposition"]),
        size,
        canRange: probed.status === 206 || /bytes/i.test(String(probed.headers["accept-ranges"] || "")),
        contentType,
        finalUrl: probed.url || target,
      };
    }

    let size = 0;
    let canRange = false;
    let contentType = "";
    let fileName = "";
    let finalUrl = target;

    // 1) HEAD 探测：只有确认不是 HTML 页面且拿到大小/文件名时才提前返回
    try {
      const { res: head, finalUrl: headUrl } = await this.guardedRequest(ctx, target, {
        method: "HEAD",
        headers: reqHeaders,
        timeoutMs: 20000,
        responseType: "auto",
      });
      finalUrl = head.url || headUrl;
      const ct = String(head.headers["content-type"] || "");
      const cd = String(head.headers["content-disposition"] || "");
      const len = Number(head.headers["content-length"] || 0) || 0;
      if (head.status >= 200 && head.status < 400) {
        if (/text\/html/i.test(ct)) throw htmlError();
        if (len > 0 || cd) {
          return {
            url: target,
            fileName: guessFileName(finalUrl, cd),
            size: len,
            canRange: /bytes/i.test(String(head.headers["accept-ranges"] || "")),
            contentType: ct,
            finalUrl,
          };
        }
      }
    } catch (e) {
      if (e instanceof AdapterError && (e.code === "DIRECT_IS_HTML" || e.code === "DIRECT_BLOCKED_HOST" || e.code === "DIRECT_TOO_MANY_REDIRECTS" || e.code === "DIRECT_BAD_REDIRECT" || e.code === "INVALID_URL")) {
        throw e;
      }
      // HEAD 被服务端拒绝是常见情况，回退 GET Range 探测
    }

    // 2) GET Range 探测：最多读取 PROBE_BYTES 字节，读取到上限立即取消响应体
    let getRes: HttpResponse<any>;
    try {
      const { res, finalUrl: getUrl } = await this.guardedRequest(ctx, target, {
        method: "GET",
        headers: { ...reqHeaders, Range: `bytes=0-${PROBE_BYTES - 1}` },
        timeoutMs: 25000,
        responseType: "arraybuffer",
        maxBytes: PROBE_BYTES,
      });
      getRes = res;
      finalUrl = res.url || getUrl;
    } catch (e) {
      if (e instanceof AdapterError) throw e;
      throw new AdapterError("DIRECT_NETWORK_ERROR", "直链探测失败，请检查网络连接或链接是否可访问。");
    }
    const status = getRes.status;
    if (status === 401 || status === 403) {
      throw new AdapterError("DIRECT_FORBIDDEN", "直链返回 401/403：链接可能已过期、需要登录或做了防盗链限制。");
    }
    if (status === 404) {
      throw new AdapterError("DIRECT_NOT_FOUND", "直链返回 404：文件不存在或链接已失效。");
    }
    if (status >= 400) {
      throw new AdapterError("DIRECT_HTTP_ERROR", `直链请求失败（HTTP ${status}）。`);
    }
    contentType = String(getRes.headers["content-type"] || "");
    const range = String(getRes.headers["content-range"] || "");
    const rm = /\/(\d+)\s*$/.exec(range);
    if (status === 206 && rm) {
      size = Number(rm[1]) || 0;
      canRange = true;
    } else {
      size = Number(getRes.headers["content-length"] || 0) || 0;
      canRange = /bytes/i.test(String(getRes.headers["accept-ranges"] || ""));
    }
    fileName = guessFileName(finalUrl, getRes.headers["content-disposition"]);
    if (/text\/html/i.test(contentType) || looksLikeHtmlBody(getRes.data)) throw htmlError();
    return { url: target, fileName, size, canRange, contentType, finalUrl };
  }

  async validateAccount() {
    return { ok: true, message: "直链下载无需账号。" };
  }

  async parseShare(ctx: AdapterContext, url: string, _pwd?: string) {
    const info = await this.probe(ctx, url);
    const ext = (info.fileName.split(".").pop() || "").toLowerCase();
    const file: RemoteFile = {
      id: info.url,
      name: info.fileName,
      isDir: false,
      size: info.size,
      mimeType: info.contentType || MIME_BY_EXT[ext],
      provider: "direct",
      meta: { url: info.url, finalUrl: info.finalUrl, canRange: info.canRange },
    };
    return {
      context: {
        provider: "direct" as const,
        shareKey: info.url,
        raw: { url: info.url, finalUrl: info.finalUrl, headers: {} },
      },
      title: info.fileName,
      files: [file],
    };
  }

  async listShareChildren(): Promise<RemoteFile[]> {
    return [];
  }

  async getShareDownloadLinks(_ctx: AdapterContext, context: ShareContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const headers = (context.raw.headers as Record<string, string>) || {};
    const out: DownloadLinkInfo[] = [];
    for (const item of items) {
      if (item.isDir) continue;
      const url = String((item.meta && item.meta.url) || item.id || "");
      out.push({
        url,
        fileName: item.name,
        size: item.size || undefined,
        canRange: item.meta?.canRange !== false,
        kind: "http",
        headers: Object.keys(headers).length ? headers : { "User-Agent": WEB_UA },
      });
    }
    return out;
  }
}
