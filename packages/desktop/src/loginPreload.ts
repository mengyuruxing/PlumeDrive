/**
 * PlumeDrive 云羽网盘 — 内嵌登录子窗口专用 preload
 * 1. 在任意网盘登录页（含跳转后的新 origin、同 session 弹出的 OAuth 子窗口）右下角注入
 *    毛玻璃悬浮胶囊「正在监听登录状态 + 完成并导入」；
 * 2. 只通过 ipcRenderer 与主进程通信，不向页面暴露任何 Node / IPC 能力。
 * License: AGPL-3.0-or-later
 */
import { ipcRenderer } from "electron";
import { normalizeDesktopLocale, translateDesktop, type DesktopLocale } from "./desktopI18n";

type StatusTone = "info" | "ok" | "warn" | "error";

const HOST_ID = "plume-login-toolbar-host";
const TOOLBAR_Z = 2147483647;

const TONES: Record<StatusTone, string> = {
  info: "#7cc4ff",
  ok: "#4ade80",
  warn: "#fbbf24",
  error: "#fb7185",
};

function readInitialLocale(): DesktopLocale {
  const hit = process.argv.find((a) => typeof a === "string" && a.startsWith("--plume-locale="));
  return (hit ? normalizeDesktopLocale(hit.slice("--plume-locale=".length)) : undefined) || "zh-CN";
}

let currentLocale: DesktopLocale = readInitialLocale();
let currentText = translateDesktop(currentLocale, "login.listening");
let currentTone: StatusTone = "info";
let submitting = false;

const STYLE_TEXT = `
:host { all: initial; }
.pill {
  display: flex; align-items: center; gap: 10px;
  padding: 9px 10px 9px 16px; border-radius: 999px;
  background: rgba(14, 16, 26, 0.78);
  -webkit-backdrop-filter: blur(16px) saturate(170%);
  backdrop-filter: blur(16px) saturate(170%);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.09);
  color: #eef2fb;
  font: 500 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
  user-select: none; -webkit-user-select: none; max-width: 460px;
}
.dot {
  flex: none; width: 8px; height: 8px; border-radius: 50%;
  background: var(--tone, #7cc4ff);
  box-shadow: 0 0 0 0 var(--tone, #7cc4ff);
  animation: plume-pulse 1.8s ease-out infinite;
}
@keyframes plume-pulse {
  0% { box-shadow: 0 0 0 0 rgba(124, 196, 255, 0.55); }
  70% { box-shadow: 0 0 0 7px rgba(124, 196, 255, 0); }
  100% { box-shadow: 0 0 0 0 rgba(124, 196, 255, 0); }
}
.text {
  flex: 1 1 auto; min-width: 0; max-width: 300px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  letter-spacing: 0.1px;
}
.btn {
  flex: none; appearance: none; border: 0; cursor: pointer;
  height: 30px; padding: 0 15px; border-radius: 999px;
  color: #071022; font: 600 12.5px/30px -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
  background: linear-gradient(135deg, #9fe0ff 0%, #7aa8ff 55%, #a78bfa 100%);
  box-shadow: 0 4px 14px rgba(122, 168, 255, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.55);
  transition: transform 0.12s ease, filter 0.12s ease, opacity 0.12s ease;
}
.btn:hover { filter: brightness(1.07); transform: translateY(-1px); }
.btn:active { transform: translateY(0) scale(0.97); }
.btn[disabled] { opacity: 0.55; cursor: default; transform: none; filter: none; }
`;

function ensureToolbar(): void {
  if (!document.documentElement) return;
  const existing = document.getElementById(HOST_ID);
  if (existing) {
    // 页面脚本可能清空了内容或样式，做一次自愈
    if (existing.shadowRoot && existing.shadowRoot.getElementById("plume-login-finish-btn")) return;
    existing.remove();
  }

  const host = document.createElement("div");
  host.id = HOST_ID;
  host.setAttribute("data-plume-toolbar", "1");
  host.style.cssText = [
    "position: fixed",
    "right: 20px",
    "bottom: 20px",
    `z-index: ${TOOLBAR_Z}`,
    "pointer-events: auto",
    "opacity: 1",
    "visibility: visible",
    "display: block",
  ].join(";");

  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = STYLE_TEXT;

  const pill = document.createElement("div");
  pill.className = "pill";
  pill.setAttribute("role", "status");

  const dot = document.createElement("span");
  dot.className = "dot";

  const text = document.createElement("span");
  text.className = "text";
  text.id = "plume-login-status-text";
  text.textContent = currentText;
  text.title = currentText;

  const btn = document.createElement("button");
  btn.className = "btn";
  btn.id = "plume-login-finish-btn";
  btn.type = "button";
  btn.textContent = translateDesktop(currentLocale, "login.finishImport");
  btn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (submitting) return;
    submitting = true;
    updateStatus(translateDesktop(currentLocale, "login.readingCreds"), "info");
    ipcRenderer.send("plume-login-manual-finish");
  });

  pill.append(dot, text, btn);
  shadow.append(style, pill);
  (document.documentElement || document.body).appendChild(host);
  applyStatus();
}

function applyStatus(): void {
  const host = document.getElementById(HOST_ID);
  const shadow = host?.shadowRoot;
  if (!shadow) return;
  const text = shadow.getElementById("plume-login-status-text");
  const pill = shadow.querySelector<HTMLElement>(".pill");
  const btn = shadow.getElementById("plume-login-finish-btn") as HTMLButtonElement | null;
  if (text) {
    text.textContent = currentText;
    text.title = currentText;
  }
  if (pill) pill.style.setProperty("--tone", TONES[currentTone] || TONES.info);
  if (btn) {
    btn.disabled = submitting;
    btn.textContent = translateDesktop(currentLocale, submitting ? "login.reading" : "login.finishImport");
  }
}

function updateStatus(text: string, tone: StatusTone = "info"): void {
  currentText = typeof text === "string" && text.trim() ? text.trim() : translateDesktop(currentLocale, "login.listening");
  currentTone = tone;
  applyStatus();
}

function bootstrap(): void {
  ensureToolbar();
  // 某些单页应用会在登录成功后整体替换 <body>，低频自愈防止悬浮条被摘掉
  window.setInterval(() => {
    if (!document.getElementById(HOST_ID)) ensureToolbar();
  }, 2500);
}

// 主进程：did-navigate / dom-ready / 语言切换时通知检查并重新注入；携带当前状态文本、忙碌标记与语言
ipcRenderer.on("plume-login-reinject", (_event, payload?: { text?: string; tone?: StatusTone; busy?: boolean; locale?: string }) => {
  if (payload && typeof payload.locale === "string") {
    currentLocale = normalizeDesktopLocale(payload.locale) || currentLocale;
  }
  if (payload && typeof payload.busy === "boolean") {
    submitting = payload.busy;
  }
  if (payload && typeof payload.text === "string") {
    currentText = payload.text;
    currentTone = payload.tone || "info";
  }
  ensureToolbar();
  applyStatus();
});

ipcRenderer.on("plume-login-status", (_event, payload?: { text?: string; tone?: StatusTone }) => {
  if (payload && typeof payload.text === "string") updateStatus(payload.text, payload.tone || "info");
});

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
} else {
  bootstrap();
}
window.addEventListener("load", () => ensureToolbar(), { once: true });
