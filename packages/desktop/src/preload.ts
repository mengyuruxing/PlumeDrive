/**
 * PlumeDrive 云羽网盘 — 主窗口 preload
 * 通过 contextBridge 暴露 window.plumeDesktop（严格对应 core/src/types.ts 的 DesktopBridge）
 * 以及 window.plumeDesktopEnv = { apiBase, token }。
 * License: AGPL-3.0-or-later
 */
import { contextBridge, ipcRenderer } from "electron";

type ProviderId =
  | "quark"
  | "uc"
  | "pan123"
  | "pan115"
  | "baidu"
  | "aliyun"
  | "aligo"
  | "xunlei"
  | "c139"
  | "lanzou"
  | "ilanzou"
  | "guangya"
  | "gdrive"
  | "onedrive"
  | "direct"
  | "openlist"
  | "webdav";

interface AccountInfo {
  id: string;
  provider: ProviderId;
  label: string;
  nickname?: string;
  avatar?: string;
  maskedCredential: string;
  authMethod: "cookie" | "qr" | "oauth" | "password" | "token" | "none";
  createdAt: number;
  updatedAt: number;
  lastVerifiedAt?: number;
  status: "active" | "expired" | "checking" | "unknown";
  statusMessage?: string;
  extra?: Record<string, unknown>;
}

interface DesktopBridge {
  isElectron: true;
  platform: string;
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  pickDirectory(defaultPath?: string): Promise<string | null>;
  openPath(targetPath: string): Promise<void>;
  showItemInFolder(targetPath: string): Promise<void>;
  openExternal(url: string): Promise<void>;
  startBrowserLogin(input: {
    provider: ProviderId;
    loginUrl?: string;
    label?: string;
    apiBase: string;
    sessionToken: string;
    locale?: string;
  }): Promise<{ ok: boolean; account?: AccountInfo; message?: string; cookiePreview?: string }>;
  captureCookiesOnly(input: {
    url: string;
    cookieDomains: string[];
    cookieSuccessKeys: string[];
    locale?: string;
  }): Promise<{ ok: boolean; cookie?: string; message?: string }>;
  setTrafficLightVisibility?(visible: boolean): Promise<void>;
  setTitleBarOverlay(opts: { color: string; symbolColor: string }): Promise<void>;
  setLanguage?(locale: string): void;
}

/** 读取主进程通过 webPreferences.additionalArguments 注入的参数 */
function readArg(prefix: string): string {
  const hit = process.argv.find((a) => typeof a === "string" && a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : "";
}

const apiBase = readArg("--plume-api-base=").replace(/\/+$/, "");
const token = readArg("--plume-session-token=");

const invokeVoid = (channel: string, ...args: unknown[]): Promise<void> =>
  ipcRenderer.invoke(channel, ...args).then(() => undefined);

const bridge: DesktopBridge = {
  isElectron: true,
  platform: process.platform,

  minimizeWindow: () => invokeVoid("window:minimize"),
  toggleMaximizeWindow: () => invokeVoid("window:toggle-maximize"),
  closeWindow: () => invokeVoid("window:close"),

  pickDirectory: (defaultPath?: string) =>
    ipcRenderer.invoke("dialog:pick-directory", typeof defaultPath === "string" ? defaultPath : undefined),
  openPath: (targetPath: string) => invokeVoid("shell:open-path", targetPath),
  showItemInFolder: (targetPath: string) => invokeVoid("shell:show-item", targetPath),
  openExternal: (url: string) => invokeVoid("shell:open-external", url),

  startBrowserLogin: (input) => ipcRenderer.invoke("login:start-browser", input),
  captureCookiesOnly: (input) => ipcRenderer.invoke("login:capture-only", input),

  setTrafficLightVisibility: (visible: boolean) => invokeVoid("window:traffic-light", Boolean(visible)),
  setTitleBarOverlay: (opts: { color: string; symbolColor: string }) => invokeVoid("window:set-titlebar-overlay", opts),
  setLanguage: (locale: string) => { ipcRenderer.send("app:set-language", locale); },
};

contextBridge.exposeInMainWorld("plumeDesktop", bridge);

// 前端优先用 apiBase 直连后端（开发态 Vite 页面跨端口时由后端 CORS 放行；生产同源亦可直接使用）
contextBridge.exposeInMainWorld("plumeDesktopEnv", { apiBase, token });
