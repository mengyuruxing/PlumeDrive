import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { startPlumeServer } from "../src/server.js";
import {
  Updater,
  assertTrustedGitHubUrl,
  buildApplyScript,
  compareVersions,
  crc32,
  expectedSha256FromAsset,
  extractZip,
  findPortableRoot,
  pickAppAsset,
  safeJoinInside,
  sha256Buffer,
  type GitHubAsset,
  type GitHubRelease,
} from "../src/services/updater.js";

const tempDirs: string[] = [];
function makeTemp(prefix = "plume-upd-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }); } catch { /* ignore */ }
  }
});

/** 生成一个最小 ZIP（支持 STORE 0 与 deflate 8），用于测试纯 Node 解压与更新包校验 */
function buildZip(entries: Array<{ name: string; data: Buffer | string; deflate?: boolean; crcOverride?: number }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, "utf8");
    const method = e.deflate ? 8 : 0;
    const comp = e.deflate ? zlib.deflateRawSync(raw) : raw;
    const crc = e.crcOverride ?? crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, comp);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc >>> 0, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

function makePortableTree(root: string, version: string, marker: string) {
  const resources = path.join(root, "resources");
  fs.mkdirSync(path.join(resources, "app"), { recursive: true });
  fs.mkdirSync(path.join(resources, "core-dist"), { recursive: true });
  fs.mkdirSync(path.join(resources, "web-dist"), { recursive: true });
  fs.writeFileSync(path.join(root, "PlumeDrive.exe"), `exe-${version}-${marker}`, "utf8");
  fs.writeFileSync(path.join(resources, "app", "package.json"), JSON.stringify({ name: "plumedrive-desktop", version, main: "dist/main.js" }), "utf8");
  fs.writeFileSync(path.join(resources, "app", "dist-main.js"), `desktop-${version}-${marker}`, "utf8");
  fs.writeFileSync(path.join(resources, "core-dist", "index.js"), `core-${version}-${marker}`, "utf8");
  fs.writeFileSync(path.join(resources, "web-dist", "index.html"), `<html>${version}-${marker}</html>`, "utf8");
  fs.writeFileSync(path.join(resources, "icon.png"), `icon-${version}`, "utf8");
}

function makeUpdateZip(version: string, marker: string): Buffer {
  return buildZip([
    { name: "PlumeDrive/PlumeDrive.exe", data: `exe-${version}-${marker}` },
    { name: "PlumeDrive/resources/app/package.json", data: JSON.stringify({ name: "plumedrive-desktop", version, main: "dist/main.js" }), deflate: true },
    { name: "PlumeDrive/resources/app/dist-main.js", data: `desktop-${version}-${marker}`, deflate: true },
    { name: "PlumeDrive/resources/core-dist/index.js", data: `core-${version}-${marker}`, deflate: true },
    { name: "PlumeDrive/resources/web-dist/index.html", data: `<html>${version}-${marker}</html>`, deflate: true },
    { name: "PlumeDrive/resources/icon.png", data: `icon-${version}`, deflate: true },
    { name: "PlumeDrive/LICENSE-PlumeDrive-AGPL-3.0.txt", data: "AGPL-3.0-or-later", deflate: true },
  ]);
}

function fakeRelease(version: string, zip: Buffer, extra: Partial<GitHubAsset> = {}): GitHubRelease {
  return {
    tag_name: `v${version}`,
    html_url: `https://github.com/mengyuruxing/PlumeDrive/releases/tag/v${version}`,
    body: `## PlumeDrive v${version}\n- 在线更新测试版本`,
    published_at: "2026-12-26T00:00:00Z",
    assets: [
      { name: "PlumeDrive-Source.zip", size: 10, browser_download_url: "https://github.com/mengyuruxing/PlumeDrive/archive/refs/tags/v0.2.1.zip" },
      {
        name: `PlumeDrive-${version}-Windows-x64-Portable.zip`,
        size: zip.length,
        browser_download_url: `https://github.com/mengyuruxing/PlumeDrive/releases/download/v${version}/PlumeDrive-${version}-Windows-x64-Portable.zip`,
        digest: `sha256:${sha256Buffer(zip)}`,
        ...extra,
      },
    ],
  };
}

describe("updater 版本比较与资产选择", () => {
  it("compareVersions 按语义化版本比较并正确处理预发布版本", () => {
    expect(compareVersions("0.2.0", "0.2.1")).toBeLessThan(0);
    expect(compareVersions("v0.2.1", "0.2.0")).toBeGreaterThan(0);
    expect(compareVersions("0.2.0", "0.2.0")).toBe(0);
    expect(compareVersions("0.2.0", "0.10.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0-beta.1", "1.0.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0-beta.2", "1.0.0-beta.10")).toBeLessThan(0);
    expect(compareVersions("1.0.0-rc.1", "1.0.0-beta.9")).toBeGreaterThan(0);
  });

  it("pickAppAsset 只选 Windows 便携 ZIP 且优先匹配目标版本", () => {
    const assets: GitHubAsset[] = [
      { name: "PlumeDrive-0.2.1-Source.zip" },
      { name: "PlumeDrive-Setup-0.2.1.exe" },
      { name: "PlumeDrive-0.2.1-Windows-x64-Portable.zip.blockmap" },
      { name: "PlumeDrive-0.2.0-Windows-x64-Portable.zip" },
      { name: "PlumeDrive-0.2.1-Windows-x64-Portable.zip" },
    ];
    expect(pickAppAsset(assets, "0.2.1")?.name).toBe("PlumeDrive-0.2.1-Windows-x64-Portable.zip");
    expect(pickAppAsset([{ name: "PlumeDrive-Setup.exe" }], "0.2.1")).toBeNull();
    expect(pickAppAsset([], "0.2.1")).toBeNull();
  });

  it("只接受带 sha256 digest 的资产与受信任 GitHub HTTPS 地址", () => {
    expect(expectedSha256FromAsset({ name: "a", digest: "sha256:" + "A".repeat(64) })).toBe("a".repeat(64));
    expect(expectedSha256FromAsset({ name: "a", digest: "md5:abc" })).toBe("");
    expect(expectedSha256FromAsset({ name: "a" })).toBe("");
    expect(assertTrustedGitHubUrl("https://api.github.com/repos/mengyuruxing/PlumeDrive/releases/latest")).toContain("api.github.com");
    expect(assertTrustedGitHubUrl("https://github.com/mengyuruxing/PlumeDrive/releases/download/v0.2.1/x.zip")).toContain("github.com");
    expect(assertTrustedGitHubUrl("https://objects.githubusercontent.com/github-production-release-asset/x")).toContain("objects.githubusercontent.com");
    expect(() => assertTrustedGitHubUrl("http://github.com/x.zip")).toThrow(/HTTPS/);
    expect(() => assertTrustedGitHubUrl("https://github.com.evil.example/x.zip")).toThrow(/非 GitHub/);
    expect(() => assertTrustedGitHubUrl("https://user:pass@github.com/x.zip")).toThrow(/凭据/);
  });
});

describe("updater 纯 Node ZIP 解压与防穿越", () => {
  it("支持 STORE 与 deflate 条目并校验 CRC32", () => {
    const zip = makeUpdateZip("0.2.1", "zip");
    const out = makeTemp("plume-unzip-");
    const res = extractZip(zip, out);
    expect(res.extracted).toBe(7);
    const pkg = JSON.parse(fs.readFileSync(path.join(out, "PlumeDrive", "resources", "app", "package.json"), "utf8"));
    expect(pkg.version).toBe("0.2.1");
    expect(fs.readFileSync(path.join(out, "PlumeDrive", "resources", "core-dist", "index.js"), "utf8")).toContain("core-0.2.1-zip");
  });

  it("拒绝 zip-slip、盘符绝对路径与 CRC 错误条目", () => {
    expect(() => safeJoinInside("C:\\tmp\\dest", "../evil.txt")).toThrow(/穿越/);
    expect(() => safeJoinInside("C:\\tmp\\dest", "a/../../evil.txt")).toThrow(/穿越/);
    expect(() => safeJoinInside("C:\\tmp\\dest", "C:\\Windows\\evil.txt")).toThrow(/绝对路径/);
    expect(() => safeJoinInside("C:\\tmp\\dest", "/etc/passwd")).toThrow(/绝对路径/);
    expect(() => safeJoinInside("C:\\tmp\\dest", "a/b:c.txt")).toThrow(/穿越/);

    const out = makeTemp("plume-unzip-evil-");
    const slip = buildZip([{ name: "../evil.txt", data: "pwn" }]);
    expect(() => extractZip(slip, path.join(out, "x"))).toThrow(/穿越/);
    expect(fs.existsSync(path.join(out, "evil.txt"))).toBe(false);

    const badCrc = buildZip([{ name: "PlumeDrive/ok.txt", data: "hello", crcOverride: 0x12345678 }]);
    expect(() => extractZip(badCrc, path.join(out, "y"))).toThrow(/CRC32/);
  });

  it("findPortableRoot 定位便携包根并核对版本", () => {
    const dir = makeTemp("plume-root-");
    makePortableTree(path.join(dir, "PlumeDrive"), "0.2.1", "find");
    const found = findPortableRoot(dir, "0.2.1");
    expect(found.version).toBe("0.2.1");
    expect(found.dir).toBe(path.join(dir, "PlumeDrive"));
    expect(() => findPortableRoot(dir, "0.2.2")).toThrow(/版本与目标版本不符/);
    expect(() => findPortableRoot(makeTemp("plume-empty-"), "0.2.1")).toThrow(/未找到/);
  });
});

describe("updater 更新脚本生成（纯 ASCII + Base64 内嵌中文路径）", () => {
  it("脚本全 ASCII，中文路径与重启参数可解码还原", () => {
    const script = buildApplyScript({
      installDir: "D:\\软件\\PlumeDrive 云羽",
      stagingDir: "C:\\Users\\测试用户\\Temp\\plume\\extracted\\PlumeDrive",
      oldPid: 12345,
      dataDir: "C:\\Users\\测试用户\\AppData\\Roaming\\PlumeDrive 云羽",
      logFile: "C:\\Users\\测试用户\\AppData\\Roaming\\PlumeDrive 云羽\\update.log",
      workRoot: "C:\\Users\\测试用户\\Temp\\plume-update-abc",
      relaunchArgs: ["--user-data-dir=C:\\Users\\测试用户\\Temp\\ud", "--flag=line1\nline2"],
    });
    // eslint-disable-next-line no-control-regex
    expect(/[^\x00-\x7F]/.test(script)).toBe(false);
    const b64s = [...script.matchAll(/Read-Utf8B64 '([A-Za-z0-9+/=]+)'/g)].map((m) => Buffer.from(m[1], "base64").toString("utf8"));
    expect(b64s).toContain("D:\\软件\\PlumeDrive 云羽");
    expect(b64s).toContain("C:\\Users\\测试用户\\Temp\\plume\\extracted\\PlumeDrive");
    expect(b64s).toContain("C:\\Users\\测试用户\\AppData\\Roaming\\PlumeDrive 云羽\\update.log");
    const relaunch = b64s.find((s) => s.includes("--user-data-dir=")) || "";
    expect(relaunch).toContain("--user-data-dir=C:\\Users\\测试用户\\Temp\\ud");
    expect(relaunch).toContain("--flag=line1 line2");
    expect(script).toContain(".Split([char]10)");
    expect(script).toContain("update-backup-");
    expect(script).toContain("Invoke-DelayedCleanup");
    expect(script).not.toContain("vault.json");
  });
});

describe("Updater 检查与一键更新（注入网络/拉起钩子）", () => {
  function setup(version = "0.2.1") {
    const base = makeTemp("plume-updater-");
    const installRoot = path.join(base, "app-install");
    const dataDir = path.join(base, "user-data");
    const tmpRoot = path.join(base, "tmp");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(tmpRoot, { recursive: true });
    makePortableTree(installRoot, "0.2.0", "old");
    fs.writeFileSync(path.join(dataDir, "vault.json"), '{"version":1,"accounts":[{"id":"acc_keep"}],"settings":{"downloadDir":"D:\\\\Downloads"}}', "utf8");
    fs.writeFileSync(path.join(dataDir, ".vault-key"), "keep-vault-key-bytes", "utf8");

    const zip = makeUpdateZip(version, "new");
    const release = fakeRelease(version, zip);
    const zipFile = path.join(base, "release.zip");
    fs.writeFileSync(zipFile, zip);

    let launched: { scriptFile: string; workDir: string } | null = null;
    let restartCalls = 0;
    const updater = new Updater({
      currentVersion: "0.2.0",
      dataDir,
      mode: "portable",
      installRoot,
      resourcesDir: path.join(installRoot, "resources"),
      exePath: path.join(installRoot, "PlumeDrive.exe"),
      pidToStop: 424242,
      relaunchArgs: ["--user-data-dir=C:\\Temp\\plume 测试"],
      tmpRoot,
      restartDelayMs: 25,
      fetchRelease: async () => release,
      downloadAsset: async (_asset, dest) => { fs.copyFileSync(zipFile, dest); },
      launchApply: (scriptFile, workDir) => { launched = { scriptFile, workDir }; return 9876; },
      onRequestRestart: () => { restartCalls++; },
    });
    return { base, installRoot, dataDir, tmpRoot, updater, zipFile, getLaunched: () => launched, getRestartCalls: () => restartCalls };
  }

  it("check 返回新版本、便携版可一键更新；apply 生成暂存包与纯 ASCII 脚本并触发重启", async () => {
    const ctx = setup("0.2.1");
    const info = await ctx.updater.check({ force: true });
    expect(info.latestVersion).toBe("0.2.1");
    expect(info.updateAvailable).toBe(true);
    expect(info.hasPackageAsset).toBe(true);
    expect(info.mode).toBe("portable");
    expect(info.canAutoUpdate).toBe(true);
    expect(info.assetName).toBe("PlumeDrive-0.2.1-Windows-x64-Portable.zip");

    await expect(ctx.updater.apply({ confirmed: false })).rejects.toMatchObject({ code: "CONFIRM_REQUIRED" });

    const res = await ctx.updater.apply({ confirmed: true });
    expect(res).toMatchObject({ ok: true, restarting: true, version: "0.2.1" });

    const launched = ctx.getLaunched();
    expect(launched).toBeTruthy();
    expect(fs.existsSync(launched!.scriptFile)).toBe(true);
    const scriptText = fs.readFileSync(launched!.scriptFile, "utf8");
    // eslint-disable-next-line no-control-regex
    expect(/[^\x00-\x7F]/.test(scriptText)).toBe(false);
    expect(Buffer.from(scriptText.match(/Read-Utf8B64 '([A-Za-z0-9+/=]+)'/)![1], "base64").toString("utf8")).toBe(ctx.installRoot);
    const stagedPkg = JSON.parse(fs.readFileSync(path.join(launched!.workDir, "extracted", "PlumeDrive", "resources", "app", "package.json"), "utf8"));
    expect(stagedPkg.version).toBe("0.2.1");
    expect(fs.readFileSync(path.join(launched!.workDir, "extracted", "PlumeDrive", "resources", "core-dist", "index.js"), "utf8")).toContain("core-0.2.1-new");

    // 数据目录中的账号保险库在更新准备阶段保持原样
    expect(fs.readFileSync(path.join(ctx.dataDir, "vault.json"), "utf8")).toContain("acc_keep");
    expect(fs.readFileSync(path.join(ctx.dataDir, ".vault-key"), "utf8")).toBe("keep-vault-key-bytes");

    await new Promise((r) => setTimeout(r, 360));
    expect(ctx.getRestartCalls()).toBe(1);
    expect(ctx.updater.snapshot().applying).toBe(true);
  });

  it("SHA-256 不一致、缺少 digest、已是最新版本、非便携模式与 .git 目录均拒绝更新", async () => {
    // 1) digest 不一致
    const bad = setup("0.2.1");
    const badUpdater = new Updater({
      currentVersion: "0.2.0",
      dataDir: bad.dataDir,
      mode: "portable",
      installRoot: bad.installRoot,
      resourcesDir: path.join(bad.installRoot, "resources"),
      exePath: path.join(bad.installRoot, "PlumeDrive.exe"),
      tmpRoot: bad.tmpRoot,
      fetchRelease: async () => fakeRelease("0.2.1", fs.readFileSync(bad.zipFile), { digest: "sha256:" + "0".repeat(64) }),
      downloadAsset: async (_asset, dest) => { fs.copyFileSync(bad.zipFile, dest); },
      launchApply: () => 1,
      onRequestRestart: () => { throw new Error("must not restart"); },
    });
    await expect(badUpdater.apply({ confirmed: true })).rejects.toMatchObject({ code: "DIGEST_MISMATCH" });
    expect(badUpdater.snapshot().applying).toBe(false);
    expect(fs.readdirSync(bad.tmpRoot)).toHaveLength(0);

    // 2) 缺少 digest
    const noDigest = setup("0.2.1");
    const noDigestUpdater = new Updater({
      currentVersion: "0.2.0",
      dataDir: noDigest.dataDir,
      mode: "portable",
      installRoot: noDigest.installRoot,
      resourcesDir: path.join(noDigest.installRoot, "resources"),
      exePath: path.join(noDigest.installRoot, "PlumeDrive.exe"),
      tmpRoot: noDigest.tmpRoot,
      fetchRelease: async () => fakeRelease("0.2.1", fs.readFileSync(noDigest.zipFile), { digest: "" }),
      downloadAsset: async (_asset, dest) => { fs.copyFileSync(noDigest.zipFile, dest); },
      launchApply: () => 1,
    });
    await expect(noDigestUpdater.apply({ confirmed: true })).rejects.toMatchObject({ code: "PACKAGE_DIGEST_MISSING" });

    // 3) 已是最新版本
    const upToDate = setup("0.2.0");
    await expect(upToDate.updater.apply({ confirmed: true })).rejects.toMatchObject({ code: "ALREADY_UP_TO_DATE" });

    // 4) 源码模式拒绝一键更新
    const sourceDir = makeTemp("plume-source-");
    const sourceUpdater = new Updater({ currentVersion: "0.2.0", dataDir: sourceDir, mode: "source", fetchRelease: async () => fakeRelease("0.2.1", Buffer.from("x")) });
    expect(sourceUpdater.snapshot().canAutoUpdate).toBe(false);
    expect(sourceUpdater.snapshot().autoUpdateReason).toContain("源码");
    await expect(sourceUpdater.apply({ confirmed: true })).rejects.toMatchObject({ code: "UPDATE_NOT_SUPPORTED" });

    // 5) 即使误传 portable 模式，只要目录是 git 仓库也拒绝覆盖
    const gitCtx = setup("0.2.1");
    fs.mkdirSync(path.join(gitCtx.installRoot, ".git"));
    await expect(gitCtx.updater.apply({ confirmed: true })).rejects.toMatchObject({ code: "UPDATE_NOT_SUPPORTED" });
  });
});

describe("在线更新 HTTP 接口边界", () => {
  it("/health 与 /api/overview 使用 appVersion；apply 拒绝跨站 Origin、未确认请求与不支持的运行模式", async () => {
    const dataDir = makeTemp("plume-api-update-");
    const handle = await startPlumeServer({ port: 0, dataDir, appVersion: "0.2.0", update: { mode: "source" } });
    try {
      const health = await fetch(`${handle.url}/health`).then((r) => r.json() as any);
      expect(health).toMatchObject({ ok: true, name: "PlumeDrive", version: "0.2.0" });
      const overview = await fetch(`${handle.url}/api/overview`).then((r) => r.json() as any);
      expect(overview.version).toBe("0.2.0");

      const crossSite = await fetch(`${handle.url}/api/update/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
        body: JSON.stringify({ confirmed: true }),
      });
      expect(crossSite.status).toBe(403);
      expect((await crossSite.json() as any).error.code).toBe("FORBIDDEN_ORIGIN");

      const notConfirmed = await fetch(`${handle.url}/api/update/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: handle.url },
        body: JSON.stringify({ confirmed: false }),
      });
      expect(notConfirmed.status).toBe(400);
      expect((await notConfirmed.json() as any).error.code).toBe("CONFIRM_REQUIRED");

      const unsupported = await fetch(`${handle.url}/api/update/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: handle.url },
        body: JSON.stringify({ confirmed: true }),
      });
      expect(unsupported.status).toBe(400);
      const unsupportedBody = await unsupported.json() as any;
      expect(unsupportedBody.error.code).toBe("UPDATE_NOT_SUPPORTED");
      expect(unsupportedBody.error.message).toContain("源码");
    } finally {
      await handle.close();
    }
  });
});
