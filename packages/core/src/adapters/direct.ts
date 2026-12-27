/**
 * 通用直链适配器（provider id = "direct"）
 *
 * 干什么：把「任何 http(s) 链接」当作一次 HEAD/GET 探测，取回文件名、大小、是否支持 Range，
 * 生成下载器可直接使用的 DownloadLinkInfo。它让以前只识别不支持的直链（比如媒体直链、静态站点、
 * 自建 CDN 链接）真正走通「识别 → 预览 → 下载」全链路，也让 monitor/CLI 能用统一的 provider 名。
 *
 * 安全边界：
 *  - 只接受 http / https；
 *  - 拒绝明文凭据（user:pass@）与常见云厂商临时签名的裸露取法以外的特殊 scheme；
 *  - 不会跟随到 file:// / data: 等非 HTTP 目标（由 HttpClient 的 URL 解析兜底）。
 */
import type { DownloadLinkInfo, ProviderMeta, RemoteFile, ShareContext } from "../types.js";
import { probeWithHttpContext } from "../http.js";
import { AdapterError, type AdapterContext, type NetdiskAdapter } from "./base.js";

/** 链接打开的是网页而不是文件时的统一报错 */
function htmlError(): AdapterError {
  return new AdapterError(
    "DIRECT_IS_HTML",
    "该链接返回的是网页而不是文件：它可能是需要登录/提取码的分享页，请改用对应网盘解析；若确实是文件请直接使用文件真实地址。",
  );
}

const WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
/** 探测时只读这么多字节来判断是不是 HTML 页面 */
const PROBE_BYTES = 2048;

const MIME_BY_EXT: Record<string, string> = {
  mp4: "video/mp4", mkv: "video/x-matroska", webm: "video/webm", m3u8: "application/vnd.apple.mpegurl",
  zip: "application/zip", rar: "application/vnd.rar", "7z": "application/x-7z-compressed",
  pdf: "application/pdf", apk: "application/vnd.android.package-archive", exe: "application/vnd.microsoft.portable-executable",
  mp3: "audio/mpeg", flac: "audio/flac", txt: "text/plain", json: "application/json", png: "image/png", jpg: "image/jpeg",
  jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", iso: "application/x-iso9660-image",
};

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

/** 校验并规范化直链 */
export function normalizeDirectUrl(input: string): string {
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
  return u.toString();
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
      "支持 GitHub raw、Release 附件、常见对象存储预签名链接等。",
    ],
  };

  /** 探测一个直链：返回 fileName / size / canRange / contentType */
  async probe(
    ctx: AdapterContext,
    url: string,
    headers?: Record<string, string>,
  ): Promise<{ url: string; fileName: string; size: number; canRange: boolean; contentType: string; finalUrl: string }> {
    const target = normalizeDirectUrl(url);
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

    try {
      const head = await ctx.http.request<any>(target, {
        method: "HEAD",
        headers: reqHeaders,
        timeoutMs: 20000,
        responseType: "auto",
      });
      finalUrl = head.url || target;
      size = Number(head.headers["content-length"] || 0) || 0;
      canRange = /bytes/i.test(String(head.headers["accept-ranges"] || ""));
      contentType = String(head.headers["content-type"] || "");
      fileName = guessFileName(finalUrl, head.headers["content-disposition"]);
      if (size > 0 && head.status >= 200 && head.status < 400) {
        return { url: target, fileName, size, canRange, contentType, finalUrl };
      }
    } catch {
      // HEAD 被服务端拒绝是常见情况，回退 GET Range 探测
    }

    const res = await ctx.http.request<any>(target, {
      method: "GET",
      headers: { ...reqHeaders, Range: `bytes=0-${PROBE_BYTES - 1}` },
      timeoutMs: 25000,
      responseType: "arraybuffer",
    });
    finalUrl = res.url || target;
    const status = res.status;
    if (status === 401 || status === 403) {
      throw new AdapterError("DIRECT_FORBIDDEN", "直链返回 401/403：链接可能已过期、需要登录或做了防盗链限制。");
    }
    if (status === 404) {
      throw new AdapterError("DIRECT_NOT_FOUND", "直链返回 404：文件不存在或链接已失效。");
    }
    if (status >= 400) {
      throw new AdapterError("DIRECT_HTTP_ERROR", `直链请求失败（HTTP ${status}）。`);
    }
    contentType = String(res.headers["content-type"] || "");
    const range = String(res.headers["content-range"] || "");
    const rm = /\/(\d+)\s*$/.exec(range);
    if (status === 206 && rm) {
      size = Number(rm[1]) || 0;
      canRange = true;
    } else {
      size = Number(res.headers["content-length"] || 0) || 0;
      canRange = /bytes/i.test(String(res.headers["accept-ranges"] || ""));
    }
    fileName = guessFileName(finalUrl, res.headers["content-disposition"]);
    if (/text\/html/i.test(contentType)) throw htmlError();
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
