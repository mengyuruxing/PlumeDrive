/**
 * 新增网盘适配器契约测试（全部使用 mock HttpClient 与合成数据，不访问真实网盘、不使用真实账号）
 * 覆盖：阿里云盘、天翼云盘、通用直链；以及注册表 / 链接识别 / 分享解析兜底不回退的回归。
 * License: AGPL-3.0-or-later
 */
import { describe, expect, it } from "vitest";
import { AliyunAdapter, normalizeAliyunTargetDir } from "../src/adapters/aligo.js";
import { Telecom189Adapter } from "../src/adapters/telecom189.js";
import { DirectAdapter, guessFileName, isPrivateHostname, normalizeDirectUrl, sanitizeName } from "../src/adapters/direct.js";
import { createAdapterRegistry, listProviderMetas } from "../src/adapters/index.js";
import { detectLinks, extractPwd, hostMatchesProvider, stripToShareUrl } from "../src/detector.js";
import { HttpClient, getHttpContext, probeWithHttpContext, setHttpContext } from "../src/http.js";
import type { AdapterContext } from "../src/adapters/base.js";
import type { StoredAccount } from "../src/types.js";

// ─────────────────────────── 测试夹具 ───────────────────────────

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

type Route = (call: RecordedCall) => { status?: number; json?: unknown; headers?: Record<string, string> } | undefined;

/** 记录所有请求并按 URL 片段匹配返回值的假 HttpClient */
function makeHttp(routes: Route[]): { http: any; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const http = {
    async request(url: string, opts: any = {}) {
      const call: RecordedCall = {
        url,
        method: String(opts.method || "GET").toUpperCase(),
        headers: opts.headers || {},
        body: (() => {
          if (typeof opts.body !== "string") return opts.body;
          try {
            return JSON.parse(opts.body);
          } catch {
            return opts.body;
          }
        })(),
      };
      calls.push(call);
      for (const route of routes) {
        const hit = route(call);
        if (hit) {
          return {
            status: hit.status ?? 200,
            ok: (hit.status ?? 200) >= 200 && (hit.status ?? 200) < 300,
            url,
            headers: hit.headers || {},
            data: hit.json,
          };
        }
      }
      throw new Error(`未预期的请求：${call.method} ${url}`);
    },
    async getJson(url: string, headers?: Record<string, string>, timeoutMs?: number) {
      const r = await http.request(url, { headers, timeoutMs, responseType: "json" });
      return r.data;
    },
    async postJson(url: string, payload: unknown, headers?: Record<string, string>, timeoutMs?: number) {
      const r = await http.request(url, { method: "POST", headers, body: JSON.stringify(payload), timeoutMs, responseType: "json" });
      return r.data;
    },
  };
  return { http, calls };
}

function account(provider: StoredAccount["provider"], secret: Record<string, string>, extra?: Record<string, unknown>): StoredAccount {
  return {
    id: `acc-${provider}`,
    provider,
    label: "测试账号",
    maskedCredential: "",
    authMethod: "token",
    createdAt: 0,
    updatedAt: 0,
    status: "active",
    secret,
    ...(extra ? { extra } : {}),
  };
}

const ctxOf = (http: any, acc?: StoredAccount): AdapterContext => ({ http, account: acc });

// ─────────────────────────── 阿里云盘 ───────────────────────────

const SHARE_KEY = "AbC123xYz";
const SHARE_TOKEN = "synthetic-share-token";

function aliyunRoutes(options: { passcode?: string; wrongPasscode?: boolean; htmlPage?: boolean } = {}) {
  const passcode = options.passcode ?? "";
  return [
    ({ url }: RecordedCall) =>
      /share_link\/get_share_by_anonymous/.test(url)
        ? {
            json: {
              creator_id: "creator-0001",
              creator_name: "测试分享者",
              share_name: "合成测试分享",
              drive_id: "drive-0001",
              file_count: 3,
            },
          }
        : undefined,
    ({ url, body }: RecordedCall) => {
      if (!/\/v2\/share_link\/get_share_token$/.test(url)) return undefined;
      const got = String((body as any)?.share_pwd ?? "");
      if (options.wrongPasscode || (passcode && got !== passcode)) {
        return { status: 400, json: { code: "SharePwdWrong", message: "password wrong" } };
      }
      return { json: { share_token: SHARE_TOKEN, expires_in: 7200 } };
    },
    ({ url, headers }: RecordedCall) => {
      if (!/file\/list_by_share$/.test(url)) return undefined;
      // 没带正确 share_token 的列目录请求一律按「令牌无效」拒绝
      if (headers["x-share-token"] !== SHARE_TOKEN) {
        return { status: 401, json: { code: "ShareLinkTokenInvalid", message: "invalid share token" } };
      }
      return undefined;
    },
  ];
}

/** list_by_share 的完整路由：按 parent_file_id 返回根目录或子目录，并模拟一页 next_marker */
function aliyunListRoute(): Route {
  return ({ url, body }: RecordedCall) => {
    if (!/file\/list_by_share$/.test(url)) return undefined;
    const parent = String((body as any)?.parent_file_id || "root");
    if (parent === "root") {
      return {
        json: {
          items: [
            { file_id: "folder-1", name: "文档目录", type: "folder", updated_at: "2026-01-02T03:04:05.000Z" },
            { file_id: "file-1", name: "说明.txt", type: "file", size: 1234, category: "doc", updated_at: "2026-01-03T00:00:00.000Z" },
            { file_id: "file-2", name: "安装包.zip", type: "file", size: 987654321, category: "zip", mime_type: "application/zip" },
            { file_id: "hidden", name: "The hidden folder", type: "folder_set_hidden" },
          ],
          next_marker: "",
          drive_id: "share-drive-1",
        },
      };
    }
    if (parent === "folder-1") {
      return {
        json: {
          items: [{ file_id: "file-3", name: "子目录里的视频.mp4", type: "file", size: 42 }],
          next_marker: "",
        },
      };
    }
    return { json: { items: [], next_marker: "" } };
  };
}

describe("阿里云盘适配器（mock 契约）", () => {
  it("免登录解析分享：识别分享 ID、4 位提取码，过滤隐藏占位条目，并缓存 share_token 供取直链使用", async () => {
    const { http, calls } = makeHttp([...aliyunRoutes({ passcode: "a1b2" }), aliyunListRoute()]);
    const ad = new AliyunAdapter();
    const parsed = await ad.parseShare(ctxOf(http), "https://www.alipan.com/s/AbC123xYz?code=a1b2");

    expect(parsed.title).toBe("合成测试分享");
    expect(parsed.owner).toBe("测试分享者");
    expect(parsed.files.map((f) => f.name)).toEqual(["文档目录", "说明.txt", "安装包.zip"]);
    expect(parsed.files[0].isDir).toBe(true);
    expect(parsed.files[1].size).toBe(1234);
    expect(parsed.context.provider).toBe("aliyun");
    expect(parsed.context.shareKey).toBe(SHARE_KEY);
    expect(parsed.context.pwd).toBe("a1b2");
    expect(parsed.context.raw.shareToken).toBe(SHARE_TOKEN);

    // 提取码必须原样带到 get_share_token
    const tokenCall = calls.find((c) => /get_share_token$/.test(c.url));
    expect(tokenCall?.body).toEqual({ share_id: SHARE_KEY, share_pwd: "a1b2" });
  });

  it("分享目录分页：一次性拉完 next_marker 指向的下一页", async () => {
    let page = 0;
    const { http } = makeHttp([
      ...aliyunRoutes(),
      ({ url, body }: RecordedCall) => {
        if (!/file\/list_by_share$/.test(url)) return undefined;
        if ((body as any)?.parent_file_id !== "root") return { json: { items: [], next_marker: "" } };
        page += 1;
        return page === 1
          ? { json: { items: [{ file_id: "p1", name: "第一页.txt", type: "file", size: 1 }], next_marker: "marker-2" } }
          : { json: { items: [{ file_id: "p2", name: "第二页.txt", type: "file", size: 2 }], next_marker: "" } };
      },
    ]);
    const parsed = await new AliyunAdapter().parseShare(ctxOf(http), `https://www.alipan.com/s/${SHARE_KEY}`);
    expect(parsed.files.map((f) => f.name)).toEqual(["第一页.txt", "第二页.txt"]);
  });

  it("提取码错误抛 SHARE_PWD_WRONG，分享不存在抛 ALIYUN_SHARE_NOT_FOUND", async () => {
    const wrong = makeHttp([...aliyunRoutes({ passcode: "a1b2" }), aliyunListRoute()]);
    await expect(new AliyunAdapter().parseShare(ctxOf(wrong.http), `https://www.alipan.com/s/${SHARE_KEY}`, "zzzz")).rejects.toMatchObject({
      code: "SHARE_PWD_WRONG",
    });

    const missing = makeHttp([
      () => ({ status: 404, json: { code: "NotFound.ShareLink", message: "not found" } }),
    ]);
    await expect(new AliyunAdapter().parseShare(ctxOf(missing.http), `https://www.alipan.com/s/${SHARE_KEY}`)).rejects.toMatchObject({
      code: "ALIYUN_SHARE_NOT_FOUND",
    });
  });

  it("分享直链：用 x-share-token 取下载地址，并带上阿里云盘 Referer 防盗链请求头", async () => {
    const { http, calls } = makeHttp([
      ...aliyunRoutes(),
      aliyunListRoute(),
      ({ url }: RecordedCall) =>
        /get_share_link_download_url$/.test(url)
          ? { json: { download_url: "https://cdn.example.com/redirect?id=synthetic-0001" } }
          : undefined,
    ]);
    const ad = new AliyunAdapter();
    const parsed = await ad.parseShare(ctxOf(http), `https://www.alipan.com/s/${SHARE_KEY}`);
    const links = await ad.getShareDownloadLinks(ctxOf(http), { ...parsed.context, shareId: "" }, parsed.files.filter((f) => !f.isDir));

    expect(links).toHaveLength(2);
    expect(links[0].url).toBe("https://cdn.example.com/redirect?id=synthetic-0001");
    expect(links[0].headers?.Referer).toBe("https://www.aliyundrive.com/");
    const dlCall = calls.find((c) => /get_share_link_download_url$/.test(c.url));
    expect(dlCall?.headers["x-share-token"]).toBe(SHARE_TOKEN);
    expect((dlCall?.body as any).file_id).toBe("file-1");
  });

  it("页内直链接口被风控拒绝时给出明确提示，不返回空链接", async () => {
    const { http } = makeHttp([
      ...aliyunRoutes(),
      aliyunListRoute(),
      ({ url }: RecordedCall) =>
        /get_share_link_download_url$/.test(url) ? { status: 403, json: { code: "Forbidden", message: "denied" } } : undefined,
    ]);
    const ad = new AliyunAdapter();
    const parsed = await ad.parseShare(ctxOf(http), `https://www.alipan.com/s/${SHARE_KEY}`);
    await expect(
      ad.getShareDownloadLinks(ctxOf(http), parsed.context, [parsed.files.find((f) => f.name === "说明.txt")!]),
    ).rejects.toMatchObject({ code: "ALIYUN_DOWNLOAD_URL_FAILED" });
  });

  it("账号校验：refresh_token 换 access_token 后读取用户信息；无凭证时不发请求直接提示", async () => {
    const { http, calls } = makeHttp([
      ({ url }: RecordedCall) =>
        /\/v2\/account\/token$/.test(url) ? { json: { access_token: "synthetic-access-token", refresh_token: "rotated", expires_in: 7200 } } : undefined,
      ({ url, headers }: RecordedCall) =>
        /\/v2\/user\/get$/.test(url) && headers.Authorization === "Bearer synthetic-access-token"
          ? { json: { nick_name: "测试用户", default_drive_id: "drive-0001" } }
          : undefined,
    ]);
    const ad = new AliyunAdapter();
    const ok = await ad.validateAccount(ctxOf(http, account("aliyun", { refreshToken: "synthetic-refresh-token" })));
    expect(ok.ok).toBe(true);
    expect(ok.nickname).toBe("测试用户");

    const before = calls.length;
    const none = await ad.validateAccount(ctxOf(http, account("aliyun", {})));
    expect(none.ok).toBe(false);
    expect(calls.length).toBe(before);
  });

  it("转存：读取默认 drive 后逐个 copy，失败项计入提示", async () => {
    const { http, calls } = makeHttp([
      ...aliyunRoutes(),
      aliyunListRoute(),
      ({ url }: RecordedCall) =>
        /\/v2\/user\/get$/.test(url) ? { json: { nick_name: "u", default_drive_id: "drive-0001" } } : undefined,
      ({ url }: RecordedCall) => {
        if (/\/v2\/account\/token$/.test(url)) return { json: { access_token: "synthetic-access-token", expires_in: 7200 } };
        if (/\/v2\/file\/copy$/.test(url)) return undefined;
        return undefined;
      },
    ]);
    // 同一个 mock 里精确区分 copy 的成/败
    const originalRequest = http.request;
    http.request = async (url: string, opts: any) => {
      if (/\/v2\/file\/copy$/.test(url)) {
        calls.push({ url, method: "POST", headers: opts.headers || {}, body: JSON.parse(opts.body) });
        const fileName = JSON.parse(opts.body).file_id;
        if (fileName === "file-2") return { status: 403, ok: false, url, headers: {}, data: { code: "Forbidden", message: "denied" } };
        return { status: 200, ok: true, url, headers: {}, data: { file_id: "copied-1", async_task_id: "task-1" } };
      }
      return originalRequest(url, opts);
    };

    const ad = new AliyunAdapter();
    const parsed = await ad.parseShare(ctxOf(http), `https://www.alipan.com/s/${SHARE_KEY}`);
    const acc = account("aliyun", { accessToken: "synthetic-access-token" }, { driveId: "drive-0001" });
    const result = await ad.saveShareItems(ctxOf(http, acc), parsed.context, parsed.files.filter((f) => !f.isDir), "root");

    expect(result.savedCount).toBe(1);
    expect(result.ok).toBe(false);
    expect(result.message).toContain("安装包.zip");
    const copyCalls = calls.filter((c) => /\/v2\/file\/copy$/.test(c.url));
    expect(copyCalls).toHaveLength(2);
    expect((copyCalls[0].body as any).to_drive_id).toBe("drive-0001");
    expect((copyCalls[0].body as any).to_parent_file_id).toBe("root");
  });

  it("链接识别：aliyundrive / alipan 两种域名、分享码与「提取码:」文案", () => {
    const [a] = detectLinks("阿里云盘 https://www.alipan.com/s/AbC123xYz 提取码: a1b2");
    expect(a.provider).toBe("aliyun");
    expect(a.pwd).toBe("a1b2");
    const [b] = detectLinks("https://www.aliyundrive.com/s/XyZ9876?code=Zz99");
    expect(b.provider).toBe("aliyun");
    expect(b.pwd).toBe("Zz99");
    // 非阿里域名的 code= 参数不能被误当提取码
    const [c] = detectLinks("https://pan.baidu.com/s/1AbCdEfGh?code=abcd");
    expect(c.provider).toBe("baidu");
    expect(c.pwd).toBeUndefined();
    expect(stripToShareUrl("看这个 alipan.com/s/AbC123 谢谢")).toBe("https://alipan.com/s/AbC123");
  });
});

// ─────────────────────────── 天翼云盘 ───────────────────────────

function telecomRoutes(options: { passcode?: string; wrongPasscode?: boolean } = {}) {
  const passcode = options.passcode ?? "";
  return [
    ({ url }: RecordedCall) =>
      /getShareInfoByCodeV2\.action/.test(url) ? { json: { res_code: 0, shareId: "synthetic-share-id", fileName: "天翼测试分享", shareUser: "小明" } } : undefined,
    ({ url, body }: RecordedCall) => {
      if (!/listShareDir\.action/.test(url)) return undefined;
      const form = String(body || "");
      const got = /(?:^|&)accessCode=([^&]*)/.exec(form)?.[1] || "";
      if (options.wrongPasscode || (passcode && got !== passcode)) {
        return { json: { res_code: 1, res_message: "访问码错误" } };
      }
      const isSub = /fileId=sub-1(?:&|$)/.test(form);
      return {
        json: {
          res_code: 0,
          fileListAO: isSub
            ? {
                count: 1,
                folderList: [],
                fileList: [{ id: "inner-1", name: "深层文件.bin", size: 2048, isFolder: 0 }],
              }
            : {
                count: 3,
                folderList: [{ id: "sub-1", name: "子文件夹", isFolder: 1 }],
                fileList: [
                  { id: "f-1", name: "报告.pdf", size: 1024, isFolder: 0, icon: "pdf" },
                  { id: "f-2", name: "演示.mp4", size: 4096, isFolder: 0, icon: "video" },
                ],
              },
        },
      };
    },
  ];
}

describe("天翼云盘适配器（mock 契约）", () => {
  it("解析分享：code= 是分享码不是提取码；提取码放在表单 accessCode 里发送", async () => {
    const { http, calls } = makeHttp(telecomRoutes({ passcode: "xy78" }));
    const ad = new Telecom189Adapter();
    const parsed = await ad.parseShare(ctxOf(http), "https://cloud.189.cn/web/share?code=Ab12Cd34", "xy78");

    expect(parsed.context.shareKey).toBe("Ab12Cd34");
    expect(parsed.context.raw.shareId).toBe("synthetic-share-id");
    expect(parsed.title).toBe("天翼测试分享");
    expect(parsed.files.map((f) => [f.name, f.isDir])).toEqual([
      ["子文件夹", true],
      ["报告.pdf", false],
      ["演示.mp4", false],
    ]);
    const list = calls.filter((c) => /listShareDir\.action/.test(c.url));
    expect(String(list[0].body)).toContain("accessCode=xy78");
    expect(String(list[0].body)).toContain("shareId=synthetic-share-id");
  });

  it("子目录层级保留：listShareChildren 用 fileId 作为父目录", async () => {
    const { http, calls } = makeHttp(telecomRoutes());
    const ad = new Telecom189Adapter();
    const parsed = await ad.parseShare(ctxOf(http), "https://cloud.189.cn/web/share?code=Ab12Cd34");
    const children = await ad.listShareChildren(ctxOf(http), { ...parsed.context }, "sub-1");
    expect(children.map((c) => c.name)).toEqual(["深层文件.bin"]);
    expect(calls.some((c) => /listShareDir\.action/.test(c.url) && String(c.body).includes("fileId=sub-1"))).toBe(true);
  });

  it("提取码错误抛 SHARE_PWD_WRONG，缺失提取码抛 SHARE_PWD_REQUIRED", async () => {
    const wrong = makeHttp(telecomRoutes({ passcode: "xy78" }));
    await expect(new Telecom189Adapter().parseShare(ctxOf(wrong.http), "https://cloud.189.cn/web/share?code=Ab12Cd34", "zz78")).rejects.toMatchObject({
      code: "SHARE_PWD_WRONG",
    });
    const missing = makeHttp(telecomRoutes({ passcode: "xy78" }));
    await expect(new Telecom189Adapter().parseShare(ctxOf(missing.http), "https://cloud.189.cn/web/share?code=Ab12Cd34")).rejects.toMatchObject({
      code: "SHARE_PWD_REQUIRED",
    });
  });

  it("个人盘直链需要登录态：未登录给 AUTH_REQUIRED；登录后读取顶层 downloadUrl 并带 Cookie", async () => {
    const { http } = makeHttp([
      ...telecomRoutes(),
      ({ url }: RecordedCall) => (/getFileInfo\.action/.test(url) ? { json: { downloadUrl: "//dl.example.com/synthetic" } } : undefined),
    ]);
    const ad = new Telecom189Adapter();
    const file: RemoteFile = { id: "f-1", name: "报告.pdf", isDir: false, size: 10, provider: "aligo", meta: { fileId: "f-1" } };
    await expect(ad.getAccountFileDownloadLinks(ctxOf(http), [file])).rejects.toMatchObject({ code: "AUTH_REQUIRED" });

    const acc = account("aligo", { cookie: "COOKIE_LOGIN_USER=synthetic-user; JSESSIONID=synthetic-session" });
    const links = await ad.getAccountFileDownloadLinks(ctxOf(http, acc), [file]);
    expect(links[0].url).toBe("https://dl.example.com/synthetic");
    expect(links[0].headers?.Cookie).toContain("COOKIE_LOGIN_USER");
  });

  it("个人盘目录：根目录统一用 -11，并返回 folderId 以便逐级下钻", async () => {
    let calledUrl = "";
    const { http } = makeHttp([
      ({ url }: RecordedCall) => {
        calledUrl = url;
        return {
          json: {
            res_code: 0,
            fileListAO: { count: 1, folderList: [], fileList: [{ id: "d-1", name: "我的文件.txt", size: 10, isFolder: 0 }] },
          },
        };
      },
    ]);
    const acc = account("aligo", { cookie: "COOKIE_LOGIN_USER=synthetic-user" });
    const res = await new Telecom189Adapter().listAccountFiles(ctxOf(http, acc), "/");
    expect(res.folderId).toBe("-11");
    expect(calledUrl).toContain("folderId=-11");
    expect(res.files[0].name).toBe("我的文件.txt");
  });

  it("链接识别：web/share?code= 与 /t/ 短链，?pwd= 才算提取码", () => {
    const [a] = detectLinks("https://cloud.189.cn/web/share?code=Ab12Cd34");
    expect(a.provider).toBe("aligo");
    expect(a.pwd).toBeUndefined();
    const [b] = detectLinks("天翼云盘 cloud.189.cn/t/AbCd1234x 提取码: xy78");
    expect(b.provider).toBe("aligo");
    expect(b.pwd).toBe("xy78");
    const [c] = detectLinks("https://cloud.189.cn/web/share?code=Ab12Cd34&pwd=zz99");
    expect(c.pwd).toBe("zz99");
    expect(extractPwd("天翼云盘 提取码：xy78")).toBe("xy78");
  });
});

// ─────────────────────────── 通用直链 ───────────────────────────

describe("通用直链适配器（mock 契约）", () => {
  it("HEAD 可用时直接取大小/文件名；HEAD 被拒时用 Range 探测拿总大小", async () => {
    const { http, calls } = makeHttp([
      ({ url, method }: RecordedCall) =>
        method === "HEAD" && /head-ok/.test(url)
          ? { headers: { "content-length": "1048576", "accept-ranges": "bytes", "content-type": "application/zip", "content-disposition": "attachment; filename*=UTF-8''%E6%B5%8B%E8%AF%95.zip" } }
          : undefined,
      ({ url, method }: RecordedCall) => (method === "HEAD" && /head-blocked/.test(url) ? { status: 405 } : undefined),
      ({ url, method }: RecordedCall) =>
        method === "GET" && /head-blocked/.test(url)
          ? { status: 206, headers: { "content-range": "bytes 0-2047/7340032", "content-type": "video/mp4" } }
          : undefined,
    ]);
    const ad = new DirectAdapter();
    const a = await ad.parseShare(ctxOf(http), "https://cdn.example.com/files/head-ok");
    expect(a.files[0].size).toBe(1048576);
    expect(a.files[0].name).toBe("测试.zip");
    expect(a.files[0].mimeType).toBe("application/zip");

    const b = await ad.parseShare(ctxOf(http), "https://cdn.example.com/files/head-blocked/演示.mp4");
    expect(b.files[0].size).toBe(7340032);
    expect(b.files[0].name).toBe("演示.mp4");
    expect(b.files[0].meta?.canRange).toBe(true);
    expect(calls.some((c) => c.method === "GET")).toBe(true);
  });

  it("HTML 页面拒绝解析；401/403/404 有明确错误码", async () => {
    const ad = new DirectAdapter();
    const html = makeHttp([
      ({ method }: RecordedCall) => (method === "HEAD" ? { status: 405 } : undefined),
      ({ method }: RecordedCall) => (method === "GET" ? { headers: { "content-type": "text/html; charset=utf-8" } } : undefined),
    ]);
    await expect(ad.parseShare(ctxOf(html.http), "https://example.com/share/page")).rejects.toMatchObject({ code: "DIRECT_IS_HTML" });

    const react = (status: number) =>
      makeHttp([
        ({ method }: RecordedCall) => (method === "HEAD" ? { status } : undefined),
        ({ method }: RecordedCall) => (method === "GET" ? { status } : undefined),
      ]);
    await expect(ad.parseShare(ctxOf(react(403).http), "https://example.com/a.bin")).rejects.toMatchObject({ code: "DIRECT_FORBIDDEN" });
    await expect(ad.parseShare(ctxOf(react(404).http), "https://example.com/a.bin")).rejects.toMatchObject({ code: "DIRECT_NOT_FOUND" });
  });

  it("链接与文件名规整：拒绝非 http(s)、拒绝凭据、清洗非法文件名", () => {
    expect(() => normalizeDirectUrl("ftp://example.com/a.bin")).toThrow();
    expect(() => normalizeDirectUrl("https://user:pass@example.com/a.bin")).toThrow();
    expect(normalizeDirectUrl("cdn.example.com/a.bin")).toBe("https://cdn.example.com/a.bin");
    expect(sanitizeName('a/b:c*?"<>|.txt')).toBe("a_b_c______.txt");
    expect(guessFileName("https://example.com/dir/%E6%8A%A5%E5%91%8A.pdf")).toBe("报告.pdf");
    expect(guessFileName("https://example.com/download?id=1")).toBe("download");
  });

  it("解析出的文件可直接换回下载直链（保持原样，交给下载器）", async () => {
    const { http } = makeHttp([
      ({ method }: RecordedCall) =>
        method === "HEAD" ? { headers: { "content-length": "42", "accept-ranges": "bytes" } } : undefined,
    ]);
    const ad = new DirectAdapter();
    const parsed = await ad.parseShare(ctxOf(http), "https://example.com/a.bin");
    const links = await ad.getShareDownloadLinks(ctxOf(http), parsed.context, parsed.files);
    expect(links).toHaveLength(1);
    expect(links[0].url).toBe("https://example.com/a.bin");
    expect(links[0].fileName).toBe("a.bin");
  });
});

// ─────────────────────────── 注册表 ───────────────────────────

describe("适配器注册表", () => {
  it("阿里云盘 / 天翼云盘 / 直链 都已注册，且不会挤掉原有网盘", async () => {
    const registry = await createAdapterRegistry();
    for (const id of ["quark", "uc", "pan123", "pan115", "baidu", "xunlei", "c139", "lanzou", "ilanzou", "guangya", "aliyun", "aligo", "gdrive", "onedrive", "openlist", "webdav", "direct"]) {
      expect(registry.has(id as any)).toBe(true);
    }
    const metas = listProviderMetas(registry);
    const ids = metas.map((m) => m.id);
    expect(ids).toContain("aliyun");
    expect(ids).toContain("aligo");
    expect(ids[ids.length - 1]).toBe("direct");
    // 能力声明与实际实现一致
    expect(registry.get("aliyun")!.meta.capabilities.parseShare).toBe(true);
    expect(registry.get("aligo")!.meta.capabilities.saveShare).toBe(false);
    expect(registry.get("direct")!.meta.authMethods).toEqual(["none"]);
  });

  it("未在排序表里的适配器也会出现在列表中（新增 provider 不会被静默隐藏）", async () => {
    const registry = await createAdapterRegistry();
    const meta = registry.get("aliyun")!.meta;
    registry.set("future-pan" as any, { meta: { ...meta, id: "future-pan" as any, shortName: "FuturePan" } } as any);
    const ids = listProviderMetas(registry).map((m) => m.id as string);
    expect(ids).toContain("future-pan");
  });
});

// ─────────────────────────── 审查修复回归：阿里云盘 ───────────────────────────

describe("阿里云盘修复回归（凭证解析 / 真实 drive_id / 默认转存目录 / 错误边界）", () => {
  const tokenRoute: Route = ({ url }) =>
    /\/v2\/account\/token$/.test(url)
      ? { json: { access_token: "synthetic-access-token", refresh_token: "synthetic-refresh-token", expires_in: 7200 } }
      : undefined;
  const userRoute: Route = ({ url, headers }) =>
    /\/v2\/user\/get$/.test(url) && headers.Authorization === "Bearer synthetic-access-token"
      ? { json: { nick_name: "测试用户", default_drive_id: "drive-default-1", resource_drive_id: "drive-resource-1" } }
      : undefined;

  it("Cookie 粘贴 refresh_token= / 裸 refresh_token / 整段 JSON 都走刷新；access_token 直接使用", async () => {
    const variants: Array<{ name: string; secret: Record<string, string>; expectRefresh: boolean }> = [
      { name: "refresh_token Cookie", secret: { cookie: "refresh_token=synthetic-refresh-token" }, expectRefresh: true },
      { name: "裸 refresh_token", secret: { cookie: "synthetic-refresh-token" }, expectRefresh: true },
      { name: "整段 token JSON", secret: { cookie: JSON.stringify({ refresh_token: "synthetic-refresh-token" }) }, expectRefresh: true },
      { name: "secret.token 整段 JSON", secret: { token: JSON.stringify({ refresh_token: "synthetic-refresh-token", access_token: "ignored" }) }, expectRefresh: true },
      { name: "access_token Cookie", secret: { cookie: "access_token=synthetic-access-token" }, expectRefresh: false },
    ];
    for (const v of variants) {
      const { http, calls } = makeHttp([tokenRoute, userRoute]);
      const ad = new AliyunAdapter();
      const res = await ad.validateAccount(ctxOf(http, account("aliyun", v.secret)));
      expect(res.ok, v.name).toBe(true);
      const tokenCalls = calls.filter((c) => /\/v2\/account\/token$/.test(c.url));
      expect(tokenCalls.length, v.name).toBe(v.expectRefresh ? 1 : 0);
      if (v.expectRefresh) {
        expect((tokenCalls[0].body as any)?.refresh_token).toBe("synthetic-refresh-token");
      }
    }
  });

  it("个人盘列表与取直链使用真实 resource_drive_id，不再使用非法的字符串 resource", async () => {
    const { http, calls } = makeHttp([
      tokenRoute,
      userRoute,
      ({ url }: RecordedCall) =>
        /\/adrive\/v2\/file\/list$/.test(url)
          ? { json: { items: [{ file_id: "own-1", name: "个人文件.txt", type: "file", size: 12, parent_file_id: "root" }], next_marker: "" } }
          : undefined,
      ({ url }: RecordedCall) =>
        /\/v2\/file\/get_download_url$/.test(url) ? { json: { url: "https://cdn.example.com/own-1" } } : undefined,
    ]);
    const ad = new AliyunAdapter();
    const acc = account("aliyun", { refreshToken: "synthetic-refresh-token" });
    const list = await ad.listAccountFiles(ctxOf(http, acc), "/");
    expect(list.folderId).toBe("root");
    expect(list.files[0].name).toBe("个人文件.txt");
    const listCall = calls.find((c) => /\/adrive\/v2\/file\/list$/.test(c.url));
    expect((listCall?.body as any)?.drive_id).toBe("drive-resource-1");
    const links = await ad.getAccountFileDownloadLinks(ctxOf(http, acc), list.files);
    expect(links[0].url).toBe("https://cdn.example.com/own-1");
    const dlCall = calls.find((c) => /\/v2\/file\/get_download_url$/.test(c.url));
    expect((dlCall?.body as any)?.drive_id).toBe("drive-resource-1");
  });

  it("转存默认目标 0 / 空 / / 都归一化为 root（不再把 0 传给 to_parent_file_id）", async () => {
    expect(normalizeAliyunTargetDir("0")).toBe("root");
    expect(normalizeAliyunTargetDir("")).toBe("root");
    expect(normalizeAliyunTargetDir("/")).toBe("root");
    expect(normalizeAliyunTargetDir("folder-other")).toBe("folder-other");
    for (const target of ["0", "", "/"]) {
      const { http, calls } = makeHttp([
        tokenRoute,
        userRoute,
        ({ url }: RecordedCall) => (/\/v2\/file\/copy$/.test(url) ? { json: { file_id: "copied-1" } } : undefined),
      ]);
      const ad = new AliyunAdapter();
      const acc = account("aliyun", { refreshToken: "synthetic-refresh-token" });
      const context = { provider: "aliyun", shareKey: "share-1", raw: { shareToken: "cached-token", shareTokenExpiresAt: Date.now() + 3600_000, driveId: "" } };
      const item: RemoteFile = { id: "file-1", name: "a.txt", isDir: false, size: 1, provider: "aliyun", meta: { fileId: "file-1" } };
      const result = await ad.saveShareItems(ctxOf(http, acc), context as any, [item], target);
      expect(result.ok, `target=${JSON.stringify(target)}`).toBe(true);
      expect(result.targetDir, `target=${JSON.stringify(target)}`).toBe("root");
      const copyCall = calls.find((c) => /\/v2\/file\/copy$/.test(c.url));
      expect((copyCall?.body as any)?.to_parent_file_id, `target=${JSON.stringify(target)}`).toBe("root");
    }
  });

  it("HTTP 4xx/5xx 但 JSON 没有错误码时不能当作成功", async () => {
    const { http } = makeHttp([
      tokenRoute,
      ({ url }: RecordedCall) => (/\/v2\/user\/get$/.test(url) ? { status: 502, json: { message: "bad gateway" } } : undefined),
    ]);
    const res = await new AliyunAdapter().validateAccount(ctxOf(http, account("aliyun", { refreshToken: "synthetic-refresh-token" })));
    expect(res.ok).toBe(false);
  });

  it("shareKeyFromUrl 严格校验阿里云盘域名，查询串里的阿里链接不会被当作分享", () => {
    const ad = new AliyunAdapter();
    expect(ad.shareKeyFromUrl("https://www.alipan.com/s/AbCd1234")).toBe("AbCd1234");
    expect(() => ad.shareKeyFromUrl("https://evil.com/?u=https://www.alipan.com/s/AbCd1234")).toThrow();
    expect(() => ad.shareKeyFromUrl("https://example.com/s/AbCd1234")).toThrow();
  });

  it("分享目录超过分页上限时返回 warnings 而不是静默截断", async () => {
    const { http } = makeHttp([
      ...aliyunRoutes(),
      ({ url }: RecordedCall) => {
        if (!/file\/list_by_share$/.test(url)) return undefined;
        return { json: { items: [{ file_id: "f-1", name: "分页文件.txt", type: "file", size: 1 }], next_marker: "next-page" } };
      },
    ]);
    const parsed = await new AliyunAdapter().parseShare(ctxOf(http), `https://www.alipan.com/s/${SHARE_KEY}`);
    expect(parsed.files.length).toBe(30);
    expect(parsed.warnings?.length).toBe(1);
    expect(parsed.warnings?.[0]).toContain("3000");
  });

  it("转存批量中途 token 过期：只刷新并重试当前项，不重复 copy、不多计 savedCount", async () => {
    const copyBodies: any[] = [];
    let tokenCalls = 0;
    const { http } = makeHttp([
      ({ url }: RecordedCall) => {
        if (/\/v2\/account\/token$/.test(url)) {
          tokenCalls += 1;
          return { json: { access_token: `token-${tokenCalls}`, refresh_token: "synthetic-refresh-token", expires_in: 7200 } };
        }
        return undefined;
      },
      ({ url }: RecordedCall) =>
        /\/v2\/user\/get$/.test(url)
          ? { json: { nick_name: "测试用户", default_drive_id: "drive-default-1", resource_drive_id: "drive-resource-1" } }
          : undefined,
      ({ url, headers, body }: RecordedCall) => {
        if (!/\/v2\/file\/copy$/.test(url)) return undefined;
        copyBodies.push({ ...(body as any), auth: headers.Authorization });
        const fileId = String((body as any)?.file_id || "");
        // 第 2 个文件在第 1 次 token 下返回 401，模拟批量中途 token 过期
        if (fileId === "file-2" && headers.Authorization === "Bearer token-1") {
          return { status: 401, json: { code: "AccessTokenInvalid", message: "token expired" } };
        }
        return { json: { file_id: `copied-${fileId}` } };
      },
    ]);
    const ad = new AliyunAdapter();
    const acc = account("aliyun", { refreshToken: "synthetic-refresh-token" });
    const context = { provider: "aliyun", shareKey: "share-1", raw: { shareToken: "cached-token", shareTokenExpiresAt: Date.now() + 3600_000, driveId: "" } };
    const items: RemoteFile[] = [
      { id: "file-1", name: "a.txt", isDir: false, size: 1, provider: "aliyun", meta: { fileId: "file-1" } },
      { id: "file-2", name: "b.txt", isDir: false, size: 1, provider: "aliyun", meta: { fileId: "file-2" } },
    ];
    const result = await ad.saveShareItems(ctxOf(http, acc), context as any, items, "0");
    expect(result.ok).toBe(true);
    expect(result.savedCount).toBe(2);
    expect(result.message).toContain("2");
    expect(tokenCalls).toBe(2); // 初始 token + 中途刷新一次
    const file1Copies = copyBodies.filter((b) => b.file_id === "file-1");
    const file2Copies = copyBodies.filter((b) => b.file_id === "file-2");
    expect(file1Copies).toHaveLength(1); // 已成功的文件绝不重复 copy
    expect(file2Copies).toHaveLength(2); // 失败项刷新 token 后只重试自身一次
    expect(file2Copies[0].auth).toBe("Bearer token-1");
    expect(file2Copies[1].auth).toBe("Bearer token-2");
    expect(result.targetDir).toBe("root");
  });

  it("普通 Cookie 串不会被误当成裸 refresh_token 去请求 /v2/account/token", async () => {
    const { http, calls } = makeHttp([]);
    const res = await new AliyunAdapter().validateAccount(ctxOf(http, account("aliyun", { cookie: "ctoken=abc; foo=bar; language=zh" })));
    expect(res.ok).toBe(false);
    expect(calls.length).toBe(0);
  });

  it("阿里云盘防御性边界：传入其它网盘账号时不使用其凭证", async () => {
    const { http, calls } = makeHttp([]);
    const quarkAcc = account("quark", { cookie: "__pus=quark; __puus=quark2", refreshToken: "should-not-use" });
    const res = await new AliyunAdapter().validateAccount(ctxOf(http, quarkAcc));
    expect(res.ok).toBe(false);
    expect(calls.length).toBe(0);
  });
});

// ─────────────────────────── 审查修复回归：天翼云盘 ───────────────────────────

describe("天翼云盘修复回归（登录态校验 / 取直链字段 / 分享 Cookie / 分享下载提示）", () => {
  const successRoutes = (): Route[] => [
    ...telecomRoutes(),
    ({ url, headers }: RecordedCall) =>
      /getUserInfoForPortal\.action$/.test(url) && String(headers.Cookie || "").includes("COOKIE_LOGIN_USER")
        ? { json: { res_code: 0, userInfo: { loginName: "synthetic_user", nickName: "合成天翼用户" } } }
        : undefined,
  ];
  const acc = account("aligo", { cookie: "COOKIE_LOGIN_USER=synthetic-user; JSESSIONID=synthetic-session" });

  it("校验账号：HTTP 400 / 错误字段 / 缺少登录标识都判失败；res_code=0 或兼容无 res_code 且有 loginName 才通过", async () => {
    const ad = new Telecom189Adapter();
    const http400 = makeHttp([({ url }: RecordedCall) =>
      /getUserInfoForPortal\.action$/.test(url) ? { status: 400, json: { errorCode: "invalid_session", errorMsg: "登录失效" } } : undefined,
    ]);
    expect((await ad.validateAccount(ctxOf(http400.http, acc))).ok).toBe(false);

    const errorFieldNoCode = makeHttp([({ url }: RecordedCall) =>
      /getUserInfoForPortal\.action$/.test(url) ? { json: { errorCode: "InvalidSessionKey", errorMsg: "invalid" } } : undefined,
    ]);
    expect((await ad.validateAccount(ctxOf(errorFieldNoCode.http, acc))).ok).toBe(false);

    // 兼容处理（待真机确认）：真实成功响应若没有 res_code，只要没有错误字段且存在 loginName 就接受
    const legacyNoResCode = makeHttp([({ url }: RecordedCall) =>
      /getUserInfoForPortal\.action$/.test(url) ? { json: { loginName: "legacy_user", nickName: "兼容用户" } } : undefined,
    ]);
    const legacy = await ad.validateAccount(ctxOf(legacyNoResCode.http, acc));
    expect(legacy.ok).toBe(true);
    expect(legacy.nickname).toBe("兼容用户");

    const noIdentity = makeHttp([({ url }: RecordedCall) =>
      /getUserInfoForPortal\.action$/.test(url) ? { json: { res_code: 0, userInfo: {} } } : undefined,
    ]);
    expect((await ad.validateAccount(ctxOf(noIdentity.http, acc))).ok).toBe(false);

    const ok = await ad.validateAccount(ctxOf(makeHttp(successRoutes()).http, acc));
    expect(ok.ok).toBe(true);
    expect(ok.nickname).toBe("合成天翼用户");

    const noCookie = await ad.validateAccount(ctxOf(makeHttp([]).http, account("aligo", {})));
    expect(noCookie.ok).toBe(false);
  });

  it("分享目录：HTTP 400 / 缺失 res_code 时报错，绝不静默当成空目录", async () => {
    const ad = new Telecom189Adapter();
    const http400 = makeHttp([({ url }: RecordedCall) =>
      /getShareInfoByCodeV2\.action/.test(url) ? { status: 400, json: { errorCode: "x", errorMsg: "请先登录" } } : undefined,
    ]);
    await expect(ad.parseShare(ctxOf(http400.http), "https://cloud.189.cn/web/share?code=Synthetic189")).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    });

    const missingCode = makeHttp([({ url }: RecordedCall) =>
      /getShareInfoByCodeV2\.action/.test(url) ? { json: { shareId: "share-1", fileName: "缺 res_code" } } : undefined,
    ]);
    await expect(ad.parseShare(ctxOf(missingCode.http), "https://cloud.189.cn/web/share?code=Synthetic189")).rejects.toMatchObject({
      code: "TELECOM_SHARE_NOT_FOUND",
    });

    const listMissingCode = makeHttp([
      ({ url }: RecordedCall) => (/getShareInfoByCodeV2\.action/.test(url) ? { json: { res_code: 0, shareId: "share-1", fileName: "ok" } } : undefined),
      ({ url }: RecordedCall) => (/listShareDir\.action/.test(url) ? { json: { fileListAO: { count: 0, fileList: [], folderList: [] } } } : undefined),
    ]);
    await expect(ad.parseShare(ctxOf(listMissingCode.http), "https://cloud.189.cn/web/share?code=Synthetic189")).rejects.toMatchObject({
      code: "TELECOM_LIST_FAIL",
    });
  });

  it("分享接口在账号已登录时携带 Cookie（风控要求登录的分享也能解析）", async () => {
    const { http, calls } = makeHttp(successRoutes());
    const parsed = await new Telecom189Adapter().parseShare(ctxOf(http, acc), "https://cloud.189.cn/web/share?code=Ab12Cd34", "xy78");
    expect(parsed.files.length).toBeGreaterThan(0);
    const infoCall = calls.find((c) => /getShareInfoByCodeV2\.action/.test(c.url));
    const listCall = calls.find((c) => /listShareDir\.action/.test(c.url));
    expect(infoCall?.headers.Cookie).toContain("COOKIE_LOGIN_USER");
    expect(listCall?.headers.Cookie).toContain("COOKIE_LOGIN_USER");
  });

  it("个人盘取直链读取顶层 downloadUrl 并补全协议；兼容 fileDownloadUrl；非法地址报错", async () => {
    const personalRoutes = (payload: Record<string, unknown>): Route[] => [
      ...successRoutes(),
      ({ url }: RecordedCall) => (/getFileInfo\.action/.test(url) ? { json: payload } : undefined),
    ];
    const item: RemoteFile = { id: "f-1", name: "个人盘文件.bin", isDir: false, size: 10, provider: "aligo", meta: { fileId: "f-1" } };
    const ad = new Telecom189Adapter();

    const protoRelative = makeHttp(personalRoutes({ downloadUrl: "//dl.example.com/file?id=1" }));
    const links = await ad.getAccountFileDownloadLinks(ctxOf(protoRelative.http, acc), [item]);
    expect(links[0].url).toBe("https://dl.example.com/file?id=1");
    expect(protoRelative.calls.some((c) => /getFileInfo\.action/.test(c.url))).toBe(true);

    const legacy = makeHttp(personalRoutes({ fileDownloadUrl: "https://dl.example.com/legacy" }));
    expect((await ad.getAccountFileDownloadLinks(ctxOf(legacy.http, acc), [item]))[0].url).toBe("https://dl.example.com/legacy");

    const bad = makeHttp(personalRoutes({ downloadUrl: "javascript:alert(1)" }));
    await expect(ad.getAccountFileDownloadLinks(ctxOf(bad.http, acc), [item])).rejects.toMatchObject({
      code: "TELECOM_BAD_DOWNLOAD_URL",
    });

    const http401 = makeHttp([...successRoutes(), ({ url }: RecordedCall) => (/getFileInfo\.action/.test(url) ? { status: 401, json: { errorMsg: "登录失效" } } : undefined)]);
    await expect(ad.getAccountFileDownloadLinks(ctxOf(http401.http, acc), [item])).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });

  it("分享文件直接下载未实现：能力声明降级并给出明确提示，而不是调用个人盘接口", async () => {
    const { http, calls } = makeHttp(successRoutes());
    const ad = new Telecom189Adapter();
    expect(ad.meta.capabilities.directLocalDownload).toBe(false);
    const parsed = await ad.parseShare(ctxOf(http, acc), "https://cloud.189.cn/web/share?code=Ab12Cd34", "xy78");
    const file = parsed.files.find((f) => !f.isDir)!;
    await expect(ad.getShareDownloadLinks(ctxOf(http, acc), { ...parsed.context }, [file])).rejects.toMatchObject({
      code: "TELECOM_SHARE_DOWNLOAD_UNSUPPORTED",
    });
    expect(calls.some((c) => /getFileInfo\.action/.test(c.url))).toBe(false);
    // 分享目录接口若返回 downloadUrl，则仍可直接使用
    const links = await ad.getShareDownloadLinks(ctxOf(http, acc), { ...parsed.context }, [
      { ...file, meta: { ...(file.meta || {}), downloadUrl: "//dl.example.com/share-direct" } },
    ]);
    expect(links[0].url).toBe("https://dl.example.com/share-direct");
  });

  it("下载地址的 Cookie 只发给 189.cn 自有域名；跨网盘账号不会外发 Cookie", async () => {
    const { http } = makeHttp(successRoutes());
    const ad = new Telecom189Adapter();
    const parsed = await ad.parseShare(ctxOf(http, acc), "https://cloud.189.cn/web/share?code=Ab12Cd34", "xy78");
    const file = parsed.files.find((f) => !f.isDir)!;
    const withDownloadUrl = (url: string) => [{ ...file, meta: { ...(file.meta || {}), downloadUrl: url } }];

    const [cdn] = await ad.getShareDownloadLinks(ctxOf(http, acc), { ...parsed.context }, withDownloadUrl("https://cdn.example.com/share.bin"));
    expect(cdn.url).toBe("https://cdn.example.com/share.bin");
    expect(cdn.headers?.Cookie).toBeUndefined();

    const [own] = await ad.getShareDownloadLinks(ctxOf(http, acc), { ...parsed.context }, withDownloadUrl("https://cloud.189.cn/download/share.bin"));
    expect(own.headers?.Cookie).toContain("COOKIE_LOGIN_USER");

    const quarkAcc = account("quark", { cookie: "{{SECRET_6v6m6z6q}}" });
    const [otherProvider] = await ad.getShareDownloadLinks(
      ctxOf(http, quarkAcc),
      { ...parsed.context },
      withDownloadUrl("https://cloud.189.cn/download/share.bin"),
    );
    expect(otherProvider.headers?.Cookie).toBeUndefined();

  });

  it("个人盘目录接口 HTTP 400 / 缺少 res_code 时报错", async () => {
    const ad = new Telecom189Adapter();
    const http400 = makeHttp([({ url }: RecordedCall) => (/listFiles\.action/.test(url) ? { status: 400, json: { errorCode: "x", errorMsg: "bad" } } : undefined)]);
    await expect(ad.listAccountFiles(ctxOf(http400.http, acc), "/")).rejects.toMatchObject({ code: "TELECOM_HTTP_ERROR" });
    const missing = makeHttp([({ url }: RecordedCall) => (/listFiles\.action/.test(url) ? { json: { fileListAO: { count: 0, fileList: [], folderList: [] } } } : undefined)]);
    await expect(ad.listAccountFiles(ctxOf(missing.http, acc), "/")).rejects.toMatchObject({ code: "TELECOM_LIST_FAIL" });
  });

  it("shareCodeFromUrl 严格校验 cloud.189.cn 域名", () => {
    const ad = new Telecom189Adapter();
    expect(ad.shareCodeFromUrl("https://cloud.189.cn/web/share?code=Ab12Cd34")).toBe("Ab12Cd34");
    expect(() => ad.shareCodeFromUrl("https://evil.com/web/share?code=Ab12Cd34")).toThrow();
    expect(() => ad.shareCodeFromUrl("https://cloud.189.cn.evil.com/t/Ab12Cd34")).toThrow();
  });

  it("分享目录超过分页上限时返回 warnings", async () => {
    let page = 0;
    const { http } = makeHttp([
      ...successRoutes().filter((r) => {
        // 只保留信息/用户路由，目录路由用自定义分页实现覆盖
        const probe = r({ url: "https://cloud.189.cn/api/open/share/listShareDir.action", method: "POST", headers: {}, body: "" });
        return !probe;
      }),
      ({ url }: RecordedCall) =>
        /getShareInfoByCodeV2\.action/.test(url) ? { json: { res_code: 0, shareId: "share-1", fileName: "分页分享" } } : undefined,
      ({ url }: RecordedCall) => {
        if (!/listShareDir\.action/.test(url)) return undefined;
        page += 1;
        return { json: { res_code: 0, fileListAO: { count: 99999, folderList: [], fileList: [{ id: `f-${page}`, name: `文件${page}.txt`, size: 1, isFolder: 0 }] } } };
      },
    ]);
    const parsed = await new Telecom189Adapter().parseShare(ctxOf(http, acc), "https://cloud.189.cn/web/share?code=Ab12Cd34", "xy78");
    expect(parsed.files.length).toBe(30);
    expect(parsed.warnings?.length).toBe(1);
  });

  it("HTTP 400 的业务错误仍映射为提取码错误 / 分享不存在，而不是泛化的 HTTP 错误", async () => {
    const ad = new Telecom189Adapter();
    const info400 = makeHttp([({ url }: RecordedCall) =>
      /getShareInfoByCodeV2\.action/.test(url) ? { status: 400, json: { res_code: 1, res_message: "分享不存在" } } : undefined,
    ]);
    await expect(ad.parseShare(ctxOf(info400.http), "https://cloud.189.cn/web/share?code=Ab12Cd34")).rejects.toMatchObject({
      code: "TELECOM_SHARE_NOT_FOUND",
    });

    const list400Pwd = makeHttp([
      ({ url }: RecordedCall) => (/getShareInfoByCodeV2\.action/.test(url) ? { json: { res_code: 0, shareId: "share-1", fileName: "需要提取码" } } : undefined),
      ({ url }: RecordedCall) => (/listShareDir\.action/.test(url) ? { status: 400, json: { res_code: 1, res_message: "访问码错误" } } : undefined),
    ]);
    await expect(ad.parseShare(ctxOf(list400Pwd.http), "https://cloud.189.cn/web/share?code=Ab12Cd34", "xy78")).rejects.toMatchObject({
      code: "SHARE_PWD_WRONG",
    });
    const list400NoPwd = makeHttp([
      ({ url }: RecordedCall) => (/getShareInfoByCodeV2\.action/.test(url) ? { json: { res_code: 0, shareId: "share-1", fileName: "需要提取码" } } : undefined),
      ({ url }: RecordedCall) => (/listShareDir\.action/.test(url) ? { status: 400, json: { res_message: "请输入访问码" } } : undefined),
    ]);
    await expect(ad.parseShare(ctxOf(list400NoPwd.http), "https://cloud.189.cn/web/share?code=Ab12Cd34")).rejects.toMatchObject({
      code: "SHARE_PWD_REQUIRED",
    });
  });

  it("防御性边界：传入其它网盘的账号时，天翼适配器绝不携带其 Cookie 请求 cloud.189.cn", async () => {
    const { http, calls } = makeHttp(successRoutes());
    const quarkAcc = account("quark", { cookie: "ctoken=plain-quark-cookie; __pus=other-cookie" });
    const parsed = await new Telecom189Adapter().parseShare(ctxOf(http, quarkAcc), "https://cloud.189.cn/web/share?code=Ab12Cd34", "xy78");
    expect(parsed.files.length).toBeGreaterThan(0);
    for (const c of calls) expect(String(c.headers.Cookie || "")).toBe("");
  });
});

// ─────────────────────────── 审查修复回归：通用直链 ───────────────────────────

describe("通用直链修复回归（HEAD HTML / 流式探测 / SSRF / http 保留）", () => {
  it("HEAD 返回 200 text/html 时直接判为网页而不是文件（不依赖测试注入 fetch）", async () => {
    const http = {
      request: async (url: string) => ({
        status: 200,
        ok: true,
        url,
        headers: { "content-type": "text/html; charset=utf-8", "content-length": "1234" },
        data: null,
      }),
    };
    await expect(new DirectAdapter().parseShare(ctxOf(http), "https://cdn.example.com/page")).rejects.toMatchObject({
      code: "DIRECT_IS_HTML",
    });
  });

  it("GET 未声明 text/html 但响应体是 HTML 时也判为网页", async () => {
    const html = new TextEncoder().encode("<!DOCTYPE html><html><body>not a file</body></html>");
    const http = {
      request: async (url: string, opts: any) => {
        if (opts.method === "HEAD") return { status: 405, ok: false, url, headers: {}, data: null };
        return { status: 200, ok: true, url, headers: { "content-length": String(html.length) }, data: html };
      },
    };
    await expect(new DirectAdapter().parseShare(ctxOf(http), "https://cdn.example.com/fake.bin")).rejects.toMatchObject({
      code: "DIRECT_IS_HTML",
    });
  });

  it("GET Range 探测使用 maxBytes，服务端忽略 Range 返回 200 时也不会整包读取", async () => {
    const calls: any[] = [];
    const http = {
      request: async (url: string, opts: any) => {
        calls.push(opts);
        if (opts.method === "HEAD") return { status: 405, ok: false, url, headers: {}, data: null };
        return {
          status: 200,
          ok: true,
          url,
          headers: { "content-length": "999999999", "content-type": "application/octet-stream" },
          data: new Uint8Array(16),
        };
      },
    };
    const parsed = await new DirectAdapter().parseShare(ctxOf(http), "https://cdn.example.com/big.bin");
    expect(parsed.files[0].name).toBe("big.bin");
    const getCall = calls.find((c) => c.method === "GET");
    expect(getCall?.maxBytes).toBe(2048);
    expect(getCall?.responseType).toBe("arraybuffer");
    expect(getCall?.redirect).toBe("manual");
  });

  it("HttpClient maxBytes 流式读取到上限后取消响应体（不读完整个流）", async () => {
    let cancelled = false;
    let chunksPulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        controller.enqueue(new Uint8Array(8192).fill(65));
      },
      cancel() {
        cancelled = true;
      },
    });
    const prev = getHttpContext();
    setHttpContext({ fetchImpl: (async () => new Response(stream, { status: 200 })) as unknown as typeof fetch });
    try {
      const http = new HttpClient();
      const res = await http.request<any>("https://example.com/big.bin", { responseType: "arraybuffer", maxBytes: 16 });
      expect((res.data as Uint8Array).byteLength).toBe(16);
      expect(cancelled).toBe(true);
      expect(chunksPulled).toBeLessThanOrEqual(2);
    } finally {
      setHttpContext(prev);
    }
  });

  it("probeWithHttpContext 在 HEAD 返回 405 时回退 GET Range", async () => {
    const methods: string[] = [];
    const prev = getHttpContext();
    setHttpContext({
      fetchImpl: (async (_url: string, init: any) => {
        methods.push(String(init?.method || "GET"));
        if (String(init?.method) === "HEAD") return new Response(null, { status: 405 });
        return new Response(null, { status: 206, headers: { "content-range": "bytes 0-0/1234", "content-type": "application/octet-stream" } });
      }) as unknown as typeof fetch,
    });
    try {
      const probe = await probeWithHttpContext("https://example.com/a.bin", {});
      expect(probe?.status).toBe(206);
      expect(methods).toEqual(["HEAD", "GET"]);
    } finally {
      setHttpContext(prev);
    }
  });

  it("SSRF 防护：默认拒绝本机/内网/链路本地/元数据地址，显式开启后放行", () => {
    expect(isPrivateHostname("127.0.0.1")).toBe(true);
    expect(isPrivateHostname("10.1.2.3")).toBe(true);
    expect(isPrivateHostname("172.16.0.5")).toBe(true);
    expect(isPrivateHostname("192.168.1.1")).toBe(true);
    expect(isPrivateHostname("169.254.169.254")).toBe(true);
    expect(isPrivateHostname("100.64.0.1")).toBe(true);
    expect(isPrivateHostname("::1")).toBe(true);
    expect(isPrivateHostname("fe80::1")).toBe(true);
    // WHATWG URL 会把 [::ffff:127.0.0.1] 规范化成 [::ffff:7f00:1]，必须同样识别为内网
    expect(isPrivateHostname("::ffff:7f00:1")).toBe(true);
    expect(isPrivateHostname("::ffff:a9fe:a9fe")).toBe(true);
    expect(isPrivateHostname("::ffff:c0a8:101")).toBe(true);
    expect(isPrivateHostname("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateHostname("::ffff:808:808")).toBe(false);
    expect(isPrivateHostname("localhost")).toBe(true);
    expect(isPrivateHostname("example.com")).toBe(false);
    expect(isPrivateHostname("8.8.8.8")).toBe(false);

    for (const url of [
      "http://127.0.0.1/a.bin",
      "http://192.168.1.5/a.bin",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/a.bin",
      "http://[::ffff:7f00:1]/a.bin",
      "http://[::ffff:a9fe:a9fe]/latest/meta-data/",
      "http://[::ffff:c0a8:101]/a.bin",
      "http://localhost:8080/a.bin",
    ]) {
      expect(() => normalizeDirectUrl(url), url).toThrow();
    }
    expect(normalizeDirectUrl("http://127.0.0.1/a.bin", { allowPrivate: true })).toBe("http://127.0.0.1/a.bin");
    // http-only 直链不再被强改为 https
    expect(normalizeDirectUrl("http://example.com/a.bin")).toBe("http://example.com/a.bin");
  });

  it("重定向逐跳校验：公网链接 302 到内网地址会被拦截", async () => {
    const http = {
      request: async (url: string, opts: any) => {
        if (url.includes("cdn.example.com/start")) {
          return { status: 302, ok: false, url, headers: { location: "http://127.0.0.1/secret" }, data: null };
        }
        return { status: 200, ok: true, url, headers: { "content-length": "10", "content-type": "application/octet-stream" }, data: new Uint8Array(10) };
      },
    };
    await expect(new DirectAdapter().probe(ctxOf(http), "https://cdn.example.com/start")).rejects.toMatchObject({
      code: "DIRECT_BLOCKED_HOST",
    });
    // 显式允许内网时可跟随
    const ctx: AdapterContext = { http, allowPrivateNetwork: true };
    const probed = await new DirectAdapter().probe(ctx, "https://cdn.example.com/start");
    expect(probed.finalUrl).toBe("http://127.0.0.1/secret");
  });
});

// ─────────────────────────── 审查修复回归：链接识别 ───────────────────────────

describe("链接误判与 URL 边界回归（主机边界 / 中文路径 / http 协议）", () => {
  it("普通链接的查询串/路径里出现网盘域名时不会被误判成网盘分享", () => {
    const fakeNext = detectLinks("https://example.com/file.zip?next=https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view")[0];
    expect(fakeNext.provider).not.toBe("gdrive");
    expect(fakeNext.provider).toBe("direct");

    const fakeOnedrive = detectLinks("https://example.com/path/onedrive.com/foo")[0];
    expect(fakeOnedrive.provider).not.toBe("onedrive");

    const fakeAli = detectLinks("https://evil.com/?u=https://www.alipan.com/s/AbCd1234")[0];
    expect(fakeAli.provider).not.toBe("aliyun");

    const fakeBaidu = detectLinks("https://example.com/?x=pan.baidu.com/share/init?surl=abc")[0];
    expect(fakeBaidu.provider).not.toBe("baidu");
  });

  it("hostMatchesProvider 按域名后缀严格匹配", () => {
    expect(hostMatchesProvider("aliyun", "www.alipan.com")).toBe(true);
    expect(hostMatchesProvider("aliyun", "evilalipan.com")).toBe(false);
    expect(hostMatchesProvider("gdrive", "drive.google.com")).toBe(true);
    expect(hostMatchesProvider("gdrive", "drive.google.com.evil.com")).toBe(false);
    expect(hostMatchesProvider("onedrive", "1drv.ms")).toBe(true);
    expect(hostMatchesProvider("onedrive", "onedrive.live.com.evil.com")).toBe(false);
    expect(hostMatchesProvider("lanzou", "www.lanzoux.com")).toBe(true);
    expect(hostMatchesProvider("lanzou", "ilanzou.com")).toBe(false);
  });

  it("直链中文路径不被截断，http-only 直链保留原始协议", () => {
    const cn = detectLinks("https://example.com/文件.zip")[0];
    expect(cn.provider).toBe("direct");
    expect(cn.url).toBe("https://example.com/文件.zip");
    expect(stripToShareUrl("https://example.com/文件.zip")).toBe("https://example.com/文件.zip");

    const httpOnly = detectLinks("http://example.com/a.zip")[0];
    expect(httpOnly.provider).toBe("direct");
    expect(httpOnly.url).toBe("http://example.com/a.zip");
    expect(stripToShareUrl("http://example.com/a.zip")).toBe("http://example.com/a.zip");
    expect(stripToShareUrl("http://pan.quark.cn/s/abc123")).toBe("http://pan.quark.cn/s/abc123");
  });

  it("网址后直接跟中文说明文本时仍会正确截断并提取提取码", () => {
    const share = detectLinks("https://pan.quark.cn/s/abc123提取码:1234")[0];
    expect(share.provider).toBe("quark");
    expect(share.url).toBe("https://pan.quark.cn/s/abc123");
    expect(share.pwd).toBe("1234");
    expect(extractPwd("提取码：ab12")).toBe("ab12");
  });

  it("纯 URL 后直接跟中文标点或中文说明时 stripToShareUrl 也能清理干净", () => {
    expect(stripToShareUrl("https://example.com/a.zip，请下载")).toBe("https://example.com/a.zip");
    expect(stripToShareUrl("https://example.com/a.zip。谢谢")).toBe("https://example.com/a.zip");
    expect(stripToShareUrl("https://example.com/a.zip请下载")).toBe("https://example.com/a.zip");
    expect(stripToShareUrl("https://example.com/文件.zip")).toBe("https://example.com/文件.zip");
    // detectLinks 与 stripToShareUrl 对同一文本给出一致的干净地址
    const [d] = detectLinks("https://example.com/a.zip，请下载");
    expect(d.url).toBe("https://example.com/a.zip");
  });

  it("URL 路径/查询串内部的中文标点不会被截断（最终复核 3.1 回归）", () => {
    const keep: Array<[string, string]> = [
      ["https://example.com/报告，2026.pdf", "https://example.com/报告，2026.pdf"],
      ["https://example.com/文件（终版）.zip", "https://example.com/文件（终版）.zip"],
      ["https://example.com/下载?a=你好，世界", "https://example.com/下载?a=你好，世界"],
      ["https://example.com/报告（终版），最终版.zip?x=甲，乙", "https://example.com/报告（终版），最终版.zip?x=甲，乙"],
      ["https://example.com/下载说明.zip", "https://example.com/下载说明.zip"],
    ];
    for (const [input, expected] of keep) {
      const [link] = detectLinks(input);
      expect(link.url).toBe(expected);
      expect(stripToShareUrl(input)).toBe(expected);
      // 裸 URL 直接走解析接口时也保持一致
      expect(stripToShareUrl(`看这个 ${input} 谢谢`)).toBe(expected);
    }

    // 外侧说明文本仍然要清理干净，且不影响 URL 内部的中文标点
    const explained = stripToShareUrl("https://example.com/文件（终版）.zip，请下载");
    expect(explained).toBe("https://example.com/文件（终版）.zip");
    expect(stripToShareUrl("https://example.com/报告，2026.pdf。谢谢")).toBe("https://example.com/报告，2026.pdf");

    // 中文标点连接的两条 URL 仍然拆成两条，而不是合成一条
    const pair = detectLinks("https://example.com/文件（终版）.zip，https://example.com/报告，2026.pdf");
    expect(pair.map((x) => x.url)).toEqual([
      "https://example.com/文件（终版）.zip",
      "https://example.com/报告，2026.pdf",
    ]);
  });
});
