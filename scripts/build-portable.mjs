// 100% 本地离线构建 PlumeDrive Windows 便携版目录（无需下载 NSIS/winCodeSign）
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { patchExeIcon } from "../tools/patch-exe-icon.mjs";

const root = path.resolve(import.meta.dirname, "..");
const pnpmDir = path.join(root, "node_modules", ".pnpm");
const elEntryDir = fs.readdirSync(pnpmDir).find((d) => d.startsWith("electron@"));
const electronDist = path.join(pnpmDir, elEntryDir, "node_modules", "electron", "dist");

if (!fs.existsSync(path.join(electronDist, "electron.exe"))) {
  throw new Error(`本地 Electron 二进制不存在：${electronDist}`);
}

// 自动关闭 release 下正在运行的旧便携程序，避免 Windows 锁定 exe 导致覆盖失败
if (process.platform === "win32") {
  try {
    execFileSync("powershell.exe", [
      "-NoProfile", "-Command",
      `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '${root.replace(/\//g, "\\")}\\release\\*' -and $_.Name -ne 'powershell.exe' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
    ], { stdio: "ignore" });
  } catch {}
  execFileSync("powershell.exe", ["-NoProfile", "-Command", "Start-Sleep -Milliseconds 600"], { stdio: "ignore" });
}

console.log("[Portable] 1/4 构建前端、单文件后端内核与桌面壳…");
execFileSync("node", [path.join(root, "scripts/bundle-core.mjs")], { stdio: "inherit" });
execFileSync("pnpm.cmd", ["--filter", "@plumedrive/web", "build"], { stdio: "inherit", shell: true });
execFileSync("pnpm.cmd", ["--filter", "@plumedrive/desktop", "build"], { stdio: "inherit", shell: true });

const outRoot = path.join(root, "release");
fs.mkdirSync(outRoot, { recursive: true });
// 清理历史遗留的旧命名便携目录，避免误点旧图标版本
try { fs.rmSync(path.join(outRoot, "PlumeDrive-Portable"), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch {}
const stagingDir = path.join(outRoot, `.stage-${Date.now().toString(36)}`);
fs.mkdirSync(stagingDir, { recursive: true });

console.log("[Portable] 2/4 复制本地 Electron 运行时与图标资源…");
fs.cpSync(electronDist, stagingDir, { recursive: true });
try { fs.rmSync(path.join(stagingDir, "resources", "default_app.asar"), { force: true }); } catch {}

const appDir = path.join(stagingDir, "resources", "app");
fs.mkdirSync(path.join(appDir, "dist"), { recursive: true });
fs.cpSync(path.join(root, "packages/desktop/dist"), path.join(appDir, "dist"), { recursive: true });
fs.writeFileSync(path.join(appDir, "package.json"), JSON.stringify({
  name: "plumedrive-desktop",
  productName: "PlumeDrive 云羽",
  version: "0.1.0",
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
  fs.rmSync(stagingNamed, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
fs.renameSync(stagingDir, stagingNamed);

// 将「羽锋」图标与版本信息写进 PlumeDrive.exe PE 资源（纯 JS 离线完成，不依赖 rcedit / winCodeSign）
console.log("[Portable] 2.5/4 嵌入 exe 图标与版本信息…");
const iconInfo = patchExeIcon(path.join(stagingNamed, "PlumeDrive.exe"), iconIco);
console.log("[Portable] exe 图标资源已更新：", JSON.stringify(iconInfo));

console.log("[Portable] 3/4 压缩便携 ZIP 包…");
const zipPath = path.join(outRoot, "PlumeDrive-0.1.0-Windows-x64-Portable.zip");
try { fs.unlinkSync(zipPath); } catch {}
execFileSync("tar.exe", ["-a", "-cf", zipPath, "-C", outRoot, "PlumeDrive"], { stdio: "inherit" });

const mb = (fs.statSync(zipPath).size / 1024 / 1024).toFixed(1);
console.log(`[Portable] 完成：${path.join(stagingNamed, "PlumeDrive.exe")}`);
console.log(`[Portable] 压缩包：${zipPath} (${mb} MB)`);
