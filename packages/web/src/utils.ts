/**
 * PlumeDrive 前端通用工具函数
 * License: AGPL-3.0-or-later
 */
import type { RemoteFile } from "../../core/src/types";
import type { DesktopBridgeLike } from "./api";
import { tGlobal } from "./i18n/core";

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function getDesktop(): DesktopBridgeLike | undefined {
  if (typeof window === "undefined") return undefined;
  return window.plumeDesktop;
}

export function formatBytes(bytes: number | undefined | null, digits = 1): string {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const v = n / Math.pow(1024, i);
  return `${v.toFixed(i === 0 ? 0 : v >= 100 ? 0 : digits)} ${units[i]}`;
}

export function formatSpeed(bps: number | undefined | null): string {
  const n = Number(bps);
  if (!Number.isFinite(n) || n <= 0) return "0 KB/s";
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(n >= 10 * 1024 ** 2 ? 1 : 2)} MB/s`;
  return `${Math.max(1, Math.round(n / 1024))} KB/s`;
}

export function formatTime(ts: number | undefined | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  const pad = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatClock(ts: number | undefined | null): string {
  if (!ts) return "--:--:--";
  const d = new Date(ts);
  const pad = (x: number) => String(x).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function timeAgo(ts: number | undefined | null): string {
  if (!ts) return tGlobal("time.never");
  const diff = Math.max(0, Date.now() - ts);
  const sec = Math.floor(diff / 1000);
  if (sec < 10) return tGlobal("time.justNow");
  if (sec < 60) return tGlobal("time.secondsAgo", { count: sec });
  const min = Math.floor(sec / 60);
  if (min < 60) return tGlobal("time.minutesAgo", { count: min });
  const hr = Math.floor(min / 60);
  if (hr < 24) return tGlobal("time.hoursAgo", { count: hr });
  const day = Math.floor(hr / 24);
  if (day < 30) return tGlobal("time.daysAgo", { count: day });
  return formatTime(ts).slice(0, 10);
}

export function formatDuration(sec: number | undefined | null): string {
  const s = Math.max(0, Math.floor(sec || 0));
  if (s < 60) return tGlobal("time.durationSeconds", { s });
  const m = Math.floor(s / 60);
  if (m < 60) return tGlobal("time.durationMinSec", { m, s: s % 60 });
  const h = Math.floor(m / 60);
  if (h < 24) return tGlobal("time.durationHourMin", { h, m: m % 60 });
  return tGlobal("time.durationDayHour", { d: Math.floor(h / 24), h: h % 24 });
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** 复制到剪贴板（带非安全上下文回退） */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fallthrough */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export type FileKind = "folder" | "video" | "archive" | "audio" | "image" | "code" | "doc" | "file";

export function fileKind(file: Pick<RemoteFile, "name" | "isDir" | "mimeType">): FileKind {
  if (file.isDir) return "folder";
  const name = (file.name || "").toLowerCase();
  const ext = name.includes(".") ? name.split(".").pop() || "" : "";
  const mime = (file.mimeType || "").toLowerCase();
  if (/^(mp4|mkv|avi|mov|wmv|flv|webm|m4v|ts|rmvb|mpg|mpeg|3gp)$/.test(ext) || mime.startsWith("video/")) return "video";
  if (/^(zip|rar|7z|tar|gz|bz2|xz|iso|tgz|zst|lz4)$/.test(ext) || /zip|rar|7z|compressed/.test(mime)) return "archive";
  if (/^(mp3|flac|wav|aac|m4a|ogg|wma|ape|opus)$/.test(ext) || mime.startsWith("audio/")) return "audio";
  if (/^(jpg|jpeg|png|gif|webp|bmp|svg|heic|tiff|psd|raw)$/.test(ext) || mime.startsWith("image/")) return "image";
  if (/^(exe|msi|apk|dmg|pkg|deb|rpm|bat|cmd|appimage)$/.test(ext)) return "file";
  if (/^(js|ts|tsx|jsx|json|html|css|py|java|go|rs|c|cpp|h|sh|yml|yaml|xml|sql|kt)$/.test(ext)) return "code";
  if (/^(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|md|epub|mobi|azw3|srt|ass|vtt|csv)$/.test(ext)) return "doc";
  if (mime.startsWith("text/")) return "doc";
  return "file";
}

export function getErrorMessage(e: unknown, fallback?: string): string {
  const fb = fallback ?? tGlobal("common.opFailed");
  if (e && typeof e === "object" && "message" in e) return String((e as { message?: unknown }).message || fb);
  return fb;
}

/** 节流：确保每 ms 最多执行一次（用于 resize/滚动等） */
export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): (...args: A) => void {
  let timer: number | undefined;
  return (...args: A) => {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), ms);
  };
}

/** 把文件名拆成「主干 + 后缀」用于高亮展示 */
export function splitExt(name: string): { stem: string; ext: string } {
  const idx = name.lastIndexOf(".");
  if (idx <= 0 || idx < name.length - 10) return { stem: name, ext: "" };
  return { stem: name.slice(0, idx), ext: name.slice(idx) };
}
