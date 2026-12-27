/**
 * Google Drive 公开分享适配器（provider id = "gdrive"）
 *
 * 协议依据（公开分享页面与公开下载端点，未使用任何真实账号、Cookie 或 Token）：
 *  - 文件夹页面：GET https://drive.google.com/drive/folders/<folderId>
 *    页面内嵌 `window['_DRIVE_ivd'] = '...'`，转义解码后是一个 JSON 数组，每条记录形如
 *    [fileId, [parentIds], name, mimeType, ...]；mimeType 为 application/vnd.google-apps.folder 时是文件夹。
 *  - 单文件元数据：HEAD https://drive.usercontent.google.com/download?id=<fileId>&export=download&confirm=t
 *    返回 Content-Disposition / Content-Length；HEAD 不可用时回退到 /file/d/<fileId>/view 页面标题。
 *  - 文件下载：GET https://drive.usercontent.google.com/download?id=<fileId>&export=download&confirm=t
 *  - Google 原生文档：https://docs.google.com/<document|spreadsheets|presentation>/d/<fileId>/export?format=...
 *
 * 设计边界：
 *  - 只支持「知道链接的任何人」可查看的公开分享，不处理登录态与私有分享；
 *  - 不依赖 Google API Key，因此文件夹列表来自页面内嵌数据（Google 改版时可能失效，届时会给出明确提示）；
 *  - 下载由现有下载引擎完成，适配器只负责产出直链与防盗链请求头。
 */
import type { DownloadLinkInfo, ProviderMeta, RemoteFile, ShareContext } from "../types.js";
import { AdapterError, type AdapterContext, type NetdiskAdapter } from "./base.js";

const DRIVE_WEB = "https://drive.google.com";
const DRIVE_DOWNLOAD = "https://drive.usercontent.google.com";
const DOCS_WEB = "https://docs.google.com";
const WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const GOOGLE_APPS_PREFIX = "application/vnd.google-apps.";

type DriveRefKind = "file" | "folder" | "doc";
type GoogleDocType = "document" | "spreadsheets" | "presentation";

interface DriveRef {
  kind: DriveRefKind;
  id: string;
  docType?: GoogleDocType;
  /** open?id= / uc?id= 这类无法从路径区分文件还是文件夹的链接 */
  ambiguous?: boolean;
}

type ViewPageKind = "file" | "folder" | "unknown";

interface FileProbe {
  name: string;
  size: number;
  mimeType?: string;
  /** HEAD 下载端点返回非 HTML 的 Content-Disposition / Content-Length，是「确实是文件」的强证据 */
  strong?: boolean;
  /** HEAD 不可用而回退查看页面时，对页面类型的判断 */
  viewKind?: ViewPageKind;
  /** 标题是否真的来自查看页面（而不是占位文件名） */
  viaViewPage?: boolean;
}

const DOC_TYPES: Record<GoogleDocType, { path: string; format: string; mime: string; label: string }> = {
  document: { path: "document", format: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "Google 文档" },
  spreadsheets: { path: "spreadsheets", format: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", label: "Google 表格" },
  presentation: { path: "presentation", format: "pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", label: "Google 幻灯片" },
};

/** 把 Google 原生文档的 mimeType 映射为可导出的类型 */
function docTypeFromMime(mime: string): GoogleDocType | undefined {
  if (mime === "application/vnd.google-apps.document") return "document";
  if (mime === "application/vnd.google-apps.spreadsheet") return "spreadsheets";
  if (mime === "application/vnd.google-apps.presentation") return "presentation";
  return undefined;
}

/** 从分享链接解析文件 / 文件夹 / 文档引用（只做纯字符串解析，方便单测） */
export function parseGoogleDriveUrl(input: string): DriveRef {
  const raw = String(input || "").trim();
  if (!raw) throw new AdapterError("INVALID_URL", "Google Drive 分享链接不能为空。");
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new AdapterError("INVALID_URL", "Google Drive 分享链接格式不正确。");
  }
  const host = u.hostname.toLowerCase();
  const path = u.pathname;

  if (host === "docs.google.com" || host.endsWith(".docs.google.com")) {
    const m = /^\/(document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]{10,})/.exec(path);
    if (m) return { kind: "doc", id: m[2], docType: m[1] as GoogleDocType };
  }

  if (host === "drive.google.com" || host.endsWith(".drive.google.com")) {
    const fm = /\/file\/d\/([A-Za-z0-9_-]{10,})/.exec(path);
    if (fm) return { kind: "file", id: fm[1] };
    const dm = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(path);
    if (dm) return { kind: "folder", id: dm[1] };
    const qid = (u.searchParams.get("id") || "").trim();
    if (/^[A-Za-z0-9_-]{10,}$/.test(qid)) return { kind: "file", id: qid, ambiguous: true };
  }

  throw new AdapterError(
    "INVALID_URL",
    "无法从链接中识别 Google Drive 文件或文件夹 ID，链接应形如 https://drive.google.com/file/d/xxxx 或 https://drive.google.com/drive/folders/xxxx。",
  );
}

/** 解码 JS 字符串字面量里的转义序列（\\xHH / \\uHHHH / \\n / \\" 等） */
export function unescapeJsString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (next === "x") {
      const hex = raw.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        out += String.fromCharCode(parseInt(hex, 16));
        i += 2;
      } else {
        out += "x";
      }
      continue;
    }
    if (next === "u") {
      const hex = raw.slice(i + 1, i + 5);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        out += String.fromCharCode(parseInt(hex, 16));
        i += 4;
      } else {
        out += "u";
      }
      continue;
    }
    switch (next) {
      case "n": out += "\n"; break;
      case "r": out += "\r"; break;
      case "t": out += "\t"; break;
      case "b": out += "\b"; break;
      case "f": out += "\f"; break;
      case "v": out += "\v"; break;
      case "0": out += "\0"; break;
      default: out += next; break;
    }
  }
  return out;
}

/** 提取页面里 `_DRIVE_ivd = '...'` 的原始字符串内容（处理转义引号，避免正则提前截断） */
export function extractDriveIvdRaw(html: string): string | null {
  const keyIdx = String(html || "").indexOf("_DRIVE_ivd");
  if (keyIdx < 0) return null;
  const eqIdx = html.indexOf("=", keyIdx);
  if (eqIdx < 0) return null;
  let i = eqIdx + 1;
  while (i < html.length && /\s/.test(html[i])) i++;
  const quote = html[i];
  if (quote !== "'" && quote !== '"') return null;
  i++;
  let raw = "";
  for (; i < html.length; i++) {
    const ch = html[i];
    if (ch === "\\") {
      raw += ch + (html[i + 1] ?? "");
      i++;
      continue;
    }
    if (ch === quote) return raw;
    raw += ch;
  }
  return null;
}

/**
 * 解析文件夹页面内嵌的 `_DRIVE_ivd` 数据。
 * 区分「合法空数组」（ok=true, entries=[]）与「页面缺少/无法解析该变量」（ok=false）：
 * 后者通常意味着 Google 改版、反爬页、配额页或需要登录，调用方必须报错而不是静默返回空目录。
 */
export function parseDriveFolderEntries(html: string): { ok: boolean; entries: any[] } {
  const raw = extractDriveIvdRaw(html);
  if (raw === null) return { ok: false, entries: [] };
  const decoded = unescapeJsString(raw);
  try {
    const parsed = JSON.parse(decoded);
    return Array.isArray(parsed) ? { ok: true, entries: parsed } : { ok: false, entries: [] };
  } catch {
    // 某些页面会二次转义（\\xHH 残留在 JSON 字符串里），再解一次
    try {
      const parsed = JSON.parse(decoded.replace(/\\x([0-9a-fA-F]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16))));
      return Array.isArray(parsed) ? { ok: true, entries: parsed } : { ok: false, entries: [] };
    } catch {
      return { ok: false, entries: [] };
    }
  }
}

/** 解析文件夹页面内嵌的 `_DRIVE_ivd` 数据，返回原始条目数组（解析失败返回 []；需要区分空目录与解析失败请用 parseDriveFolderEntries） */
export function extractDriveFolderEntries(html: string): any[] {
  return parseDriveFolderEntries(html).entries;
}

function decodeHtmlEntities(text: string): string {
  return String(text || "")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCharCode(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

/** 从页面标题 / og:title 里取出分享名称，并去掉 Google Drive 的后缀 */
export function extractDriveTitle(html: string, fallback: string): string {
  const og =
    /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i.exec(html) ||
    /<meta[^>]+content=["']([^"']*)["'][^>]*property=["']og:title["']/i.exec(html);
  const rawTitle = og?.[1] || /<title>([^<]*)<\/title>/i.exec(html)?.[1] || "";
  const title = decodeHtmlEntities(rawTitle)
    .replace(/\s*[-–—]\s*Google\s*(?:Drive|云端硬盘|雲端硬碟|ドライブ).*$/i, "")
    .trim();
  return title || fallback;
}

/** 从 Content-Disposition 里取文件名（支持 RFC 5987 的 filename*=UTF-8''xxx） */
function fileNameFromDisposition(disposition?: string): string {
  const text = String(disposition || "");
  if (!text) return "";
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)?''([^;]+)/i.exec(text);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
    } catch {
      return star[1].trim().replace(/^"|"$/g, "");
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(text);
  return plain ? plain[1].trim() : "";
}

function safeName(name: string, fallback: string): string {
  const cleaned = String(name || "").replace(/[\\/:*?"<>|\r\n\t]/g, "_").trim();
  return cleaned || fallback;
}

function mapDriveEntry(entry: any, parentId: string, provider: string): RemoteFile | null {
  if (!Array.isArray(entry)) return null;
  const id = typeof entry[0] === "string" ? entry[0] : "";
  if (!/^[A-Za-z0-9_-]{5,}$/.test(id)) return null;
  const name = typeof entry[2] === "string" && entry[2].trim() ? entry[2] : id;
  const mime = typeof entry[3] === "string" ? entry[3] : "";
  const isDir = mime === FOLDER_MIME;
  const docType = !isDir ? docTypeFromMime(mime) : undefined;
  const meta: Record<string, unknown> = {
    kind: isDir ? "folder" : docType ? "doc" : "file",
    fileId: id,
    mimeType: mime || undefined,
  };
  if (docType) meta.docType = docType;
  return {
    id,
    parentId,
    name,
    isDir,
    size: 0,
    ...(mime ? { mimeType: mime } : {}),
    provider,
    meta,
  };
}

/**
 * 根据 /file/d/<id>/view 页面判断它更像文件页还是文件夹页。
 * 仅用于 open?id= 的空列表边界：文件夹下载端点会返回整包 zip，不能只看下载端点。
 */
function viewKindFromPage(finalUrl: string, html: string): ViewPageKind {
  if (/\/drive\/folders\//i.test(String(finalUrl || ""))) return "folder";
  if (/application\/vnd\.google-apps\.folder/i.test(html)) return "folder";
  if (parseDriveFolderEntries(html).ok) return "folder";
  if (/<title[^>]*>[^<]*<\/title>/i.test(html) || /property=["']og:title["']/i.test(html)) return "file";
  return "unknown";
}

export class GoogleDriveAdapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "gdrive",
    name: "Google Drive",
    shortName: "Google Drive",
    color: "#1a73e8",
    gradient: ["#4285f4", "#0b57d0"],
    domain: "drive.google.com",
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
    description: "Google Drive 公开分享解析（单文件、文件夹、Google 文档/表格/幻灯片）与直链下载，无需登录账号",
    tips: [
      "只支持「知道链接的任何人」可查看的公开分享：在 Google Drive 里右键文件/文件夹 → 共享 → 通用访问权限选「知道链接的任何人」。",
      "把分享链接直接粘贴到「极速解析」：drive.google.com/file/d/...、drive.google.com/drive/folders/...、docs.google.com/... 都会被识别。",
      "解析文件夹会自动展开子目录；Google 文档/表格/幻灯片会自动导出为 docx/xlsx/pptx 下载。",
    ],
    riskNote: "仅支持公开分享，私有或仅限组织内访问的链接会提示需要登录；大文件可能触发 Google 的病毒扫描确认页，且受 Google 配额与所在地区网络限制。",
  };

  private webHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      "User-Agent": WEB_UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      Referer: `${DRIVE_WEB}/`,
      ...(extra || {}),
    };
  }

  async validateAccount() {
    return { ok: true, message: "Google Drive 公开分享解析无需登录账号，可直接粘贴分享链接。" };
  }

  private async fetchFolder(ctx: AdapterContext, folderId: string): Promise<{ title: string; files: RemoteFile[] }> {
    const url = `${DRIVE_WEB}/drive/folders/${encodeURIComponent(folderId)}?usp=sharing`;
    let res: Awaited<ReturnType<typeof ctx.http.request<any>>>;
    try {
      res = await ctx.http.request<any>(url, { method: "GET", headers: this.webHeaders(), timeoutMs: 25000, responseType: "text" });
    } catch {
      throw new AdapterError("GDRIVE_NETWORK_ERROR", "请求 Google Drive 文件夹页面失败，请检查网络连接后重试。");
    }
    if (res.status === 404) throw new AdapterError("SHARE_NOT_FOUND", "Google Drive 分享不存在或已被删除。");
    if (res.status === 401 || res.status === 403) {
      throw new AdapterError("SHARE_FORBIDDEN", "该 Google Drive 分享不是公开链接（需要登录 Google 账号或没有访问权限）。");
    }
    if (res.status >= 400) throw new AdapterError("GDRIVE_HTTP_ERROR", `Google Drive 文件夹页面请求失败（HTTP ${res.status}）。`);
    const html = typeof res.data === "string" ? res.data : "";
    if (!html) throw new AdapterError("GDRIVE_BAD_RESPONSE", "Google Drive 返回了空页面，可能被网络拦截或需要登录。");
    if (/accounts\.google\.com\/(?:ServiceLogin|signin)|Sign in\s*-\s*Google Accounts/i.test(html)) {
      throw new AdapterError("SHARE_FORBIDDEN", "该 Google Drive 分享未公开（需要登录 Google 账号）或链接已失效。");
    }
    const parsed = parseDriveFolderEntries(html);
    if (!parsed.ok) {
      throw new AdapterError(
        "GDRIVE_PARSE_FAILED",
        "Google Drive 文件夹页面结构无法识别（可能被反爬/需要登录，或 Google 页面改版导致内嵌数据缺失），已中止解析而不是返回空目录。",
      );
    }
    const entries = parsed.entries;
    const files = entries
      .map((entry) => mapDriveEntry(entry, folderId, this.meta.id))
      .filter((f): f is RemoteFile => Boolean(f));
    if (entries.length > 0 && files.length === 0) {
      throw new AdapterError(
        "GDRIVE_PARSE_FAILED",
        "Google Drive 文件夹返回的条目格式与预期不符（Google 页面可能已改版），已中止解析而不是返回空目录。",
      );
    }
    const title = extractDriveTitle(html, `Google Drive 文件夹 ${folderId}`);
    return { title, files };
  }

  private async fetchDocTitle(ctx: AdapterContext, id: string, docType: GoogleDocType): Promise<string> {
    const info = DOC_TYPES[docType];
    const url = `${DOCS_WEB}/${info.path}/d/${encodeURIComponent(id)}/edit`;
    let res: Awaited<ReturnType<typeof ctx.http.request<any>>>;
    try {
      res = await ctx.http.request<any>(url, { method: "GET", headers: this.webHeaders(), timeoutMs: 25000, responseType: "text" });
    } catch {
      throw new AdapterError("GDRIVE_NETWORK_ERROR", "请求 Google 文档页面失败，请检查网络连接后重试。");
    }
    if (res.status === 404) throw new AdapterError("SHARE_NOT_FOUND", "Google 文档分享不存在或已被删除。");
    if (res.status === 401 || res.status === 403) {
      throw new AdapterError("SHARE_FORBIDDEN", "该 Google 文档分享不是公开链接（需要登录 Google 账号）。");
    }
    if (res.status >= 400) throw new AdapterError("GDRIVE_HTTP_ERROR", `Google 文档页面请求失败（HTTP ${res.status}）。`);
    const html = typeof res.data === "string" ? res.data : "";
    if (/accounts\.google\.com\/(?:ServiceLogin|signin)|Sign in\s*-\s*Google Accounts/i.test(html)) {
      throw new AdapterError("SHARE_FORBIDDEN", "该 Google 文档分享未公开（需要登录 Google 账号）或链接已失效。");
    }
    return extractDriveTitle(html, `${info.label} ${id}`);
  }

  /** 请求 /file/d/<id>/view 页面；对 HTTP 状态与登录页做统一的错误映射 */
  private async fetchFileView(ctx: AdapterContext, id: string): Promise<{ finalUrl: string; html: string }> {
    const view = `${DRIVE_WEB}/file/d/${encodeURIComponent(id)}/view`;
    let res: Awaited<ReturnType<typeof ctx.http.request<any>>>;
    try {
      res = await ctx.http.request<any>(view, { method: "GET", headers: this.webHeaders(), timeoutMs: 25000, responseType: "text" });
    } catch {
      throw new AdapterError("GDRIVE_NETWORK_ERROR", "请求 Google Drive 文件页面失败，请检查网络连接后重试。");
    }
    if (res.status === 404) throw new AdapterError("SHARE_NOT_FOUND", "Google Drive 文件不存在或已被删除。");
    if (res.status === 401 || res.status === 403) {
      throw new AdapterError("SHARE_FORBIDDEN", "该 Google Drive 文件不是公开分享（需要登录或没有访问权限）。");
    }
    if (res.status >= 400) throw new AdapterError("GDRIVE_HTTP_ERROR", `Google Drive 文件页面请求失败（HTTP ${res.status}）。`);
    const html = typeof res.data === "string" ? res.data : "";
    if (/accounts\.google\.com\/(?:ServiceLogin|signin)|Sign in\s*-\s*Google Accounts/i.test(html)) {
      throw new AdapterError("SHARE_FORBIDDEN", "该 Google Drive 文件未公开（需要登录 Google 账号）或链接已失效。");
    }
    return { finalUrl: String(res.url || view), html };
  }

  /** 容错版查看页面类型判断：任何异常都返回 unknown，供 open?id= 边界使用 */
  private async inspectViewKind(ctx: AdapterContext, id: string): Promise<ViewPageKind> {
    try {
      const view = await this.fetchFileView(ctx, id);
      return viewKindFromPage(view.finalUrl, view.html);
    } catch {
      return "unknown";
    }
  }

  private async probeFile(ctx: AdapterContext, id: string): Promise<FileProbe> {
    // 1) 先用下载端点 HEAD 拿真实文件名与大小（大多数公开文件可用）
    try {
      const dl = `${DRIVE_DOWNLOAD}/download?id=${encodeURIComponent(id)}&export=download&confirm=t&authuser=0`;
      const head = await ctx.http.request<any>(dl, {
        method: "HEAD",
        headers: this.webHeaders({ Accept: "*/*" }),
        timeoutMs: 20000,
        responseType: "auto",
      });
      if (head.status === 404) throw new AdapterError("SHARE_NOT_FOUND", "Google Drive 文件不存在或已被删除。");
      if (head.status === 401 || head.status === 403) {
        throw new AdapterError("SHARE_FORBIDDEN", "该 Google Drive 文件不是公开分享（需要登录或没有访问权限）。");
      }
      const ct = String(head.headers["content-type"] || "");
      const cd = String(head.headers["content-disposition"] || "");
      const len = Number(head.headers["content-length"] || 0) || 0;
      if (head.status >= 200 && head.status < 400 && !/text\/html/i.test(ct) && (cd || len > 0)) {
        return {
          name: safeName(fileNameFromDisposition(cd), `${id}.bin`),
          size: len,
          // HEAD 下载端点返回了非 HTML 的 Content-Disposition / Content-Length，是「确实是文件」的强证据
          strong: true,
          ...(ct ? { mimeType: ct } : {}),
        };
      }
    } catch (e) {
      if (e instanceof AdapterError) throw e;
      // HEAD 被拒或网络异常时，回退到查看页面取标题
    }

    // 2) 回退：查看页面标题
    const view = await this.fetchFileView(ctx, id);
    const title = extractDriveTitle(view.html, "");
    return {
      name: safeName(title || `${id}.bin`, `${id}.bin`),
      size: 0,
      strong: false,
      viewKind: viewKindFromPage(view.finalUrl, view.html),
      viaViewPage: Boolean(title),
    };
  }

  async parseShare(ctx: AdapterContext, url: string, _pwd?: string) {
    const ref = parseGoogleDriveUrl(url);

    if (ref.kind === "folder") {
      const page = await this.fetchFolder(ctx, ref.id);
      return {
        context: {
          provider: "gdrive",
          shareKey: ref.id,
          raw: { kind: "folder", folderId: ref.id, title: page.title },
        } as Omit<ShareContext, "accountId">,
        title: page.title,
        files: page.files,
      };
    }

    if (ref.kind === "doc") {
      const docType = ref.docType || "document";
      const name = await this.fetchDocTitle(ctx, ref.id, docType);
      const info = DOC_TYPES[docType];
      const file: RemoteFile = {
        id: ref.id,
        parentId: "root",
        name,
        isDir: false,
        size: 0,
        mimeType: info.mime,
        provider: "gdrive",
        meta: { kind: "doc", fileId: ref.id, docType },
      };
      return {
        context: {
          provider: "gdrive",
          shareKey: ref.id,
          raw: { kind: "doc", fileId: ref.id, docType, title: name },
        } as Omit<ShareContext, "accountId">,
        title: name,
        files: [file],
      };
    }

    // open?id= 这类链接无法从路径判断是文件还是文件夹：先按文件夹页面探测，失败再按单文件处理，
    // 避免把公开文件夹（其下载端点可能返回 200 的 HTML 警告页或 zip）误判成单个文件。
    if (ref.ambiguous) {
      let folderPage: { title: string; files: RemoteFile[] } | null = null;
      try {
        folderPage = await this.fetchFolder(ctx, ref.id);
      } catch (e) {
        if (
          !(e instanceof AdapterError) ||
          (e.code !== "SHARE_NOT_FOUND" && e.code !== "SHARE_FORBIDDEN" && e.code !== "GDRIVE_PARSE_FAILED" && e.code !== "GDRIVE_HTTP_ERROR")
        ) {
          throw e;
        }
        // 不是文件夹（或文件夹页面不可用），继续按单文件解析
      }
      if (folderPage && folderPage.files.length > 0) {
        return {
          context: {
            provider: "gdrive",
            shareKey: ref.id,
            raw: { kind: "folder", folderId: ref.id, title: folderPage.title },
          } as Omit<ShareContext, "accountId">,
          title: folderPage.title,
          files: folderPage.files,
        };
      }
      if (folderPage) {
        // 文件夹页面解析成功但为空：可能是真·空文件夹，也可能是文件 ID 被 Google 返回了空数组。
        // 只有证据明确时才改判为单文件，否则保留空文件夹结果。
        let info: FileProbe | null = null;
        try {
          info = await this.probeFile(ctx, ref.id);
        } catch (e) {
          if (
            !(e instanceof AdapterError) ||
            (e.code !== "SHARE_NOT_FOUND" && e.code !== "SHARE_FORBIDDEN" && e.code !== "GDRIVE_PARSE_FAILED" && e.code !== "GDRIVE_HTTP_ERROR")
          ) {
            throw e;
          }
          // 文件探测确认不是文件：按空文件夹返回
        }
        let treatAsFile = false;
        let ambiguousFolderZip = false;
        if (info) {
          if (info.strong) {
            const mime = String(info.mimeType || "").toLowerCase();
            const looksZip = /\bzip\b/i.test(mime) || /\.zip$/i.test(info.name);
            if (!looksZip) {
              treatAsFile = true;
            } else {
              // Google 用下载端点下载文件夹时会返回整包 zip，不能仅凭 zip + Content-Disposition 判定为单文件；
              // 再看 /file/d/<id>/view 页面：明确是文件页才改判，无法确认时保留「空文件夹」语义（待真机确认）。
              const viewKind = await this.inspectViewKind(ctx, ref.id);
              if (viewKind === "file") treatAsFile = true;
              else ambiguousFolderZip = true;
            }
          } else if (info.viewKind === "file" && info.viaViewPage) {
            // HEAD 拿不到强证据，但查看页面明确是文件页（有标题、无文件夹标记）：按单文件处理
            treatAsFile = true;
          }
        }
        if (treatAsFile && info) {
          const file: RemoteFile = {
            id: ref.id,
            parentId: "root",
            name: info.name,
            isDir: false,
            size: info.size,
            ...(info.mimeType ? { mimeType: info.mimeType } : {}),
            provider: "gdrive",
            meta: { kind: "file", fileId: ref.id },
          };
          return {
            context: {
              provider: "gdrive",
              shareKey: ref.id,
              raw: { kind: "file", fileId: ref.id, title: info.name },
            } as Omit<ShareContext, "accountId">,
            title: info.name,
            files: [file],
          };
        }
        return {
          context: {
            provider: "gdrive",
            shareKey: ref.id,
            raw: { kind: "folder", folderId: ref.id, title: folderPage.title },
          } as Omit<ShareContext, "accountId">,
          title: folderPage.title,
          files: [],
          ...(ambiguousFolderZip
            ? {
                warnings: [
                  "该 Google Drive 链接按空文件夹处理（下载端点返回 zip 是 Google 打包文件夹的行为）；如果它实际是单个 .zip 文件，请改用 https://drive.google.com/file/d/<id>/view 形式的链接。",
                ],
              }
            : {}),
        };
      }
    }

    // 单文件
    try {
      const info = await this.probeFile(ctx, ref.id);
      const file: RemoteFile = {
        id: ref.id,
        parentId: "root",
        name: info.name,
        isDir: false,
        size: info.size,
        ...(info.mimeType ? { mimeType: info.mimeType } : {}),
        provider: "gdrive",
        meta: { kind: "file", fileId: ref.id },
      };
      return {
        context: {
          provider: "gdrive",
          shareKey: ref.id,
          raw: { kind: "file", fileId: ref.id, title: info.name },
        } as Omit<ShareContext, "accountId">,
        title: info.name,
        files: [file],
      };
    } catch (e) {
      throw e;
    }
  }

  async listShareChildren(ctx: AdapterContext, context: ShareContext, folderId?: string): Promise<RemoteFile[]> {
    const rootFolder = String(context.raw.folderId || context.shareKey || "");
    const target = folderId && folderId !== "root" ? folderId : rootFolder;
    if (!target) return [];
    const page = await this.fetchFolder(ctx, target);
    return page.files;
  }

  async getShareDownloadLinks(_ctx: AdapterContext, context: ShareContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const out: DownloadLinkInfo[] = [];
    for (const item of items) {
      if (item.isDir) continue;
      const fileId = String(item.meta?.fileId || item.id);
      if (!fileId) continue;
      const kind = String(item.meta?.kind || (context.raw.kind === "doc" ? "doc" : "file"));
      let url: string;
      if (kind === "doc") {
        const docType = String(item.meta?.docType || context.raw.docType || "document") as GoogleDocType;
        const info = DOC_TYPES[docType] || DOC_TYPES.document;
        url = `${DOCS_WEB}/${info.path}/d/${encodeURIComponent(fileId)}/export?format=${info.format}`;
      } else {
        url = `${DRIVE_DOWNLOAD}/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t&authuser=0`;
      }
      out.push({
        url,
        fileName: item.name,
        size: item.size || undefined,
        canRange: true,
        kind: "http",
        headers: { "User-Agent": WEB_UA, Referer: `${DRIVE_WEB}/` },
      });
    }
    return out;
  }
}
