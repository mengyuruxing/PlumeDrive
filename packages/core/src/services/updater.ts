/**
 * PlumeDrive 云羽网盘 — 在线检查更新与 Windows 便携版一键更新
 *
 * 设计边界（安全第一）：
 * - 只从 GitHub 官方仓库的 Releases 获取更新，官方受限时经内置镜像（第三方传输通道）转发，
 *   但每个下载的更新包都必须通过可信 SHA-256 校验：官方源一致，或 >=2 个不同镜像主机交叉一致；
 *   单镜像 / 冲突 / 缺失一律拒绝安装（PACKAGE_DIGEST_MISSING）。
 * - 仅支持 Windows 便携版布局（PlumeDrive.exe + resources/app + resources/core-dist + resources/web-dist）。
 *   源码 / Web 服务 / 开发模式 / 安装版只提供检查更新与手动下载指引，绝不用便携包覆盖源码或 git 目录。
 * - 多源版本检查：官方 API、官方 Release 网页（expanded_assets 摘要）、镜像 API/网页并发，官方成功即采用。
 * - 下载：并发 Range 探测测速（ZIP 魔数拦截）→ 逐源流式下载（连接 12s / 停滞 20s / 持续低速换源）→ 每源强校验 SHA-256。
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
import { AdapterError } from "../adapters/base.js";

export const REPO = "mengyuruxing/PlumeDrive";
export const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
export const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;
export const CHECK_CACHE_MS = 10 * 60 * 1000;
/** 与根 package.json 同步的默认版本号（独立 core / CLI 未传入 appVersion 时使用） */
export const DEFAULT_VERSION = "0.3.1";

// 内置实测可用的 GitHub 加速镜像前缀（2026-12 实测 gh-proxy.com / ghproxy.net 支持元数据与分片下载）；
// 镜像只作为第三方传输通道，下载内容一律强校验可信 SHA-256，镜像本身不被信任。
export const DEFAULT_MIRRORS = ["https://gh-proxy.com/", "https://ghproxy.net/"];
// 有备选源时：首字节后宽限 20 秒，平均速度仍低于 64KB/s 就换下一个源（最后一个源不因慢被中止）
const LOW_SPEED_BPS = 64 * 1024;
const LOW_SPEED_GRACE_MS = 20000;
const STALL_TIMEOUT_MS = 20000;
const CONNECT_TIMEOUT_MS = 12000;
// 慢网一键更新总预算（跨所有候选下载源共享，含 PowerShell 兜底）：合计下载最长 45 分钟。
// 加上元数据解析（通常 <60 秒）与解压/替换脚本拉起余量，后端 apply() 最坏约 55 分钟内结束并返回明确结果；
// 前端 api.ts 的 UPDATE_APPLY_TIMEOUT_MS（60 分钟）在此基础上再留 5 分钟余量，避免前端先超时而后端仍在后台下载。
export const APPLY_DOWNLOAD_TOTAL_BUDGET_MS = 45 * 60 * 1000;
export const APPLY_MAX_BACKEND_DURATION_MS = 55 * 60 * 1000;

export type UpdateMode = "portable" | "installed" | "source" | "dev" | "unsupported";

export interface UpdateLastResult {
  state: string;
  version: string;
  message: string;
  time: number;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  checkedAt: number | null;
  checking: boolean;
  assetName: string;
  assetSize: number;
  hasPackageAsset: boolean;
  /** 是否已获得可信 SHA-256（官方一致或 >=2 镜像交叉一致）；false 时一键更新会拒绝安装 */
  assetDigestTrusted: boolean;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt: string;
  /** 版本信息来源说明（官方接口 / 官方网页 / 镜像交叉核对） */
  sourceLabel: string;
  /** 本次下载实际使用的源 */
  mirrorUsed: string;
  progress: number | null;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  /** 下载源偏好：'auto' | 'official' | 自定义 HTTPS 前缀 */
  mirrorMode: string;
  /** 后台更新辅助脚本留下的最近一次结果（dataDir/update-status.txt） */
  lastResult: UpdateLastResult | null;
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
  /** 实际下载并校验通过的源（标签或域名） */
  mirrorUsed: string;
  message: string;
}

export interface GitHubAsset {
  name: string;
  size?: number;
  url?: string;
  browser_download_url?: string;
  digest?: string;
  /** 由 resolveLatestRelease 计算：official / mirror-cross-checked / conflict / none */
  hashTrust?: string;
}

export interface GitHubRelease {
  tag_name: string;
  html_url?: string;
  body?: string;
  published_at?: string;
  assets?: GitHubAsset[];
}

export interface ResolvedRelease extends GitHubRelease {
  sourceLabel: string;
  tagCrossChecked: boolean;
  assets: GitHubAsset[];
}

export interface DownloadCandidate {
  url: string;
  label: string;
  viaPowerShell?: boolean;
}

export interface ProbedCandidate extends DownloadCandidate {
  ok?: boolean;
  latencyMs?: number;
  probedTotal?: number;
  error?: string;
}

export type ProbeFn = (candidate: DownloadCandidate, opts: { timeoutMs: number }) => Promise<ProbedCandidate>;

export interface DownloadVerifiedOptions {
  sha256?: string;
  onProgress?: (stage: string) => void;
  onDetail?: (detail: { downloadedBytes: number; totalBytes: number; speedBps: number; percent: number | null; mirrorHost: string; stage: string }) => void;
  mirrorPref?: string;
  fetchImpl?: typeof fetch;
  probeImpl?: ProbeFn;
  probeTimeoutMs?: number;
  stallMs?: number;
  minSpeedBps?: number;
  speedGraceMs?: number;
  /** 跨所有候选下载源共享的总下载预算（毫秒），默认 APPLY_DOWNLOAD_TOTAL_BUDGET_MS（45 分钟） */
  totalBudgetMs?: number;
  allowPowerShellFallback?: boolean;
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
  /** 下载源偏好（来自设置 AppSettings.updateMirror）：'auto' | 'official' | 自定义 HTTPS 前缀 */
  getMirrorPref?: () => string;
  onRequestRestart?: () => void | Promise<void>;
  /** 以下为测试注入点 */
  fetchRelease?: () => Promise<GitHubRelease>;
  downloadAsset?: (asset: GitHubAsset, destFile: string, onStage?: (stage: string) => void) => Promise<void>;
  fetchImpl?: typeof fetch;
  probeImpl?: ProbeFn;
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
  /** 后台更新结果文件（<dataDir>/update-status.txt），用于重启后显示失败原因 */
  statusFile?: string;
  /** 替换完成后核对 resources/app/package.json 的版本号 */
  expectedVersion?: string;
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

/** 严格解析 `sha256:<hex>` 格式的 GitHub 资产摘要（保留原有导出语义） */
export function expectedSha256FromAsset(asset: GitHubAsset | null | undefined): string {
  const d = String(asset?.digest || "");
  const m = d.match(/^sha256:([a-f0-9]{64})$/i);
  return m ? m[1].toLowerCase() : "";
}

/** 兼容 `sha256:<hex>` 与纯 hex 两种格式的资产摘要取值 */
export function shaOfAsset(asset: GitHubAsset | null | undefined): string {
  if (!asset) return "";
  const raw = String(asset.digest || "").trim();
  const m = raw.match(/^(?:sha256:)?([a-f0-9]{64})$/i);
  return m ? m[1].toLowerCase() : "";
}

function isOfficialGithubHost(host: string): boolean {
  const h = String(host || "").toLowerCase();
  return h === "api.github.com"
    || h === "github.com"
    || h === "objects.githubusercontent.com"
    || h === "release-assets.githubusercontent.com"
    || h.endsWith(".githubusercontent.com");
}

function isOfficialGithubUrl(url: string): boolean {
  try {
    const u = new URL(String(url));
    return u.protocol === "https:" && !u.username && !u.password && isOfficialGithubHost(u.hostname);
  } catch {
    return false;
  }
}

export function assertTrustedGitHubUrl(url: string): string {
  const u = new URL(String(url));
  if (u.protocol !== "https:") throw new Error("更新源必须是 HTTPS");
  if (u.username || u.password) throw new Error("更新源地址不允许包含凭据");
  const host = u.hostname.toLowerCase();
  if (!isOfficialGithubHost(host)) throw new Error(`拒绝从非 GitHub 域名下载更新：${host}`);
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

// ───────────────────────────── 镜像与 URL 安全校验 ─────────────────────────────

function isLoopbackHost(host: string): boolean {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

/** mirrorPref: 'auto'（自动选镜像） | 'official'（仅官方直连） | 自定义镜像前缀 URL（仅 HTTPS；回环地址允许 HTTP 便于本地测试） */
export function normalizeMirrorPref(mirrorPref: string | undefined | null): { mode: "auto" | "official" | "custom"; prefix: string } {
  const raw = String(mirrorPref || "auto").trim();
  if (!raw || raw === "auto") return { mode: "auto", prefix: "" };
  if (raw === "official") return { mode: "official", prefix: "" };
  const u = new URL(raw); // 非合法 URL 直接抛错
  const isLocalHttp = u.protocol === "http:" && isLoopbackHost(u.hostname);
  if (u.protocol !== "https:" && !isLocalHttp) throw new Error("自定义镜像必须是 HTTPS 地址");
  if (u.username || u.password) throw new Error("镜像地址不允许包含账号密码");
  if (isOfficialGithubHost(u.hostname)) return { mode: "official", prefix: "" };
  let prefix = u.toString();
  if (!prefix.endsWith("/")) prefix += "/";
  return { mode: "custom", prefix };
}

function activeMirrorPrefixes(mirrorPref: string | undefined | null): string[] {
  const norm = normalizeMirrorPref(mirrorPref);
  if (norm.mode === "official") return [];
  const list = norm.mode === "custom" ? [norm.prefix, ...DEFAULT_MIRRORS] : [...DEFAULT_MIRRORS];
  return Array.from(new Set(list));
}

function labelOfMirror(prefix: string): string {
  try {
    const host = new URL(prefix).hostname;
    if (isOfficialGithubHost(host)) return "GitHub 官方直连";
    return host;
  } catch {
    return "镜像源";
  }
}

export function buildDownloadCandidates(officialUrl: string, mirrorPref = "auto"): DownloadCandidate[] {
  const official = assertTrustedGitHubUrl(officialUrl);
  const norm = normalizeMirrorPref(mirrorPref);
  const prefixes = activeMirrorPrefixes(norm.mode === "custom" ? norm.prefix : norm.mode);
  const list: DownloadCandidate[] = [];
  const seen = new Set<string>();
  const push = (url: string, label: string) => {
    if (seen.has(url)) return;
    seen.add(url);
    list.push({ url, label });
  };
  if (norm.mode === "custom") {
    for (const p of prefixes) push(p + official, labelOfMirror(p));
    push(official, "GitHub 官方直连");
  } else {
    push(official, "GitHub 官方直连");
    for (const p of prefixes) push(p + official, labelOfMirror(p));
  }
  return list;
}

export function assertDownloadUrlAllowed(url: string, mirrorPref = "auto"): string {
  const u = new URL(String(url));
  if (u.username || u.password) throw new Error("下载地址不允许包含凭据");
  if (u.protocol === "https:" && isOfficialGithubHost(u.hostname)) return u.toString();
  const prefixes = activeMirrorPrefixes(mirrorPref);
  for (const p of prefixes) {
    if (u.toString().startsWith(p)) {
      if (u.protocol !== "https:" && !isLoopbackHost(u.hostname)) throw new Error("镜像下载地址必须是 HTTPS");
      const rest = u.toString().slice(p.length);
      if (!rest.startsWith("https://github.com/") && !rest.startsWith("https://api.github.com/")) {
        throw new Error("镜像下载地址只允许指向 GitHub 官方 Release / API 路径");
      }
      return u.toString();
    }
  }
  throw new Error(`拒绝从未受信任的域名下载更新：${u.hostname}`);
}

// ───────────────────────────── 元数据多源解析（绕过 API 60次/小时 限流） ─────────────────────────────

function canonicalAssetUrl(tag: string, name: string): string {
  return `https://github.com/${REPO}/releases/download/${encodeURIComponent(String(tag || "latest")).replace(/^v/i, "v")}/${encodeURIComponent(name)}`;
}

export function parseSha256Sums(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+?)\s*$/);
    if (m) map.set(m[2].replace(/^\.\//, ""), m[1].toLowerCase());
  }
  return map;
}

/** 解析 GitHub /releases/expanded_assets/<tag> HTML 片段：提取资产名、下载链接、sha256 摘要与大小 */
export function parseExpandedAssetsHtml(html: string, tag: string): GitHubAsset[] {
  const s = String(html || "");
  const hrefRe = /href="([^"]*\/releases\/download\/[^"]+)"/g;
  const matches: Array<{ name: string; index: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = hrefRe.exec(s))) {
    const cleanHref = m[1].replace(/&amp;/g, "&");
    const parts = cleanHref.split("/");
    const name = decodeURIComponent(parts[parts.length - 1] || "");
    if (name) matches.push({ name, index: m.index });
  }
  const assets: GitHubAsset[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < matches.length; i++) {
    const { name, index } = matches[i];
    if (seen.has(name)) continue;
    const end = i + 1 < matches.length ? matches[i + 1].index : s.length;
    const block = s.slice(index, end);
    const shaM = block.match(/sha256:([a-f0-9]{64})/i);
    let size = 0;
    const sizeM = block.match(/>\s*([\d.]+)\s*(B|KB|MB|GB)\s*</i);
    if (sizeM) {
      const mult = ({ B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 } as Record<string, number>)[sizeM[2].toUpperCase()] || 1;
      size = Math.round(Number(sizeM[1]) * mult);
    }
    seen.add(name);
    assets.push({
      name,
      size,
      digest: shaM ? `sha256:${shaM[1].toLowerCase()}` : "",
      browser_download_url: canonicalAssetUrl(tag, name),
    });
  }
  return assets;
}

export function extractTagFromLocation(locOrUrl: string): string {
  const m = String(locOrUrl || "").match(/\/releases\/tag\/([^/?#]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

async function fetchJsonWithTimeout(url: string, { timeoutMs = 9000, fetchImpl }: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const fn = fetchImpl || fetch;
    const res = await fn(url, {
      headers: { "User-Agent": "PlumeDrive-updater", Accept: "application/vnd.github+json" },
      redirect: "follow",
      signal: ctrl.signal,
    });
    const txt = await res.text();
    if (!res.ok) {
      const err = new Error(res.status === 404 ? "GitHub 上暂未找到正式发布的版本" : (res.status === 403 || res.status === 429 ? `GitHub API 限流或拒绝访问（HTTP ${res.status}）` : `GitHub HTTP ${res.status}`));
      (err as any).status = res.status;
      throw err;
    }
    try {
      return JSON.parse(txt);
    } catch {
      throw new Error("返回的更新信息不是有效 JSON");
    }
  } finally {
    clearTimeout(timer);
  }
}

function normalizeApiAssets(rel: any, tag: string): GitHubAsset[] {
  return (Array.isArray(rel?.assets) ? rel.assets : []).map((a: any) => ({
    name: String(a?.name || ""),
    size: Number(a?.size || 0),
    digest: expectedSha256FromAsset(a as GitHubAsset),
    browser_download_url: (a?.browser_download_url && isOfficialGithubUrl(a.browser_download_url)) ? a.browser_download_url : canonicalAssetUrl(tag, String(a?.name || "")),
  })).filter((a: GitHubAsset) => a.name);
}

async function fetchHtmlTag(baseReleaseLatestUrl: string, { timeoutMs = 9000, fetchImpl }: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const fn = fetchImpl || fetch;
    const res = await fn(baseReleaseLatestUrl, { headers: { "User-Agent": "Mozilla/5.0 (compatible; PlumeDrive-updater)" }, redirect: "manual", signal: ctrl.signal });
    const loc = res.headers?.get ? (res.headers.get("location") || "") : "";
    let tag = extractTagFromLocation(loc) || extractTagFromLocation(res.url || "");
    if (res.body?.cancel) await res.body.cancel().catch(() => undefined);
    if (!tag) {
      // 个别镜像已自动跟随跳转并返回 200 HTML，从 canonical / title 中提取
      const html = await fn(baseReleaseLatestUrl, { headers: { "User-Agent": "Mozilla/5.0 (compatible; PlumeDrive-updater)" }, redirect: "follow", signal: ctrl.signal }).then((r) => r.text());
      const can = html.match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"/i);
      tag = extractTagFromLocation(can ? can[1] : "") || (html.match(/\/releases\/tag\/(v?\d+\.\d+\.\d+[^"'\s<]+)/) || [])[1] || "";
    }
    if (!tag) throw new Error("无法从 Release 页面解析最新版本号");
    return tag;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHtmlExpandedAssets(baseExpandedUrl: string, tag: string, { timeoutMs = 9000, fetchImpl }: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<GitHubAsset[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const fn = fetchImpl || fetch;
    const res = await fn(baseExpandedUrl, { headers: { "User-Agent": "Mozilla/5.0 (compatible; PlumeDrive-updater)" }, redirect: "follow", signal: ctrl.signal });
    const txt = await res.text();
    if (!res.ok) throw new Error(`Release 资产列表 HTTP ${res.status}`);
    const assets = parseExpandedAssetsHtml(txt, tag);
    if (!assets.length) throw new Error("Release 资产列表为空");
    return assets;
  } finally {
    clearTimeout(timer);
  }
}

interface ReleaseSource {
  sourceKey: string;
  trust: "official" | "mirror" | "mirror-html";
  mirrorHost: string;
  tag: string;
  body?: string;
  publishedAt?: string;
  assets: GitHubAsset[];
}

/**
 * 资产级可信 SHA-256 判定（纯函数）：
 * - 官方源一致 -> official；官方源互相冲突 -> conflict（拒绝）；
 * - 无官方摘要时，要求 >=2 个不同镜像主机给出相同 SHA-256 -> mirror-cross-checked；
 * - 两个 SHA 各被 >=2 个镜像主机支持（冲突）或仅 1 个镜像主机 -> 空（拒绝盲装）。
 */
export function resolveTrustedShaForAsset(assetName: string, sources: Array<{ trust: string; mirrorHost?: string; sourceKey?: string; assets?: GitHubAsset[] }>): { sha: string; trust: string } {
  const officialVals = new Set<string>();
  for (const s of sources || []) {
    if (s.trust !== "official") continue;
    const hit = (s.assets || []).find((a) => a.name === assetName);
    const sha = shaOfAsset(hit);
    if (sha) officialVals.add(sha);
  }
  if (officialVals.size === 1) return { sha: Array.from(officialVals)[0], trust: "official" };
  if (officialVals.size > 1) return { sha: "", trust: "conflict" };

  const byShaHosts = new Map<string, Set<string>>();
  for (const s of sources || []) {
    if (s.trust === "official") continue;
    const hit = (s.assets || []).find((a) => a.name === assetName);
    const sha = shaOfAsset(hit);
    if (!sha) continue;
    if (!byShaHosts.has(sha)) byShaHosts.set(sha, new Set());
    byShaHosts.get(sha)!.add(s.mirrorHost || s.sourceKey || "mirror");
  }
  const ranked = Array.from(byShaHosts.entries()).sort((a, b) => b[1].size - a[1].size);
  if (ranked.length && ranked[0][1].size >= 2) {
    const contenders = ranked.filter((r) => r[1].size >= 2);
    if (contenders.length > 1) return { sha: "", trust: "conflict" };
    return { sha: ranked[0][0], trust: "mirror-cross-checked" };
  }
  return { sha: "", trust: "none" };
}

/**
 * 多源并发拉取最新 Release 元数据 + 交叉核对 SHA-256：
 * 官方 API / 官方 Release 网页 / 镜像 API / 镜像网页并发，官方任一成功立即采用；
 * 官方全挂时才用镜像元数据，并要求同一 tag 被 >=2 个不同镜像主机确认。
 */
export async function resolveLatestRelease({ mirrorPref = "auto", timeoutMs = 9000, fetchImpl }: { mirrorPref?: string; timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<ResolvedRelease> {
  const prefixes = activeMirrorPrefixes(mirrorPref);
  const tasks: Array<Promise<ReleaseSource>> = [];

  // 0) 官方 API（Node fetch 失败时在 Windows 上再回退 PowerShell 系统证书/代理）
  tasks.push((async (): Promise<ReleaseSource> => {
    let rel: any;
    try {
      rel = await fetchJsonWithTimeout(LATEST_RELEASE_API, { timeoutMs, fetchImpl });
    } catch (err) {
      if (process.platform === "win32" && !fetchImpl) {
        rel = await fetchOfficialApiViaPowerShell({ timeoutMs });
      } else {
        throw err;
      }
    }
    const tag = String(rel?.tag_name || "").trim();
    if (!tag) throw new Error("官方 API 返回空版本号");
    return {
      sourceKey: "official-api", trust: "official", mirrorHost: "github.com", tag,
      body: String(rel.body || ""), publishedAt: rel.published_at || "", assets: normalizeApiAssets(rel, tag),
    };
  })());

  // 1) 官方 Release 网页（不受 API 60 次/小时限制）
  tasks.push((async (): Promise<ReleaseSource> => {
    const tag = await fetchHtmlTag(RELEASES_PAGE, { timeoutMs, fetchImpl });
    const base = `https://github.com/${REPO}/releases/expanded_assets/${encodeURIComponent(tag)}`;
    const assets = await fetchHtmlExpandedAssets(base, tag, { timeoutMs, fetchImpl });
    return { sourceKey: "official-html", trust: "official", mirrorHost: "github.com", tag, body: "", publishedAt: "", assets };
  })());

  // 2) 镜像 API + 镜像网页
  for (const p of prefixes) {
    const host = labelOfMirror(p);
    tasks.push((async (): Promise<ReleaseSource> => {
      const rel = await fetchJsonWithTimeout(p + LATEST_RELEASE_API, { timeoutMs, fetchImpl });
      const tag = String(rel?.tag_name || "").trim();
      if (!tag) throw new Error("镜像 API 返回空版本号");
      return {
        sourceKey: `mirror-api:${host}`, trust: "mirror", mirrorHost: host, tag,
        body: String(rel.body || ""), publishedAt: rel.published_at || "", assets: normalizeApiAssets(rel, tag),
      };
    })());
    tasks.push((async (): Promise<ReleaseSource> => {
      const tag = await fetchHtmlTag(p + RELEASES_PAGE, { timeoutMs, fetchImpl });
      const base = `${p}https://github.com/${REPO}/releases/expanded_assets/${encodeURIComponent(tag)}`;
      const assets = await fetchHtmlExpandedAssets(base, tag, { timeoutMs, fetchImpl });
      return { sourceKey: `mirror-html:${host}`, trust: "mirror-html", mirrorHost: host, tag, body: "", publishedAt: "", assets };
    })());
  }

  const settledPromise = Promise.allSettled(tasks);
  // 官方源（API 或网页）任一成功即立刻采用，不必等慢镜像/被墙源拖到超时；官方全失败时才等待全部镜像结果
  const firstOfficial: Promise<{ official: ReleaseSource }> = Promise.any([tasks[0], tasks[1]]).then(
    (v) => ({ official: v }),
    () => new Promise<{ official: ReleaseSource }>(() => undefined),
  );
  const winner: { official?: ReleaseSource; settled?: PromiseSettledResult<ReleaseSource>[] } = await Promise.race([
    firstOfficial,
    settledPromise.then((r) => ({ settled: r })),
  ]);
  const sources: ReleaseSource[] = [];
  const errors: string[] = [];
  if (winner.official) {
    sources.push(winner.official);
  } else if (winner.settled) {
    winner.settled.forEach((r) => {
      if (r.status === "fulfilled" && r.value && r.value.tag) sources.push(r.value);
      else errors.push(String((r as PromiseRejectedResult).reason?.message || (r as PromiseRejectedResult).reason || "失败").slice(0, 80));
    });
  }
  if (!sources.length) {
    throw new Error(`无法获取最新版本信息（官方接口/网页与镜像均不可达：${errors.slice(0, 4).join("；")}）`);
  }

  // 1) 确定最新 tag：官方源优先；仅镜像可达时取「被最多不同镜像主机支持」的 tag
  let chosenTag = "";
  const officialSources = sources.filter((s) => s.trust === "official");
  if (officialSources.length) {
    const api = officialSources.find((s) => s.sourceKey === "official-api");
    chosenTag = (api || officialSources[0]).tag;
  } else {
    const tagHosts = new Map<string, Set<string>>();
    for (const s of sources) {
      if (!tagHosts.has(s.tag)) tagHosts.set(s.tag, new Set());
      tagHosts.get(s.tag)!.add(s.mirrorHost);
    }
    const ranked = Array.from(tagHosts.entries()).sort((a, b) => b[1].size - a[1].size || compareVersions(b[0], a[0]));
    chosenTag = ranked[0][0];
  }

  const sameTagSources = sources.filter((s) => s.tag === chosenTag);
  const mergeAssetsFor = (list: ReleaseSource[]): GitHubAsset[] => {
    const byName = new Map<string, GitHubAsset>();
    for (const s of [...list.filter((x) => x.trust === "official"), ...list.filter((x) => x.trust !== "official")]) {
      for (const a of s.assets || []) {
        if (!byName.has(a.name)) byName.set(a.name, { name: a.name, size: a.size || 0, browser_download_url: canonicalAssetUrl(chosenTag, a.name) });
        else if (!byName.get(a.name)!.size && a.size) byName.get(a.name)!.size = a.size;
      }
    }
    return Array.from(byName.values());
  };
  const officialShaFor = (name: string): string => {
    const vals = new Set<string>();
    for (const s of sameTagSources) {
      if (s.trust !== "official") continue;
      const hit = (s.assets || []).find((a) => a.name === name);
      const sha = shaOfAsset(hit);
      if (sha) vals.add(sha);
    }
    return vals.size === 1 ? Array.from(vals)[0] : "";
  };
  let mergedAssets = mergeAssetsFor(sameTagSources);

  // 2) 官方摘要不全时，并发补拉官方与各镜像的 SHA256SUMS.txt
  if (mergedAssets.some((a) => !officialShaFor(a.name))) {
    const sumsUrls: Array<{ url: string; trust: "official" | "mirror"; sourceKey: string; mirrorHost: string }> = [
      { url: `https://github.com/${REPO}/releases/download/${encodeURIComponent(chosenTag)}/SHA256SUMS.txt`, trust: "official", sourceKey: "official-sums", mirrorHost: "github.com" },
    ];
    for (const p of prefixes) {
      sumsUrls.push({ url: `${p}https://github.com/${REPO}/releases/download/${encodeURIComponent(chosenTag)}/SHA256SUMS.txt`, trust: "mirror", sourceKey: `mirror-sums:${labelOfMirror(p)}`, mirrorHost: labelOfMirror(p) });
    }
    const sumsSettled = await Promise.allSettled(sumsUrls.map(async (item): Promise<ReleaseSource> => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), Math.min(timeoutMs, 7000));
      try {
        const fn = fetchImpl || fetch;
        const res = await fn(item.url, { headers: { "User-Agent": "PlumeDrive-updater" }, redirect: "follow", signal: ctrl.signal });
        const txt = await res.text();
        if (!res.ok) throw new Error(`SHA256SUMS HTTP ${res.status}`);
        const map = parseSha256Sums(txt);
        if (!map.size) throw new Error("SHA256SUMS 为空");
        return {
          sourceKey: item.sourceKey, trust: item.trust, mirrorHost: item.mirrorHost, tag: chosenTag,
          assets: Array.from(map.entries()).map(([name, sha]) => ({ name, size: 0, digest: `sha256:${sha}`, browser_download_url: canonicalAssetUrl(chosenTag, name) })),
        };
      } finally {
        clearTimeout(timer);
      }
    }));
    let added = false;
    for (const r of sumsSettled) {
      if (r.status === "fulfilled") {
        sameTagSources.push(r.value);
        sources.push(r.value);
        added = true;
      }
    }
    if (added) mergedAssets = mergeAssetsFor(sameTagSources);
  }

  // 3) 为每个资产计算可信 SHA-256
  for (const asset of mergedAssets) {
    const resolved = resolveTrustedShaForAsset(asset.name, sameTagSources);
    asset.digest = resolved.sha ? `sha256:${resolved.sha}` : "";
    asset.hashTrust = resolved.trust;
  }

  const body = sameTagSources.find((s) => s.body)?.body || "";
  const officialUsed = sameTagSources.some((s) => s.trust === "official");
  const sourceLabel = officialUsed
    ? (sameTagSources.some((s) => s.sourceKey === "official-api") ? "GitHub 官方接口" : "GitHub 官方网页（API 限流/直连自动切换）")
    : `镜像元数据交叉核对（${Array.from(new Set(sameTagSources.filter((s) => s.trust !== "official").map((s) => s.mirrorHost))).join(" + ")}）`;
  const mirrorTagHosts = new Set(sameTagSources.filter((s) => s.trust !== "official").map((s) => s.mirrorHost));
  const tagCrossChecked = officialUsed || mirrorTagHosts.size >= 2;

  return {
    tag_name: chosenTag,
    html_url: `https://github.com/${REPO}/releases/tag/${encodeURIComponent(chosenTag)}`,
    body,
    published_at: sameTagSources.find((s) => s.publishedAt)?.publishedAt || "",
    assets: mergedAssets,
    sourceLabel,
    tagCrossChecked,
  };
}

// ───────────────────────────── 镜像测速与自动选源下载 ─────────────────────────────

async function probeOneCandidate(cand: DownloadCandidate, { timeoutMs = 6000, fetchImpl }: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<ProbedCandidate> {
  const fn = fetchImpl || fetch;
  const ctrl = new AbortController();
  const t0 = Date.now();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fn(cand.url, {
      headers: { "User-Agent": "PlumeDrive-updater", Range: "bytes=0-1023", Accept: "application/octet-stream" },
      redirect: "follow",
      signal: ctrl.signal,
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const first = await reader.read();
    const bytes = first?.value || new Uint8Array(0);
    await reader.cancel().catch(() => undefined);
    if (!bytes.length) throw new Error("首包为空");
    // ZIP 魔数 PK 快速拦截 HTML 拦截页（镜像把 HTML 错误页当 200 返回时直接判为不可用）
    if (/\.zip(\?|$)/i.test(cand.url) && bytes.length >= 2 && !(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
      throw new Error("响应不是有效 ZIP 文件");
    }
    let total = 0;
    const cr = res.headers?.get ? (res.headers.get("content-range") || "") : "";
    const crm = cr && cr.match(/\/(\d+)\s*$/);
    if (crm) total = Number(crm[1]);
    else if (res.status === 200 && res.headers?.get) total = Number(res.headers.get("content-length") || 0);
    return { ...cand, ok: true, latencyMs: Math.max(1, Date.now() - t0), probedTotal: total };
  } finally {
    clearTimeout(timer);
    try { ctrl.abort(); } catch { /* ignore */ }
  }
}

async function probeAndSortCandidates(
  candidates: DownloadCandidate[],
  { timeoutMs = 6000, fetchImpl, probeImpl }: { timeoutMs?: number; fetchImpl?: typeof fetch; probeImpl?: ProbeFn } = {},
): Promise<ProbedCandidate[]> {
  const probe: ProbeFn = probeImpl || ((cand, o) => probeOneCandidate(cand, { ...o, fetchImpl }));
  const settled = await Promise.allSettled(candidates.map((c) => probe(c, { timeoutMs })));
  const ok: ProbedCandidate[] = [];
  const failed: ProbedCandidate[] = [];
  settled.forEach((r, i) => {
    if (r.status === "fulfilled" && r.value?.ok) ok.push(r.value);
    else failed.push({ ...candidates[i], ok: false, error: String((r as PromiseRejectedResult).reason?.message || (r as PromiseRejectedResult).reason || "探测失败") });
  });
  ok.sort((a, b) => (a.latencyMs || 0) - (b.latencyMs || 0));
  // 探测失败的源排在最后作为兜底（有的代理不支持 Range 头但仍能完整下载）
  return [...ok, ...failed];
}

interface DownloadProgress {
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
}

async function downloadStreamFromUrl(
  url: string,
  destFile: string,
  { connectMs = CONNECT_TIMEOUT_MS, stallMs = STALL_TIMEOUT_MS, maxMs = 240000, totalHint = 0, minSpeedBps = 0, speedGraceMs = LOW_SPEED_GRACE_MS, budgetDeadlineMs = 0, onProgress, fetchImpl }: {
    connectMs?: number; stallMs?: number; maxMs?: number; totalHint?: number; minSpeedBps?: number; speedGraceMs?: number; budgetDeadlineMs?: number;
    onProgress?: (p: DownloadProgress) => void; fetchImpl?: typeof fetch;
  } = {},
): Promise<{ path: string; size: number; totalBytes: number }> {
  const fn = fetchImpl || fetch;
  const ctrl = new AbortController();
  const part = `${destFile}.part`;
  let timer: NodeJS.Timeout | null = null;
  let stageTimer: NodeJS.Timeout | null = null;
  const clearAll = () => {
    if (timer) clearTimeout(timer);
    if (stageTimer) clearInterval(stageTimer);
  };
  let abortErr: (Error & { code?: string }) | null = null;
  const abortWith = (label: string, code = "DOWNLOAD_TIMEOUT") => {
    if (abortErr) return;
    abortErr = Object.assign(new Error(label), { code });
    try { ctrl.abort(abortErr); } catch { ctrl.abort(); }
  };
  timer = setTimeout(() => abortWith(`连接超时（${Math.round(connectMs / 1000)} 秒未收到响应）`), connectMs);
  // 单源总时长上限：至少 maxMs；包较大时按最低 16KB/s 放宽，避免慢网正常下载被误杀（停滞 20 秒仍会立即换源）
  const sizeAwareMaxMs = totalHint > 0 ? Math.round((totalHint / (16 * 1024)) * 1000) + 60000 : 0;
  const naturalCapMs = Math.min(45 * 60 * 1000, Math.max(maxMs, sizeAwareMaxMs));
  // 若指定了跨源总下载预算截止时间，单源时长不得超过剩余总预算
  const remainingBudgetMs = budgetDeadlineMs > 0 ? budgetDeadlineMs - Date.now() : naturalCapMs;
  const overallMs = Math.max(50, Math.min(naturalCapMs, remainingBudgetMs));
  const overallLabel = budgetDeadlineMs > 0 && remainingBudgetMs < naturalCapMs ? "更新下载总时长预算已用尽" : "单源下载总时长超限";
  const overallTimer = setTimeout(() => abortWith(overallLabel), overallMs);
  let writeStream: fs.WriteStream | null = null;
  let writeErr: Error | null = null;
  try {
    const res = await fn(url, {
      headers: { "User-Agent": "PlumeDrive-updater", Accept: "application/octet-stream" },
      redirect: "follow",
      signal: ctrl.signal,
    });
    if (abortErr) throw abortErr;
    if (!res.ok || !res.body) throw new Error(`下载失败（HTTP ${res.status}）`);
    const finalUrl = res.url || url;
    // 拒绝明文 HTTP 最终跳转（loopback 测试源除外）
    if (String(finalUrl).startsWith("http:") && !isLoopbackHost(new URL(finalUrl).hostname)) {
      throw new Error("下载被重定向到非加密 HTTP，已拒绝");
    }
    if (timer) { clearTimeout(timer); timer = null; }
    const cl = Number(res.headers?.get ? res.headers.get("content-length") : 0) || 0;
    let total = res.status === 206 ? totalHint : (cl || totalHint);
    const cr = res.headers?.get ? (res.headers.get("content-range") || "") : "";
    const crm = cr && cr.match(/\/(\d+)\s*$/);
    if (crm) total = Number(crm[1]);

    writeStream = fs.createWriteStream(part);
    // 磁盘写满/权限错误等异步写入错误必须在此接管，否则会成为未捕获的 'error' 事件直接崩掉进程
    writeStream.on("error", (e) => { writeErr = e; abortWith("写入安装包到临时目录失败"); });
    const ws = writeStream;
    let received = 0;
    let lastTime = Date.now();
    let lastBytes = 0;
    let speedBps = 0;
    let lastReport = 0;
    let lastChunkAt = Date.now();
    let firstByteAt = 0;
    const monitorMs = minSpeedBps > 0 ? Math.min(2000, Math.max(50, Math.floor(speedGraceMs / 2))) : 2000;
    stageTimer = setInterval(() => {
      const now = Date.now();
      if (now - lastChunkAt > stallMs) {
        abortWith(`下载停滞（${Math.round(stallMs / 1000)} 秒无新数据）`);
        return;
      }
      // 持续低速换源：首字节后宽限 speedGraceMs，平均速度仍低于 minSpeedBps 则放弃当前源（只在还有备选源时启用）
      if (minSpeedBps > 0 && firstByteAt && now - firstByteAt > speedGraceMs) {
        const avg = received / ((now - firstByteAt) / 1000);
        if (avg < minSpeedBps) abortWith(`下载速度持续过慢（平均 ${Math.max(1, Math.round(avg / 1024))} KB/s）`, "DOWNLOAD_SLOW");
      }
    }, monitorMs);

    const reader = res.body.getReader();
    const flushProgress = (force = false) => {
      const now = Date.now();
      if (!force && now - lastReport < 300) return;
      const dt = Math.max(0.001, (now - lastTime) / 1000);
      speedBps = lastBytes ? (received - lastBytes) / dt : 0;
      lastTime = now; lastBytes = received; lastReport = now;
      onProgress?.({ downloadedBytes: received, totalBytes: total, speedBps });
    };
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (abortErr) throw abortErr;
        if (done) break;
        lastChunkAt = Date.now();
        if (!value || !value.length) continue;
        if (!firstByteAt) firstByteAt = lastChunkAt;
        received += value.length;
        // 读取循环内按 300ms 节流实时上报进度（此前漏调导致下载全程卡在「正在连接…」0%）
        flushProgress();
        if (!ws.write(Buffer.from(value))) {
          await new Promise<void>((resolve, reject) => {
            const onDrain = () => { ws.off("error", onError); resolve(); };
            const onError = (e: Error) => { ws.off("drain", onDrain); reject(e); };
            ws.once("drain", onDrain);
            ws.once("error", onError);
          });
        }
      }
    } finally {
      try { reader.releaseLock(); } catch { /* ignore */ }
    }
    await new Promise<void>((resolve, reject) => { ws.end(resolve); ws.once("error", reject); });
    writeStream = null;
    if (writeErr) throw new Error(`写入安装包失败：${(writeErr as NodeJS.ErrnoException).code || (writeErr as Error).message}`);
    flushProgress(true);
    fs.renameSync(part, destFile);
    return { path: destFile, size: received, totalBytes: total };
  } catch (err: any) {
    try { writeStream?.destroy(); } catch { /* ignore */ }
    try { fs.rmSync(part, { force: true }); } catch { /* ignore */ }
    try { fs.rmSync(destFile, { force: true }); } catch { /* ignore */ }
    if (err && (err.code === "DOWNLOAD_TIMEOUT" || err.code === "DOWNLOAD_SLOW")) throw err;
    const causeMsg = err?.cause?.code || err?.cause?.message || err?.message || String(err);
    if (err?.name === "AbortError") {
      const c = err?.cause?.code === "DOWNLOAD_SLOW" ? "DOWNLOAD_SLOW" : "DOWNLOAD_TIMEOUT";
      throw Object.assign(new Error(err?.cause?.message || "下载连接超时或被中止"), { code: c });
    }
    throw new Error(`下载出错：${causeMsg}`);
  } finally {
    clearTimeout(overallTimer);
    clearAll();
  }
}

/**
 * 自动测速选源 + 失败自动换镜像 + 每个源都强校验 SHA-256（坏包/篡改包/持续低速直接换下一个源，绝不安装）。
 * 未提供可信 SHA-256 时直接拒绝（PACKAGE_DIGEST_MISSING）。
 */
export async function downloadVerifiedAsset(
  asset: GitHubAsset,
  destFile: string,
  { sha256 = "", onProgress, onDetail, mirrorPref = "auto", fetchImpl, probeImpl, probeTimeoutMs = 6000, stallMs = STALL_TIMEOUT_MS, minSpeedBps = LOW_SPEED_BPS, speedGraceMs = LOW_SPEED_GRACE_MS, totalBudgetMs = APPLY_DOWNLOAD_TOTAL_BUDGET_MS, allowPowerShellFallback = false }: DownloadVerifiedOptions = {},
): Promise<{ path: string; sha256: string; verified: true; mirrorUsed: string; attempts: number }> {
  const expected = String(sha256 || shaOfAsset(asset) || "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expected)) {
    throw new AdapterError("PACKAGE_DIGEST_MISSING", "未能获得可信的 SHA-256 摘要（官方源与镜像交叉核对均不足），已拒绝下载安装，请前往 Releases 手动下载");
  }
  const canonical = assertTrustedGitHubUrl(asset.browser_download_url || "");
  const candidates = buildDownloadCandidates(canonical, mirrorPref);
  const sorted = await probeAndSortCandidates(candidates, { timeoutMs: probeTimeoutMs, fetchImpl, probeImpl });
  if (allowPowerShellFallback && process.platform === "win32" && !fetchImpl) {
    sorted.push({ url: canonical, label: "GitHub 官方直连（PowerShell 系统代理）", viaPowerShell: true });
  }

  const budgetMs = Math.max(1000, Number(totalBudgetMs) || APPLY_DOWNLOAD_TOTAL_BUDGET_MS);
  const budgetDeadlineMs = Date.now() + budgetMs;
  const failures: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    if (budgetDeadlineMs - Date.now() <= 0) {
      failures.push(`更新下载总时长预算（约 ${Math.round(budgetMs / 60000)} 分钟）已用尽，未再尝试后续下载源`);
      break;
    }
    const cand = sorted[i];
    const label = cand.label || "镜像源";
    const progressPrefix = `源 ${i + 1}/${sorted.length} · ${label}`;
    try {
      assertDownloadUrlAllowed(cand.url, mirrorPref);
      if (cand.viaPowerShell) {
        onProgress?.(`${progressPrefix}：正在通过系统代理下载…`);
        const dl = await downloadViaPowerShell(cand.url, destFile, { budgetDeadlineMs });
        if (dl.size < 1024) throw new Error("下载文件过小，不是有效安装包");
        onProgress?.(`${progressPrefix}：正在校验 SHA-256…`);
        const actual = await sha256File(destFile);
        if (actual !== expected) {
          try { fs.rmSync(destFile, { force: true }); } catch { /* ignore */ }
          failures.push(`${label}：SHA-256 不一致（已丢弃并换源）`);
          continue;
        }
        onProgress?.(`SHA-256 校验通过（下载源：${label}）`);
        return { path: destFile, sha256: actual, verified: true, mirrorUsed: label, attempts: failures.length + 1 };
      }
      onProgress?.(`${progressPrefix}：正在连接…`);
      const dl = await downloadStreamFromUrl(cand.url, destFile, {
        fetchImpl, stallMs, totalHint: cand.probedTotal || Number(asset.size || 0), budgetDeadlineMs,
        // 还有后续备选源时才启用「持续低速换源」；最后一个源允许慢速跑完（仍受停滞/总时长上限约束）
        minSpeedBps: i < sorted.length - 1 ? minSpeedBps : 0, speedGraceMs,
        onProgress: (p) => {
          const mb = (b: number) => (b / (1024 * 1024)).toFixed(1);
          const pct = p.totalBytes > 0 ? Math.min(100, Math.round((p.downloadedBytes / p.totalBytes) * 100)) : null;
          const spd = p.speedBps > 0 ? `，${(p.speedBps / (1024 * 1024)).toFixed(1)} MB/s` : "";
          const sizeTxt = p.totalBytes > 0 ? `${mb(p.downloadedBytes)}/${mb(p.totalBytes)} MB` : `${mb(p.downloadedBytes)} MB`;
          const stage = `${progressPrefix}：已下载 ${sizeTxt}${pct !== null ? `（${pct}%）` : ""}${spd}`;
          onProgress?.(stage);
          onDetail?.({ ...p, percent: pct, mirrorHost: label, stage });
        },
      });
      if (dl.size < 1024) throw new Error("下载文件过小，不是有效安装包");
      onProgress?.(`${progressPrefix}：正在校验 SHA-256…`);
      const actual = await sha256File(destFile);
      if (actual !== expected) {
        try { fs.rmSync(destFile, { force: true }); } catch { /* ignore */ }
        failures.push(`${label}：SHA-256 不一致（已丢弃并换源）`);
        continue; // 换下一个镜像源，不中断整个更新
      }
      onProgress?.(`SHA-256 校验通过（下载源：${label}）`);
      return { path: destFile, sha256: actual, verified: true, mirrorUsed: label, attempts: failures.length + 1 };
    } catch (err: any) {
      try { fs.rmSync(destFile, { force: true }); } catch { /* ignore */ }
      try { fs.rmSync(`${destFile}.part`, { force: true }); } catch { /* ignore */ }
      failures.push(`${label}：${String(err?.message || err).slice(0, 80)}`);
    }
  }
  throw new Error(`所有下载源均失败（已自动尝试 ${sorted.length} 个源）：${failures.slice(0, 4).join("；")}`);
}

// ───────────────────────────── 网络访问（PowerShell 系统证书/代理回退） ─────────────────────────────

/** 以 -EncodedCommand 执行 PowerShell 脚本：前置 UTF-8 输出编码，避免中文 Windows 下报错/JSON 乱码 */
function runPowerShell(script: string, opts: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): string {
  const psExe = path.join(process.env.WINDIR || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const exe = fs.existsSync(psExe) ? psExe : "powershell.exe";
  const wrapped = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n$OutputEncoding = [System.Text.Encoding]::UTF8\n${script}`;
  const encoded = Buffer.from(wrapped, "utf16le").toString("base64");
  return execFileSync(exe, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], {
    encoding: "utf8",
    timeout: opts.timeoutMs ?? 30000,
    windowsHide: true,
    env: { ...process.env, ...(opts.env || {}) },
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
  });
}

async function fetchOfficialApiViaPowerShell({ timeoutMs = 15000 } = {}): Promise<any> {
  const url = assertTrustedGitHubUrl(LATEST_RELEASE_API);
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12",
    "$r = Invoke-RestMethod -Uri $env:PLUME_REQ_URL -Headers @{ 'User-Agent' = 'PlumeDrive-updater'; 'Accept' = 'application/vnd.github+json'; 'X-GitHub-Api-Version' = '2022-11-28' } -TimeoutSec 25 -ErrorAction Stop",
    "$r | ConvertTo-Json -Depth 10 -Compress",
  ].join("\n");
  const out = runPowerShell(script, { timeoutMs: Math.max(timeoutMs + 15000, 35000), env: { PLUME_REQ_URL: url } });
  return JSON.parse(out.replace(/^\uFEFF/, "").trim());
}

async function downloadViaPowerShell(url: string, destFile: string, { timeoutMs = 30 * 60 * 1000, budgetDeadlineMs = 0 }: { timeoutMs?: number; budgetDeadlineMs?: number } = {}): Promise<{ path: string; size: number }> {
  const safeUrl = assertTrustedGitHubUrl(url);
  const part = `${destFile}.part`;
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  try { fs.rmSync(part, { force: true }); } catch { /* ignore */ }
  const remainingBudget = budgetDeadlineMs > 0 ? budgetDeadlineMs - Date.now() : timeoutMs;
  const effectiveTimeoutMs = Math.max(1000, Math.min(timeoutMs, remainingBudget));
  const psTimeoutSec = Math.max(1, Math.min(900, Math.floor(effectiveTimeoutMs / 1000)));
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12",
    `Invoke-WebRequest -Uri $env:PLUME_DL_URL -OutFile $env:PLUME_DL_OUT -UseBasicParsing -TimeoutSec ${psTimeoutSec} -Headers @{ 'User-Agent' = 'PlumeDrive-updater'; 'Accept' = 'application/octet-stream' } -ErrorAction Stop`,
  ].join("\n");
  try {
    runPowerShell(script, { timeoutMs: effectiveTimeoutMs, env: { PLUME_DL_URL: safeUrl, PLUME_DL_OUT: part } });
    const size = fs.statSync(part).size;
    fs.renameSync(part, destFile);
    return { path: destFile, size };
  } catch (err) {
    try { fs.rmSync(part, { force: true }); } catch { /* ignore */ }
    throw err;
  }
}

/** 单独检查更新（兼容旧导出）：Node fetch 失败时在 Windows 上回退 PowerShell 系统证书/代理 */
export async function fetchReleaseFromGitHub({ timeoutMs = 15000 } = {}): Promise<GitHubRelease> {
  const url = assertTrustedGitHubUrl(LATEST_RELEASE_API);
  try {
    return (await fetchJsonWithTimeout(url, { timeoutMs })) as GitHubRelease;
  } catch (err: any) {
    if (err && err.status) throw err;
    if (process.platform !== "win32") throw new Error(`无法连接 GitHub 检查更新：${err?.message || err}`);
    try {
      return (await fetchOfficialApiViaPowerShell({ timeoutMs })) as GitHubRelease;
    } catch {
      throw new Error(`无法连接 GitHub 检查更新：${err?.message || err}`);
    }
  }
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
$statusFile = Read-Utf8B64 '${b64(values.statusFile || "")}'
$targetVersion = Read-Utf8B64 '${b64(values.expectedVersion || "")}'
$relaunchArgs = @((Read-Utf8B64 '${b64(relaunchJoined)}').Split([char]10) | Where-Object { $_ -ne '' })
$ErrorActionPreference = 'Stop'

function Write-UpdLog($msg) {
  try { Add-Content -LiteralPath $logFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $msg) -Encoding UTF8 } catch {}
}

function Write-UpdStatus($state, $msg) {
  if (-not $statusFile) { return }
  try {
    $b64msg = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$msg))
    # NOTE: PowerShell comma operator binds tighter than '+', so each 'key=' + value MUST be parenthesized
    $lines = @(
      ('state=' + $state)
      ('version=' + $targetVersion)
      ('time=' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
      ('messageB64=' + $b64msg)
    )
    [IO.File]::WriteAllLines($statusFile, $lines, (New-Object System.Text.UTF8Encoding($false)))
  } catch {}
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
  Write-UpdStatus 'installing' 'files replacing'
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
  # After the old main process exits, stop leftover child processes whose ExecutablePath is exactly this install dir's PlumeDrive.exe
  $exeFull = Join-Path $install 'PlumeDrive.exe'
  $exeLower = $exeFull.ToLowerInvariant()
  $stale = @(Get-CimInstance Win32_Process -Filter "Name='PlumeDrive.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and ($_.ExecutablePath.ToLowerInvariant() -eq $exeLower) })
  if ($stale.Count -gt 0) {
    Write-UpdLog ('stopping ' + $stale.Count + ' leftover PlumeDrive.exe child process(es) from this install dir')
    foreach ($sp in $stale) { try { Stop-Process -Id $sp.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }
    Start-Sleep -Milliseconds 800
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

  # Verify the staged package version after replacement, so a wrong staging dir can never be installed silently
  if ($targetVersion -and (Test-Path -LiteralPath (Join-Path $install 'resources\\app\\package.json'))) {
    $rawPkg = Get-Content -LiteralPath (Join-Path $install 'resources\\app\\package.json') -Raw -Encoding UTF8
    if ($rawPkg -notmatch ('"version"\\s*:\\s*"' + [regex]::Escape($targetVersion) + '"')) {
      throw ('post-update package.json version mismatch, expected ' + $targetVersion)
    }
  }

  Write-UpdLog ('update complete; backup=' + $backupDir)
  Write-UpdStatus 'success' 'files replaced; relaunching PlumeDrive'
  Start-PlumeApp
  Invoke-DelayedCleanup
  exit 0
} catch {
  $errText = $_.Exception.Message
  Write-UpdLog ('update failed: ' + $errText)
  Write-UpdStatus 'failed' $errText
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
  private _lastStatusRead = 0;
  private _cachedStatus: UpdateLastResult | null = null;
  private state = {
    checking: false,
    checkedAt: null as number | null,
    latestVersion: "",
    updateAvailable: false,
    assetName: "",
    assetSize: 0,
    hasPackageAsset: false,
    assetDigestTrusted: false,
    releaseUrl: RELEASES_PAGE,
    releaseNotes: "",
    publishedAt: "",
    sourceLabel: "",
    mirrorUsed: "",
    progress: null as number | null,
    downloadedBytes: 0,
    totalBytes: 0,
    speedBps: 0,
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

  private mirrorPref(): string {
    try {
      return String(this.opts.getMirrorPref?.() || "auto");
    } catch {
      return "auto";
    }
  }

  /** 读取后台更新辅助脚本写入的结果文件（dataDir/update-status.txt），带 2 秒缓存 */
  readLastUpdateResult(): UpdateLastResult | null {
    const now = Date.now();
    if (this._cachedStatus && now - this._lastStatusRead < 2000) return this._cachedStatus;
    this._lastStatusRead = now;
    this._cachedStatus = null;
    try {
      const f = path.join(this.dataDir, "update-status.txt");
      if (!fs.existsSync(f)) return null;
      const lines = fs.readFileSync(f, "utf8").split(/\r?\n/);
      const kv: Record<string, string> = {};
      for (const l of lines) {
        const i = l.indexOf("=");
        if (i > 0) kv[l.slice(0, i)] = l.slice(i + 1);
      }
      if (!kv.state) return null;
      let message = "";
      if (kv.messageB64) {
        try { message = Buffer.from(kv.messageB64, "base64").toString("utf8"); } catch { /* ignore */ }
      }
      const time = Number(kv.time || 0);
      // 超过 15 分钟仍处于 installing 说明辅助脚本异常退出
      if (kv.state === "installing" && Date.now() - time > 15 * 60 * 1000) {
        this._cachedStatus = { state: "failed", version: kv.version || "", message: "更新辅助脚本超时未完成，请检查网络/权限或查看 update.log", time };
      } else {
        this._cachedStatus = { state: kv.state, version: kv.version || "", message, time };
      }
      return this._cachedStatus;
    } catch {
      return null;
    }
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
      assetDigestTrusted: Boolean(this.state.assetDigestTrusted),
      releaseUrl: this.state.releaseUrl || RELEASES_PAGE,
      releaseNotes: this.state.releaseNotes || "",
      publishedAt: this.state.publishedAt || "",
      sourceLabel: this.state.sourceLabel || "",
      mirrorUsed: this.state.mirrorUsed || "",
      progress: this.state.progress,
      downloadedBytes: this.state.downloadedBytes || 0,
      totalBytes: this.state.totalBytes || 0,
      speedBps: Math.round(this.state.speedBps || 0),
      mirrorMode: this.mirrorPref(),
      lastResult: this.readLastUpdateResult(),
      error: this.state.error || "",
      stage: this.state.stage || "",
      mode: this.mode,
      canAutoUpdate: this.canAutoUpdate,
      autoUpdateReason: this.autoUpdateReason,
      applying: this._applying,
    };
  }

  private async resolveRelease(): Promise<GitHubRelease> {
    if (this.opts.fetchRelease) return this.opts.fetchRelease();
    return resolveLatestRelease({ mirrorPref: this.mirrorPref(), fetchImpl: this.opts.fetchImpl });
  }

  async check({ force = false }: { force?: boolean } = {}): Promise<UpdateInfo> {
    // 更新进行中时 check 只返回当前进度快照（供前端轮询），不再发起新的检查
    if (this._applying) return this.snapshot();
    const now = Date.now();
    // 上次检查失败（error 非空）时不走缓存，允许下一次点击/刷新立即重试
    if (!force && !this._checkPromise && !this.state.error && this.state.checkedAt && now - this.state.checkedAt < CHECK_CACHE_MS) {
      return this.snapshot();
    }
    if (this._checkPromise) return this._checkPromise;
    this.state.checking = true;
    this.state.error = "";
    this._checkPromise = (async () => {
      try {
        const rel = await this.resolveRelease();
        const latestVersion = String(rel?.tag_name || "").trim().replace(/^v/i, "");
        if (!latestVersion) throw new Error("GitHub 返回的版本号为空");
        const asset = pickAppAsset(rel.assets, latestVersion);
        this.state.latestVersion = latestVersion;
        this.state.updateAvailable = compareVersions(latestVersion, this.currentVersion) > 0;
        this.state.assetName = asset ? asset.name : "";
        this.state.assetSize = asset ? Number(asset.size || 0) : 0;
        this.state.hasPackageAsset = Boolean(asset);
        this.state.assetDigestTrusted = Boolean(asset && shaOfAsset(asset));
        this.state.releaseUrl = rel.html_url || (latestVersion ? `https://github.com/${REPO}/releases/tag/v${latestVersion}` : RELEASES_PAGE);
        this.state.releaseNotes = String(rel.body || "").slice(0, 4000);
        this.state.publishedAt = String(rel.published_at || "");
        this.state.sourceLabel = String((rel as ResolvedRelease).sourceLabel || "");
        this.state.checkedAt = Date.now();
        this.state.error = "";
        this.state.checking = false; // 必须在返回 snapshot 之前复位（否则前端拿到的 checking 永远为 true）
        return this.snapshot();
      } catch (err: any) {
        this.state.error = err?.message || String(err);
        this.state.checkedAt = Date.now();
        this.state.updateAvailable = false;
        this.state.hasPackageAsset = false;
        this.state.assetDigestTrusted = false;
        this.state.sourceLabel = "";
        this.state.checking = false;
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
    const mirrorPref = this.mirrorPref();

    const workRoot = fs.mkdtempSync(path.join(this.opts.tmpRoot || os.tmpdir(), "plumedrive-update-"));
    try {
      this.state.error = "";
      this.state.progress = 0;
      this.state.downloadedBytes = 0;
      this.state.totalBytes = 0;
      this.state.speedBps = 0;
      this.state.mirrorUsed = "";
      this.state.stage = "正在获取最新版本信息（自动切换官方/镜像源）…";
      const rel = await this.resolveRelease();
      const expectedVersion = String(rel?.tag_name || "").trim().replace(/^v/i, "");
      if (!expectedVersion) throw new Error("GitHub 返回的版本号为空");
      this.state.latestVersion = expectedVersion;
      this.state.releaseUrl = rel.html_url || `https://github.com/${REPO}/releases/tag/v${expectedVersion}`;
      this.state.releaseNotes = String(rel.body || "").slice(0, 4000);
      this.state.publishedAt = String(rel.published_at || "");
      this.state.sourceLabel = String((rel as ResolvedRelease).sourceLabel || "");
      this.state.updateAvailable = compareVersions(expectedVersion, this.currentVersion) > 0;
      this.state.checkedAt = Date.now();
      if (!this.state.updateAvailable) {
        throw new AdapterError("ALREADY_UP_TO_DATE", `当前已是最新版本（${this.currentVersion}）`);
      }

      const asset = pickAppAsset(rel.assets, expectedVersion);
      if (!asset) {
        throw new AdapterError("NO_PACKAGE_ASSET", "该 Release 尚未上传 Windows 便携更新包（PlumeDrive-<版本>-Windows-x64-Portable.zip），请稍后再试或前往 Releases 页面查看。");
      }
      const expectedSha = shaOfAsset(asset);
      if (!expectedSha) {
        throw new AdapterError("PACKAGE_DIGEST_MISSING", "未能获得可信的 SHA-256 摘要（官方源与镜像交叉核对均不足），已拒绝安装，请前往 Releases 手动下载。");
      }
      this.state.assetName = asset.name;
      this.state.assetSize = Number(asset.size || 0);
      this.state.hasPackageAsset = true;
      this.state.assetDigestTrusted = true;

      const safeZipName = path.basename(String(asset.name || "PlumeDrive-update.zip")).replace(/[^\w.+-]/g, "_") || "PlumeDrive-update.zip";
      const zipPath = path.join(workRoot, safeZipName);
      if (this.opts.downloadAsset) {
        // 测试注入：调用一次后仍做最终 SHA-256 核对（不一致 -> DIGEST_MISMATCH）
        this.state.stage = `正在下载 ${asset.name}…`;
        await this.opts.downloadAsset(asset, zipPath, (s) => { this.state.stage = s; });
        this.state.stage = "正在校验更新包完整性（SHA-256）…";
        const actualSha = await sha256File(zipPath);
        if (actualSha !== expectedSha) {
          throw new AdapterError("DIGEST_MISMATCH", `更新包 SHA-256 校验不一致（期望 ${expectedSha.slice(0, 12)}…，实际 ${actualSha.slice(0, 12)}…），已拒绝安装`);
        }
        this.state.mirrorUsed = this.state.mirrorUsed || "注入下载";
      } else {
        // 真实下载：测速选源 + 失败/坏包/持续低速自动换源 + 每源强校验 SHA-256
        const dl = await downloadVerifiedAsset(asset, zipPath, {
          sha256: expectedSha,
          mirrorPref,
          fetchImpl: this.opts.fetchImpl,
          probeImpl: this.opts.probeImpl,
          stallMs: STALL_TIMEOUT_MS,
          minSpeedBps: LOW_SPEED_BPS,
          speedGraceMs: LOW_SPEED_GRACE_MS,
          allowPowerShellFallback: process.platform === "win32" && !this.opts.fetchImpl,
          onProgress: (s) => { this.state.stage = s; },
          onDetail: (d) => {
            this.state.progress = d.percent;
            this.state.downloadedBytes = d.downloadedBytes;
            this.state.totalBytes = d.totalBytes;
            this.state.speedBps = d.speedBps;
            this.state.mirrorUsed = d.mirrorHost || "";
          },
        });
        this.state.mirrorUsed = dl.mirrorUsed;
      }
      this.state.progress = 100;

      this.state.stage = "正在解压并核对版本…";
      const extractDir = path.join(workRoot, "extracted");
      extractZip(zipPath, extractDir);
      const pkg = findPortableRoot(extractDir, expectedVersion);

      const logFile = path.join(this.dataDir, "update.log");
      const statusFile = path.join(this.dataDir, "update-status.txt");
      const scriptText = buildApplyScript({
        installDir: this.installRoot,
        stagingDir: path.resolve(pkg.dir),
        oldPid: this.pidToStop,
        dataDir: this.dataDir,
        logFile,
        workRoot,
        relaunchArgs: this.opts.relaunchArgs,
        statusFile,
        expectedVersion,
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
        mirrorUsed: this.state.mirrorUsed,
        message: "更新包已下载并校验通过，PlumeDrive 将在数秒内自动退出、替换程序文件并重新启动（账号、设置与下载文件保持不变）。",
      };
    } catch (err) {
      this.state.stage = "";
      this.state.progress = null;
      this.state.error = (err as Error)?.message || String(err);
      this._applying = false;
      try { fs.rmSync(workRoot, { recursive: true, force: true }); } catch { /* ignore */ }
      throw err;
    }
  }
}
