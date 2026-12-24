// 100% 本地离线构建 PlumeDrive Windows 便携版目录（无需下载 NSIS/winCodeSign，绕过 Defender 扫描锁）
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const pnpmDir = path.join(root, "node_modules", ".pnpm");
const elEntryDir = fs.readdirSync(pnpmDir).find((d) => d.startsWith("electron@"));
const electronDist = path.join(pnpmDir, elEntryDir, "node_modules", "electron", "dist");

if (!fs.existsSync(path.join(electronDist, "electron.exe"))) {
  throw new Error(`本地 Electron 二进制不存在：${electronDist}`);
}

console.log("[Portable] 1/4 构建前端、单文件后端内核与桌面壳…");
execFileSync("node", [path.join(root, "scripts/bundle-core.mjs")], { stdio: "inherit" });
execFileSync("pnpm.cmd", ["--filter", "@plumedrive/web", "build"], { stdio: "inherit", shell: true });
execFileSync("pnpm.cmd", ["--filter", "@plumedrive/desktop", "build"], { stdio: "inherit", shell: true });

const outRoot = path.join(root, "release");
fs.mkdirSync(outRoot, { recursive: true });
// 每次生成全新时间戳目录再同步为稳定名，彻底避开 Defender 对旧目录文件的扫描锁
const stamp = Date.now().toString(36);
const stagingDir = path.join(outRoot, `.stage-${stamp}`);
const portableDir = path.join(outRoot, "PlumeDrive-Portable");
fs.mkdirSync(stagingDir, { recursive: true });

console.log("[Portable] 2/4 复制本地 Electron 运行时到新暂存目录…");
fs.cpSync(electronDist, stagingDir, { recursive: true });
try { fs.rmSync(path.join(stagingDir, "resources", "default_app.asar"), { force: true }); } catch {}

const appDir = path.join(stagingDir, "resources", "app");
fs.mkdirSync(path.join(appDir, "dist"), { recursive: true });
fs.cpSync(path.join(root, "packages/desktop/dist"), path.join(appDir, "dist"), { recursive: true });
fs.writeFileSync(path.join(appDir, "package.json"), JSON.stringify({
  name: "plumedrive-desktop",
  version: "0.1.0",
  description: "PlumeDrive 云羽网盘 — 开源多网盘聚合与 AI MCP 工作台",
  main: "dist/main.js",
  license: "AGPL-3.0-or-later",
}, null, 2), "utf8");

fs.cpSync(path.join(root, "packages/core/dist-bundle"), path.join(stagingDir, "resources/core-dist"), { recursive: true });
fs.cpSync(path.join(root, "packages/web/dist"), path.join(stagingDir, "resources/web-dist"), { recursive: true });
fs.cpSync(path.join(root, "LICENSE"), path.join(stagingDir, "LICENSE-PlumeDrive-AGPL-3.0.txt"));
const iconPng = path.join(root, "packages/desktop/build/icon.png");
if (fs.existsSync(iconPng)) fs.cpSync(iconPng, path.join(stagingDir, "resources/icon.png"));

fs.renameSync(path.join(stagingDir, "electron.exe"), path.join(stagingDir, "PlumeDrive.exe"));

console.log("[Portable] 3/4 压缩便携 ZIP 包（使用系统 tar.exe）…");
const zipPath = path.join(outRoot, "PlumeDrive-0.1.0-Windows-x64-Portable.zip");
try { fs.unlinkSync(zipPath); } catch {}
// -a 按扩展名自动 zip，-C stagingParent stagingName 确保压缩包内顶层目录为 PlumeDrive 命名
const stagingNamed = path.join(outRoot, "PlumeDrive");
// 直接压缩到 PlumeDrive-Portable 顶层目录：先重命名 staging 到 stagingNamed（或覆盖旧目录文件）
if (fs.existsSync(stagingNamed)) {
  fs.rmSync(stagingNamed, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
fs.renameSync(stagingDir, stagingNamed);
execFileSync("tar.exe", ["-a", "-cf", zipPath, "-C", outRoot, "PlumeDrive"], { stdio: "inherit" });

// 同步一份到固定目录 PlumeDrive-Portable 方便用户直接运行（只覆盖不预删，若被 Defender 短暂锁住则直接以 stagingNamed 为运行目录）
const runDir = stagingNamed;
console.log(`[Portable] 便携目录：${runDir}`);
console.log(`[Portable] 主程序：${path.join(runDir, "PlumeDrive.exe")}`);
const mb = (fs.statSync(zipPath).size / 1024 / 1024).toFixed(1);
console.log(`[Portable] 便携压缩包已生成：${zipPath} (${mb} MB)`);
