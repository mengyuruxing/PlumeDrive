import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { startPlumeServer } from "../src/server.js";
import {
  APPLY_DOWNLOAD_TOTAL_BUDGET_MS,
  APPLY_MAX_BACKEND_DURATION_MS,
  DEFAULT_MIRRORS,
  Updater,
  assertDownloadUrlAllowed,
  assertTrustedGitHubUrl,
  buildApplyScript,
  buildDownloadCandidates,
  compareVersions,
  crc32,
  downloadVerifiedAsset,
  expectedSha256FromAsset,
  extractTagFromLocation,
  extractZip,
  findPortableRoot,
  normalizeMirrorPref,
  parseExpandedAssetsHtml,
  parseSha256Sums,
  pickAppAsset,
  resolveLatestRelease,
  resolveTrustedShaForAsset,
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

  it("/api/update/status 与 PUT /api/settings 的下载源偏好校验（非法镜像拒绝、合法保存并反映到 mirrorMode）", async () => {
    const dataDir = makeTemp("plume-api-mirror-");
    const handle = await startPlumeServer({ port: 0, dataDir, appVersion: "0.2.1", update: { mode: "source" } });
    try {
      const st0 = await fetch(`${handle.url}/api/update/status`).then((r) => r.json() as any);
      expect(st0.ok).toBe(true);
      expect(st0.updateInfo.mirrorMode).toBe("auto");
      expect(st0.updateInfo.lastResult).toBeNull();
      expect(st0.updateInfo.progress).toBeNull();

      const settings0 = await fetch(`${handle.url}/api/settings`).then((r) => r.json() as any);
      expect(settings0.updateMirror).toBe("auto");

      const bad = await fetch(`${handle.url}/api/settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updateMirror: "http://evil.example.com/" }),
      });
      expect(bad.status).toBe(400);
      expect((await bad.json() as any).error.code).toBe("BAD_SETTING");

      const badCred = await fetch(`${handle.url}/api/settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updateMirror: "https://user:pass@mirror.example.com/" }),
      });
      expect(badCred.status).toBe(400);

      const good = await fetch(`${handle.url}/api/settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updateMirror: "https://mirror.example.com" }),
      });
      expect(good.status).toBe(200);
      expect((await good.json() as any).updateMirror).toBe("https://mirror.example.com/");
      const st1 = await fetch(`${handle.url}/api/update/status`).then((r) => r.json() as any);
      expect(st1.updateInfo.mirrorMode).toBe("https://mirror.example.com/");

      const off = await fetch(`${handle.url}/api/settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updateMirror: "official" }),
      });
      expect((await off.json() as any).updateMirror).toBe("official");
    } finally {
      await handle.close();
    }
  });
});

describe("updater 镜像偏好与 URL 白名单（离线）", () => {
  const official = "https://github.com/mengyuruxing/PlumeDrive/releases/download/v0.2.2/PlumeDrive-0.2.2-Windows-x64-Portable.zip";

  it("normalizeMirrorPref / buildDownloadCandidates / assertDownloadUrlAllowed 强制 HTTPS、禁止凭据、仅允许代理 GitHub 路径", () => {
    expect(normalizeMirrorPref("auto").mode).toBe("auto");
    expect(normalizeMirrorPref("official").mode).toBe("official");
    expect(normalizeMirrorPref("https://my-mirror.example.com").prefix).toBe("https://my-mirror.example.com/");
    expect(normalizeMirrorPref("http://127.0.0.1:8787/").mode).toBe("custom");
    expect(() => normalizeMirrorPref("http://evil.example.com/")).toThrow(/HTTPS/);
    expect(() => normalizeMirrorPref("https://user:pass@mirror.example.com/")).toThrow(/账号密码|凭据/);

    expect(buildDownloadCandidates(official, "official")).toHaveLength(1);
    expect(buildDownloadCandidates(official, "auto")).toHaveLength(1 + DEFAULT_MIRRORS.length);
    const custom = buildDownloadCandidates(official, "https://my-mirror.example.com/");
    expect(custom[0].url.startsWith("https://my-mirror.example.com/")).toBe(true);

    expect(assertDownloadUrlAllowed(official, "auto")).toBe(official);
    expect(assertDownloadUrlAllowed("https://gh-proxy.com/" + official, "auto")).toContain("gh-proxy.com");
    expect(() => assertDownloadUrlAllowed("https://gh-proxy.com/https://evil.com/x.zip", "auto")).toThrow(/GitHub/);
    expect(() => assertDownloadUrlAllowed("https://evil.example.com/" + official, "auto")).toThrow(/未受信任/);
    expect(() => assertDownloadUrlAllowed("http://gh-proxy.com/" + official, "auto")).toThrow(/HTTPS|未受信任/);
  });

  it("parseSha256Sums / parseExpandedAssetsHtml / extractTagFromLocation 正确解析每个资产的摘要", () => {
    const sums = parseSha256Sums(`${"a".repeat(64)}  PlumeDrive-0.2.2-Windows-x64-Portable.zip\r\n${"b".repeat(64)} *SHA256SUMS.txt\r\n`);
    expect(sums.get("PlumeDrive-0.2.2-Windows-x64-Portable.zip")).toBe("a".repeat(64));
    expect(sums.get("SHA256SUMS.txt")).toBe("b".repeat(64));
    expect(extractTagFromLocation("https://github.com/mengyuruxing/PlumeDrive/releases/tag/v0.2.2?x=1")).toBe("v0.2.2");

    const html = `
      <div><a href="/mengyuruxing/PlumeDrive/releases/download/v0.2.2/PlumeDrive-0.2.2-Windows-x64-Portable.zip"><span>zip</span></a>
        <span>42.10 MB</span><span>sha256:${"c".repeat(64)}</span></div>
      <div><a href="/mengyuruxing/PlumeDrive/releases/download/v0.2.2/SHA256SUMS.txt">sums</a><span>sha256:${"d".repeat(64)}</span></div>`;
    const assets = parseExpandedAssetsHtml(html, "v0.2.2");
    expect(assets).toHaveLength(2);
    expect(assets[0].name).toBe("PlumeDrive-0.2.2-Windows-x64-Portable.zip");
    expect(assets[0].digest).toBe(`sha256:${"c".repeat(64)}`);
    expect(assets[0].size).toBe(Math.round(42.1 * 1024 * 1024));
    expect(assets[1].digest).toBe(`sha256:${"d".repeat(64)}`);

    // 最后一个资产块后面跟很长一段 HTML 时摘要仍必须被解析到
    const longHtml = `<a href="/mengyuruxing/PlumeDrive/releases/download/v0.2.2/PlumeDrive-0.2.2-Windows-x64-Portable.zip">zip</a><span>${"x".repeat(7000)}</span><span>sha256:${"e".repeat(64)}</span>`;
    expect(parseExpandedAssetsHtml(longHtml, "v0.2.2")[0].digest).toBe(`sha256:${"e".repeat(64)}`);
  });

  it("resolveTrustedShaForAsset：官方一致优先；纯镜像需 >=2 个不同主机一致；单镜像/冲突返回空", () => {
    const assetName = "PlumeDrive-0.2.2-Windows-x64-Portable.zip";
    const src = (trust: string, host: string, sha: string) => ({ trust, mirrorHost: host, assets: [{ name: assetName, digest: `sha256:${sha}` }] });
    const A = "a".repeat(64), B = "b".repeat(64), C = "c".repeat(64);
    expect(resolveTrustedShaForAsset(assetName, [src("official", "github.com", A), src("mirror", "m1", B)])).toEqual({ sha: A, trust: "official" });
    const cross = resolveTrustedShaForAsset(assetName, [src("mirror", "m1", A), src("mirror-html", "m2", A), src("mirror", "m3", B)]);
    expect(cross).toEqual({ sha: A, trust: "mirror-cross-checked" });
    expect(resolveTrustedShaForAsset(assetName, [src("mirror", "m1", A), src("mirror-html", "m1", A)]).sha).toBe("");
    expect(resolveTrustedShaForAsset(assetName, [src("mirror", "m1", A), src("mirror", "m2", B)]).sha).toBe("");
    expect(resolveTrustedShaForAsset(assetName, [src("mirror", "m1", C), src("mirror", "m2", C), src("mirror", "m3", A), src("mirror", "m4", A)]).sha).toBe("");
  });

  function mockLatestFetch(version: string, sha: string, opts: { apiStatus: number; officialHtml: boolean; mirrors: string[] }) {
    const tag = `v${version}`;
    const assetName = `PlumeDrive-${version}-Windows-x64-Portable.zip`;
    const impl = async (url: string, init?: RequestInit) => {
      if (url === `https://api.github.com/repos/mengyuruxing/PlumeDrive/releases/latest`) {
        if (opts.apiStatus === 200) {
          return new Response(JSON.stringify({ tag_name: tag, html_url: `https://github.com/mengyuruxing/PlumeDrive/releases/tag/${tag}`, body: "notes", published_at: "2026-12-26T00:00:00Z", assets: [{ name: assetName, size: 1234, digest: `sha256:${sha}`, browser_download_url: `https://github.com/mengyuruxing/PlumeDrive/releases/download/${tag}/${assetName}` }] }), { status: 200 });
        }
        return new Response('{"message":"API rate limit exceeded"}', { status: opts.apiStatus });
      }
      if (url === "https://github.com/mengyuruxing/PlumeDrive/releases/latest" && (init as any)?.redirect === "manual") {
        if (opts.officialHtml) return new Response("", { status: 302, headers: { location: `https://github.com/mengyuruxing/PlumeDrive/releases/tag/${tag}` } });
        return new Response("bad gateway", { status: 502 });
      }
      if (url.includes("/releases/expanded_assets/")) {
        const tagPath = `/releases/expanded_assets/${tag}`;
        const isMirrorUrl = opts.mirrors.some((h) => url.startsWith(`https://${h}/`));
        const isOfficialExpanded = url === `https://github.com/mengyuruxing/PlumeDrive${tagPath}`;
        if ((isOfficialExpanded && opts.officialHtml) || (isMirrorUrl && url.includes(tagPath))) {
          return new Response(`<a href="/mengyuruxing/PlumeDrive/releases/download/${tag}/${assetName}">zip</a><span>${sha.slice(0, 8)}</span><span>sha256:${sha}</span>`, { status: 200 });
        }
        return new Response("nope", { status: 502 });
      }
      if (url.includes("api.github.com/repos/mengyuruxing/PlumeDrive/releases/latest") && url.startsWith("https://gh")) {
        const host = url.replace("https://", "").split("/")[0];
        if (opts.mirrors.includes(host)) {
          return new Response(JSON.stringify({ tag_name: tag, assets: [{ name: assetName, size: 1234, digest: `sha256:${sha}`, browser_download_url: `https://github.com/mengyuruxing/PlumeDrive/releases/download/${tag}/${assetName}` }] }), { status: 200 });
        }
      }
      return new Response("unreachable", { status: 502 });
    };
    return impl as unknown as typeof fetch;
  }

  it("resolveLatestRelease：官方 API 403 回退官方网页摘要（官方成功即提前采用）", async () => {
    const sha = "1".repeat(64);
    const fetchImpl = mockLatestFetch("0.2.2", sha, { apiStatus: 403, officialHtml: true, mirrors: [] });
    const rel = await resolveLatestRelease({ mirrorPref: "auto", fetchImpl, timeoutMs: 1500 });
    expect(rel.tag_name).toBe("v0.2.2");
    expect(rel.sourceLabel).toContain("官方网页");
    expect(rel.tagCrossChecked).toBe(true);
    const asset = rel.assets.find((a) => a.name === "PlumeDrive-0.2.2-Windows-x64-Portable.zip");
    expect(asset?.digest).toBe(`sha256:${sha}`);
    expect(asset?.hashTrust).toBe("official");
  });

  it("resolveLatestRelease：官方全挂时用两个镜像交叉核对；只有一个镜像可达时不给摘要；用探针和坏包换源完成镜像下载", async () => {
    const sha = "2".repeat(64);
    const both = await resolveLatestRelease({ mirrorPref: "auto", fetchImpl: mockLatestFetch("0.2.2", sha, { apiStatus: 502, officialHtml: false, mirrors: ["gh-proxy.com", "ghproxy.net"] }), timeoutMs: 1500 });
    expect(both.tag_name).toBe("v0.2.2");
    expect(both.tagCrossChecked).toBe(true);
    expect(both.sourceLabel).toContain("镜像元数据交叉核对");
    const bothAsset = both.assets.find((a) => a.name === "PlumeDrive-0.2.2-Windows-x64-Portable.zip");
    expect(bothAsset?.hashTrust).toBe("mirror-cross-checked");
    expect(bothAsset?.digest).toBe(`sha256:${sha}`);

    const single = await resolveLatestRelease({ mirrorPref: "auto", fetchImpl: mockLatestFetch("0.2.2", sha, { apiStatus: 502, officialHtml: false, mirrors: ["gh-proxy.com"] }), timeoutMs: 1500 });
    expect(single.tagCrossChecked).toBe(false);
    expect(single.assets.find((a) => a.name === "PlumeDrive-0.2.2-Windows-x64-Portable.zip")?.digest).toBe("");
  });

  it("downloadVerifiedAsset：最快镜像返回坏包自动换下一个源成功；全部坏包/缺摘要拒绝且不留文件；持续低速源被换掉", async () => {
    const goodBuf = Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.alloc(4096, 7)]);
    const badBuf = Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.alloc(4096, 9)]);
    const expected = sha256Buffer(goodBuf);
    const asset: GitHubAsset = { name: "PlumeDrive-0.2.2-Windows-x64-Portable.zip", size: goodBuf.length, browser_download_url: "https://github.com/mengyuruxing/PlumeDrive/releases/download/v0.2.2/PlumeDrive-0.2.2-Windows-x64-Portable.zip" };
    const tmp = makeTemp("plume-dl-");
    const probeImpl = async (cand: { label: string }) => ({ ...cand, ok: true, latencyMs: cand.label === "gh-proxy.com" ? 5 : cand.label === "ghproxy.net" ? 20 : 100, probedTotal: goodBuf.length });
    const fetchImpl = (async (url: string) => {
      if (url.includes("gh-proxy.com")) return new Response(badBuf, { status: 200 });
      if (url.includes("ghproxy.net")) return new Response(goodBuf, { status: 200 });
      throw new Error("official should not be needed");
    }) as unknown as typeof fetch;

    const ok = await downloadVerifiedAsset(asset, path.join(tmp, "ok.zip"), { sha256: expected, mirrorPref: "auto", fetchImpl, probeImpl, probeTimeoutMs: 500, minSpeedBps: 0 });
    expect(ok.verified).toBe(true);
    expect(ok.mirrorUsed).toBe("ghproxy.net");
    expect(ok.attempts).toBe(2);

    const badFetch = (async () => new Response(badBuf, { status: 200 })) as unknown as typeof fetch;
    await expect(downloadVerifiedAsset(asset, path.join(tmp, "bad.zip"), { sha256: expected, mirrorPref: "auto", fetchImpl: badFetch, probeImpl, probeTimeoutMs: 500, minSpeedBps: 0 })).rejects.toThrow(/所有下载源均失败/);
    expect(fs.existsSync(path.join(tmp, "bad.zip"))).toBe(false);

    await expect(downloadVerifiedAsset(asset, path.join(tmp, "nosha.zip"), { sha256: "" })).rejects.toMatchObject({ code: "PACKAGE_DIGEST_MISSING" });

    // 持续低速：探测最快但限速 12KB/s 的源在还有备选源时被放弃
    const slowFetch = (async (url: string) => {
      if (url.includes("gh-proxy.com")) {
        let sent = 0;
        const stream = new ReadableStream({
          async pull(controller) {
            await new Promise((r) => setTimeout(r, 15));
            if (sent >= goodBuf.length) { controller.close(); return; }
            const n = Math.min(512, goodBuf.length - sent);
            controller.enqueue(new Uint8Array(goodBuf.subarray(sent, sent + n)));
            sent += n;
          },
        });
        return new Response(stream, { status: 200, headers: { "content-length": String(goodBuf.length) } });
      }
      if (url.includes("ghproxy.net")) return new Response(goodBuf, { status: 200 });
      throw new Error("unused");
    }) as unknown as typeof fetch;
    const slow = await downloadVerifiedAsset(asset, path.join(tmp, "slow.zip"), { sha256: expected, mirrorPref: "auto", fetchImpl: slowFetch, probeImpl, probeTimeoutMs: 500, minSpeedBps: 100 * 1024, speedGraceMs: 80 });
    expect(slow.mirrorUsed).toBe("ghproxy.net");
    expect(slow.attempts).toBe(2);
  });
});

describe("更新下载进度实时上报与慢网总预算（离线合成流）", () => {
  const assetUrl = "https://github.com/mengyuruxing/PlumeDrive/releases/download/v0.3.1/PlumeDrive-0.3.1-Windows-x64-Portable.zip";

  it("downloadVerifiedAsset：分块慢速流式下载时进度回调在下载途中多次更新、单调递增并最终到达 100%", async () => {
    // 10 个 64KB 块、每块间隔 120ms（全程约 1.2s），300ms 节流应产生多次中途进度事件
    const chunkCount = 10;
    const chunkBytes = 64 * 1024;
    const full = Buffer.concat(Array.from({ length: chunkCount }, (_, i) => Buffer.alloc(chunkBytes, (i * 17 + 5) & 0xff)));
    const expected = sha256Buffer(full);
    const asset: GitHubAsset = { name: "PlumeDrive-0.3.1-Windows-x64-Portable.zip", size: full.length, browser_download_url: assetUrl };
    const tmp = makeTemp("plume-dl-progress-");
    const dest = path.join(tmp, "progress.zip");

    const probeImpl = async (cand: { label?: string }) => ({ ...cand, ok: true, latencyMs: 5, probedTotal: full.length });
    let pullCount = 0;
    const fetchImpl = (async (url: string) => {
      expect(String(url)).toBe(assetUrl);
      let offset = 0;
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (offset >= full.length) { controller.close(); return; }
          await new Promise((r) => setTimeout(r, 120));
          pullCount++;
          const next = full.subarray(offset, Math.min(full.length, offset + chunkBytes));
          offset += next.length;
          controller.enqueue(new Uint8Array(next));
        },
      });
      return new Response(stream, { status: 200, headers: { "content-length": String(full.length) } });
    }) as unknown as typeof fetch;

    const stages: string[] = [];
    const details: Array<{ downloadedBytes: number; totalBytes: number; speedBps: number; percent: number | null; mirrorHost: string; stage: string }> = [];
    const result = await downloadVerifiedAsset(asset, dest, {
      sha256: expected,
      mirrorPref: "auto",
      fetchImpl,
      probeImpl,
      probeTimeoutMs: 500,
      onProgress: (s) => stages.push(s),
      onDetail: (d) => details.push(d),
    });

    expect(result.verified).toBe(true);
    expect(result.sha256).toBe(expected);
    expect(pullCount).toBe(chunkCount);
    expect(fs.readFileSync(dest).equals(full)).toBe(true);
    expect(fs.existsSync(`${dest}.part`)).toBe(false);

    // 修复前只会在下载结束后回调一次（下载未收完时回调数为 0）；现在必须在下载途中多次触发
    expect(details.length).toBeGreaterThanOrEqual(4);
    const midEvents = details.filter((ev) => ev.downloadedBytes < full.length);
    expect(midEvents.length).toBeGreaterThanOrEqual(3);
    // 首次进度回调就发生在下载完成之前（已收到部分字节但远未收完）
    expect(details[0].downloadedBytes).toBeGreaterThan(0);
    expect(details[0].downloadedBytes).toBeLessThan(full.length);
    expect(midEvents[0].downloadedBytes).toBeGreaterThan(0);
    expect(midEvents[0].percent).not.toBeNull();
    expect(midEvents[0].percent!).toBeGreaterThan(0);
    expect(midEvents[0].percent!).toBeLessThan(100);
    for (const ev of midEvents) {
      expect(ev.percent!).toBeLessThan(100);
      expect(ev.stage).toContain("已下载");
    }
    for (let i = 1; i < details.length; i++) {
      expect(details[i].downloadedBytes).toBeGreaterThanOrEqual(details[i - 1].downloadedBytes);
      expect(details[i].percent!).toBeGreaterThanOrEqual(details[i - 1].percent!);
    }
    const last = details[details.length - 1];
    expect(last.downloadedBytes).toBe(full.length);
    expect(last.percent).toBe(100);
    // 面向 UI 的 stage 文案在下载途中也多次更新为「已下载…」
    expect(stages.filter((s) => s.includes("已下载")).length).toBeGreaterThanOrEqual(4);
    expect(stages[stages.length - 1]).toContain("SHA-256 校验通过");
  }, 20000);

  it("downloadVerifiedAsset：跨源总下载预算超时会中止当前源且不再尝试后续源，并清理临时文件", async () => {
    const goodBuf = Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.alloc(4096, 1)]);
    const expected = sha256Buffer(goodBuf);
    const asset: GitHubAsset = { name: "PlumeDrive-0.3.1-Windows-x64-Portable.zip", size: goodBuf.length, browser_download_url: assetUrl };
    const tmp = makeTemp("plume-dl-budget-");
    const dest = path.join(tmp, "budget.zip");
    expect(APPLY_DOWNLOAD_TOTAL_BUDGET_MS).toBe(45 * 60 * 1000);
    expect(APPLY_MAX_BACKEND_DURATION_MS).toBe(55 * 60 * 1000);
    expect(APPLY_MAX_BACKEND_DURATION_MS).toBeGreaterThan(APPLY_DOWNLOAD_TOTAL_BUDGET_MS);

    const probeImpl = async (cand: { label?: string; url?: string }) => {
      const u = String(cand.url || "");
      return { ...cand, ok: true, latencyMs: u.includes("gh-proxy.com") ? 5 : u.includes("ghproxy.net") ? 20 : 100, probedTotal: goodBuf.length };
    };
    let nonFirstSourceCalls = 0;
    const fetchImpl = (async (url: string) => {
      if (!String(url).includes("gh-proxy.com")) {
        nonFirstSourceCalls++;
        return new Response(goodBuf, { status: 200 });
      }
      // 永不结束的细流：能持续收到小块，只有「总下载预算」计时器能结束它
      let cancelled = false;
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          while (!cancelled) {
            await new Promise((r) => setTimeout(r, 80));
            if (cancelled) return;
            controller.enqueue(new Uint8Array(256));
          }
        },
        cancel() { cancelled = true; },
      });
      return new Response(stream, { status: 200, headers: { "content-length": String(goodBuf.length) } });
    }) as unknown as typeof fetch;

    const t0 = Date.now();
    await expect(downloadVerifiedAsset(asset, dest, {
      sha256: expected,
      mirrorPref: "auto",
      fetchImpl,
      probeImpl,
      probeTimeoutMs: 500,
      minSpeedBps: 0,
      stallMs: 60_000,
      totalBudgetMs: 350,
    })).rejects.toThrow(/所有下载源均失败/);
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(nonFirstSourceCalls).toBe(0);
    expect(fs.existsSync(dest)).toBe(false);
    expect(fs.existsSync(`${dest}.part`)).toBe(false);
  }, 15000);
});

describe("Updater 状态修复与后台结果（离线）", () => {
  function portableUpdater(opts: { fetchRelease?: () => Promise<GitHubRelease>; downloadAsset?: (a: GitHubAsset, dest: string) => Promise<void>; launchApply?: () => number; dataDir?: string }) {
    const base = makeTemp("plume-upd2-");
    const installRoot = path.join(base, "app");
    const dataDir = opts.dataDir || path.join(base, "ud");
    const tmpRoot = path.join(base, "tmp");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(tmpRoot, { recursive: true });
    makePortableTree(installRoot, "0.2.1", "old");
    const zip = makeUpdateZip("0.2.2", "new");
    const zipFile = path.join(base, "release.zip");
    fs.writeFileSync(zipFile, zip);
    const updater = new Updater({
      currentVersion: "0.2.1",
      dataDir,
      mode: "portable",
      installRoot,
      resourcesDir: path.join(installRoot, "resources"),
      exePath: path.join(installRoot, "PlumeDrive.exe"),
      tmpRoot,
      restartDelayMs: 10,
      fetchRelease: opts.fetchRelease || (async () => fakeRelease("0.2.2", zip)),
      downloadAsset: opts.downloadAsset || (async (_asset, dest) => { fs.copyFileSync(zipFile, dest); }),
      launchApply: opts.launchApply || (() => 1),
    });
    return { base, installRoot, dataDir, updater, zipFile };
  }

  it("check 成功与失败返回的 snapshot 中 checking 都是 false（修复卡在 true 的 bug），失败结果不缓存", async () => {
    const ctx = portableUpdater({});
    const info = await ctx.updater.check({ force: true });
    expect(info.checking).toBe(false);
    expect(info.latestVersion).toBe("0.2.2");
    expect(info.updateAvailable).toBe(true);
    expect(info.assetDigestTrusted).toBe(true);
    expect(info.mirrorMode).toBe("auto");

    let calls = 0;
    const failing = portableUpdater({ fetchRelease: async () => { calls++; throw new Error("boom-network"); } });
    const bad = await failing.updater.check({ force: true });
    expect(bad.checking).toBe(false);
    expect(bad.error).toContain("boom-network");
    // 失败后 check() 不强制也应重新尝试（不缓存失败）
    const again = await failing.updater.check();
    expect(calls).toBe(2);
    expect(again.checking).toBe(false);
  });

  it("update-status.txt 的中文失败信息可被快照解码为 lastResult，installing 超 15 分钟视为失败", async () => {
    const msg = "替换失败：拒绝访问（权限不足）";
    const dataDir = makeTemp("plume-status-");
    fs.writeFileSync(path.join(dataDir, "update-status.txt"), ["state=failed", "version=0.2.2", `time=${Date.now()}`, `messageB64=${Buffer.from(msg, "utf8").toString("base64")}`].join("\r\n"));
    const u = new Updater({ currentVersion: "0.2.1", dataDir, mode: "source" });
    const snap = u.snapshot();
    expect(snap.lastResult).toMatchObject({ state: "failed", version: "0.2.2", message: msg });

    fs.writeFileSync(path.join(dataDir, "update-status.txt"), ["state=installing", "version=0.2.2", `time=${Date.now() - 16 * 60 * 1000}`, "messageB64="].join("\r\n"));
    const u2 = new Updater({ currentVersion: "0.2.1", dataDir, mode: "source" });
    expect(u2.snapshot().lastResult?.state).toBe("failed");
    expect(u2.snapshot().lastResult?.message).toContain("超时");
  });

  it("apply 进行中 check 只返回进度快照不发起新检查；下载失败后 applying 复位且临时目录清理", async () => {
    let fetchCalls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const ctx = portableUpdater({
      fetchRelease: async () => { fetchCalls++; return fakeRelease("0.2.2", makeUpdateZip("0.2.2", "new")); },
      downloadAsset: async () => { await gate; throw new Error("download-failed"); },
    });
    const p = ctx.updater.apply({ confirmed: true }).catch((e) => e);
    await new Promise((r) => setTimeout(r, 40));
    expect(ctx.updater.snapshot().applying).toBe(true);
    const snap = await ctx.updater.check({ force: true });
    expect(snap.applying).toBe(true);
    expect(fetchCalls).toBe(1);
    release();
    const err = await p;
    expect(String(err?.message)).toContain("download-failed");
    expect(ctx.updater.snapshot().applying).toBe(false);
    expect(ctx.updater.snapshot().error).toContain("download-failed");
    // 临时目录已清理
    expect(fs.readdirSync(path.join(ctx.base, "tmp")).filter((n) => n.startsWith("plumedrive-update-"))).toHaveLength(0);
  });

  it("buildApplyScript 的 Write-UpdStatus 在真实 PowerShell 中写出 4 行 key=value（回归：逗号优先级把多行拼成一行）", () => {
    const tmp = makeTemp("plume-status-ps-");
    const statusFile = path.join(tmp, "update-status.txt");
    const script = buildApplyScript({ installDir: tmp, stagingDir: tmp, oldPid: 1, dataDir: tmp, logFile: path.join(tmp, "update.log"), workRoot: tmp, statusFile, expectedVersion: "0.2.2" });
    const m = script.match(/function Write-UpdStatus\([\s\S]*?\r?\n\}/);
    expect(m).toBeTruthy();
    const msg = "替换失败：拒绝访问（权限不足）";
    const msgB64 = Buffer.from(msg, "utf8").toString("base64");
    const harness = [
      `$statusFile = '${statusFile.replace(/'/g, "''")}'`,
      "$targetVersion = '0.2.2'",
      m![0],
      `Write-UpdStatus 'failed' ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${msgB64}')))`,
    ].join("\n");
    const harnessFile = path.join(tmp, "harness.ps1");
    fs.writeFileSync(harnessFile, harness, "ascii");
    execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", harnessFile], { windowsHide: true, timeout: 30000 });
    const lines = fs.readFileSync(statusFile, "utf8").split(/\r?\n/).filter(Boolean);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe("state=failed");
    expect(lines[1]).toBe("version=0.2.2");
    expect(lines[2]).toMatch(/^time=\d+$/);
    expect(Buffer.from(lines[3].slice("messageB64=".length), "base64").toString("utf8")).toBe(msg);
  });

  it("apply 成功写 update-status.txt 路径参数与版本核对到脚本，且脚本含状态写入和残留子进程清理（纯 ASCII）", async () => {
    let scriptText = "";
    const ctx = portableUpdater({ launchApply: (scriptFile) => { scriptText = fs.readFileSync(scriptFile, "utf8"); return 4321; } });
    const res = await ctx.updater.apply({ confirmed: true });
    expect(res).toMatchObject({ ok: true, restarting: true, version: "0.2.2" });
    expect(res.mirrorUsed).toBe("注入下载");
    // eslint-disable-next-line no-control-regex
    expect(/[^\x00-\x7F]/.test(scriptText)).toBe(false);
    expect(scriptText).toContain("Write-UpdStatus");
    expect(scriptText).toContain("Write-UpdStatus 'installing'");
    expect(scriptText).toContain("post-update package.json version mismatch");
    expect(scriptText).toContain("leftover PlumeDrive.exe child process");
    expect(scriptText).not.toContain("vault.json");
    const decoded = [...scriptText.matchAll(/Read-Utf8B64 '([A-Za-z0-9+/=]+)'/g)].map((m) => Buffer.from(m[1], "base64").toString("utf8"));
    expect(decoded).toContain("0.2.2");
    expect(decoded.some((s) => s.endsWith("update-status.txt"))).toBe(true);
  });
});
