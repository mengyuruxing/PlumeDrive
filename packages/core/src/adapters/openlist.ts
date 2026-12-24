import type { DownloadLinkInfo, ProviderMeta, RemoteFile } from "../types.js";
import { AdapterError, type AdapterContext, type NetdiskAdapter } from "./base.js";

function baseUrl(ctx: AdapterContext): string {
  const raw = ctx.account?.secret.url?.trim() || ctx.account?.extra?.url;
  if (typeof raw !== "string" || !raw.trim()) {
    throw new AdapterError("AUTH_REQUIRED", "请先填写 OpenList 服务地址（如 http://127.0.0.1:5244）与 Token。");
  }
  return raw.trim().replace(/\/+$/, "");
}

function authHeader(ctx: AdapterContext): string {
  const token = ctx.account?.secret.token?.trim() || ctx.account?.secret.accessToken?.trim() || "";
  return token.startsWith("Bearer ") ? token.replace(/^Bearer\s+/i, "") : token;
}

function joinPosix(dir: string, name: string): string {
  const d = dir.endsWith("/") ? dir : `${dir}/`;
  return (d + name).replace(/\/+/g, "/");
}

/**
 * OpenList 桥接适配器：导入用户本地/NAS 上运行的 OpenList 实例，
 * 立即把 OpenList 已挂载的 40+ 种存储（含各类 share 挂载）变成 PlumeDrive 可浏览与下载的网盘。
 */
export class OpenListAdapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "openlist",
    name: "OpenList 聚合桥",
    shortName: "OpenList",
    color: "#38bdf8",
    gradient: ["#38bdf8", "#0ea5e9"],
    domain: "oplist.org",
    loginUrl: "http://127.0.0.1:5244",
    cookieDomains: [],
    cookieSuccessKeys: [],
    authMethods: ["token"],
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
    description: "连接你本地或 NAS 上的 OpenList 服务，一键导入其全部已挂载网盘与分享挂载目录",
    tips: [
      "在本机或 NAS 启动 OpenList（默认地址 http://127.0.0.1:5244）。",
      "在 OpenList 后台「存储」中添加你需要的网盘（支持 OAuth 授权、扫码或各类 *_share 分享驱动）。",
      "回到 OpenList「个人资料 / 设置」复制令牌（Token），在左侧表单填入服务地址和 Token 即可连接。",
    ],
  };

  async validateAccount(ctx: AdapterContext) {
    const base = baseUrl(ctx);
    const token = authHeader(ctx);
    const res = await ctx.http.request<any>(`${base}/api/me`, {
      headers: token ? { Authorization: token } : {},
      timeoutMs: 12000,
      responseType: "json",
    });
    if (!res.ok || (res.data && typeof res.data === "object" && (res.data as any).code !== 200 && !(res.data as any).data)) {
      throw new AdapterError("OPENLIST_AUTH_FAILED", `连接 OpenList 失败（HTTP ${res.status}），请检查地址与 Token 是否正确。`);
    }
    const data = (res.data as any)?.data || {};
    return { ok: true, nickname: data.username ? `OpenList (${data.username})` : "OpenList" };
  }

  async parseShare(): Promise<never> {
    throw new AdapterError("NOT_SUPPORTED", "OpenList 桥接用于浏览已挂载的存储目录。请在「网盘文件」中选择 OpenList 账号浏览下载，或把分享驱动挂载进 OpenList 后在此直接读取下载。");
  }

  async listShareChildren(): Promise<RemoteFile[]> {
    throw new AdapterError("NOT_SUPPORTED", "该桥接不支持分享会话列表，请通过网盘文件目录浏览。");
  }

  async getShareDownloadLinks(): Promise<DownloadLinkInfo[]> {
    throw new AdapterError("NOT_SUPPORTED", "该桥接不支持分享直链会话解析，请在网盘文件目录中下载已挂载文件。");
  }

  async listAccountFiles(ctx: AdapterContext, pathOrFolderId: string) {
    const base = baseUrl(ctx);
    const token = authHeader(ctx);
    const currentPath = !pathOrFolderId || pathOrFolderId === "/" ? "/" : pathOrFolderId;
    const res = await ctx.http.postJson<any>(
      `${base}/api/fs/list`,
      { path: currentPath, page: 1, per_page: 0, refresh: false },
      { ...(token ? { Authorization: token } : {}), "Content-Type": "application/json" },
      25000,
    );
    if (res?.code !== 200 && !res?.data) {
      throw new AdapterError("OPENLIST_LIST_FAILED", `读取目录失败：${res?.message || "路径不存在或权限不足"}`);
    }
    const rawList: any[] = Array.isArray(res.data?.content) ? res.data.content : [];
    const files: RemoteFile[] = rawList.map((it) => {
      const fullPath = joinPosix(currentPath, String(it.name || "未命名"));
      return {
        id: fullPath,
        parentId: currentPath,
        name: String(it.name || "未命名"),
        isDir: Boolean(it.is_dir),
        size: Number(it.size || 0),
        modifiedAt: it.modified ? Date.parse(it.modified) || undefined : undefined,
        provider: "openlist",
        meta: { path: fullPath, raw_name: it.name },
      };
    });
    return { files, folderId: currentPath };
  }

  async getAccountFileDownloadLinks(ctx: AdapterContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const base = baseUrl(ctx);
    const token = authHeader(ctx);
    const out: DownloadLinkInfo[] = [];
    for (const it of items) {
      if (it.isDir) continue;
      const filePath = String(it.meta?.path || it.id);
      const res = await ctx.http.postJson<any>(
        `${base}/api/fs/link`,
        { path: filePath, password: "" },
        { ...(token ? { Authorization: token } : {}), "Content-Type": "application/json" },
        25000,
      );
      if (res?.code !== 200 || !res.data) {
        throw new AdapterError("OPENLIST_LINK_FAILED", `获取「${it.name}」下载链接失败：${res?.message || "未知错误"}`);
      }
      const d = res.data;
      let downloadUrl: string = d.url || d.urls?.[0]?.url || d.url_webdav || "";
      if (!downloadUrl) {
        throw new AdapterError("OPENLIST_NO_URL", `未从 OpenList 获取到「${it.name}」的有效下载地址。`);
      }
      const headers: Record<string, string> = {};
      if (d.header && typeof d.header === "object") {
        for (const [k, v] of Object.entries(d.header)) {
          headers[k] = Array.isArray(v) ? String(v[0]) : String(v);
        }
      }
      if (downloadUrl.startsWith("/")) {
        downloadUrl = base + downloadUrl;
        // OpenList /p/ 代理下载端点若开启认证，需要携带 token
        if (!headers.Authorization && token) headers.Authorization = token;
      }
      out.push({
        url: downloadUrl,
        headers,
        fileName: it.name,
        size: Number(d.content_length || it.size || 0) || undefined,
        canRange: true,
      });
    }
    return out;
  }
}
