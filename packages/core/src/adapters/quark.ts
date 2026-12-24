// 接口流程参考/移植自 YunX-Desktop (https://github.com/tidain/YunX-Desktop, AGPL-3.0) QuarkApi.kt / UCApi.kt
// 并参考 MIT 许可项目 quark-mcp 的转存任务轮询参数。
import { mergeCookieString } from "../http.js";
import type { DownloadLinkInfo, ProviderMeta, RemoteFile, SaveShareResult, ShareContext } from "../types.js";
import { AdapterError, requireCookie, type AdapterContext, type NetdiskAdapter } from "./base.js";

interface ProviderProfile {
  id: "quark" | "uc";
  name: string;
  shortName: string;
  color: string;
  gradient: [string, string];
  loginUrl: string;
  webOrigin: string;
  accountInfoUrl: string;
  apiBase: string;
  pr: string;
  detailPath: string;
  cookieDomains: string[];
  downloadReferer: string;
  ua: string;
  description: string;
  tips: string[];
}

const PROFILE_QUARK: ProviderProfile = {
  id: "quark",
  name: "夸克网盘",
  shortName: "夸克",
  color: "#2563eb",
  gradient: ["#38bdf8", "#2563eb"],
  loginUrl: "https://pan.quark.cn/?fr=pc&platform=pc",
  webOrigin: "https://pan.quark.cn",
  accountInfoUrl: "https://pan.quark.cn/account/info",
  apiBase: "https://drive-pc.quark.cn",
  pr: "ucpro",
  detailPath: "share/sharepage/detail",
  cookieDomains: [".quark.cn"],
  downloadReferer: "https://pan.quark.cn/",
  ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.12-a038f7b798 Safari/537.36 Channel/pckk_other_ch",
  description: "支持分享链接解析、批量转存到自己网盘、多线程下载到本机；小文件支持免登录游客解析下载",
  tips: [
    "点击「网页登录（自动抓取 Cookie）」打开夸克官方网页，用手机夸克 App 扫码登录。",
    "登录成功后窗口会自动识别并加密保存 Cookie，无需手动按 F12 查找。",
    "非会员账号下载速度受夸克官方限制；分享大文件将优先自动转存到临时目录后取链。",
  ],
};

const PROFILE_UC: ProviderProfile = {
  ...PROFILE_QUARK,
  id: "uc",
  name: "UC 网盘",
  shortName: "UC",
  color: "#f97316",
  gradient: ["#fb923c", "#ea580c"],
  loginUrl: "https://drive.uc.cn/",
  webOrigin: "https://drive.uc.cn",
  accountInfoUrl: "https://drive.uc.cn/account/info",
  apiBase: "https://pc-api.uc.cn",
  pr: "UCBrowser",
  detailPath: "share/sharepage/v2/detail",
  cookieDomains: [".uc.cn"],
  downloadReferer: "https://drive.uc.cn/",
  ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  description: "UC 网盘分享解析、转存与高速下载",
  tips: [
    "点击「网页登录」打开 UC 网盘官方登录页扫码登录。",
    "程序会自动捕获并加密保存登录 Cookie。",
    "下载时请确保账号具备对应会员权益以获得最佳速度。",
  ],
};

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function extractPdirFid(url: string): string {
  const u = new URL(url);
  // 兼容 /s/xxxx?pwd=xxx 与夸克目录链接（根列表 pdir_fid 默认 "0"）
  return "0";
}

export class QuarkAdapter implements NetdiskAdapter {
  protected profile: ProviderProfile;
  readonly meta: ProviderMeta;

  constructor(profile: ProviderProfile = PROFILE_QUARK) {
    this.profile = profile;
    this.meta = {
      id: profile.id,
      name: profile.name,
      shortName: profile.shortName,
      color: profile.color,
      gradient: profile.gradient,
      domain: profile.id === "quark" ? "quark.cn" : "uc.cn",
      loginUrl: profile.loginUrl,
      cookieDomains: profile.cookieDomains,
      cookieSuccessKeys: ["__puus", "__pus"],
      authMethods: ["cookie"],
      supportsQr: false,
      capabilities: {
        parseShare: true,
        saveShare: true,
        listOwnFiles: true,
        getDownloadLink: true,
        directLocalDownload: true,
        offlineDownload: false,
        search: true,
      },
      description: profile.description,
      tips: profile.tips,
      riskNote: profile.id === "quark" ? "夸克官方对非会员下载有限速，且直接分享下载有大小限制；本适配器在登录状态下会自动尝试转存临时目录取链（不会破解会员限速）。" : undefined,
    };
  }

  private get prQuery(): string {
    return `pr=${this.profile.pr}&fr=pc`;
  }

  private baseHeaders(cookie?: string): Record<string, string> {
    return {
      ...(cookie ? { Cookie: cookie } : {}),
      "User-Agent": this.profile.ua,
      Origin: this.profile.webOrigin,
      Referer: this.profile.webOrigin + "/",
    };
  }

  private absorbSetCookie(cookie: string, setCookie?: string): string {
    if (!setCookie) return cookie;
    // 从 Set-Cookie 中仅提取真实业务 cookie 键值，忽略 Path/Expires 等属性
    const allowKeys = new Set(["__puus", "__pus", "__pugs", "kps", "__kp", "xb", "__kps"]);
    const pairs: Array<[string, string]> = [];
    const re = /([A-Za-z0-9_%-]+)=([^;,]*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(setCookie))) {
      if (allowKeys.has(m[1]) && m[2]) pairs.push([m[1], m[2]]);
    }
    if (!pairs.length) return cookie;
    // 逐个 mergeCookieString 合并
    let cur = cookie;
    for (const [k, v] of pairs) cur = mergeCookieString(cur, [`${k}=${v}`]);
    return cur;
  }

  private async getJson(ctx: AdapterContext, url: string, cookie: string, context?: ShareContext) {
    const res = await ctx.http.request<any>(url, { headers: this.baseHeaders(cookie), timeoutMs: 30000, responseType: "json" });
    const merged = this.absorbSetCookie(cookie, res.headers["set-cookie"]);
    if (context) context.raw.cookie = merged;
    return res.data;
  }

  private async postJson(ctx: AdapterContext, url: string, body: unknown, cookie: string, context?: ShareContext) {
    const res = await ctx.http.request<any>(url, {
      method: "POST",
      headers: { ...this.baseHeaders(cookie), "Content-Type": "application/json" },
      body: JSON.stringify(body),
      timeoutMs: 35000,
      responseType: "json",
    });
    const merged = this.absorbSetCookie(cookie, res.headers["set-cookie"]);
    if (context) context.raw.cookie = merged;
    return { json: res.data, cookie: merged, httpStatus: res.status };
  }

  private checkJson(j: any, fallbackMsg: string) {
    const code = j?.code;
    const status = j?.status;
    if (code === 0 || status === 200 || (code === undefined && status === undefined && j?.data)) return;
    const msg = j?.message || j?.msg || fallbackMsg;
    if (code === 31001 || status === 401 || code === 401) {
      throw new AdapterError("AUTH_REQUIRED", `需要登录网盘账号或会员权限：${msg}`);
    }
    throw new AdapterError(`API_${code || status || "ERR"}`, `${fallbackMsg}：${msg}${code !== undefined ? ` (code=${code})` : ""}`);
  }

  private mapFile(item: any, isShare: boolean, provider: string): RemoteFile {
    const fid = String(item.fid || "");
    const name = item.file_name || item.fname || "未命名";
    const isDir = item.dir === true || item.isdir === 1 || item.isdir === true;
    const size = Number(item.size ?? item.fsize ?? 0) || 0;
    return {
      id: fid,
      parentId: item.pdir_fid,
      name,
      isDir,
      size,
      mimeType: item.format_type,
      modifiedAt: typeof item.updated_at === "number" ? item.updated_at : undefined,
      provider,
      meta: {
        fid,
        fidToken: isShare ? (item.share_fid_token || item.fid_token || "") : (item.fid_token || ""),
        pdirFid: item.pdir_fid || "0",
      },
    };
  }

  async validateAccount(ctx: AdapterContext) {
    const cookie = requireCookie(ctx.account);
    const hasKey = (k: string) => new RegExp(`(?:^|;\\s*)${k}=[^;\\s]{8,}`).test(cookie);
    // 夸克/UC 正式登录必须具备 __pus 与 __puus（云析 QuarkConstants.isValidCookie 同样要求两者同时存在）
    if (!hasKey("__pus") || !hasKey("__puus")) {
      return { ok: false, message: "未登录：Cookie 缺少完整的 __pus / __puus 登录凭证（当前可能只是游客 Cookie）。" };
    }
    const res = await ctx.http.getJson<any>(this.profile.accountInfoUrl, {
      Cookie: cookie,
      "User-Agent": this.profile.ua,
      Referer: this.profile.webOrigin + "/",
    }, 20000);
    // 注意：夸克游客态也会返回 { success:true, data:{}, code:"OK" }，必须校验 data 内存在真实用户身份字段
    const d = res?.data;
    const hasIdentity =
      d && typeof d === "object" &&
      Boolean(
        (typeof d.nickname === "string" && d.nickname.trim()) ||
        (typeof d.member_name === "string" && d.member_name.trim()) ||
        d.member_id || d.user_id || d.uid,
      );
    if ((res?.success === true || res?.code === "OK" || res?.status === 200) && hasIdentity) {
      return {
        ok: true,
        nickname: d.nickname || d.member_name || String(d.member_id || d.user_id || d.uid),
        avatar: d.avatar || d.icon || undefined,
      };
    }
    return { ok: false, message: "尚未登录账号：网盘返回的是空游客资料，请先在登录窗口中扫码/账号登录完成后再导入。" };
  }

  private parseShareKey(url: string): string {
    try {
      const u = new URL(url);
      const m = /\/s\/([^/?#]+)/.exec(u.pathname);
      if (m) return m[1];
      const q = u.searchParams.get("pwd_id") || u.searchParams.get("share_id");
      if (q) return q;
    } catch {}
    const m = /\/s\/([^/?#\s]+)/.exec(url);
    if (m) return m[1];
    throw new AdapterError("BAD_SHARE_URL", `无法从链接中提取分享 ID：${url.slice(0, 80)}`);
  }

  async parseShare(ctx: AdapterContext, url: string, pwd?: string) {
    const shareKey = this.parseShareKey(url);
    let sessionCookie = ctx.account?.secret.cookie || "";
    const pwdVal = (pwd || "").trim() || new URL(url).searchParams.get("pwd") || "";

    const tokenRes = await this.postJson(
      ctx,
      `${this.profile.apiBase}/1/clouddrive/share/sharepage/token?${this.prQuery}`,
      { pwd_id: shareKey, passcode: pwdVal, support_visit_limit_private_share: true },
      sessionCookie,
    );
    sessionCookie = tokenRes.cookie;
    const tj = tokenRes.json;
    if (!tj || (tj.code !== 0 && tj.status !== 200)) {
      const code = tj?.code;
      const msg = tj?.message || "获取分享令牌失败";
      if (code === 41006 || code === 41005) throw new AdapterError("SHARE_PWD_ERROR", pwdVal ? "提取码错误，请核对后重试。" : "该分享需要提取码，请在链接后加上「提取码：xxxx」。");
      if (code === 41007 || code === 404 || code === 41008) throw new AdapterError("SHARE_EXPIRED", "分享链接已失效、被取消或不存在。");
      throw new AdapterError("SHARE_TOKEN_FAIL", `${msg}${code !== undefined ? ` (code=${code})` : ""}`);
    }
    const stoken = tj.data?.stoken || "";
    const title = tj.data?.title || `${this.profile.shortName}分享`;

    const context: ShareContext = {
      provider: this.meta.id,
      shareKey,
      pwd: pwdVal || undefined,
      raw: { stoken, rootFid: "0", cookie: sessionCookie, title },
    };
    const files = await this.fetchShareFolder(ctx, context, "0");
    return { context: context.raw && { provider: context.provider, shareKey, pwd: context.pwd, raw: context.raw }, title, files };
  }

  private async fetchShareFolder(ctx: AdapterContext, context: ShareContext, pdirFid: string): Promise<RemoteFile[]> {
    const stoken = String(context.raw.stoken || "");
    const shareKey = context.shareKey;
    let cookie = String(context.raw.cookie || ctx.account?.secret.cookie || "");
    const out: RemoteFile[] = [];
    for (let page = 1; page <= 10; page++) {
      const url = `${this.profile.apiBase}/1/clouddrive/${this.profile.detailPath}?${this.prQuery}` +
        `&pwd_id=${encodeURIComponent(shareKey)}&stoken=${encodeURIComponent(stoken)}&pdir_fid=${encodeURIComponent(pdirFid || "0")}` +
        `&ver=2&force=0&_page=${page}&_size=100&_fetch_banner=0&_fetch_share=0&fetch_relate_conversation=0&_fetch_total=1&_sort=file_type:asc,file_name:asc`;
      const j = await this.getJson(ctx, url, cookie, context);
      cookie = String(context.raw.cookie || cookie);
      this.checkJson(j, "获取分享文件列表失败");
      const list: any[] = Array.isArray(j?.data?.list) ? j.data.list : [];
      for (const it of list) {
        const f = this.mapFile(it, true, this.meta.id);
        f.parentId = pdirFid || "0";
        out.push(f);
      }
      const metaTotal = Number(j?.data?.metadata?._total || 0);
      if (list.length < 100 || (metaTotal > 0 && out.length >= metaTotal)) break;
    }
    return out;
  }

  async listShareChildren(ctx: AdapterContext, context: ShareContext, folderId?: string): Promise<RemoteFile[]> {
    return this.fetchShareFolder(ctx, context, folderId || "0");
  }

  private async getOwnDownloadLink(ctx: AdapterContext, fid: string, context?: ShareContext): Promise<DownloadLinkInfo | null> {
    let cookie = context ? String(context.raw.cookie || ctx.account?.secret.cookie || "") : requireCookie(ctx.account);
    const url = `${this.profile.apiBase}/1/clouddrive/file/download?${this.prQuery}&sys=win32&ve=3.23.2`;
    const res = await ctx.http.request<any>(url, {
      method: "POST",
      headers: { ...this.baseHeaders(cookie), "Content-Type": "application/json" },
      body: JSON.stringify({ fids: [fid] }),
      timeoutMs: 30000,
      responseType: "json",
    });
    cookie = this.absorbSetCookie(cookie, res.headers["set-cookie"]);
    if (context) context.raw.cookie = cookie;
    const j = res.data;
    if (j && (j.status === 200 || j.code === 0) && Array.isArray(j.data) && j.data[0]?.download_url) {
      const it = j.data[0];
      return {
        url: it.download_url,
        fileName: it.file_name || it.filename || "download.bin",
        size: Number(it.size || 0) || undefined,
        canRange: true,
        headers: {
          "User-Agent": this.profile.ua,
          Referer: this.profile.downloadReferer,
          ...(cookie ? { Cookie: cookie } : {}),
        },
      };
    }
    return null;
  }

  private async ensureTempFolder(ctx: AdapterContext, cookie: string): Promise<string> {
    const tempName = "PlumeDrive临时转存";
    try {
      const list = await this.listAccountFiles!(ctx, "0");
      const found = list.files.find((f) => f.isDir && f.name === tempName);
      if (found) return found.id;
    } catch {}
    const res = await this.postJson(
      ctx,
      `${this.profile.apiBase}/1/clouddrive/file?${this.prQuery}`,
      { pdir_fid: "0", file_name: tempName, dir_path: "", dir_init_lock: false },
      cookie,
    );
    const fid = res.json?.data?.fid;
    return fid ? String(fid) : "0"; // 若建目录失败回退根目录
  }

  private async pollTask(ctx: AdapterContext, taskId: string, cookie: string): Promise<string | null> {
    const url = `${this.profile.apiBase}/1/clouddrive/task?${this.prQuery}&task_id=${encodeURIComponent(taskId)}&retry_index=0`;
    for (let i = 0; i < 16; i++) {
      try {
        const j = await this.getJson(ctx, url, cookie);
        const d = j?.data;
        if (j?.status === 200 || j?.code === 0) {
          const finished = Number(d?.finished_at || 0) > 0 || d?.status === 2 || d?.task_status === 2;
          if (finished) {
            return d?.save_as?.save_as_top_fids?.[0] || d?.save_as_top_fids?.[0] || null;
          }
        }
      } catch {}
      await sleep(1000);
    }
    return null;
  }

  private async saveItemsInternal(
    ctx: AdapterContext,
    context: ShareContext,
    items: RemoteFile[],
    targetFid: string,
  ): Promise<{ savedFids: string[]; savedCount: number; lastMessage: string }> {
    const stoken = String(context.raw.stoken || "");
    const shareKey = context.shareKey;
    const cookie = String(context.raw.cookie || ctx.account?.secret.cookie || "");
    const savedFids: string[] = [];
    let count = 0;
    let lastMessage = "";

    // 按同父目录分批转存（夸克转存接口一次支持同批次 fid_list）
    const byParent = new Map<string, RemoteFile[]>();
    for (const it of items) {
      const p = String(it.meta?.pdirFid || "0");
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p)!.push(it);
    }

    for (const [pdirFid, group] of byParent) {
      // 每批最多 30 个，防止单次转存过大超时
      for (let i = 0; i < group.length; i += 30) {
        const batch = group.slice(i, i + 30);
        const { json } = await this.postJson(
          ctx,
          `${this.profile.apiBase}/1/clouddrive/share/sharepage/save?${this.prQuery}`,
          {
            pwd_id: shareKey,
            stoken,
            pdir_fid: pdirFid,
            to_pdir_fid: targetFid || "0",
            fid_list: batch.map((b) => String(b.meta?.fid || b.id)),
            fid_token_list: batch.map((b) => String(b.meta?.fidToken || "")),
            scene: "link",
          },
          cookie,
          context,
        );
        if (json && (json.code === 0 || json.status === 200)) {
          const taskId = json.data?.task_id;
          if (taskId) {
            const topFids = await this.pollTask(ctx, String(taskId), cookie);
            if (Array.isArray(topFids)) savedFids.push(...topFids);
            else {
              const single = await this.pollTask(ctx, String(taskId), cookie);
              if (single) savedFids.push(single);
            }
            count += batch.length;
            lastMessage = `已转存 ${count} 项`;
          } else {
            count += batch.length;
            lastMessage = `已提交转存 ${count} 项`;
          }
        } else {
          lastMessage = json?.message || "转存接口返回失败（可能超出单批转存数量或容量不足）";
        }
      }
    }
    return { savedFids, savedCount: count, lastMessage };
  }

  async saveShareItems(ctx: AdapterContext, context: ShareContext, items: RemoteFile[], targetDir: string): Promise<SaveShareResult> {
    requireCookie(ctx.account);
    context.raw.cookie = ctx.account!.secret.cookie;
    const toDir = targetDir && targetDir.trim() !== "" ? targetDir.trim() : "0";
    const res = await this.saveItemsInternal(ctx, context, items, toDir);
    return {
      ok: res.savedCount > 0,
      savedCount: res.savedCount,
      targetDir: toDir,
      message: res.lastMessage || "转存完成",
    };
  }

  async getShareDownloadLinks(ctx: AdapterContext, context: ShareContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const stoken = String(context.raw.stoken || "");
    const shareKey = context.shareKey;
    const cookie = ctx.account?.secret.cookie || String(context.raw.cookie || "");
    const out: DownloadLinkInfo[] = [];
    let tempFid: string | null = null;
    const tempSavedCache = new Map<string, DownloadLinkInfo>();

    for (const item of items) {
      if (item.isDir) continue;
      const fid = String(item.meta?.fid || item.id);
      const fidToken = String(item.meta?.fidToken || "");

      // 1) 直接分享下载接口（登录态或免登录游客都先尝试）
      try {
        const dlUrl = `${this.profile.apiBase}/1/clouddrive/file/download?${this.prQuery}&sys=win32&ve=3.23.2`;
        const body: Record<string, unknown> = { fids: [fid], fids_token: [fidToken] };
        if (stoken) body.stoken = stoken;
        if (shareKey) body.pwd_id = shareKey;
        const res = await ctx.http.request<any>(dlUrl, {
          method: "POST",
          headers: {
            ...this.baseHeaders(cookie || undefined),
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          timeoutMs: 30000,
          responseType: "json",
        });
        const sessionCookie = this.absorbSetCookie(cookie, res.headers["set-cookie"]);
        const j = res.data;
        if (j && (j.status === 200 || j.code === 0) && Array.isArray(j.data) && j.data[0]?.download_url) {
          const d = j.data[0];
          out.push({
            url: d.download_url,
            fileName: item.name || d.file_name || "download.bin",
            size: Number(d.size || item.size || 0) || undefined,
            canRange: true,
            headers: {
              "User-Agent": this.profile.ua,
              Referer: this.profile.downloadReferer,
              ...(sessionCookie ? { Cookie: sessionCookie } : {}),
            },
          });
          continue;
        }
      } catch {}

      // 2) 已登录时回退：转存到临时目录后取账号文件直链
      if (cookie) {
        if (!tempFid) tempFid = await this.ensureTempFolder(ctx, cookie);
        const tmpCtx: ShareContext = { provider: context.provider, shareKey, pwd: context.pwd, raw: { stoken } };
        const saved = await this.saveItemsInternal(ctx, tmpCtx, [item], tempFid);
        const newFid = saved.savedFids[0];
        if (newFid) {
          const link = await this.getOwnDownloadLink(ctx, newFid, context);
          if (link) {
            link.fileName = item.name;
            out.push(link);
            continue;
          }
        }
      }

      throw new AdapterError(
        cookie ? "QUARK_DOWNLOAD_LIMIT" : "AUTH_REQUIRED",
        `「${item.name}」获取下载直链失败：可能超出游客免登录大小限制（约 50MB），或需要夸克会员权限。请先登录夸克 SVIP 账号后重试。`,
      );
    }
    return out;
  }

  async listAccountFiles(ctx: AdapterContext, pathOrFolderId: string) {
    requireCookie(ctx.account);
    const cookie = ctx.account!.secret.cookie;
    const pdirFid = !pathOrFolderId || pathOrFolderId === "/" ? "0" : pathOrFolderId;
    const out: RemoteFile[] = [];
    for (let page = 1; page <= 20; page++) {
      const url = `${this.profile.apiBase}/1/clouddrive/file/sort?${this.prQuery}&uc_param_str=` +
        `&pdir_fid=${encodeURIComponent(pdirFid)}&_page=${page}&_size=50&_fetch_total=1&_fetch_sub_dirs=0` +
        `&_sort=file_type:asc,updated_at:desc&fetch_all_file=1&fetch_risk_file_name=1`;
      const j = await this.getJson(ctx, url, cookie);
      this.checkJson(j, "读取网盘目录失败");
      const list: any[] = Array.isArray(j?.data?.list) ? j.data.list : [];
      for (const it of list) out.push({ ...this.mapFile(it, false, this.meta.id), parentId: pdirFid });
      if (list.length < 50) break;
    }
    return { files: out, folderId: pdirFid };
  }

  async getAccountFileDownloadLinks(ctx: AdapterContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    requireCookie(ctx.account);
    const out: DownloadLinkInfo[] = [];
    for (const it of items) {
      if (it.isDir) continue;
      const link = await this.getOwnDownloadLink(ctx, String(it.meta?.fid || it.id));
      if (link) {
        link.fileName = it.name;
        out.push(link);
      }
    }
    return out;
  }

  async searchAccountFiles(ctx: AdapterContext, keyword: string): Promise<RemoteFile[]> {
    requireCookie(ctx.account);
    const cookie = ctx.account!.secret.cookie;
    const url = `${this.profile.apiBase}/1/clouddrive/file/search?${this.prQuery}&q=${encodeURIComponent(keyword)}&_page=1&_size=50`;
    const j = await this.getJson(ctx, url, cookie);
    const list: any[] = j?.data?.list || [];
    return list.filter((x) => !x.dir).map((it) => this.mapFile(it, false, this.meta.id));
  }
}

export class UcAdapter extends QuarkAdapter {
  constructor() {
    super(PROFILE_UC);
  }
}
