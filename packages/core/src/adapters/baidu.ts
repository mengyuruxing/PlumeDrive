// 算法参考/移植自 YunX-Desktop (https://github.com/tidain/YunX-Desktop, AGPL-3.0) BaiduApi.kt / BaiduResolveRepository.kt
import type { DownloadLinkInfo, ProviderMeta, RemoteFile, SaveShareResult, ShareContext } from "../types.js";
import { AdapterError, requireCookie, type AdapterContext, type NetdiskAdapter } from "./base.js";

const UA_WEB = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const UA_NETDISK = "netdisk;12.24.6;piano;android-android;16;JSbridge4.4.0;jointBridge;1.1.0";
const APP_ID = "250528";
const TEMP_BASE_DIR = "/PlumeDrive临时转存";

function urlEncode(s: string): string {
  return encodeURIComponent(s);
}

function baiduError(errno: number, prefix: string): AdapterError {
  const map: Record<string, string> = {
    "-6": "登录态失效（errno=-6，请重新登录百度网盘）",
    "-9": "目录或文件不存在（errno=-9）",
    "-12": "提取码错误（errno=-12）",
    "2": "转存参数错误或未通过提取码验证（errno=2）",
    "-20": "账号触发百度安全验证/风控（errno=-20，请在网页端完成验证后重试）",
    "12": "链接失效或分享已被取消（errno=12）",
    "110": "网盘存储空间不足，无法转存（errno=110）",
    "31061": "目标目录已存在同名限制或操作受限（errno=31061）",
  };
  return new AdapterError(`BAIDU_${errno}`, `${prefix}：${map[String(errno)] || `errno=${errno}`}`);
}

export class BaiduAdapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "baidu",
    name: "百度网盘",
    shortName: "百度",
    color: "#06b6d4",
    gradient: ["#22d3ee", "#2563eb"],
    domain: "baidu.com",
    loginUrl: "https://pan.baidu.com/",
    cookieDomains: [".baidu.com"],
    cookieSuccessKeys: ["BDUSS"],
    authMethods: ["cookie"],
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
    description: "分享解析（支持免登录列目录）、转存到自己的百度网盘后取高速明文直链下载到本机",
    tips: [
      "公开分享可先不登录直接解析查看文件列表；要下载到本地，请先在「账号中心」添加并登录百度账号。",
      "点击「网页登录」打开百度网盘官方网页登录，自动抓取 BDUSS 等 Cookie（无需手动 F12）。",
      "下载时会自动将所选文件临时转存到你网盘的「/PlumeDrive临时转存」目录、获取明文直链后立即清理临时副本。",
      "非 SVIP 账号下载速度由百度官方严重限制；建议使用有 SVIP 的账号获得正常速度。",
    ],
    riskNote: "百度网盘非官方接口存在触发账号风控/验证码的可能性（云析官方同样提示）。请仅用于自己的文件下载，避免短时间超高频批量转存，非 SVIP 账号大概率严重限速。",
  };

  private bdstokenCache = new Map<string, { token: string; ts: number }>();

  private async getBdstoken(ctx: AdapterContext, cookie: string, force = false): Promise<string> {
    const cached = this.bdstokenCache.get(cookie);
    if (!force && cached && Date.now() - cached.ts < 5 * 60 * 1000) return cached.token;
    const fields = encodeURIComponent('["bdstoken","username"]');
    const url = `https://pan.baidu.com/api/gettemplatevariable?clienttype=0&app_id=${APP_ID}&web=1&fields=${fields}`;
    const json = await ctx.http.getJson<any>(url, { Cookie: cookie, "User-Agent": UA_WEB }, 20000);
    const token = json?.result?.bdstoken || "";
    if (json?.errno !== 0 || !token) throw baiduError(Number(json?.errno ?? -6), "获取登录令牌失败");
    this.bdstokenCache.set(cookie, { token, ts: Date.now() });
    return token;
  }

  async validateAccount(ctx: AdapterContext) {
    const cookie = requireCookie(ctx.account);
    if (!cookie.includes("BDUSS=")) return { ok: false, message: "Cookie 中缺少关键字段 BDUSS，请完整复制登录后的 Cookie" };
    try {
      const fields = encodeURIComponent('["username"]');
      const url = `https://pan.baidu.com/api/gettemplatevariable?clienttype=0&app_id=${APP_ID}&web=1&fields=${fields}`;
      const j = await ctx.http.getJson<any>(url, { Cookie: cookie, "User-Agent": UA_WEB }, 20000);
      if (j?.errno === 0) return { ok: true, nickname: j.result?.username || "百度网盘用户" };
      return { ok: false, message: `百度登录态校验失败（errno=${j?.errno}），Cookie 可能已过期` };
    } catch (e: any) {
      return { ok: false, message: `校验请求失败：${e?.message || e}` };
    }
  }

  private extractSurl(url: string): string {
    try {
      const u = new URL(url);
      const qSurl = u.searchParams.get("surl");
      if (qSurl) return qSurl.replace(/^1/, "");
      const m = /\/s\/([^/?#]+)/.exec(u.pathname);
      if (m) return m[1].replace(/^1/, "");
    } catch {}
    const m = /\/s\/1?([A-Za-z0-9_-]+)/.exec(url);
    if (m) return m[1];
    throw new AdapterError("BAD_SHARE_URL", `无法识别百度分享链接中的 surl：${url.slice(0, 100)}`);
  }

  async parseShare(ctx: AdapterContext, url: string, pwd?: string) {
    const surl = this.extractSurl(url);
    const pwdVal = (pwd || "").trim() || (() => { try { return new URL(url).searchParams.get("pwd") || ""; } catch { return ""; } })();
    const userCookie = ctx.account?.secret.cookie || "";
    let sessionCookie = userCookie;
    let sekey = "";

    if (pwdVal) {
      const res = await ctx.http.request<any>(`https://pan.baidu.com/share/verify?surl=${surl}`, {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          "User-Agent": UA_WEB,
          Referer: `https://pan.baidu.com/s/1${surl}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: `pwd=${urlEncode(pwdVal)}&vcode_str=&vcode=`,
        timeoutMs: 20000,
        responseType: "json",
      });
      const j = res.data;
      if (!j || j.errno !== 0 || !j.randsk) {
        throw baiduError(Number(j?.errno ?? -12), j?.errno === -6 ? "该分享需要登录后查看" : "验证分享提取码失败");
      }
      sekey = String(j.randsk);
      // BDCLND 即 randsk；将其合并进会话 Cookie
      const parts = new Map<string, string>();
      for (const seg of sessionCookie.split(";")) {
        const i = seg.indexOf("=");
        if (i > 0) parts.set(seg.slice(0, i).trim(), seg.slice(i + 1).trim());
      }
      parts.set("BDCLND", sekey);
      sessionCookie = Array.from(parts.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
    }

    const context: ShareContext = {
      provider: "baidu",
      shareKey: surl,
      pwd: pwdVal || undefined,
      raw: { surl, sekey, cookie: sessionCookie, userCookie, shareId: "", uk: "" },
    };
    const { files, title, shareId, uk } = await this.fetchShareList(ctx, context, "/", 1);
    context.raw.shareId = shareId;
    context.raw.uk = uk;
    return {
      context: { provider: context.provider, shareKey: surl, pwd: context.pwd, raw: context.raw },
      title: title || `百度网盘分享 (${surl.slice(0, 8)})`,
      files,
    };
  }

  private async fetchShareList(ctx: AdapterContext, context: ShareContext, dir: string, startPage: number) {
    const { surl, sekey } = context.raw as Record<string, string>;
    let sessionCookie = String(context.raw.cookie || context.raw.userCookie || "");
    const all: RemoteFile[] = [];
    let title = String(context.raw.title || "");
    let shareId = String(context.raw.shareId || "");
    let uk = String(context.raw.uk || "");

    for (let page = startPage; page < startPage + 15; page++) {
      const isRoot = !dir || dir === "/" ? 1 : 0;
      const u = `https://pan.baidu.com/rest/2.0/xpan/share?method=list&shorturl=${surl}&page=${page}&num=100&root=${isRoot}` +
        `&dir=${urlEncode(dir || "/")}${sekey ? `&sekey=${sekey}` : ""}`;
      const res = await ctx.http.request<any>(u, {
        headers: {
          Cookie: sessionCookie,
          "User-Agent": UA_WEB,
          Referer: `https://pan.baidu.com/s/1${surl}`,
        },
        timeoutMs: 20000,
        responseType: "json",
      });
      const j = res.data;
      const errno = Number(j?.errno ?? -1);
      if (errno !== 0) {
        if (errno === -6 || errno === -12) {
          throw new AdapterError("BAIDU_NEED_PWD_OR_LOGIN", errno === -12 ? "该分享需要正确的提取码（errno=-12），或需要登录百度账号。" : "该分享需要登录百度账号后查看（errno=-6）。");
        }
        throw baiduError(errno, "获取百度分享文件列表失败");
      }
      title = j.title || title;
      shareId = String(j.share_id || shareId || "");
      uk = String(j.uk || uk || "");
      const arr: any[] = Array.isArray(j.list) ? j.list : [];
      for (const it of arr) {
        const isDir = it.isdir === 1 || it.isdir === "1";
        const path = String(it.path || "");
        all.push({
          id: isDir ? path : String(it.fs_id || path),
          name: String(it.server_filename || path.split("/").pop() || "文件"),
          isDir,
          size: Number(it.size || 0) || 0,
          modifiedAt: it.server_mtime ? Number(it.server_mtime) * 1000 : undefined,
          provider: "baidu",
          meta: { path, fsId: String(it.fs_id || ""), md5: it.md5 || "" },
        });
      }
      if (arr.length < 100) break;
    }
    context.raw.shareId = shareId;
    context.raw.uk = uk;
    return { files: all, title, shareId, uk };
  }

  async listShareChildren(ctx: AdapterContext, context: ShareContext, folderId?: string): Promise<RemoteFile[]> {
    const r = await this.fetchShareList(ctx, context, folderId || "/", 1);
    return r.files;
  }

  private async createDir(ctx: AdapterContext, cookie: string, dirPath: string): Promise<boolean> {
    const bdstoken = await this.getBdstoken(ctx, cookie);
    const body = `path=${urlEncode(dirPath)}&isdir=1&size&block_list=%5B%5D&method=post&dataType=json`;
    const res = await ctx.http.request<any>(
      `https://pan.baidu.com/api/create?a=commit&channel=chunlei&web=1&app_id=${APP_ID}&clienttype=0&bdstoken=${bdstoken}`,
      {
        method: "POST",
        headers: { Cookie: cookie, "User-Agent": UA_WEB, Referer: "https://pan.baidu.com/disk/main", "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
        body,
        timeoutMs: 20000,
        responseType: "json",
      },
    );
    const errno = Number(res.data?.errno ?? -1);
    // 0 成功，-8 已存在 也视为可用
    return errno === 0 || errno === -8;
  }

  private async transferOne(ctx: AdapterContext, cookie: string, context: ShareContext, fsId: string, toDir: string): Promise<{ fsId: string; path: string }> {
    const bdstoken = await this.getBdstoken(ctx, cookie);
    const shareId = String(context.raw.shareId || "");
    const uk = String(context.raw.uk || "");
    const sekey = String(context.raw.sekey || "");
    if (!shareId || !uk) throw new AdapterError("BAIDU_SHARE_META_MISSING", "分享会话缺少 shareid/uk，请重新解析分享链接。");
    const url = `https://pan.baidu.com/share/transfer?shareid=${shareId}&from=${uk}` +
      `&channel=chunlei&sekey=${sekey}&ondup=newcopy&web=1&app_id=${APP_ID}&bdstoken=${bdstoken}&clienttype=0`;
    let authCookie = cookie;
    if (sekey && !cookie.includes("BDCLND=")) authCookie = `${cookie}; BDCLND=${sekey}`;

    const res = await ctx.http.request<any>(url, {
      method: "POST",
      headers: {
        Cookie: authCookie,
        "User-Agent": UA_WEB,
        Origin: "https://pan.baidu.com",
        Referer: "https://pan.baidu.com/s/",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      },
      body: `fsidlist=${urlEncode(JSON.stringify([String(fsId)]))}&path=${urlEncode(toDir)}`,
      timeoutMs: 30000,
      responseType: "json",
    });
    const j = res.data;
    const errno = Number(j?.errno ?? -1);
    if (errno !== 0) throw baiduError(errno, "百度转存失败");
    const first = j?.extra?.list?.[0];
    const fsIdNew = first?.to_fs_id ? String(first.to_fs_id) : "";
    const pathNew = first?.to ? String(first.to) : `${toDir.replace(/\/+$/, "")}/${encodeURIComponent(String(fsId))}`;
    if (!fsIdNew) throw new AdapterError("BAIDU_TRANSFER_EMPTY", "转存接口未返回新文件 fs_id");
    return { fsId: fsIdNew, path: pathNew };
  }

  async saveShareItems(ctx: AdapterContext, context: ShareContext, items: RemoteFile[], targetDir: string): Promise<SaveShareResult> {
    const cookie = requireCookie(ctx.account);
    // 会话里的 BDCLND（若分享有密码）合并进 cookie
    const sekey = String(context.raw.sekey || "");
    let authCookie = cookie;
    if (sekey && !authCookie.includes("BDCLND=")) authCookie += `; BDCLND=${sekey}`;

    let toDir = (targetDir || "/").trim();
    if (toDir === "0") toDir = "/";
    if (!toDir.startsWith("/")) toDir = "/" + toDir;
    await this.createDir(ctx, cookie, toDir);

    let saved = 0;
    let lastErr = "";
    for (const it of items) {
      if (it.isDir) continue;
      try {
        await this.transferOne(ctx, authCookie, context, String(it.meta?.fsId || it.id), toDir);
        saved++;
      } catch (e: any) {
        lastErr = e?.message || "转存失败";
      }
    }
    return {
      ok: saved > 0,
      savedCount: saved,
      targetDir: toDir,
      message: saved > 0 ? `成功转存 ${saved} 个文件到百度网盘目录 ${toDir}${lastErr ? `（部分失败：${lastErr}）` : ""}` : `转存失败：${lastErr}`,
    };
  }

  private async locateDownload(ctx: AdapterContext, path: string, cookie: string): Promise<string> {
    const time = Math.floor(Date.now() / 1000);
    const u = `https://d.pcs.baidu.com/rest/2.0/pcs/file?method=locatedownload&app_id=${APP_ID}` +
      `&clienttype=17&ver=4.0&ant=1&check_blue=1&es=1&esl=1&apn_id=1_-1&freeisp=0&queryfree=0&use=1&dtype=1&eck=1&ehps=1` +
      `&err_ver=1.0&network_type=WIFI&channel=0&path=${urlEncode(path)}&time=${time}` +
      `&rand=5ed606e9da222cde0474cdf70eda884b&devuid=0F1E9FC2E084472DA5A61C4CF4C759AF` +
      `&cuid=0F1E9FC2E084472DA5A61C4CF4C759AF&deviceid=348642637967375013` +
      `&psign=860a071f77c860e8cea06e4e54c518f3&version=2.2.111.34&version_app=12.24.6&vip=0`;
    const res = await ctx.http.request<any>(u, {
      method: "POST",
      headers: { Cookie: cookie, "User-Agent": UA_NETDISK, "Content-Type": "application/x-www-form-urlencoded" },
      body: "0",
      timeoutMs: 30000,
      responseType: "json",
    });
    const j = res.data;
    if (j?.errno && j.errno !== 0) throw baiduError(Number(j.errno), "获取高速下载链接失败");
    const urls: any[] = Array.isArray(j?.urls) ? j.urls : [];
    const candidates = urls.map((x) => String(x.url || "")).filter(Boolean);
    if (!candidates.length) throw new AdapterError("BAIDU_NO_URL", "接口未返回下载地址（可能需要会员或触发账号限制）。");
    const plain = urls.filter((x) => Number(x.encrypt ?? 1) === 0).map((x) => String(x.url)).filter((x) => x.startsWith("https"));
    const plainAny = urls.filter((x) => Number(x.encrypt ?? 1) === 0).map((x) => String(x.url));
    return plain[0] || plainAny[0] || candidates.find((x) => x.startsWith("https")) || candidates[0];
  }

  private async fileMetasDlink(ctx: AdapterContext, cookie: string, fsId: string): Promise<string> {
    const bdstoken = await this.getBdstoken(ctx, cookie);
    const fsids = urlEncode(JSON.stringify([fsId]));
    const url = `https://pan.baidu.com/api/filemetas?dlink=1&fsids=${fsids}&bdstoken=${bdstoken}&clienttype=0&app_id=${APP_ID}&web=1`;
    const j = await ctx.http.getJson<any>(url, { Cookie: cookie, "User-Agent": UA_WEB }, 20000);
    if (j?.errno !== 0) throw baiduError(Number(j?.errno ?? -1), "获取文件 dlink 失败");
    const dlink = j?.info?.[0]?.dlink;
    if (!dlink) throw new AdapterError("BAIDU_NO_DLINK", "未返回下载 dlink。");
    return String(dlink);
  }

  private async deleteFile(ctx: AdapterContext, cookie: string, filePath: string): Promise<void> {
    try {
      const bdstoken = await this.getBdstoken(ctx, cookie);
      const body = `filelist=${urlEncode(JSON.stringify([filePath]))}`;
      await ctx.http.request(
        `https://pan.baidu.com/api/filemanager?async=2&onnest=fail&opera=delete&bdstoken=${bdstoken}&newVerify=1&clienttype=0&app_id=${APP_ID}&web=1`,
        {
          method: "POST",
          headers: { Cookie: cookie, "User-Agent": UA_WEB, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
          body,
          timeoutMs: 15000,
          responseType: "json",
        },
      );
    } catch {}
  }

  async getShareDownloadLinks(ctx: AdapterContext, context: ShareContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const baseCookie = requireCookie(ctx.account);
    const sekey = String(context.raw.sekey || "");
    let authCookie = baseCookie;
    if (sekey && !authCookie.includes("BDCLND=")) authCookie += `; BDCLND=${sekey}`;

    // 建立本次专属的临时子目录，取链成功后清理（locateDownload 返回的 appall 明文链自带签名有效期，删除临时副本不影响下载）
    await this.createDir(ctx, baseCookie, TEMP_BASE_DIR);
    const tempSub = `${TEMP_BASE_DIR}/plume_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    await this.createDir(ctx, baseCookie, tempSub);

    const out: DownloadLinkInfo[] = [];
    const errors: string[] = [];
    for (const it of items) {
      if (it.isDir) continue;
      try {
        const tr = await this.transferOne(ctx, authCookie, context, String(it.meta?.fsId || it.id), tempSub);
        const url = await this.locateDownload(ctx, tr.path, authCookie);
        out.push({
          url,
          fileName: it.name,
          size: it.size || undefined,
          canRange: true,
          headers: { "User-Agent": UA_NETDISK },
        });
      } catch (e: any) {
        errors.push(e?.message || "取链失败");
      }
    }
    // 异步清理临时目录副本，不阻塞下载启动
    void this.deleteFile(ctx, baseCookie, tempSub);

    if (!out.length) {
      throw new AdapterError("BAIDU_DOWNLOAD_FAIL", `未能获取百度下载链接：${errors[0] || "可能需要 SVIP 会员"}。提示：非 SVIP 账号通常会被限速。`);
    }
    return out;
  }

  async listAccountFiles(ctx: AdapterContext, pathOrFolderId: string) {
    const cookie = requireCookie(ctx.account);
    const dir = !pathOrFolderId || pathOrFolderId === "0" || pathOrFolderId === "/" ? "/" : pathOrFolderId;
    const out: RemoteFile[] = [];
    for (let page = 1; page <= 10; page++) {
      const u = `https://pan.baidu.com/api/list?clienttype=0&app_id=${APP_ID}&web=1&order=time&desc=1&dir=${urlEncode(dir)}&num=100&page=${page}`;
      const j = await ctx.http.getJson<any>(u, { Cookie: cookie, "User-Agent": UA_WEB }, 20000);
      if (j?.errno !== 0) throw baiduError(Number(j?.errno ?? -1), "读取百度网盘目录失败");
      const arr: any[] = Array.isArray(j?.list) ? j.list : [];
      for (const it of arr) {
        const isDir = it.isdir === 1 || it.isdir === "1";
        const p = String(it.path || "");
        out.push({
          id: isDir ? p : String(it.fs_id || p),
          parentId: dir,
          name: String(it.server_filename || "文件"),
          isDir,
          size: Number(it.size || 0) || 0,
          modifiedAt: it.server_mtime ? Number(it.server_mtime) * 1000 : undefined,
          provider: "baidu",
          meta: { path: p, fsId: String(it.fs_id || "") },
        });
      }
      if (arr.length < 100) break;
    }
    return { files: out, folderId: dir };
  }

  async getAccountFileDownloadLinks(ctx: AdapterContext, items: RemoteFile[]): Promise<DownloadLinkInfo[]> {
    const cookie = requireCookie(ctx.account);
    const out: DownloadLinkInfo[] = [];
    for (const it of items) {
      if (it.isDir) continue;
      const p = String(it.meta?.path || "");
      let url = "";
      try {
        if (p) url = await this.locateDownload(ctx, p, cookie);
      } catch {}
      if (!url) url = await this.fileMetasDlink(ctx, cookie, String(it.meta?.fsId || it.id));
      out.push({
        url,
        fileName: it.name,
        size: it.size || undefined,
        canRange: true,
        headers: { "User-Agent": UA_NETDISK, Cookie: cookie },
      });
    }
    return out;
  }
}
