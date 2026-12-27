// 100% 本地离线构建 PlumeDrive Windows 便携版目录（无需下载 NSIS/winCodeSign）
// 用法：
//   node scripts/build-portable.mjs                         → 输出到 <repo>/release
//   node scripts/build-portable.mjs --out <dir>             → 输出到隔离目录（绝不触碰 release 下正在运行的程序）
//   PLUME_PORTABLE_OUT_DIR=<dir> node scripts/build-portable.mjs
import fs from "node:fs";
import path from "node:path";
import { execFileSync, execSync } from "node:child_process";
import { patchExeIcon } from "../tools/patch-exe-icon.mjs";

const root = path.resolve(import.meta.dirname, "..");
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const version = String(rootPkg.version || "").trim().replace(/^v/i, "");
if (!/^\d+\.\d+\.\d+(?:[-+][\w.]+)?$/.test(version)) {
  throw new Error(`根 package.json 版本号无效：${rootPkg.version}`);
}

function parseOutArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out" || a === "-o") return argv[i + 1] || "";
    if (a.startsWith("--out=")) return a.slice("--out=".length);
  }
  return "";
}

const customOut = (parseOutArg(process.argv.slice(2)) || process.env.PLUME_PORTABLE_OUT_DIR || "").trim();
const outRoot = customOut ? path.resolve(root, customOut) : path.join(root, "release");
const isDefaultRelease = path.resolve(outRoot).toLowerCase() === path.resolve(root, "release").toLowerCase();

const pnpmDir = path.join(root, "node_modules", ".pnpm");
const elEntryDir = fs.readdirSync(pnpmDir).find((d) => d.startsWith("electron@"));
const electronDist = path.join(pnpmDir, elEntryDir, "node_modules", "electron", "dist");

if (!fs.existsSync(path.join(electronDist, "electron.exe"))) {
  throw new Error(`本地 Electron 二进制不存在：${electronDist}`);
}

// 只关闭「本次输出目录」下正在运行的旧便携程序，避免 Windows 锁定 exe 导致覆盖失败；
// 使用 --out 隔离输出时绝不会杀掉 release\ 下用户正在运行的 PlumeDrive。
if (process.platform === "win32") {
  try {
    const psOutRoot = outRoot.replace(/'/g, "''");
    const ps = [
      "$ErrorActionPreference = 'SilentlyContinue'",
      `$root = [System.IO.Path]::GetFullPath('${psOutRoot}')`,
      "if (-not $root.EndsWith('\\')) { $root = $root + '\\' }",
      "$procs = @(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.Name -ne 'powershell.exe' -and $_.ExecutablePath -and $_.ExecutablePath.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase) })",
      "foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }",
      "if ($procs.Count -gt 0) { Start-Sleep -Milliseconds 700 }",
    ].join("\n");
    execFileSync("powershell.exe", ["-NoProfile", "-Command", ps], { stdio: "ignore" });
  } catch { /* ignore */ }
}

console.log(`[Portable] 目标版本 v${version}，输出目录：${outRoot}`);
console.log("[Portable] 1/4 构建前端、单文件后端内核与桌面壳…");
execFileSync("node", [path.join(root, "scripts/bundle-core.mjs")], { stdio: "inherit" });
execSync("pnpm --filter @plumedrive/web build", { stdio: "inherit", cwd: root });
execSync("pnpm --filter @plumedrive/desktop build", { stdio: "inherit", cwd: root });

fs.mkdirSync(outRoot, { recursive: true });
// 自动清理此前失败/中断遗留的 .stage-* 暂存目录（只清理当前输出目录下的暂存目录）
for (const name of fs.readdirSync(outRoot)) {
  if (!name.startsWith(".stage-")) continue;
  try { fs.rmSync(path.join(outRoot, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore */ }
}
if (isDefaultRelease) {
  // 清理历史遗留的旧命名便携目录，避免误点旧图标版本（仅默认 release 目录执行）
  try { fs.rmSync(path.join(outRoot, "PlumeDrive-Portable"), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* ignore */ }
}
const stagingDir = path.join(outRoot, `.stage-${Date.now().toString(36)}`);
fs.mkdirSync(stagingDir, { recursive: true });

console.log("[Portable] 2/4 复制本地 Electron 运行时与图标资源…");
fs.cpSync(electronDist, stagingDir, { recursive: true });
try { fs.rmSync(path.join(stagingDir, "resources", "default_app.asar"), { force: true }); } catch { /* ignore */ }

const appDir = path.join(stagingDir, "resources", "app");
fs.mkdirSync(path.join(appDir, "dist"), { recursive: true });
fs.cpSync(path.join(root, "packages/desktop/dist"), path.join(appDir, "dist"), { recursive: true });
fs.writeFileSync(path.join(appDir, "package.json"), JSON.stringify({
  name: "plumedrive-desktop",
  productName: "PlumeDrive 云羽",
  version,
  description: "PlumeDrive 云羽网盘 — 开源多网盘聚合与 AI MCP 工作台",
  main: "dist/main.js",
  license: "AGPL-3.0-or-later",
}, null, 2), "utf8");

fs.cpSync(path.join(root, "packages/core/dist-bundle"), path.join(stagingDir, "resources/core-dist"), { recursive: true });
fs.cpSync(path.join(root, "packages/web/dist"), path.join(stagingDir, "resources/web-dist"), { recursive: true });
fs.cpSync(path.join(root, "LICENSE"), path.join(stagingDir, "LICENSE-PlumeDrive-AGPL-3.0.txt"));
const iconPng = path.join(root, "packages/desktop/build/icon.png");
if (fs.existsSync(iconPng)) fs.cpSync(iconPng, path.join(stagingDir, "resources", "icon.png"));
const iconIco = path.join(root, "packages/desktop/build/icon.ico");
if (fs.existsSync(iconIco)) fs.cpSync(iconIco, path.join(stagingDir, "resources", "icon.ico"));

fs.renameSync(path.join(stagingDir, "electron.exe"), path.join(stagingDir, "PlumeDrive.exe"));

const stagingNamed = path.join(outRoot, "PlumeDrive");
if (fs.existsSync(stagingNamed)) {
  let removed = false;
  for (let i = 0; i < 12; i++) {
    try {
      fs.rmSync(stagingNamed, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      removed = !fs.existsSync(stagingNamed);
      if (removed) break;
    } catch { /* retry */ }
    execFileSync("powershell.exe", ["-NoProfile", "-Command", "Start-Sleep -Milliseconds 500"], { stdio: "ignore" });
  }
  if (!removed) throw new Error(`无法清理旧输出目录（可能有进程正在运行）：${stagingNamed}`);
}
// Windows Defender / 搜索索引在批量复制大目录后可能短暂占用句柄导致 renameSync 偶发 EPERM/EACCES/EBUSY。
// 重试期间保留本次 stagingDir 内容（删掉就没有可改名的暂存目录了）并做线性递增退避；
// 若全部重试仍失败，清理输出目录下的 .stage-* 暂存目录后再抛错，避免遗留孤儿 .stage 目录。
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
const renameMaxAttempts = 10; // 共尝试 10 次（最多 9 次重试），退避合计最长约 19.5 秒
let renamed = false;
let lastRenameErr = null;
for (let attempt = 1; attempt <= renameMaxAttempts; attempt++) {
  try {
    fs.renameSync(stagingDir, stagingNamed);
    renamed = true;
    break;
  } catch (err) {
    lastRenameErr = err;
    const code = String(err?.code || "");
    const transient = code === "EPERM" || code === "EACCES" || code === "EBUSY";
    if (!transient || attempt === renameMaxAttempts) break;
    const delayMs = Math.min(3000, 500 * attempt);
    console.warn(`[Portable] 暂存目录重命名遇到 ${code}（第 ${attempt}/${renameMaxAttempts - 1} 次重试），${delayMs}ms 后重试…`);
    sleepSync(delayMs);
  }
}
if (!renamed) {
  for (const name of fs.readdirSync(outRoot)) {
    if (!name.startsWith(".stage-")) continue;
    try { fs.rmSync(path.join(outRoot, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore */ }
  }
  throw new Error(`暂存目录重命名失败（已重试 ${renameMaxAttempts} 次并清理 .stage 目录）：${lastRenameErr?.message || lastRenameErr}`);
}

// 将「羽锋」图标与版本信息写进 PlumeDrive.exe PE 资源（纯 JS 离线完成，不依赖 rcedit / winCodeSign）
console.log("[Portable] 2.5/4 嵌入 exe 图标与版本信息…");
const iconInfo = patchExeIcon(path.join(stagingNamed, "PlumeDrive.exe"), iconIco, version);
console.log("[Portable] exe 图标资源已更新：", JSON.stringify(iconInfo));

console.log("[Portable] 3/4 压缩便携 ZIP 包…");
const zipPath = path.join(outRoot, `PlumeDrive-${version}-Windows-x64-Portable.zip`);
try { fs.unlinkSync(zipPath); } catch { /* ignore */ }
// Windows 优先使用系统自带 bsdtar（支持 -a 生成真正的 ZIP 且正确处理盘符路径）；
// 避免 PATH 中 Git usr/bin/tar.exe（GNU tar）抢先：GNU tar 会把 D: 当远程主机报错，且 -a 对 .zip 只产出未压缩 tar。
const systemTar = process.platform === "win32"
  ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
  : "tar.exe";
const tarBin = systemTar !== "tar.exe" && fs.existsSync(systemTar) ? systemTar : "tar.exe";
execFileSync(tarBin, ["-a", "-cf", path.basename(zipPath), "PlumeDrive"], { stdio: "inherit", cwd: outRoot });

const fd = fs.openSync(zipPath, "r");
const magic = Buffer.alloc(4);
try { fs.readSync(fd, magic, 0, 4, 0); } finally { fs.closeSync(fd); }
if (magic[0] !== 0x50 || magic[1] !== 0x4b || magic[2] !== 0x03 || magic[3] !== 0x04) {
  throw new Error(`便携包不是有效的 ZIP 文件（缺少 PK\\x03\\x04 文件头）：${zipPath}`);
}

const mb = (fs.statSync(zipPath).size / 1024 / 1024).toFixed(1);
console.log(`[Portable] 完成：${path.join(stagingNamed, "PlumeDrive.exe")}`);
console.log(`[Portable] 压缩包：${zipPath} (${mb} MB)`);
