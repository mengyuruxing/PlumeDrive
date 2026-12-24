import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const needBuild =
  !fs.existsSync(path.join(root, "packages/core/dist/index.js")) ||
  !fs.existsSync(path.join(root, "packages/web/dist/index.html")) ||
  !fs.existsSync(path.join(root, "packages/desktop/dist/main.js"));

if (needBuild || process.argv.includes("--build")) {
  console.log("[PlumeDrive] 正在构建前端、后端与桌面壳…");
  execFileSync("pnpm", ["build"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
}

// 通过 electron 包的 cli.js 启动（跨平台稳定）
const cliJs = path.join(root, "packages/desktop/node_modules/electron/cli.js");
const resolvedCli = fs.existsSync(cliJs) ? cliJs : path.join(root, "node_modules/electron/cli.js");

if (!process.argv.includes("--wait")) {
  const child = spawn(process.execPath, [resolvedCli, path.join(root, "packages/desktop")], {
    cwd: path.join(root, "packages/desktop"),
    env: { ...process.env, NODE_USE_SYSTEM_CA: "1" },
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  console.log("[PlumeDrive] 云羽桌面版已在后台启动，窗口即将出现在桌面。关闭主窗口会最小化到系统托盘（右键托盘图标可退出）。");
} else {
  const r = spawn(process.execPath, [resolvedCli, path.join(root, "packages/desktop")], {
    cwd: path.join(root, "packages/desktop"),
    env: { ...process.env, NODE_USE_SYSTEM_CA: "1" },
    stdio: "inherit",
  });
  r.on("exit", (code) => process.exit(code || 0));
}
