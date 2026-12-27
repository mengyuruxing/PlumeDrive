import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const pnpmDir = path.join(root, "node_modules", ".pnpm");

const esbuildEntryDir = fs.readdirSync(pnpmDir).find((d) => d.startsWith("esbuild@"));
const winBinDir = fs.readdirSync(pnpmDir).find((d) => d.startsWith("@esbuild+win32-x64@"));
if (!esbuildEntryDir || !winBinDir) throw new Error("找不到 esbuild 包或 win32-x64 二进制包");

const esbuildMain = path.join(pnpmDir, esbuildEntryDir, "node_modules", "esbuild", "lib", "main.js");
const esbuildExe = path.join(pnpmDir, winBinDir, "node_modules", "@esbuild", "win32-x64", "esbuild.exe");
process.env.ESBUILD_BINARY_PATH = esbuildExe;

const { build } = await import(pathToFileURL(esbuildMain).href);
const outDir = path.join(root, "packages/core/dist-bundle");
fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(root, "packages/core/src/index.ts")],
  outfile: path.join(outDir, "index.js"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: false,
  logLevel: "warning",
  // 适配器里的动态 import("./xxx.js") 必须一起打进单文件：否则从 bundle 运行时这些文件不存在，
  // 对应网盘会被 tryLoad 静默跳过（表现为「暂不支持的网盘类型」）。
  // node:* 内置模块仍保持 external，不进包。
  packages: "bundle",
  banner: {
    js: "import { createRequire as __plumeCreateRequire } from 'node:module'; const require = __plumeCreateRequire(import.meta.url);",
  },
});

fs.writeFileSync(path.join(outDir, "package.json"), JSON.stringify({ type: "module" }, null, 2) + "\n");
const sizeMb = (fs.statSync(path.join(outDir, "index.js")).size / 1024 / 1024).toFixed(2);
console.log(`[PlumeDrive] 单文件后端内核已打包：packages/core/dist-bundle/index.js (${sizeMb} MB)`);
