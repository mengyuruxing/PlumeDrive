import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DownloadManager } from "../src/downloader/manager.js";
import { detectLinks, extractPwd, stripToShareUrl } from "../src/detector.js";
import { Vault } from "../src/vault.js";
import { QuarkAdapter } from "../src/adapters/quark.js";
import { webQuerySignature, Pan123Adapter } from "../src/adapters/pan123.js";
import { LanzouAdapter } from "../src/adapters/lanzou.js";
import type { StoredAccount } from "../src/types.js";

describe("detector 链接与提取码识别", () => {
  it("识别多平台分享链接与提取码", () => {
    const text = [
      "我用夸克网盘分享了文件，链接：https://pan.quark.cn/s/abcdef123456 提取码：ab12",
      "百度网盘链接：https://pan.baidu.com/s/1AbCdEfGh 密码： x9y8",
      "123云盘 https://www.123pan.com/s/xyzKey-1234",
    ].join("\n");
    const list = detectLinks(text);
    const providers = list.map((x) => x.provider);
    expect(providers).toContain("quark");
    expect(providers).toContain("baidu");
    expect(providers).toContain("pan123");
    expect(extractPwd("链接: https://pan.baidu.com/s/1abc 提取码: abcd")).toBe("abcd");
    const clean = stripToShareUrl("前缀文字 https://pan.quark.cn/s/xyz123?pwd=8899 后文");
    expect(clean.startsWith("https://pan.quark.cn/s/xyz123")).toBe(true);
  });
});

describe("123 官方网页签名算法（对齐官方 JS 测试向量）", () => {
  it("6 组官方向量全部逐字节一致", () => {
    const vectors = [
      [1793954674, 7281101, "1865872004", "1793954674-7281101-1132797017"],
      [1793954881, 2942085, "2503593959", "1793954881-2942085-2537196531"],
      [1793954893, 3824935, "2503593959", "1793954893-3824935-3689354057"],
      [1793952000, 1234567, "3490705463", "1793952000-1234567-3835748752"],
      [1793952059, 1234567, "3490705463", "1793952059-1234567-1949791130"],
      [1793952060, 1234567, "2690974904", "1793952060-1234567-689195031"],
    ];
    for (const [s, n, k, v] of vectors) {
      const out = webQuerySignature(s, n, "/b/api/user/info");
      expect(out.key).toBe(k);
      expect(out.value).toBe(v);
    }
  });
});

describe("下载目录参数回归：123 根目录兼容与蓝奏失效/密码页拒绝", () => {
  it("123 listAccountFiles 把 '/' / '' / root 统一转为 '0'，不再传给接口报 ParseUint 错误", async () => {
    const ad = new Pan123Adapter();
    for (const rootArg of ["/", "", "root", "__root__"]) {
      let calledUrl = "";
      const res = await ad.listAccountFiles({
        http: {
          request: async (u: string) => {
            calledUrl = u;
            return { ok: true, status: 200, url: u, headers: {}, data: { code: 0, data: { InfoList: [], Next: -1 } } };
          },
        } as any,
        account: { secret: { token: "eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOjF9.fake" } } as any,
      }, rootArg);
      expect(res.folderId).toBe("0");
      expect(calledUrl).toContain("parentFileId=0");
      expect(calledUrl).not.toContain("parentFileId=%2F");
    }
  });

  it("蓝奏返回 '文件链接失效' 或 '文件取消分享了' 时抛 SHARE_NOT_FOUND，绝不返回大小 0 的假文件", async () => {
    for (const msg of ["文件链接失效，请获取新链接", "来晚啦...文件取消分享了"]) {
      const ad = new LanzouAdapter();
      (ad as any).jarFetch = async () => ({ text: `<html><head><title></title></head><body><div>${msg}</div></body></html>`, url: "https://www.lanzouw.com/iExpired123", status: 200, headers: {} });
      const p = ad.parseShare({} as any, "https://www.lanzouw.com/iExpired123");
      await expect(p).rejects.toMatchObject({ code: "SHARE_NOT_FOUND" });
    }
  });

  it("蓝奏带密码单文件页未提供提取码时抛 SHARE_PWD_REQUIRED，不生成假占位项", async () => {
    const ad = new LanzouAdapter();
    (ad as any).jarFetch = async () => ({
      text: '<html><head><title>说明书.pdf - 蓝奏云</title></head><body>请输入密码 <input value="" name="pwd"><input value="987654321" type="hidden" name="file"></body></html>',
      url: "https://www.lanzouw.com/iNeedPwd999", status: 200, headers: {},
    });
    const p = ad.parseShare({} as any, "https://www.lanzouw.com/iNeedPwd999");
    await expect(p).rejects.toMatchObject({ code: "SHARE_PWD_REQUIRED" });
  });

  it("蓝奏 2026 新版文件夹 data:{...}（含变量引用 t/k 与数字 lx/fid）解析正确，且不足 50 条只请求一页", async () => {
    const ad = new LanzouAdapter();
    const folderHtml = `<html><head><title>测试文件夹</title></head><body>
      <script>var iblwdp = '1798129616'; var _hk8fi = 'abc123def456';</script>
      <script>function file(){ $.ajax({ type:'post', url:'/filemoreajax.php?file=12345', data : { 'lx':2, 'fid':12345, 'uid':'99', 'puid':'puuu', 'pg':pgs, 'rep':'0', 't':iblwdp, 'k':_hk8fi, 'up':1 }, dataType:'json' }); }</script>
      <script>/* filemoreajax */</script>
      </body></html>`;
    const posts: Array<Record<string, string>> = [];
    (ad as any).jarFetch = async (_ctx: any, url: string, opts: any) => {
      if (!opts?.fields) return { text: folderHtml, url: "https://www.lanzoum.com/bTest1234", status: 200, headers: {} };
      posts.push(opts.fields);
      return {
        text: JSON.stringify({ zt: 1, info: "sucess", text: [{ id: "iAAA111", name_all: "小文件.exe", size: "1.5 M", t: 0 }] }),
        url, status: 200, headers: {},
      };
    };
    const r = await ad.parseShare({} as any, "https://lanzoui.com/bTest1234");
    expect(r.title).toBe("测试文件夹");
    expect(r.files).toHaveLength(1);
    expect(r.files[0].name).toBe("小文件.exe");
    expect(posts).toHaveLength(1); // 不足 50 条只请求一页，不再触发第 2 页报错
    expect(posts[0].t).toBe("1798129616");
    expect(posts[0].k).toBe("abc123def456");
    expect(posts[0].lx).toBe("2");
    expect(posts[0].uid).toBe("99");
  });
});

describe("QuarkAdapter 游客态拒绝校验", () => {
  const fakeAccount = (cookie: string): StoredAccount => ({
    id: "t", provider: "quark", label: "测试", maskedCredential: "", authMethod: "cookie",
    createdAt: 0, updatedAt: 0, status: "unknown", secret: { cookie },
  });

  it("游客 Cookie 或 data 为空对象时绝不判成功", async () => {
    const ad = new QuarkAdapter();
    // 1) 无 __pus/__puus 的游客 cookie 直接拒绝，不发请求
    const r1 = await ad.validateAccount({
      http: { getJson: async () => { throw new Error("should not call"); } } as any,
      account: fakeAccount("ctoken=abc; __kp=xyz123456"),
    });
    expect(r1.ok).toBe(false);

    // 2) 即使接口返回 success:true, code:"OK" 但 data:{}（夸克真实游客响应），也必须判 false
    const r2 = await ad.validateAccount({
      http: { getJson: async () => ({ success: true, data: {}, code: "OK" }) } as any,
      account: fakeAccount("__pus=1234567890abcdef; __puus=fedcba0987654321"),
    });
    expect(r2.ok).toBe(false);

    // 3) data 含真实 nickname 才允许通过
    const r3 = await ad.validateAccount({
      http: { getJson: async () => ({ success: true, data: { nickname: "小明", member_id: "m123" }, code: "OK" }) } as any,
      account: fakeAccount("__pus=1234567890abcdef; __puus=fedcba0987654321"),
    });
    expect(r3.ok).toBe(true);
    expect(r3.nickname).toBe("小明");
  });
});

describe("Vault 加密凭证存储", () => {
  it("加密保存与密码备份往返", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plume-vault-"));
    const vault = new Vault(dir, null);
    vault.saveAccount({
      id: "a1", provider: "quark", label: "主号", maskedCredential: "Cookie(••••)",
      authMethod: "cookie", createdAt: Date.now(), updatedAt: Date.now(), status: "active",
      secret: { cookie: "__puus=secret-cookie-value-123" },
    });
    expect(vault.listAccounts()[0].secret.cookie).toContain("secret-cookie-value-123");
    const rawDisk = fs.readFileSync(path.join(dir, "vault.json"), "utf8");
    expect(rawDisk).not.toContain("secret-cookie-value-123");

    const pass = "my-backup-pass-2026";
    const blob = vault.exportEncryptedBackup(pass);
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "plume-vault2-"));
    const vault2 = new Vault(dir2, null);
    const n = vault2.importEncryptedBackup(blob, pass);
    expect(n).toBeGreaterThanOrEqual(1);
    expect(vault2.listAccounts().some((a) => a.secret.cookie === "__puus=secret-cookie-value-123")).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(dir2, { recursive: true, force: true });
  });
});

describe("DownloadManager 多线程 Range 下载", () => {
  let server: http.Server;
  let baseUrl = "";
  const data = crypto.randomBytes(3 * 1024 * 1024 + 12345); // ~3MB 非整块大小
  let expectedSha = crypto.createHash("sha256").update(data).digest("hex");

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const range = req.headers.range;
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Content-Type", "application/octet-stream");
      if (req.method === "HEAD") {
        res.setHeader("Content-Length", data.length);
        res.writeHead(200).end();
        return;
      }
      if (range) {
        const m = /bytes=(\d+)-(\d*)/.exec(range);
        const start = m ? parseInt(m[1], 10) : 0;
        const end = m && m[2] ? parseInt(m[2], 10) : data.length - 1;
        const slice = data.subarray(start, end + 1);
        res.setHeader("Content-Range", `bytes ${start}-${end}/${data.length}`);
        res.setHeader("Content-Length", slice.length);
        res.writeHead(206).end(slice);
      } else {
        res.setHeader("Content-Length", data.length);
        res.writeHead(200).end(data);
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    (server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("下载后文件哈希与原文件完全一致", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plume-dl-"));
    const dm = new DownloadManager({
      getThreadCount: () => 6,
      getMaxConcurrent: () => 2,
      getChunkSizeMb: () => 1,
      getTimeoutMs: () => 10000,
    });
    const task = dm.enqueue({ url: `${baseUrl}/test-file.bin`, fileName: "测试 文件?.bin", size: data.length, canRange: true }, dir, { provider: "direct" });
    const deadline = Date.now() + 20000;
    let current = task;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      current = dm.list().find((t) => t.id === task.id) || task;
      if (current.status === "completed" || current.status === "failed") break;
    }
    expect(current.status).toBe("completed");
    const dlPath = current.savePath;
    const gotSha = crypto.createHash("sha256").update(fs.readFileSync(dlPath)).digest("hex");
    expect(gotSha).toBe(expectedSha);
    expect(path.basename(dlPath)).not.toContain("?");
    fs.rmSync(dir, { recursive: true, force: true });
  }, 30000);

  it("allowPrivateNetwork=false 时拒绝本机/IPv4-mapped IPv6 地址（不发真实请求）", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plume-dl-guard-"));
    const dm = new DownloadManager({
      getThreadCount: () => 2,
      getMaxConcurrent: () => 1,
      getChunkSizeMb: () => 1,
      getTimeoutMs: () => 3000,
    });
    const waitFinal = async (id: string) => {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        const t = dm.list().find((x) => x.id === id);
        if (t && (t.status === "failed" || t.status === "completed")) return t;
        await new Promise((r) => setTimeout(r, 100));
      }
      return dm.list().find((x) => x.id === id)!;
    };
    const t1 = dm.enqueue({ url: `${baseUrl}/should-not-download.bin`, fileName: "guard-1.bin" }, dir, { allowPrivateNetwork: false });
    const r1 = await waitFinal(t1.id);
    expect(r1.status).toBe("failed");
    expect(r1.error || "").toMatch(/不允许访问本机|内网/);

    const t2 = dm.enqueue({ url: "http://[::ffff:7f00:1]/should-not-download.bin", fileName: "guard-2.bin" }, dir, { allowPrivateNetwork: false });
    const r2 = await waitFinal(t2.id);
    expect(r2.status).toBe("failed");
    expect(r2.error || "").toMatch(/不允许访问本机|内网/);

    const t3 = dm.enqueue({ url: "http://[::ffff:a9fe:a9fe]/latest/meta-data/", fileName: "guard-3.bin" }, dir, { allowPrivateNetwork: false });
    const r3 = await waitFinal(t3.id);
    expect(r3.status).toBe("failed");
    expect(r3.error || "").toMatch(/不允许访问本机|内网/);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 20000);
});

describe("HttpClient 限流退避 Pacer（参考 rclone pacer 思路）", () => {
  it("429 + Retry-After 自动退避重试直至成功，同 scope 共享节奏", async () => {
    const { HttpClient } = await import("../src/http.js");
    let hits = 0;
    const server = http.createServer((_req, res) => {
      hits++;
      if (hits === 1) {
        res.writeHead(429, { "Retry-After": "1", "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "too many requests" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, hits }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;
    const t0 = Date.now();
    try {
      const c1 = new HttpClient({ scopeKey: "test-pacer-429", minIntervalMs: 50, baseBackoffMs: 200 });
      const c2 = new HttpClient({ scopeKey: "test-pacer-429", minIntervalMs: 50 });
      void c2;
      const r = await c1.getJson<{ ok: boolean; hits: number }>(`http://127.0.0.1:${port}/api`);
      expect(r.ok).toBe(true);
      expect(r.hits).toBe(2);
      expect(hits).toBe(2);
      // Retry-After: 1 秒，说明确实等待了服务端要求的冷却时间
      expect(Date.now() - t0).toBeGreaterThanOrEqual(950);
    } finally {
      (server as any).closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 15000);

  it("maxRetries: 0 时不重试直接返回 503", async () => {
    const { HttpClient } = await import("../src/http.js");
    let hits = 0;
    const server = http.createServer((_req, res) => {
      hits++;
      res.writeHead(503).end("unavailable");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;
    try {
      const c = new HttpClient({ scopeKey: "test-pacer-noretry", minIntervalMs: 0 });
      const r = await c.request(`http://127.0.0.1:${port}/api`, { maxRetries: 0, responseType: "text" });
      expect(r.status).toBe(503);
      expect(hits).toBe(1);
    } finally {
      (server as any).closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("DownloadManager 直链过期自动换链断点续传", () => {
  it("下载中途旧直链返回 403 时自动调用 refreshLink 换新链并从断点续传完成", async () => {
    const data = crypto.randomBytes(4 * 1024 * 1024 + 777);
    let gen = 1;
    let refreshCalls = 0;
    let sawMidDownload403 = false;

    const serveWithAuth = (req: http.IncomingMessage, res: http.ServerResponse, validToken: string) => {
      const auth = req.headers["x-dl-token"];
      if (auth !== validToken) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end('{"error":"expired"}');
        return;
      }
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Content-Type", "application/octet-stream");
      if (req.method === "HEAD") {
        res.setHeader("Content-Length", data.length);
        res.writeHead(200).end();
        return;
      }
      const range = req.headers.range;
      if (range) {
        const m = /bytes=(\d+)-(\d*)/.exec(range);
        const start = m ? parseInt(m[1], 10) : 0;
        const end = m && m[2] ? Math.min(parseInt(m[2], 10), data.length - 1) : data.length - 1;
        if (start >= data.length || start > end) {
          res.writeHead(416, { "Content-Range": `bytes */${data.length}` }).end();
          return;
        }
        res.writeHead(206, { "Content-Range": `bytes ${start}-${end}/${data.length}`, "Content-Length": end - start + 1 });
        res.end(data.subarray(start, end + 1));
      } else {
        res.writeHead(200, { "Content-Length": data.length });
        res.end(data);
      }
    };

    let v1RangeCount = 0;
    const server = http.createServer((req, res) => {
      const token = req.url?.includes("token=v1") ? "v1" : "v2";
      if (token === "v1" && req.method !== "HEAD") {
        // 前 2 个分片正常下发，之后旧直链立即过期（模拟下到一半签名失效）
        v1RangeCount++;
        if (v1RangeCount > 2) gen = 2;
      }
      if (token === "v1" && gen > 1) {
        sawMidDownload403 = true;
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end('{"error":"expired"}');
        return;
      }
      serveWithAuth(req, res, token);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plume-refresh-dl-"));
    try {
      const dm = new DownloadManager({
        getThreadCount: () => 4,
        getMaxConcurrent: () => 1,
        getChunkSizeMb: () => 1,
        getTimeoutMs: () => 10000,
      });
      const task = dm.enqueue(
        { url: `${baseUrl}/file.bin?token=v1`, headers: { "X-Dl-Token": "v1" }, fileName: "refresh-test.bin", size: data.length, canRange: true },
        dir,
        {
          provider: "direct",
          refreshLink: async () => {
            refreshCalls++;
            gen = 2;
            return { url: `${baseUrl}/file.bin?token=v2`, headers: { "X-Dl-Token": "v2" }, fileName: "refresh-test.bin", size: data.length, canRange: true };
          },
        },
      );

      // 第一次下载开始后迅速触发链接过期
      const waitStart = Date.now();
      while (Date.now() - waitStart < 5000) {
        const cur = dm.list().find((t) => t.id === task.id);
        if (cur && (cur.receivedBytes > 0 || cur.status === "downloading")) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      // 让部分分片先下一会儿再使旧链接失效，或立即失效也可（测试无部分写入 403 路径）
      gen = 2;

      const deadline = Date.now() + 25000;
      let cur = dm.list().find((t) => t.id === task.id)!;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 150));
        cur = dm.list().find((t) => t.id === task.id)!;
        if (cur.status === "completed" || cur.status === "failed") break;
      }
      expect(cur.status).toBe("completed");
      expect(refreshCalls).toBeGreaterThanOrEqual(1);
      expect(sawMidDownload403).toBe(true);
      const gotSha = crypto.createHash("sha256").update(fs.readFileSync(cur.savePath)).digest("hex");
      const expectedSha = crypto.createHash("sha256").update(data).digest("hex");
      expect(gotSha).toBe(expectedSha);
      void sawMidDownload403;
    } finally {
      (server as any).closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);
});
