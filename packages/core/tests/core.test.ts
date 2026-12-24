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
import { webQuerySignature } from "../src/adapters/pan123.js";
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
});
