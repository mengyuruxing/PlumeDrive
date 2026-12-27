/**
 * 新增网盘适配器契约测试（全部使用 mock HttpClient 与合成数据，不访问真实网盘、不使用真实账号）
 * 覆盖：阿里云盘、天翼云盘、通用直链；以及注册表 / 链接识别 / 分享解析兜底不回退的回归。
 * License: AGPL-3.0-or-later
 */
import { describe, expect, it } from "vitest";
import { AliyunAdapter } from "../src/adapters/aligo.js";
import { Telecom189Adapter } from "../src/adapters/telecom189.js";
import { DirectAdapter, guessFileName, normalizeDirectUrl, sanitizeName } from "../src/adapters/direct.js";
import { createAdapterRegistry, listProviderMetas } from "../src/adapters/index.js";
import { detectLinks, extractPwd, stripToShareUrl } from "../src/detector.js";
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

  it("分享/个人盘直链需要登录态：未登录给 AUTH_REQUIRED；登录后取 fileDownloadUrl", async () => {
    const { http } = makeHttp([
      ...telecomRoutes(),
      ({ url }: RecordedCall) => (/getFileInfo\.action/.test(url) ? { json: { fileDownloadUrl: "https://dl.example.com/synthetic" } } : undefined),
    ]);
    const ad = new Telecom189Adapter();
    const parsed = await ad.parseShare(ctxOf(http), "https://cloud.189.cn/web/share?code=Ab12Cd34");
    const file = parsed.files.find((f) => f.name === "报告.pdf")!;
    await expect(ad.getShareDownloadLinks(ctxOf(http), parsed.context, [file])).rejects.toMatchObject({ code: "AUTH_REQUIRED" });

    const acc = account("aligo", { cookie: "COOKIE_LOGIN_USER=synthetic-user; JSESSIONID=synthetic-session" });
    const links = await ad.getShareDownloadLinks(ctxOf(http, acc), parsed.context, [file]);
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
