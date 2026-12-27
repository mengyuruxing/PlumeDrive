/**
 * PlumeDrive 云羽网盘 — Electron 主进程入口
 *
 * 后端核心启动约定（与 packages/core/src/index.ts 对齐）：
 *   startPlumeServer(options: { port?: number; host?: string; dataDir?: string; webDistDir?: string; isElectron?: boolean; safeStorage?: ... })
 *     => Promise<{ port: number; url: string; close(): Promise<void> }>
 * 查找优先级：
 *   1. 环境变量 PLUME_CORE_ENTRY 指定的 ESM 入口；
 *   2. 打包后：process.resourcesPath/core-dist/index.js（electron-builder.yml 的 extraResources 负责拷贝 packages/core/dist）；
 *   3. 开发态：packages/core/dist/index.js（即 __dirname/../../core/dist/index.js）。
 * 找到后在主进程内直接动态 import 并调用 startPlumeServer({ host:"127.0.0.1", port:0, dataDir, webDistDir, isElectron:true, safeStorage })，
 * 由系统分配空闲端口；core 运行在主进程内，凭证加密可直接使用 Electron safeStorage。
 * 找不到任何已构建入口时回退为独立子进程：
 *   - 开发态：spawn `node --import tsx packages/core/src/cli.ts`（需先 pnpm install，根目录 node_modules 已含 tsx），PORT 由本进程挑选空闲端口；
 *   - 打包态：用当前可执行文件以 ELECTRON_RUN_AS_NODE=1 方式运行 core-dist/index.js 并调用 startPlumeServer；
 * 子进程模式通过轮询 `${url}/health` 判断就绪，退出时 kill 子进程。
 * License: AGPL-3.0-or-later
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, safeStorage, screen, shell } from "electron";
import type { MenuItemConstructorOptions } from "electron";
import { captureCookiesOnly, isHttpUrl, runBrowserLogin, setActiveLoginLocale } from "./loginWindow";
import { getDesktopLocale, normalizeDesktopLocale, setDesktopLocale, dt, type DesktopLocale } from "./desktopI18n";

const APP_TITLE = "PlumeDrive 云羽";
// 可选：便携版支持 --plume-user-data-dir=<目录> 指定独立数据目录（须在单实例锁与 ready 之前设置）
try {
  const userDataArg = process.argv.find((a) => typeof a === "string" && a.startsWith("--plume-user-data-dir="));
  if (userDataArg) {
    const dir = userDataArg.slice("--plume-user-data-dir=".length).trim();
    if (dir) {
      const resolved = path.resolve(dir);
      fs.mkdirSync(resolved, { recursive: true });
      app.setPath("userData", resolved);
    }
  }
} catch (e: any) {
  console.warn(`[PlumeDrive] 解析 --plume-user-data-dir 失败：${e?.message || e}`);
}

// ── 界面语言持久化（托盘、系统对话框与登录窗口共用） ──────────────
function localeStoreFile(): string {
  return path.join(app.getPath("userData"), "ui-locale.json");
}
function readPersistedLocale(): DesktopLocale | undefined {
  try {
    const p = localeStoreFile();
    if (!fs.existsSync(p)) return undefined;
    const j = JSON.parse(fs.readFileSync(p, "utf8")) as { language?: unknown };
    return normalizeDesktopLocale(j?.language);
  } catch {
    return undefined;
  }
}
function persistLocale(locale: DesktopLocale): void {
  try {
    fs.mkdirSync(path.dirname(localeStoreFile()), { recursive: true });
    fs.writeFileSync(localeStoreFile(), JSON.stringify({ language: locale }, null, 2), "utf8");
  } catch (e: any) {
    console.warn(`[PlumeDrive] 保存界面语言失败：${e?.message || e}`);
  }
}
setDesktopLocale(readPersistedLocale() || "zh-CN");
function applyDesktopLanguage(value: unknown): void {
  const next = setDesktopLocale(value);
  persistLocale(next);
  refreshTrayMenu();
  setActiveLoginLocale(next);
}
// 设置 Windows 应用用户模型 ID：让任务栏/Alt+Tab 正确归属并使用我们的图标，而非 Electron 默认图标
try { app.setAppUserModelId("org.plumedrive.app"); } catch {}
/** 32×32 圆角羽毛渐变占位托盘图标（PNG，内联生成，避免依赖外部资源文件） */
const TRAY_ICON_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAACTUlEQVR4nO1XW1ITQRSdLxbAKtgLCwBBBQIICkRQEAwqD1lBFsA2eAsEBRHJgAjBFSRDZ/LuJH9HbttNDXmMk2Raqyy7aipVk2TO494+fccw/q8GF+PoYBydjCPAOILyCsh7HbpA2xlH1+1nmHFEGEeccaDiisvvwvK37X6Bk7JVBfpoq4jH20X073AM7HIM7hUwtF/Ak0geowc5Jxn6T2crwG3SXpMe2rtRwsOtkgDv2yli4ANHYLeAob0ChiN5jBzk8fRjDs8+ZTF+mFVETPmMtmbAQ6TkwXoZPQS+WRLqCbxfgP9SP7yfxwipF+A5jB1mMXGUQfBzBpPHaeVGqCESknW8W4CX0SvB3awn9WOk/igrwJ8fZzD1JY0XJylFIugVnGpudq+VQeobtZ7UE/ikAE/j5dcUZk5tVQ73npDdTs2DVq2fkuDTpym8itqqJ1Zdd4fcPr5ZP03qozZmTRuvz5KqFF1uBMJKvV/Wz0ZtzJ0lETpPKhfC9cAp4SJ+Wz9nJoX6+XOGNxcMMqyqE1M2X1yH9SEC/8bw9uJGlaG6GWWea7F+XoK/+36jyhCoRYD2vjbrCXzh8o5AdSYoArqsJ/DFK8uVgCiBLusXLy0sxSzXEogm1GX90pWF5VjCtQnFNtRl/XLMwvvrRP1taDiCSIf1Erx+EBmOKNZh/cp1wlMU3x1GGqz//WHkaEbTT+tXfiS8HccOEmIg8dl6bwOJUTGS+WB94yOZUWMobTJwmhtKK4jcG8s9Zn3rY3kFib/3YlKDzJ9/Nfun109rG/e6uicjqgAAAABJRU5ErkJggg==";

type DesktopUpdateMode = "portable" | "installed" | "source" | "dev" | "unsupported";

interface CoreStartOptions {
  host: string;
  port: number;
  dataDir: string;
  webDistDir?: string;
  isElectron: boolean;
  safeStorage?: { encryptString(s: string): string; decryptString(s: string): string } | null;
  appVersion?: string;
  update?: {
    mode?: DesktopUpdateMode;
    installRoot?: string;
    resourcesDir?: string;
    exePath?: string;
    pidToStop?: number;
    relaunchArgs?: string[];
  };
  onRequestRestart?: () => void | Promise<void>;
}

interface CoreHandle {
  port: number;
  url: string;
  mode: "in-process" | "child-process";
  close(): Promise<void>;
}

type StartPlumeServerFn = (options: CoreStartOptions) => Promise<{ port: number; url: string; close(): Promise<void> }>;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let coreHandle: CoreHandle | null = null;
let isQuitting = false;
let updateQuitInProgress = false;
let coreClosing: Promise<void> | null = null;
const sessionToken = crypto.randomUUID();

/** 判断当前桌面端运行形态：只有 Windows 便携版布局才允许一键自更新 */
function detectDesktopUpdateMode(exePath: string, resourcesDir: string): DesktopUpdateMode {
  if (process.platform !== "win32") return "unsupported";
  const portable = app.isPackaged
    && path.basename(exePath).toLowerCase() === "plumedrive.exe"
    && fs.existsSync(path.join(resourcesDir, "app", "package.json"))
    && fs.existsSync(path.join(resourcesDir, "core-dist", "index.js"))
    && fs.existsSync(path.join(resourcesDir, "web-dist", "index.html"));
  if (portable) return "portable";
  if (app.isPackaged) return "installed";
  return "dev";
}

// ───────────────────────────── 路径工具 ─────────────────────────────

/** packages/desktop/dist → packages/desktop → packages → 仓库根 */
function desktopDir(): string {
  return path.resolve(__dirname, "..");
}
function repoRoot(): string {
  return path.resolve(__dirname, "../../..");
}
function resolveCoreDistEntry(): string | null {
  const envEntry = process.env.PLUME_CORE_ENTRY?.trim();
  if (envEntry && fs.existsSync(envEntry)) return path.resolve(envEntry);
  // 便携目录或安装包内嵌资源优先
  const resBundled = path.join(process.resourcesPath, "core-dist", "index.js");
  if (fs.existsSync(resBundled)) return resBundled;
  if (app.isPackaged) {
    const packaged = path.join(process.resourcesPath, "app.asar.unpacked", "core-dist", "index.js");
    if (fs.existsSync(packaged)) return packaged;
  }
  const devEntry = path.resolve(__dirname, "../../core/dist/index.js");
  if (fs.existsSync(devEntry)) return devEntry;
  return null;
}
function resolveWebDistDir(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath, "web-dist"),
    path.resolve(__dirname, "../../web/dist"),
    path.resolve(repoRoot(), "packages/web/dist"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "index.html"))) return dir;
  }
  return undefined;
}
function resolveCoreCliTs(): string | null {
  const tsFile = path.resolve(__dirname, "../../core/src/cli.ts");
  return fs.existsSync(tsFile) ? tsFile : null;
}

// ───────────────────────────── 后端核心启动 ─────────────────────────────

/** 规避 TS 把动态 import 编译成 require（core 产物是 ESM） */
const nativeImport = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<any>;

async function importStartFn(entry: string): Promise<StartPlumeServerFn | null> {
  try {
    const mod = await nativeImport(pathToFileURL(entry).href);
    const fn = mod?.startPlumeServer || mod?.main || mod?.default?.startPlumeServer || (typeof mod?.default === "function" ? mod.default : null);
    return typeof fn === "function" ? (fn as StartPlumeServerFn) : null;
  } catch (e: any) {
    console.warn(`[PlumeDrive] 无法直接加载 core 模块 ${entry}：${e?.message || e}`);
    return null;
  }
}

function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => (port > 0 ? resolve(port) : reject(new Error("无法分配空闲端口"))));
    });
  });
}

async function waitForHealth(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr = "";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
      lastErr = `HTTP ${res.status}`;
    } catch (e: any) {
      lastErr = e?.message || String(e);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`后端健康检查超时（${lastErr || "无响应"}）`);
}

/** 回退方案：启动独立 core 子进程并轮询 /health 直到就绪 */
async function startCoreAsChildProcess(): Promise<CoreHandle> {
  const port = await pickFreePort();
  const host = "127.0.0.1";
  const url = `http://${host}:${port}`;
  const dataDir = path.resolve(app.getPath("userData"));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(port),
    HOST: host,
    PLUME_DATA_DIR: dataDir,
    PLUME_WEB_DIST_DIR: resolveWebDistDir() || "",
    PLUME_APP_VERSION: app.getVersion(),
  };

  let command: string;
  let args: string[];
  let cwd: string;

  const entry = resolveCoreDistEntry();
  const cliTs = entry ? null : resolveCoreCliTs();

  if (!app.isPackaged && cliTs) {
    // 开发态回退：node --import tsx packages/core/src/cli.ts（tsx 位于仓库根 node_modules）
    command = process.env.PLUME_NODE_BIN?.trim() || "node";
    args = ["--import", "tsx", cliTs];
    cwd = repoRoot();
  } else if (entry) {
    // 打包态（或无 tsx 源码时）：用 Electron 自带的 Node 运行编译后的 core ESM 入口并启动服务
    const evalCode =
      `import(${JSON.stringify(pathToFileURL(entry).href)}).then(m => { const fn = m.startPlumeServer || m.main; if (typeof fn !== "function") throw new Error("core 入口未导出 startPlumeServer"); return fn({ host: process.env.HOST, port: Number(process.env.PORT), dataDir: process.env.PLUME_DATA_DIR, webDistDir: process.env.PLUME_WEB_DIST_DIR || undefined, isElectron: true, appVersion: process.env.PLUME_APP_VERSION || undefined }); }).then(() => console.log("[PlumeDrive] core child ready")).catch(e => { console.error(e); process.exit(1); });`;
    command = process.execPath;
    args = ["--input-type=module", "-e", evalCode];
    cwd = path.dirname(entry);
    env.ELECTRON_RUN_AS_NODE = "1";
  } else {
    throw new Error(
      "未找到后端核心入口：请先在项目根目录运行 `pnpm --filter @plumedrive/core build`（生成 packages/core/dist/index.js），或安装依赖后使用 tsx 运行源码模式。",
    );
  }

  let stderrTail = "";
  const child: ChildProcess = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  child.stdout?.on("data", (chunk: Buffer) => {
    const line = chunk.toString().trim();
    if (line) console.log(`[core] ${line}`);
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    const line = chunk.toString();
    stderrTail = (stderrTail + line).slice(-2000);
    if (line.trim()) console.warn(`[core] ${line.trim()}`);
  });
  let exited: { code: number | null; signal: NodeJS.Signals | null } | null = null;
  child.once("exit", (code, signal) => {
    exited = { code, signal };
    if (!isQuitting) console.warn(`[PlumeDrive] core 子进程退出（code=${code}, signal=${signal}）`);
  });

  try {
    const deadline = Date.now() + 40000;
    while (Date.now() < deadline) {
      if (exited) {
        const ex = exited as { code: number | null };
        throw new Error(`core 子进程提前退出（code=${ex.code}）${stderrTail ? `：${stderrTail.slice(-400)}` : ""}`);
      }
      try {
        const res = await fetch(`${url}/health`);
        if (res.ok) break;
      } catch {
        /* 尚未监听 */
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    await waitForHealth(url, 5000);
  } catch (e) {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
    throw e;
  }

  return {
    port,
    url,
    mode: "child-process",
    async close() {
      if (exited) return;
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        child.once("exit", done);
        try {
          child.kill();
        } catch {
          done();
        }
        setTimeout(() => {
          try {
            if (!exited) child.kill("SIGKILL");
          } catch {
            /* ignore */
          }
          resolve();
        }, 4000);
      });
    },
  };
}

async function startCore(): Promise<CoreHandle> {
  const dataDir = path.resolve(app.getPath("userData"));
  fs.mkdirSync(dataDir, { recursive: true });
  const webDistDir = resolveWebDistDir();
  const entry = resolveCoreDistEntry();

  if (entry) {
    const startFn = await importStartFn(entry);
    if (startFn) {
      let safe: { encryptString(s: string): string; decryptString(s: string): string } | null = null;
      try {
        if (safeStorage.isEncryptionAvailable()) {
          safe = {
            encryptString: (plain: string) => safeStorage.encryptString(plain).toString("base64"),
            decryptString: (b64: string) => safeStorage.decryptString(Buffer.from(b64, "base64")),
          };
        }
      } catch {
        safe = null;
      }
      const exePath = app.getPath("exe");
      const resourcesDir = process.resourcesPath;
      const updateMode = detectDesktopUpdateMode(exePath, resourcesDir);
      const relaunchArgs = app.isPackaged
        ? process.argv.slice(1).filter((a): a is string => typeof a === "string" && a.length > 0)
        : [];
      const opts: CoreStartOptions = {
        host: "127.0.0.1",
        port: 0, // 0 = 由系统分配空闲端口
        dataDir,
        ...(webDistDir ? { webDistDir } : {}),
        isElectron: true,
        ...(safe ? { safeStorage: safe } : {}),
        appVersion: app.getVersion(),
        update: {
          mode: updateMode,
          installRoot: path.dirname(exePath),
          resourcesDir,
          exePath,
          pidToStop: process.pid,
          relaunchArgs,
        },
        onRequestRestart: () => quitForUpdate(),
      };
      const handle = await startFn(opts);
      if (handle && typeof handle.url === "string" && typeof handle.close === "function") {
        console.log(`[PlumeDrive] 后端核心已在内嵌模式启动：${handle.url}（dataDir=${dataDir}）`);
        return { port: handle.port, url: handle.url.replace(/\/+$/, ""), mode: "in-process", close: () => handle.close() };
      }
      console.warn("[PlumeDrive] core 模块导出不符合约定，改走子进程模式");
    }
  }

  console.log("[PlumeDrive] 使用子进程模式启动后端核心…");
  return startCoreAsChildProcess();
}

async function closeCore(): Promise<void> {
  if (!coreHandle) return;
  if (coreClosing) return coreClosing;
  const handle = coreHandle;
  coreHandle = null;
  coreClosing = handle
    .close()
    .catch((e: any) => console.warn(`[PlumeDrive] 关闭后端核心时出错：${e?.message || e}`))
    .finally(() => {
      coreClosing = null;
    });
  return coreClosing;
}

// ───────────────────────────── 主窗口与托盘 ─────────────────────────────

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

interface MainWindowEnv {
  apiBase: string;
  devUrl?: string;
}

function createMainWindow(env: MainWindowEnv): BrowserWindow {
  const isMac = process.platform === "darwin";
  const isWin = process.platform === "win32";
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const winWidth = Math.max(900, Math.min(1440, Math.floor(workArea.width * 0.92)));
  const winHeight = Math.max(640, Math.min(900, Math.floor(workArea.height * 0.92)));
  const options: Electron.BrowserWindowConstructorOptions = {
    width: winWidth,
    height: winHeight,
    minWidth: Math.min(1080, winWidth),
    minHeight: Math.min(700, winHeight),
    center: true,
    show: false,
    ...(resolveAppIconPath() ? { icon: resolveAppIconPath() } : {}),
    title: APP_TITLE,
    backgroundColor: "#0b0c12",
    autoHideMenuBar: true,
    // 保留系统原生窗口外框、阴影与贴边能力；Windows 用原生绘制的窗口控制按钮（自绘深色图标色，非系统蓝）
    transparent: false,
    roundedCorners: true,
    ...(isWin
      ? {
          titleBarStyle: "hidden" as const,
          titleBarOverlay: { color: "rgba(0, 0, 0, 0)", symbolColor: "#d7dae6", height: 44 },
        }
      : {}),
    ...(isMac ? { titleBarStyle: "hiddenInset" as const } : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
      spellcheck: false,
      additionalArguments: [`--plume-api-base=${env.apiBase}`, `--plume-session-token=${sessionToken}`, `--plume-locale=${getDesktopLocale()}`],
    },
  };

  const win = new BrowserWindow(options);
  mainWindow = win;
  win.setMenuBarVisibility(false);

  // 防止页面通过 window.open 打开任意 Electron 窗口
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isHttpUrl(url)) {
      // 外链交给系统默认浏览器；站内同源新窗口也统一在当前页加载更稳
      void shell.openExternal(url).catch(() => undefined);
    }
    return { action: "deny" };
  });

  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });

  // 关闭主窗口默认最小化到系统托盘，只有托盘「退出」/ before-quit 才真正退出
  win.on("close", (event) => {
    if (isQuitting) return;
    event.preventDefault();
    win.hide();
  });
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  const primaryUrl = env.devUrl || `${env.apiBase}/?desktop=1`;
  win.loadURL(primaryUrl).catch((e: any) => {
    if (e?.code === -3 || String(e?.message || "").includes("ERR_ABORTED")) return;
    if (env.devUrl) {
      console.warn(`[PlumeDrive] 无法加载 PLUME_DEV_URL（${env.devUrl}），回退到内嵌后端页面：${e?.message || e}`);
      win.loadURL(`${env.apiBase}/?desktop=1`).catch(() => undefined);
    }
  });

  // 验收/自动截图钩子（仅设置 PLUME_CAPTURE_PATH 时触发一次）
  const capturePath = process.env.PLUME_CAPTURE_PATH?.trim();
  if (capturePath) {
    win.webContents.once("did-finish-load", () => {
      const waitMs = Number(process.env.PLUME_CAPTURE_DELAY_MS || 2600);
      const navText = process.env.PLUME_CAPTURE_NAV?.trim();
      const clickText = process.env.PLUME_CAPTURE_CLICK?.trim();
      setTimeout(() => {
        void (async () => {
          if (navText) {
            await win.webContents.executeJavaScript(`(() => {
              const b = [...document.querySelectorAll('button.nav-item')].find(x => x.textContent.includes(${JSON.stringify(navText)}));
              if (b) b.click();
            })()`);
            await new Promise((r) => setTimeout(r, 1200));
          }
          if (clickText) {
            await win.webContents.executeJavaScript(`(() => {
              const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes(${JSON.stringify(clickText)}));
              if (b) b.click();
            })()`);
            await new Promise((r) => setTimeout(r, 1200));
          }
          const img = await win.webContents.capturePage();
          try {
            fs.mkdirSync(path.dirname(capturePath), { recursive: true });
            fs.writeFileSync(capturePath, img.toPNG());
            console.log(`[PlumeDrive] 桌面窗口截图已保存：${capturePath}`);
          } catch (e: any) {
            console.error(`[PlumeDrive] 截图保存失败：${e?.message || e}`);
          }
          if (process.env.PLUME_CAPTURE_EXIT === "1") {
            isQuitting = true;
            win.close();
            app.quit();
          }
        })().catch((e: any) => console.error(`[PlumeDrive] 截图流程异常：${e?.message || e}`));
      }, waitMs);
    });
  }

  return win;
}

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath, "icon.png"),
    path.resolve(__dirname, "../build/icon.png"),
    path.resolve(repoRoot(), "packages/desktop/build/icon.png"),
  ];
  for (const p of candidates) {
    try { if (p && fs.existsSync(p)) return p; } catch {}
  }
  return undefined;
}

function buildTrayIcon(): Electron.NativeImage {
  try {
    const p = resolveAppIconPath();
    if (p) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) return img.resize({ width: 18, height: 18 });
    }
    const img = nativeImage.createFromDataURL(`data:image/png;base64,${TRAY_ICON_PNG_BASE64}`);
    if (!img.isEmpty()) return img.resize({ width: 16, height: 16 });
  } catch {
    /* ignore */
  }
  const empty = nativeImage.createEmpty();
  return empty.resize({ width: 16, height: 16 });
}

function buildTrayMenuTemplate(): MenuItemConstructorOptions[] {
  return [
    { label: dt("tray.show"), click: () => showMainWindow() },
    { label: dt("tray.parse"), click: () => { showMainWindow(); mainWindow?.webContents.send("plume:navigate", "parse"); } },
    { type: "separator" },
    { label: dt("tray.quit"), click: () => void quitApplication() },
  ];
}

function refreshTrayMenu(): void {
  if (!tray) return;
  try {
    tray.setContextMenu(Menu.buildFromTemplate(buildTrayMenuTemplate()));
    tray.setToolTip(APP_TITLE);
  } catch {
    /* ignore */
  }
}

function createTray(): void {
  if (tray) return;
  try {
    tray = new Tray(buildTrayIcon());
    tray.setToolTip(APP_TITLE);
    tray.setContextMenu(Menu.buildFromTemplate(buildTrayMenuTemplate()));
    tray.on("click", () => showMainWindow());
    tray.on("double-click", () => showMainWindow());
  } catch (e: any) {
    console.warn(`[PlumeDrive] 创建系统托盘失败（不影响主功能）：${e?.message || e}`);
    tray = null;
  }
}

async function quitApplication(): Promise<void> {
  if (isQuitting) return;
  isQuitting = true;
  try {
    await closeCore();
  } finally {
    try {
      tray?.destroy();
    } catch {
      /* ignore */
    }
    tray = null;
    app.quit();
  }
}

/**
 * 在线更新就绪后的优雅退出：先关闭后端核心（释放端口与 SSE），销毁托盘/窗口，
 * 再用 app.quit() 走正常退出流程（让 Chromium 把 Local State 里的 safeStorage 密钥落盘），
 * 由 WMI 拉起的更新脚本等旧进程完全退出后替换文件并重启。
 */
async function quitForUpdate(): Promise<void> {
  if (updateQuitInProgress) return;
  updateQuitInProgress = true;
  isQuitting = true;
  try {
    await closeCore();
  } catch (e: any) {
    console.warn(`[PlumeDrive] 更新前关闭后端核心时出错：${e?.message || e}`);
  }
  try {
    tray?.destroy();
  } catch {
    /* ignore */
  }
  tray = null;
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.destroy();
    }
  } catch {
    /* ignore */
  }
  app.quit();
}

// ───────────────────────────── IPC 桥 ─────────────────────────────

function senderWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender);
}

function registerIpcHandlers(): void {
  ipcMain.on("app:set-language", (_event, value: unknown) => {
    applyDesktopLanguage(value);
  });

  ipcMain.handle("window:minimize", (event) => {
    senderWindow(event)?.minimize();
  });

  ipcMain.handle("window:toggle-maximize", (event) => {
    const win = senderWindow(event);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });

  ipcMain.handle("window:close", (event) => {
    const win = senderWindow(event);
    if (win) win.close();
  });

  ipcMain.handle("window:traffic-light", (event, visible: unknown) => {
    if (process.platform !== "darwin") return;
    const win = senderWindow(event) as any;
    try {
      win?.setWindowButtonVisibility?.(Boolean(visible));
    } catch {
      /* ignore */
    }
  });

  ipcMain.handle("window:set-titlebar-overlay", (event, opts: unknown) => {
    if (process.platform !== "win32") return;
    const win = senderWindow(event) as BrowserWindow | null;
    const o = (opts || {}) as { color?: string; symbolColor?: string };
    if (!win || !o.color || !o.symbolColor) return;
    try {
      win.setTitleBarOverlay({ color: o.color, symbolColor: o.symbolColor, height: 44 });
    } catch {
      /* ignore */
    }
  });

  ipcMain.handle("dialog:pick-directory", async (event, defaultPath?: unknown) => {
    const win = senderWindow(event);
    const opts: Electron.OpenDialogOptions = {
      title: dt("dialog.pickDir"),
      properties: ["openDirectory", "createDirectory"],
      ...(typeof defaultPath === "string" && defaultPath.trim() ? { defaultPath: defaultPath.trim() } : {}),
    };
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
  });

  ipcMain.handle("shell:open-path", async (_event, targetPath: unknown) => {
    if (typeof targetPath !== "string" || !targetPath.trim()) return;
    const err = await shell.openPath(targetPath.trim());
    if (err) throw new Error(err);
  });

  ipcMain.handle("shell:show-item", (_event, targetPath: unknown) => {
    if (typeof targetPath !== "string" || !targetPath.trim()) return;
    shell.showItemInFolder(targetPath.trim());
  });

  ipcMain.handle("shell:open-external", async (_event, url: unknown) => {
    if (!isHttpUrl(url)) throw new Error(dt("error.httpOnly"));
    await shell.openExternal(url.trim());
  });

  ipcMain.handle("login:start-browser", async (event, input: unknown) => {
    const win = senderWindow(event) || mainWindow;
    return runBrowserLogin((input || {}) as any, win);
  });

  ipcMain.handle("login:capture-only", async (event, input: unknown) => {
    const win = senderWindow(event) || mainWindow;
    return captureCookiesOnly((input || {}) as any, win);
  });
}

// ───────────────────────────── 应用生命周期 ─────────────────────────────

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => showMainWindow());

  app.on("before-quit", () => {
    isQuitting = true;
    void closeCore();
  });

  // 常驻托盘：关闭所有窗口不退出应用
  app.on("window-all-closed", () => {
    /* 保持托盘常驻；真正退出走 quitApplication / before-quit */
  });

  app.on("activate", () => {
    if (mainWindow && !mainWindow.isDestroyed()) showMainWindow();
  });

  app
    .whenReady()
    .then(async () => {
      app.setAppUserModelId("org.plumedrive.app");
      if (!readPersistedLocale()) {
        try { setDesktopLocale(normalizeDesktopLocale(app.getLocale()) || "zh-CN"); } catch { /* fallback */ }
      }
      registerIpcHandlers();
      Menu.setApplicationMenu(null);

      try {
        coreHandle = await startCore();
      } catch (e: any) {
        const detail = String(e?.message || e);
        console.error("[PlumeDrive] 后端核心启动失败：", detail);
        await dialog.showMessageBox({
          type: "error",
          title: dt("dialog.startupFailedTitle"),
          message: dt("dialog.startupFailedMessage"),
          detail: dt("dialog.startupFailedDetail", { detail }),
          buttons: [dt("tray.quit")],
        });
        isQuitting = true;
        app.quit();
        return;
      }

      const devRaw = process.env.PLUME_DEV_URL?.trim();
      const devUrl = devRaw && isHttpUrl(devRaw) ? devRaw : undefined;
      if (devRaw && !devUrl) console.warn(`[PlumeDrive] 忽略无效的 PLUME_DEV_URL：${devRaw}`);

      createTray();
      createMainWindow({ apiBase: coreHandle.url, devUrl });
    })
    .catch((e: any) => {
      console.error("[PlumeDrive] 启动异常：", e);
      try {
        dialog.showErrorBox(dt("dialog.startupErrorTitle"), String(e?.stack || e?.message || e));
      } catch {
        /* ignore */
      }
      isQuitting = true;
      app.quit();
    });
}
