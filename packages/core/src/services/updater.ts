/**
 * PlumeDrive 云羽网盘 — 在线检查更新与 Windows 便携版一键更新
 *
 * 设计边界（安全第一）：
 * - 只从 GitHub 官方仓库的 Releases 获取更新（https + 受信任域名白名单）。
 * - 仅支持 Windows 便携版布局（PlumeDrive.exe + resources/app + resources/core-dist + resources/web-dist）。
 *   源码 / Web 服务 / 开发模式 / 安装版只提供检查更新与手动下载指引，绝不用便携包覆盖源码或 git 目录。
 * - 强制校验 GitHub Release 资产自带的 SHA-256 digest；缺失或不一致一律拒绝安装。
 * - 纯 Node 解压 ZIP（STORE + deflate、CRC32 校验、防 zip-slip / 盘符绝对路径）。
 * - 替换程序文件前先备份到 <dataDir>/update-backup-*；更新脚本绝不触碰 vault.json / .vault-key / 下载目录。
 * - 外部更新脚本由 WMI Win32_Process.Create 拉起（不继承终端 Job / detached 副作用），脚本内容保持纯 ASCII，
 *   路径与中文参数全部以 UTF-8 Base64 内嵌，兼容 Windows PowerShell 5.1。
 *
 * License: AGPL-3.0-or-later
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AdapterError } from "../adapters/base.js";

export const REPO = "mengyuruxing/PlumeDrive";
export const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
export const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;
export const CHECK_CACHE_MS = 10 * 60 * 1000;
/** 与根 package.json 同步的默认版本号（独立 core / CLI 未传入 appVersion 时使用） */
export const DEFAULT_VERSION = "0.2.1";

export type UpdateMode = "portable" | "installed" | "source" | "dev" | "unsupported";

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  checkedAt: number | null;
  checking: boolean;
  assetName: string;
  assetSize: number;
  hasPackageAsset: boolean;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt: string;
  error: string;
  stage: string;
  mode: UpdateMode;
  canAutoUpdate: boolean;
  autoUpdateReason: string;
  applying: boolean;
}

export interface UpdateApplyResult {
  ok: true;
  restarting: true;
  version: string;
  message: string;
}

export interface GitHubAsset {
  name: string;
  size?: number;
  url?: string;
  browser_download_url?: string;
  digest?: string;
}

export interface GitHubRelease {
  tag_name: string;
  html_url?: string;
  body?: string;
  published_at?: string;
  assets?: GitHubAsset[];
}

export interface UpdaterOptions {
  currentVersion: string;
  dataDir: string;
  /** 不传时按资源布局自动判断 */
  mode?: UpdateMode;
  isElectron?: boolean;
  installRoot?: string;
  resourcesDir?: string;
  exePath?: string;
  pidToStop?: number;
  /** 重启时原样带回给 PlumeDrive.exe 的命令行参数（如 --user-data-dir=...） */
  relaunchArgs?: string[];
  onRequestRestart?: () => void | Promise<void>;
  /** 以下为测试注入点 */
  fetchRelease?: () => Promise<GitHubRelease>;
  downloadAsset?: (asset: GitHubAsset, destFile: string, onStage?: (stage: string) => void) => Promise<void>;
  launchApply?: (scriptFile: string, workDir: string) => number;
  tmpRoot?: string;
  restartDelayMs?: number;
}

export interface ApplyScriptValues {
  installDir: string;
  stagingDir: string;
  oldPid: string | number;
  dataDir: string;
  logFile: string;
  workRoot: string;
  relaunchArgs?: string[];
}

const AUTO_UPDATE_REASON: Record<UpdateMode, string> = {
  portable: "",
  installed: "当前为安装版布局，暂不支持一键自更新。请前往 GitHub Releases 下载新版安装包覆盖安装（账号与设置保存在用户数据目录，不受影响）。",
  source: "当前为源码 / Web 服务模式，不会用便携包覆盖源码或 git 目录。请使用 git pull 更新源码，或前往 Releases 下载新版便携包。",
  dev: "当前为开发运行模式，不会自动替换程序文件。请使用 git pull 更新源码后重新构建。",
  unsupported: "当前运行环境不支持一键自更新，请前往 GitHub Releases 页面手动下载新版。",
};

export function modeLabel(mode: UpdateMode): string {
  switch (mode) {
    case "portable": return "Windows 便携版";
    case "installed": return "安装版";
    case "source": return "源码 / Web 服务模式";
    case "dev": return "开发模式";
    default: return "不支持的运行环境";
  }
}

// ───────────────────────────── 版本与资产选择 ─────────────────────────────

export function parseVersion(v: string): { nums: number[]; pre: string[] | null } {
  const s = String(v || "").trim().replace(/^v/i, "").split("+")[0];
  const [core, pre] = s.split("-");
  const nums = String(core || "0").split(".").map((n) => {
    const m = String(n).match(/^\d+/);
    return m ? parseInt(m[0], 10) : 0;
  });
  while (nums.length < 3) nums.push(0);
  return { nums: nums.slice(0, 3), pre: pre !== undefined ? pre.split(".") : null };
}

/** 语义化版本比较：a < b 返回负数，a > b 返回正数，相等返回 0 */
export function compareVersions(a: string, b: string): number {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    if (va.nums[i] !== vb.nums[i]) return va.nums[i] - vb.nums[i];
  }
  if (!va.pre && !vb.pre) return 0;
  if (!va.pre) return 1; // 正式版高于预发布版
  if (!vb.pre) return -1;
  const len = Math.max(va.pre.length, vb.pre.length);
  for (let i = 0; i < len; i++) {
    const x = va.pre[i];
    const y = vb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) return Number(x) - Number(y);
    if (nx) return -1;
    if (ny) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** 只挑选 Windows 便携版本体包：PlumeDrive-<ver>-Windows-x64-Portable.zip */
export function pickAppAsset(assets: GitHubAsset[] | undefined | null, version = ""): GitHubAsset | null {
  const list = Array.isArray(assets) ? assets : [];
  const rx = /^PlumeDrive-(v?\d+\.\d+\.\d+(?:[-+][\w.]+)?)-Windows-x64-Portable\.zip$/i;
  const matches = list.filter((a) => a && typeof a.name === "string" && rx.test(a.name));
  if (matches.length) {
    if (version) {
      const want = version.replace(/^v/i, "");
      const exact = matches.find((a) => (a.name.match(rx)?.[1] || "").replace(/^v/i, "") === want);
      if (exact) return exact;
    }
    return matches[0];
  }
  return list.find((a) => a && typeof a.name === "string" && /^PlumeDrive-Windows-x64-Portable\.zip$/i.test(a.name)) || null;
}

export function expectedSha256FromAsset(asset: GitHubAsset | null | undefined): string {
  const d = String(asset?.digest || "");
  const m = d.match(/^sha256:([a-f0-9]{64})$/i);
  return m ? m[1].toLowerCase() : "";
}

export function assertTrustedGitHubUrl(url: string): string {
  const u = new URL(String(url));
  if (u.protocol !== "https:") throw new Error("更新源必须是 HTTPS");
  if (u.username || u.password) throw new Error("更新源地址不允许包含凭据");
  const host = u.hostname.toLowerCase();
  const ok = host === "api.github.com"
    || host === "github.com"
    || host === "objects.githubusercontent.com"
    || host === "release-assets.githubusercontent.com"
    || host.endsWith(".githubusercontent.com");
  if (!ok) throw new Error(`拒绝从非 GitHub 域名下载更新：${host}`);
  return u.toString();
}

export function sha256Buffer(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash("sha256");
    const s = fs.createReadStream(file);
    s.on("error", reject);
    s.on("data", (chunk) => h.update(chunk));
    s.on("end", () => resolve(h.digest("hex")));
  });
}

// ───────────────────────────── 网络访问（带 PowerShell 回退） ─────────────────────────────

function runPowerShell(script: string, opts: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): string {
  const psExe = path.join(process.env.WINDIR || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const exe = fs.existsSync(psExe) ? psExe : "powershell.exe";
  return execFileSync(exe, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
    encoding: "utf8",
    timeout: opts.timeoutMs ?? 30000,
    windowsHide: true,
    env: { ...process.env, ...(opts.env || {}) },
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
  });
}

export async function fetchReleaseFromGitHub({ timeoutMs = 15000 } = {}): Promise<GitHubRelease> {
  const url = assertTrustedGitHubUrl(LATEST_RELEASE_API);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "PlumeDrive-updater",
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "follow",
    });
    if (!res.ok) {
      const err = new Error(res.status === 404 ? "GitHub 上暂未找到正式发布的版本" : `检查更新失败（GitHub HTTP ${res.status}）`);
      (err as any).status = res.status;
      throw err;
    }
    return (await res.json()) as GitHubRelease;
  } catch (err: any) {
    if (err && err.status) throw err;
    if (process.platform !== "win32") throw new Error(`无法连接 GitHub 检查更新：${err?.message || err}`);
    // Node 自带 CA 库在企业代理 / 系统证书环境下可能失败，回退 PowerShell（Windows 系统证书与代理）
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12",
      "$r = Invoke-RestMethod -Uri $env:PLUME_REQ_URL -Headers @{ 'User-Agent' = 'PlumeDrive-updater'; 'Accept' = 'application/vnd.github+json'; 'X-GitHub-Api-Version' = '2022-11-28' } -TimeoutSec 25 -ErrorAction Stop",
      "$r | ConvertTo-Json -Depth 10 -Compress",
    ].join("\n");
    try {
      const out = runPowerShell(script, { timeoutMs: Math.max(timeoutMs + 15000, 35000), env: { PLUME_REQ_URL: url } });
      return JSON.parse(out.replace(/^\uFEFF/, "").trim()) as GitHubRelease;
    } catch {
      throw new Error(`无法连接 GitHub 检查更新：${err?.message || err}`);
    }
  }
}

async function downloadUrlToFile(url: string, destFile: string, { timeoutMs = 10 * 60 * 1000 } = {}): Promise<void> {
  const safeUrl = assertTrustedGitHubUrl(url);
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  const tmp = `${destFile}.part`;
  try {
    const res = await fetch(safeUrl, {
      headers: { "User-Agent": "PlumeDrive-updater", Accept: "application/octet-stream" },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "follow",
    });
    if (!res.ok || !res.body) throw new Error(`下载失败（HTTP ${res.status}）`);
    await pipeline(Readable.fromWeb(res.body as any), fs.createWriteStream(tmp));
    fs.renameSync(tmp, destFile);
    return;
  } catch (err: any) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    if (process.platform !== "win32") throw new Error(`下载更新包失败：${err?.message || err}`);
    // 回退 PowerShell 下载（Windows Schannel + 系统代理）
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$ProgressPreference = 'SilentlyContinue'",
      "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12",
      "Invoke-WebRequest -Uri $env:PLUME_DL_URL -OutFile $env:PLUME_DL_OUT -UseBasicParsing -TimeoutSec 540 -Headers @{ 'User-Agent' = 'PlumeDrive-updater'; 'Accept' = 'application/octet-stream' } -ErrorAction Stop",
    ].join("\n");
    try {
      runPowerShell(script, { timeoutMs: timeoutMs + 15000, env: { PLUME_DL_URL: safeUrl, PLUME_DL_OUT: tmp } });
      fs.renameSync(tmp, destFile);
    } catch {
      try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
      throw new Error(`下载更新包失败：${err?.message || err}`);
    }
  }
}

async function downloadAssetRaw(asset: GitHubAsset, destFile: string, onStage?: (stage: string) => void): Promise<void> {
  const urls: string[] = [];
  if (asset.browser_download_url) urls.push(asset.browser_download_url);
  if (asset.url && String(asset.url).startsWith(`https://api.github.com/repos/${REPO}/releases/assets/`)) urls.push(asset.url);
  if (!urls.length) throw new AdapterError("NO_PACKAGE_ASSET", "该版本没有可下载的便携更新包地址");
  let lastErr: any = null;
  for (const u of urls) {
    try {
      onStage?.("正在下载更新包…");
      await downloadUrlToFile(u, destFile);
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("下载更新包失败");
}

// ───────────────────────────── 纯 Node ZIP 解压 ─────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function safeJoinInside(destDir: string, entryName: string): { full: string; isDir: boolean } {
  const clean = String(entryName).replace(/\\/g, "/");
  if (!clean || clean.includes("\0")) throw new Error("ZIP 内包含非法空文件名");
  if (clean.startsWith("/") || /^[a-zA-Z]:/.test(clean)) throw new Error(`拒绝解压绝对路径/盘符条目：${clean}`);
  const parts = clean.split("/");
  if (parts.some((p) => p === ".." || p.includes(":"))) throw new Error(`拒绝 ZIP 目录穿越条目：${clean}`);
  const base = path.resolve(destDir);
  const full = path.resolve(base, ...parts.filter(Boolean));
  if (full !== base && !full.startsWith(base + path.sep)) throw new Error(`拒绝解压越界路径：${clean}`);
  return { full, isDir: clean.endsWith("/") };
}

/**
 * 纯 Node 解压 ZIP（支持 STORE 0 与 deflate 8，校验 CRC32，防 zip-slip 与盘符绝对路径）。
 * 避免 PowerShell 5.1 Expand-Archive 对中文路径/大包的性能与编码问题。
 */
export function extractZip(
  zipSource: string | Buffer,
  destDir: string,
  { maxEntryBytes = 1024 * 1024 * 1024, maxTotalBytes = 3 * 1024 * 1024 * 1024, maxEntries = 20000 } = {},
): { extracted: number; totalBytes: number } {
  const buf = Buffer.isBuffer(zipSource) ? zipSource : fs.readFileSync(zipSource);
  if (buf.length < 22) throw new Error("更新包不是有效的 ZIP 文件（文件过小）");
  let eocd = -1;
  const minPos = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("ZIP 目录结构损坏（找不到中央目录结尾）");
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new Error("暂不支持 ZIP64 超大分包格式");
  if (count > maxEntries) throw new Error("ZIP 条目数量超限，已中止");
  if (cdOffset + count * 46 > buf.length) throw new Error("ZIP 中央目录越界");

  fs.mkdirSync(destDir, { recursive: true });
  let pos = cdOffset;
  let totalBytes = 0;
  let extracted = 0;

  for (let n = 0; n < count; n++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) throw new Error("ZIP 中央目录条目损坏");
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const crc = buf.readUInt32LE(pos + 16);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOff = buf.readUInt32LE(pos + 42);
    const name = buf.toString("utf8", pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;
    if (flags & 0x1) throw new Error(`不支持加密的 ZIP 条目：${name}`);

    const { full, isDir } = safeJoinInside(destDir, name);
    if (isDir) {
      fs.mkdirSync(full, { recursive: true });
      continue;
    }
    if (uncompSize > maxEntryBytes) throw new Error(`ZIP 单文件过大，拒绝解压：${name}`);
    totalBytes += uncompSize;
    if (totalBytes > maxTotalBytes) throw new Error("ZIP 解压总体积超限，已中止");
    if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04034b50) throw new Error("ZIP 本地文件头损坏");
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) throw new Error("ZIP 压缩数据越界");

    const comp = buf.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (method === 0) data = comp;
    else if (method === 8) data = zlib.inflateRawSync(comp, { maxOutputLength: maxEntryBytes });
    else throw new Error(`不支持的 ZIP 压缩方式 ${method}：${name}`);

    if (data.length !== uncompSize) throw new Error(`ZIP 解压大小不匹配：${name}`);
    if (crc !== 0 && crc32(data) !== crc) throw new Error(`ZIP CRC32 校验失败：${name}`);

    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, data);
    extracted++;
  }
  return { extracted, totalBytes };
}

// ───────────────────────────── 便携包结构识别 ─────────────────────────────

function portableMarkersPresent(resourcesDir: string): boolean {
  return fs.existsSync(path.join(resourcesDir, "app", "package.json"))
    && fs.existsSync(path.join(resourcesDir, "core-dist"))
    && fs.existsSync(path.join(resourcesDir, "web-dist"));
}

/** 在解压目录内定位便携包根（含 resources/app/package.json 与 resources/core-dist、resources/web-dist），核对包内版本号 */
export function findPortableRoot(extractDir: string, expectedVersion = ""): { dir: string; version: string } {
  const found: Array<{ dir: string; version: string }> = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 3) return;
    if (portableMarkersPresent(path.join(dir, "resources"))) {
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(dir, "resources", "app", "package.json"), "utf8"));
        if (meta && (meta.name === "plumedrive-desktop" || meta.version)) {
          found.push({ dir, version: String(meta.version || "") });
        }
      } catch { /* ignore malformed package.json */ }
    }
    let subs: string[] = [];
    try {
      subs = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name));
    } catch { /* ignore */ }
    for (const s of subs) walk(s, depth + 1);
  };
  walk(extractDir, 0);
  if (!found.length) throw new Error("更新包内未找到 PlumeDrive 便携版目录（缺少 resources/app/package.json 或 core-dist/web-dist）");
  const want = String(expectedVersion || "").replace(/^v/i, "");
  const exact = want ? found.find((f) => f.version.replace(/^v/i, "") === want) : found[0];
  if (!exact) {
    throw new Error(`更新包版本与目标版本不符（期望 ${expectedVersion}，包内为 ${found.map((f) => f.version).join(", ")}），已中止`);
  }
  return exact;
}

// ───────────────────────────── 外部更新脚本（纯 ASCII + Base64 内嵌路径） ─────────────────────────────

function b64(s: string): string {
  return Buffer.from(String(s ?? ""), "utf8").toString("base64");
}

function sanitizeRelaunchArgs(args: string[] | undefined): string[] {
  return (Array.isArray(args) ? args : [])
    .filter((a) => typeof a === "string" && a.length > 0)
    .map((a) => a.replace(/[\r\n]/g, " "));
}

/**
 * 生成纯 ASCII 的 PowerShell 更新脚本：所有路径与中文参数以 UTF-8 Base64 内嵌解码，
 * 不依赖脚本文件编码，也不依赖 WMI 拉起进程继承的环境变量。
 */
export function buildApplyScript(values: ApplyScriptValues): string {
  const relaunchJoined = sanitizeRelaunchArgs(values.relaunchArgs).join("\n");
  return `
function Read-Utf8B64($s) { return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($s)) }
$install = Read-Utf8B64 '${b64(values.installDir)}'
$staging = Read-Utf8B64 '${b64(values.stagingDir)}'
$oldPid = [int](Read-Utf8B64 '${b64(String(values.oldPid))}')
$dataDir = Read-Utf8B64 '${b64(values.dataDir)}'
$logFile = Read-Utf8B64 '${b64(values.logFile)}'
$workRoot = Read-Utf8B64 '${b64(values.workRoot)}'
$relaunchArgs = @((Read-Utf8B64 '${b64(relaunchJoined)}').Split([char]10) | Where-Object { $_ -ne '' })
$ErrorActionPreference = 'Stop'

function Write-UpdLog($msg) {
  try { Add-Content -LiteralPath $logFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $msg) -Encoding UTF8 } catch {}
}

function Invoke-DelayedCleanup() {
  try {
    $ps = Join-Path $env:WINDIR 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    if (-not (Test-Path -LiteralPath $ps)) { $ps = 'powershell.exe' }
    $wr = $workRoot.Replace("'", "''")
    $cmd = "Set-Location -LiteralPath ([System.IO.Path]::GetTempPath()); Start-Sleep -Seconds 4; for (\`$i = 0; \`$i -lt 10; \`$i++) { Remove-Item -LiteralPath '" + $wr + "' -Recurse -Force -ErrorAction SilentlyContinue; if (-not (Test-Path -LiteralPath '" + $wr + "')) { break }; Start-Sleep -Milliseconds 500 }"
    $enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($cmd))
    Start-Process -FilePath $ps -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', $enc) -WindowStyle Hidden -WorkingDirectory (Split-Path -Parent $workRoot) | Out-Null
  } catch {}
}

function Start-PlumeApp() {
  $exe = Join-Path $install 'PlumeDrive.exe'
  if (-not (Test-Path -LiteralPath $exe)) { Write-UpdLog ('relaunch skipped: exe missing ' + $exe); return }
  try {
    if ($relaunchArgs.Count -gt 0) {
      Start-Process -FilePath $exe -ArgumentList $relaunchArgs -WorkingDirectory $install | Out-Null
    } else {
      Start-Process -FilePath $exe -WorkingDirectory $install | Out-Null
    }
    Write-UpdLog 'relaunched PlumeDrive.exe'
  } catch {
    Write-UpdLog ('relaunch failed: ' + $_.Exception.Message)
  }
}

function Remove-DirWithRetry($dir) {
  for ($i = 0; $i -lt 20; $i++) {
    if (-not (Test-Path -LiteralPath $dir)) { return $true }
    try {
      Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction Stop
      if (-not (Test-Path -LiteralPath $dir)) { return $true }
    } catch {}
    Start-Sleep -Milliseconds 500
  }
  return (-not (Test-Path -LiteralPath $dir))
}

function Copy-DirContents($src, $dst) {
  if (-not (Test-Path -LiteralPath $dst)) { New-Item -ItemType Directory -Path $dst -Force | Out-Null }
  Copy-Item -Path (Join-Path $src '*') -Destination $dst -Recurse -Force -ErrorAction Stop
}

$backupDir = ''
try {
  Write-UpdLog ('update started; waiting for old pid ' + $oldPid)
  if (-not (Test-Path -LiteralPath (Join-Path $staging 'PlumeDrive.exe'))) { throw 'staging missing PlumeDrive.exe' }
  foreach ($rel in @('resources\\app', 'resources\\core-dist', 'resources\\web-dist')) {
    if (-not (Test-Path -LiteralPath (Join-Path $staging $rel))) { throw ('staging missing ' + $rel) }
  }

  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline) {
    if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 300
  }
  if (Get-Process -Id $oldPid -ErrorAction SilentlyContinue) {
    Write-UpdLog 'old process still alive after 30s; forcing stop'
    Stop-Process -Id $oldPid -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 1500
  }
  Start-Sleep -Milliseconds 600

  $backupDir = Join-Path $dataDir ('update-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
  if (Test-Path -LiteralPath $backupDir) { $backupDir = $backupDir + '-' + (Get-Random -Minimum 100 -Maximum 999) }
  New-Item -ItemType Directory -Path (Join-Path $backupDir 'resources') -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $install 'PlumeDrive.exe') -Destination (Join-Path $backupDir 'PlumeDrive.exe') -Force
  foreach ($rel in @('resources\\app', 'resources\\core-dist', 'resources\\web-dist')) {
    $srcDir = Join-Path $install $rel
    if (Test-Path -LiteralPath $srcDir) {
      $bakDir = Join-Path $backupDir $rel
      $bakParent = Split-Path -Parent $bakDir
      if (-not (Test-Path -LiteralPath $bakParent)) { New-Item -ItemType Directory -Path $bakParent -Force | Out-Null }
      Copy-Item -LiteralPath $srcDir -Destination $bakDir -Recurse -Force
    }
  }
  Write-UpdLog ('backup created: ' + $backupDir)

  foreach ($rel in @('resources\\app', 'resources\\core-dist', 'resources\\web-dist')) {
    $srcDir = Join-Path $staging $rel
    $dstDir = Join-Path $install $rel
    if (-not (Remove-DirWithRetry $dstDir)) { throw ('failed to remove old ' + $rel) }
    Copy-DirContents $srcDir $dstDir
    Write-UpdLog ('updated dir: ' + $rel)
  }

  $exeDst = Join-Path $install 'PlumeDrive.exe'
  $exeSrc = Join-Path $staging 'PlumeDrive.exe'
  $copiedExe = $false
  for ($i = 0; $i -lt 15; $i++) {
    try {
      Copy-Item -LiteralPath $exeSrc -Destination $exeDst -Force -ErrorAction Stop
      $copiedExe = $true
      break
    } catch {
      Start-Sleep -Milliseconds 500
    }
  }
  if (-not $copiedExe) { throw 'failed to replace PlumeDrive.exe' }
  Write-UpdLog 'updated PlumeDrive.exe'

  foreach ($rel in @('resources\\icon.png', 'resources\\icon.ico', 'LICENSE-PlumeDrive-AGPL-3.0.txt')) {
    $s = Join-Path $staging $rel
    if (Test-Path -LiteralPath $s) {
      $d = Join-Path $install $rel
      $dp = Split-Path -Parent $d
      if (-not (Test-Path -LiteralPath $dp)) { New-Item -ItemType Directory -Path $dp -Force | Out-Null }
      try { Copy-Item -LiteralPath $s -Destination $d -Force -ErrorAction Stop } catch { Write-UpdLog ('optional file skipped: ' + $rel) }
    }
  }

  Write-UpdLog ('update complete; backup=' + $backupDir)
  Start-PlumeApp
  Invoke-DelayedCleanup
  exit 0
} catch {
  Write-UpdLog ('update failed: ' + $_.Exception.Message)
  if ($backupDir -and (Test-Path -LiteralPath $backupDir)) {
    try {
      foreach ($rel in @('resources\\app', 'resources\\core-dist', 'resources\\web-dist')) {
        $bakDir = Join-Path $backupDir $rel
        if (Test-Path -LiteralPath $bakDir) {
          $dstDir = Join-Path $install $rel
          if (Remove-DirWithRetry $dstDir) { Copy-DirContents $bakDir $dstDir }
        }
      }
      $bakExe = Join-Path $backupDir 'PlumeDrive.exe'
      if (Test-Path -LiteralPath $bakExe) {
        Copy-Item -LiteralPath $bakExe -Destination (Join-Path $install 'PlumeDrive.exe') -Force -ErrorAction SilentlyContinue
      }
      Write-UpdLog 'rollback attempted'
    } catch {
      Write-UpdLog ('rollback failed: ' + $_.Exception.Message)
    }
  }
  Start-PlumeApp
  Invoke-DelayedCleanup
  exit 3
}
`;
}

/** 用 WMI Win32_Process.Create 拉起独立更新进程（父进程挂在 WmiPrvSE 下，不受终端 Job / detached 副作用影响） */
export function launchUpdaterProcess(scriptPath: string, workDir: string): number {
  const psExe = path.join(process.env.WINDIR || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const psCmd = fs.existsSync(psExe) ? psExe : "powershell.exe";
  const cmdLine = `"${psCmd}" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${scriptPath}"`;
  const cmdB64 = Buffer.from(cmdLine, "utf8").toString("base64");
  const cwdB64 = Buffer.from(workDir, "utf8").toString("base64");
  const launcherScript = [
    "$ProgressPreference = 'SilentlyContinue'",
    `$cmd = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${cmdB64}'))`,
    `$cwd = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${cwdB64}'))`,
    "$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; CurrentDirectory = $cwd }",
    "if ($r.ReturnValue -ne 0) { throw ('WMI create failed: ' + $r.ReturnValue) }",
    "Write-Output ('PID=' + $r.ProcessId)",
  ].join("\n");
  const encoded = Buffer.from(launcherScript, "utf16le").toString("base64");
  const out = execFileSync(psCmd, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], {
    encoding: "utf8",
    timeout: 25000,
    windowsHide: true,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
  const m = out.match(/PID=(\d+)/);
  const pid = m ? Number(m[1]) : 0;
  if (!pid) throw new Error("更新辅助进程启动失败（未获取到进程 ID）");
  return pid;
}

// ───────────────────────────── Updater ─────────────────────────────

export class Updater {
  readonly currentVersion: string;
  readonly dataDir: string;
  readonly mode: UpdateMode;
  readonly installRoot: string;
  readonly resourcesDir: string;
  readonly exePath: string;
  readonly canAutoUpdate: boolean;
  readonly autoUpdateReason: string;
  private readonly opts: UpdaterOptions;
  private readonly pidToStop: number;
  private _applying = false;
  private _checkPromise: Promise<UpdateInfo> | null = null;
  private state = {
    checking: false,
    checkedAt: null as number | null,
    latestVersion: "",
    updateAvailable: false,
    assetName: "",
    assetSize: 0,
    hasPackageAsset: false,
    releaseUrl: RELEASES_PAGE,
    releaseNotes: "",
    publishedAt: "",
    error: "",
    stage: "",
  };

  constructor(opts: UpdaterOptions) {
    this.opts = opts;
    this.currentVersion = String(opts.currentVersion || DEFAULT_VERSION).replace(/^v/i, "");
    this.dataDir = path.resolve(opts.dataDir);
    this.installRoot = path.resolve(opts.installRoot || path.dirname(opts.exePath || process.execPath));
    this.resourcesDir = path.resolve(opts.resourcesDir || path.join(this.installRoot, "resources"));
    this.exePath = path.resolve(opts.exePath || path.join(this.installRoot, "PlumeDrive.exe"));
    this.pidToStop = Number(opts.pidToStop) || process.pid;
    this.mode = opts.mode || this.detectMode();
    this.canAutoUpdate = this.mode === "portable" && process.platform === "win32";
    this.autoUpdateReason = this.canAutoUpdate ? "" : AUTO_UPDATE_REASON[this.mode];
  }

  private detectMode(): UpdateMode {
    if (process.platform !== "win32") return "unsupported";
    if (path.basename(this.exePath).toLowerCase() === "plumedrive.exe" && portableMarkersPresent(this.resourcesDir)) return "portable";
    if (fs.existsSync(path.join(this.resourcesDir, "app.asar"))) return "installed";
    if (this.opts.isElectron) return "dev";
    return "source";
  }

  snapshot(): UpdateInfo {
    return {
      currentVersion: this.currentVersion,
      latestVersion: this.state.latestVersion || "",
      updateAvailable: Boolean(this.state.updateAvailable),
      checkedAt: this.state.checkedAt,
      checking: Boolean(this.state.checking),
      assetName: this.state.assetName || "",
      assetSize: this.state.assetSize || 0,
      hasPackageAsset: Boolean(this.state.hasPackageAsset),
      releaseUrl: this.state.releaseUrl || RELEASES_PAGE,
      releaseNotes: this.state.releaseNotes || "",
      publishedAt: this.state.publishedAt || "",
      error: this.state.error || "",
      stage: this.state.stage || "",
      mode: this.mode,
      canAutoUpdate: this.canAutoUpdate,
      autoUpdateReason: this.autoUpdateReason,
      applying: this._applying,
    };
  }

  async check({ force = false }: { force?: boolean } = {}): Promise<UpdateInfo> {
    const now = Date.now();
    if (!force && !this._checkPromise && this.state.checkedAt && now - this.state.checkedAt < CHECK_CACHE_MS) {
      return this.snapshot();
    }
    if (this._checkPromise) return this._checkPromise;
    this.state.checking = true;
    this.state.error = "";
    this._checkPromise = (async () => {
      try {
        const rel = await (this.opts.fetchRelease || fetchReleaseFromGitHub)();
        const latestVersion = String(rel?.tag_name || "").trim().replace(/^v/i, "");
        if (!latestVersion) throw new Error("GitHub 返回的版本号为空");
        const asset = pickAppAsset(rel.assets, latestVersion);
        this.state.latestVersion = latestVersion;
        this.state.updateAvailable = compareVersions(latestVersion, this.currentVersion) > 0;
        this.state.assetName = asset ? asset.name : "";
        this.state.assetSize = asset ? Number(asset.size || 0) : 0;
        this.state.hasPackageAsset = Boolean(asset);
        this.state.releaseUrl = rel.html_url || (latestVersion ? `https://github.com/${REPO}/releases/tag/v${latestVersion}` : RELEASES_PAGE);
        this.state.releaseNotes = String(rel.body || "").slice(0, 4000);
        this.state.publishedAt = String(rel.published_at || "");
        this.state.checkedAt = Date.now();
        this.state.error = "";
        return this.snapshot();
      } catch (err: any) {
        this.state.error = err?.message || String(err);
        this.state.checkedAt = Date.now();
        return this.snapshot();
      } finally {
        this.state.checking = false;
        this._checkPromise = null;
      }
    })();
    return this._checkPromise;
  }

  private validatePortableInstall(): void {
    if (!this.canAutoUpdate) {
      throw new AdapterError("UPDATE_NOT_SUPPORTED", this.autoUpdateReason || AUTO_UPDATE_REASON[this.mode]);
    }
    // 额外防线：绝不用便携包覆盖源码 / git 仓库目录
    if (fs.existsSync(path.join(this.installRoot, ".git"))) {
      throw new AdapterError("UPDATE_NOT_SUPPORTED", "检测到安装目录是源码 / git 仓库，已拒绝用便携包覆盖。");
    }
    if (path.basename(this.exePath).toLowerCase() !== "plumedrive.exe" || !fs.existsSync(this.exePath)) {
      throw new AdapterError("UPDATE_NOT_SUPPORTED", "未找到 PlumeDrive.exe，无法执行便携版自更新。");
    }
    if (!portableMarkersPresent(this.resourcesDir)) {
      throw new AdapterError("UPDATE_NOT_SUPPORTED", "当前目录不是完整的 Windows 便携版布局（缺少 resources/app、core-dist 或 web-dist），已拒绝自动覆盖。");
    }
  }

  async apply({ confirmed = false, onRestartScheduled }: { confirmed?: boolean; onRestartScheduled?: () => void | Promise<void> } = {}): Promise<UpdateApplyResult> {
    if (!confirmed) {
      throw new AdapterError("CONFIRM_REQUIRED", "一键更新需要用户确认后执行");
    }
    if (this._applying) {
      throw new AdapterError("UPDATE_IN_PROGRESS", "正在更新中，请勿重复点击");
    }
    this.validatePortableInstall();
    this._applying = true;

    const workRoot = fs.mkdtempSync(path.join(this.opts.tmpRoot || os.tmpdir(), "plumedrive-update-"));
    try {
      this.state.stage = "正在获取最新版本信息…";
      const rel = await (this.opts.fetchRelease || fetchReleaseFromGitHub)();
      const expectedVersion = String(rel?.tag_name || "").trim().replace(/^v/i, "");
      if (!expectedVersion) throw new Error("GitHub 返回的版本号为空");
      this.state.latestVersion = expectedVersion;
      this.state.releaseUrl = rel.html_url || `https://github.com/${REPO}/releases/tag/v${expectedVersion}`;
      this.state.updateAvailable = compareVersions(expectedVersion, this.currentVersion) > 0;
      this.state.checkedAt = Date.now();
      if (!this.state.updateAvailable) {
        throw new AdapterError("ALREADY_UP_TO_DATE", `当前已是最新版本（${this.currentVersion}）`);
      }

      const asset = pickAppAsset(rel.assets, expectedVersion);
      if (!asset) {
        throw new AdapterError("NO_PACKAGE_ASSET", "该 Release 尚未上传 Windows 便携更新包（PlumeDrive-<版本>-Windows-x64-Portable.zip），请稍后再试或前往 Releases 页面查看。");
      }
      const expectedSha = expectedSha256FromAsset(asset);
      if (!expectedSha) {
        throw new AdapterError("PACKAGE_DIGEST_MISSING", "该 Release 资产缺少 GitHub SHA-256 摘要，无法安全校验更新包，请前往 Releases 手动下载。");
      }
      this.state.assetName = asset.name;
      this.state.assetSize = Number(asset.size || 0);
      this.state.hasPackageAsset = true;

      const safeZipName = path.basename(String(asset.name || "PlumeDrive-update.zip")).replace(/[^\w.+-]/g, "_") || "PlumeDrive-update.zip";
      const zipPath = path.join(workRoot, safeZipName);
      this.state.stage = `正在下载 ${asset.name}…`;
      await (this.opts.downloadAsset || downloadAssetRaw)(asset, zipPath, (s) => { this.state.stage = s; });

      this.state.stage = "正在校验更新包完整性（SHA-256）…";
      const actualSha = await sha256File(zipPath);
      if (actualSha !== expectedSha) {
        throw new AdapterError("DIGEST_MISMATCH", `更新包 SHA-256 校验不一致（期望 ${expectedSha.slice(0, 12)}…，实际 ${actualSha.slice(0, 12)}…），已拒绝安装`);
      }

      this.state.stage = "正在解压并核对版本…";
      const extractDir = path.join(workRoot, "extracted");
      extractZip(zipPath, extractDir);
      const pkg = findPortableRoot(extractDir, expectedVersion);

      const logFile = path.join(this.dataDir, "update.log");
      const scriptText = buildApplyScript({
        installDir: this.installRoot,
        stagingDir: path.resolve(pkg.dir),
        oldPid: this.pidToStop,
        dataDir: this.dataDir,
        logFile,
        workRoot,
        relaunchArgs: this.opts.relaunchArgs,
      });
      // eslint-disable-next-line no-control-regex
      if (/[^\x00-\x7F]/.test(scriptText)) throw new Error("内部更新脚本必须保持纯 ASCII");
      const scriptFile = path.join(workRoot, "apply-update.ps1");
      fs.writeFileSync(scriptFile, scriptText, { encoding: "ascii" });

      // 同步确认外部更新进程已由 WMI 拉起（返回真实 PID），避免“返回成功但脚本根本没启动”
      const helperPid = (this.opts.launchApply || launchUpdaterProcess)(scriptFile, workRoot);
      void helperPid;

      this.state.stage = "更新包已就绪，即将重启 PlumeDrive 完成更新…";
      const restart = onRestartScheduled || this.opts.onRequestRestart;
      const delay = Math.max(200, Number(this.opts.restartDelayMs ?? 1200));
      setTimeout(() => {
        try {
          void Promise.resolve(restart?.()).catch(() => undefined);
        } catch { /* ignore */ }
      }, delay).unref?.();

      return {
        ok: true,
        restarting: true,
        version: expectedVersion,
        message: "更新包已下载并校验通过，PlumeDrive 将在数秒内自动退出、替换程序文件并重新启动（账号、设置与下载文件保持不变）。",
      };
    } catch (err) {
      this.state.stage = "";
      this._applying = false;
      try { fs.rmSync(workRoot, { recursive: true, force: true }); } catch { /* ignore */ }
      throw err;
    }
  }
}
