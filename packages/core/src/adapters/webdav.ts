import type { DownloadLinkInfo, ProviderMeta, RemoteFile } from "../types.js";
import { AdapterError, type AdapterContext, type NetdiskAdapter } from "./base.js";

function getConfig(ctx: AdapterContext) {
  const rawUrl = ctx.account?.secret.url?.trim();
  if (!rawUrl) throw new AdapterError("AUTH_REQUIRED", "请填写 WebDAV 服务器地址。");
  const url = rawUrl.replace(/\/+$/, "");
  const user = ctx.account?.secret.username || "";
  const pass = ctx.account?.secret.password || "";
  const auth = "Basic " + Buffer.from(`${user}:${pass}`, "utf8").toString("base64");
  return { url, auth };
}

function buildChildUrl(base: string, relPath: string): string {
  const cleanRel = relPath.replace(/^\/+/, "");
  const encoded = cleanRel.split("/").map(encodeURIComponent).join("/");
  return encoded ? `${base}/${encoded}` : base;
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export class WebDavAdapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "webdav",
    name: "WebDAV / 自定义存储",
    shortName: "WebDAV",
    color: "#a78bfa",
    gradient: ["#a78bfa", "#7c3aed"],
    domain: "webdav.org",
    loginUrl: "",
    cookieDomains: [],
    cookieSuccessKeys: [],
    authMethods: ["password"],
    supportsQr: false,
    capabilities: {
      parseShare: false,
      saveShare: false,
      listOwnFiles: true,
      getDownloadLink: true,
      directLocalDownload: true,
      offlineDownload: false,
      search: false,
    },
    description: "连接任意标准 WebDAV 服务器（NAS、Alist/OpenList WebDAV、Nextcloud 等），直接浏览与下载",
    tips: [
      "填写 WebDAV 服务根地址，例如 http://192.168.1.100:5244/dav 或 https://nas.example.com/dav。",
      "填入用户名和密码（若服务器允许匿名访问可留空）。",
      "连接成功后即可在「网盘文件」中直接浏览目录并多线程下载文件到本地。",
    ],
  };

  async validateAccount(ctx: AdapterContext) {
    const { url, auth } = getConfig(ctx);
    const res = await ctx.http.request(url + "/", {
      method: "PROPFIND",
      headers: {
        Authorization: auth,
        Depth: "0",
        "Content-Type": "application/xml",
      },
      body: '<?xml version="1.0" encoding="utf-8"?><propfind xmlns="DAV:"><prop><resourcetype/><displayname/></prop></propfind>',
      timeoutMs: 12000,
      responseType: "text",
    });
    if (res.status !== 207 && res.status !== 200) {
      throw new AdapterError("WEBDAV_CONNECT_FAILED", `WebDAV 连接失败（HTTP ${res.status}），请检查地址、账号密码或网络。`);
    }
    return { ok: true, nickname: new URL(url).host };
  }

  async parseShare(): Promise<never> {
    throw new AdapterError("NOT_SUPPORTED", "WebDAV 存储请通过「网盘文件」浏览目录下载。");
  }
  async listShareChildren(): Promise<RemoteFile[]> {
    throw new AdapterError("NOT_SUPPORTED", "WebDAV 存储请通过「网盘文件」浏览目录下载。");
  }
  async getShareDownloadLinks(): Promise<DownloadLinkInfo[]> {
    throw new AdapterError("NOT_SUPPORTED", "WebDAV 存储请通过「网盘文件」浏览目录下载。");
  }

  async listAccountFiles(ctx: AdapterContext, pathOrFolderId: string) {
    const { url: base, auth } = getConfig(ctx);
    const relPath = !pathOrFolderId || pathOrFolderId === "/" ? "" : pathOrFolderId.replace(/^\/+|\/+$/g, "");
    const targetUrl = buildChildUrl(base, relPath) + "/";

    const res = await ctx.http.request<string>(targetUrl, {
      method: "PROPFIND",
      headers: {
        Authorization: auth,
        Depth: "1",
        "Content-Type": "application/xml",
      },
      body: '<?xml version="1.0" encoding="utf-8"?><propfind xmlns="DAV:"><prop><displayname/><resourcetype/><getcontentlength/><getlastmodified/></prop></propfind>',
      timeoutMs: 20000,
      responseType: "text",
    });
    if (res.status !== 207 && res.status !== 200) {
      throw new AdapterError("WEBDAV_LIST_FAILED", `读取 WebDAV 目录失败（HTTP ${res.status}）。`);
    }

    const xml = String(res.data).replace(/(<\/?)[\w.-]+:/g, "$1");
    const blocks = xml.match(/<response\b[^>]*>[\s\S]*?<\/response>/gi) || [];
    const basePathname = decodeURIComponent(new URL(targetUrl).pathname).replace(/\/+$/, "");
    const files: RemoteFile[] = [];
    for (const b of blocks) {
      const href = decodeXml(b.match(/<href>([\s\S]*?)<\/href>/i)?.[1] || "").trim();
      if (!href) continue;
      let hrefPath: string;
      try {
        hrefPath = decodeURIComponent(new URL(href, targetUrl).pathname);
      } catch {
        hrefPath = decodeURIComponent(href);
      }
      const cleanHref = hrefPath.replace(/\/+$/, "");
      if (cleanHref === basePathname) continue; // 跳过目录自身
      const rel = cleanHref.startsWith(basePathname + "/")
        ? cleanHref.slice(basePathname.length + 1)
        : cleanHref.split("/").pop() || "";
      const isDir = /<resourcetype>[\s\S]*?<collection\b/i.test(b);
      const name = decodeXml(b.match(/<displayname>([\s\S]*?)<\/displayname>/i)?.[1] || rel.split("/").pop() || "文件").trim();
      const size = Number(b.match(/<getcontentlength>(\d+)<\/getcontentlength>/i)?.[1] || 0);
      const mod = b.match(/<getlastmodified>([\s\S]*?)<\/getlastmodified>/i)?.[1];
      const childRel = relPath ? `${relPath}/${rel}` : rel;
      files.push({
        id: childRel || name,
        parentId: relPath || "/",
        name,
        isDir,
        size,
        modifiedAt: mod ? Date.parse(mod) || undefined : undefined,
        provider: "webdav",
        meta: { relPath: childRel || name },
      });
    }
    return { files, folderId: relPath || "/" };
  }

  async getAccountFileDownloadLinks(ctx: AdapterContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const { url: base, auth } = getConfig(ctx);
    return items
      .filter((i) => !i.isDir)
      .map((it) => {
        const rel = String(it.meta?.relPath || it.id);
        return {
          url: buildChildUrl(base, rel),
          headers: { Authorization: auth },
          fileName: it.name,
          size: it.size || undefined,
          canRange: true,
        };
      });
  }
}
