/**
 * PlumeDrive 高速 Range 下载引擎
 * 算法参考/移植自 YunX-Desktop (https://github.com/tidain/YunX-Desktop, AGPL-3.0)
 *   desktop/src/main/kotlin/com/yunx/app/data/download/ChunkDownloader.kt
 *   desktop/src/main/kotlin/com/yunx/app/data/download/HttpRangePolicy.kt
 * 设计：预分配目标文件 + 多 worker 按字节区间流式写入（FileHandle.write 指定偏移）；
 *       不支持 Range 时回退单流；断点续传 sidecar 落盘；暂停/继续/取消/重试；队列并发控制。
 * License: AGPL-3.0-or-later
 */
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { request as undiciRequest, type Dispatcher } from "undici";
import { getProxyAgent, isPrivateHostname } from "../http.js";
import type { DownloadLinkInfo, DownloadTaskInfo, TaskStatus } from "../types.js";

export interface DownloadManagerOptions {
  getThreadCount(): number;
  getMaxConcurrent(): number;
  getChunkSizeMb(): number;
  getTimeoutMs(): number;
  getProxy?(): string | undefined;
  onChange?(tasks: DownloadTaskInfo[]): void;
}

interface RangeState {
  start: number;
  end: number;
  /** 已提交（写入磁盘）的字节数，从 start 起算 */
  done: number;
}

interface SidecarData {
  fileName: string;
  url: string;
  totalBytes: number;
  mode: "range" | "single";
  ranges: RangeState[];
  headersSafe: Record<string, string>;
  updatedAt: number;
}

interface InternalTask {
  id: string;
  fileName: string;
  url: string;
  urlHost: string;
  provider: string;
  accountId?: string;
  saveDir: string;
  savePath: string;
  sidecarPath: string;
  headers: Record<string, string>;
  headersSafe: Record<string, string>;
  totalBytes: number;
  receivedBytes: number;
  speedBps: number;
  status: TaskStatus;
  error?: string;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  finishedAt?: number;
  ranges: RangeState[];
  mode: "range" | "single";
  supportsRange: boolean;
  probed: boolean;
  activeChunks: number;
  speedHistory: number[];
  speedSamples: Array<{ t: number; bytes: number }>;
  controller?: AbortController;
  pauseRequested?: boolean;
  cancelRequested?: boolean;
  autoNamed: boolean;
  runSeq: number;
  running: boolean;
  threadsHint?: number;
  refreshLink?: () => Promise<DownloadLinkInfo | null>;
  refreshPromise?: Promise<boolean>;
  refreshCount: number;
  lastRefreshAt: number;
  /**
   * 是否允许访问本机/内网地址。
   * 默认 true 仅用于保留既有 WebDAV/OpenList 等本地存储行为；
   * 任何处理「用户任意 URL」的新调用点都必须显式传 false（只有用户开启 allowPrivateDirect 时才可传 true）。
   */
  allowPrivateNetwork: boolean;
}

const RANGE_RETRIES = 3;
const MAX_REDIRECTS = 6;
const SIDECAR_SUFFIX = ".plume.json";
const WINDOW_MS = 3000;
const SAMPLE_INTERVAL_MS = 250;
const EMIT_INTERVAL_MS = 500;
const MAX_SPEED_POINTS = 40;
const RESERVED_NAME_RE = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;

function nowMs(): number {
  return Date.now();
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isAbortError(err: unknown): boolean {
  if (!err) return false;
  const e = err as { name?: string; code?: string; message?: string };
  return e.name === "AbortError" || e.code === "ABORT_ERR" || e.code === "UND_ERR_ABORTED" || /aborted|abort/i.test(String(e.message || ""));
}

/** 清洗文件名：移除非法字符、Windows 保留名、尾部点/空格、控制字符 */
export function sanitizeFileName(input: string, fallback = "download.bin"): string {
  let name = String(input ?? "").replace(/[\u0000-\u001f\u007f]/g, "");
  // 仅取最后一段，避免路径穿越
  name = name.replace(/\\/g, "/").split("/").filter(Boolean).pop() || "";
  name = name.replace(/[<>:"/\\|?*]/g, "_");
  name = name.replace(/\.{2,}/g, ".");
  name = name.replace(/^\.+/, "");
  name = name.trim().replace(/[. ]+$/g, "");
  if (!name) return fallback;
  // Windows 保留设备名
  if (RESERVED_NAME_RE.test(name)) {
    const dot = name.indexOf(".");
    name = dot > 0 ? `_${name.slice(0, dot)}${name.slice(dot)}` : `_${name}`;
  }
  // 限制长度（保留扩展名）
  if (name.length > 160) {
    const dot = name.lastIndexOf(".");
    if (dot > 0 && name.length - dot <= 20) {
      name = name.slice(0, 150) + name.slice(dot);
    } else {
      name = name.slice(0, 150);
    }
  }
  name = name.trim().replace(/[. ]+$/g, "");
  if (!name) return fallback;
  return name;
}

/** 从 URL 路径猜测文件名 */
function fileNameFromUrl(url: string): string | undefined {
  try {
    const u = new URL(url);
    const parts = u.pathname.split("/").filter(Boolean);
    const last = parts.pop();
    if (!last) return undefined;
    let decoded = last;
    try { decoded = decodeURIComponent(last); } catch {}
    if (!decoded || decoded === "/") return undefined;
    return decoded;
  } catch {
    return undefined;
  }
}

/** 解析 Content-Disposition 头中的文件名（支持 filename*=UTF-8''...） */
function parseContentDisposition(header?: string | string[]): string | undefined {
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw) return undefined;
  const star = /filename\*\s*=\s*([^;]+)/i.exec(raw);
  if (star) {
    let value = star[1].trim().replace(/^["']|["']$/g, "");
    const idx = value.indexOf("''");
    if (idx >= 0) {
      const charset = value.slice(0, idx).trim().toLowerCase();
      const encoded = value.slice(idx + 2).trim();
      try {
        if (charset && charset !== "utf-8" && charset !== "utf8") {
          value = decodeURIComponent(encoded);
        } else {
          value = decodeURIComponent(encoded);
        }
      } catch {
        value = encoded;
      }
    } else {
      try { value = decodeURIComponent(value); } catch {}
    }
    if (value) return value;
  }
  const plain = /filename\s*=\s*("([^"]*)"|([^;]+))/i.exec(raw);
  if (plain) {
    const value = (plain[2] ?? plain[3] ?? "").trim();
    if (value) {
      try { return decodeURIComponent(value); } catch { return value; }
    }
  }
  return undefined;
}

interface ContentRange {
  start: number;
  end: number;
  total: number | null;
}

function parseContentRange(value: unknown): ContentRange | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  const m = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(String(raw).trim());
  if (!m) return null;
  const start = Number(m[1]);
  const end = Number(m[2]);
  const total = m[3] === "*" ? null : Number(m[3]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  if (total !== null && (!Number.isFinite(total) || end >= total)) return null;
  return { start, end, total };
}

function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const v = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(v)) return v[0];
  return v;
}

function sanitizeHeaders(headers?: Record<string, string>): { full: Record<string, string>; safe: Record<string, string> } {
  const full: Record<string, string> = {};
  const safe: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (v === undefined || v === null) continue;
    const key = k.trim();
    if (!key || /[\r\n]/.test(key) || /[\r\n]/.test(String(v))) continue;
    full[key] = String(v);
    const lower = key.toLowerCase();
    if (lower === "cookie" || lower === "authorization" || lower === "proxy-authorization" || lower === "set-cookie") continue;
    safe[key] = String(v);
  }
  if (!full["User-Agent"] && !full["user-agent"]) {
    full["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
  }
  return { full, safe };
}

class RangeIgnoredError extends Error {
  constructor() {
    super("range ignored");
    this.name = "RangeIgnoredError";
  }
}

class FatalDownloadError extends Error {
  constructor(message: string, public readonly expiredHint = false) {
    super(message);
    this.name = "FatalDownloadError";
  }
}

/** 对错误信息脱敏：去掉 URL、Cookie/token 等敏感内容 */
function friendlyError(err: unknown, phase: "probe" | "download"): string {
  if (err instanceof FatalDownloadError) return err.message;
  const raw = String((err as { message?: string })?.message || err || "");
  // 去掉任何完整 URL 与查询串
  let msg = raw.replace(/https?:\/\/[^\s)"']+/gi, "[链接]");
  msg = msg.replace(/(cookie|token|authorization|pwd|password|sign)=([^&;\s]+)/gi, "$1=***");
  const code = String((err as { code?: string })?.code || "");
  if (/ENOSPC/i.test(code) || /no space left/i.test(msg)) return "磁盘空间不足，写入失败";
  if (/EACCES|EPERM/i.test(code)) return "没有写入目标目录的权限";
  if (/ENOENT/i.test(code)) return "目标目录不存在或已被移除";
  if (/EBUSY/i.test(code)) return "目标文件被其他程序占用";
  if (/timeout|ETIMEDOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|UND_ERR_CONNECT_TIMEOUT/i.test(code + " " + msg)) {
    return phase === "probe" ? "连接超时，无法获取文件信息，请检查网络或代理设置" : "下载超时（多次重试仍失败），请检查网络后重试";
  }
  if (/ENOTFOUND|EAI_AGAIN/i.test(code)) return "域名解析失败，请检查网络连接";
  if (/ECONNREFUSED/i.test(code)) return "连接被拒绝，目标服务器不可达";
  if (/ECONNRESET|UND_ERR_SOCKET/i.test(code + " " + msg)) return "网络连接中断（已重试仍失败），请稍后重试";
  if (/too many redirects/i.test(msg)) return "重定向次数过多，下载链接可能已失效";
  if (/certificate|SSL|TLS|self-signed/i.test(code + " " + msg)) return "HTTPS 证书校验失败，无法建立安全连接";
  // 通用：截断并确保中文
  msg = msg.replace(/\s+/g, " ").trim().slice(0, 120);
  return phase === "probe" ? `无法获取文件信息：${msg || "网络异常"}` : `下载失败：${msg || "网络异常"}`;
}

function isHtmlContentType(ct: string | undefined): boolean {
  return Boolean(ct && /text\/html/i.test(ct));
}

function splitRanges(totalBytes: number, threadCount: number, chunkSizeMb: number): RangeState[] {
  if (totalBytes <= 0) return [];
  const threads = Math.max(1, Math.min(64, Math.floor(threadCount) || 1));
  const chunkBytes = Math.max(1, Math.floor(chunkSizeMb) || 16) * 1024 * 1024;
  const bySize = Math.ceil(totalBytes / chunkBytes);
  const count = Math.max(1, Math.min(64, Math.max(threads, bySize)));
  const ranges: RangeState[] = [];
  const base = Math.floor(totalBytes / count);
  let extra = totalBytes - base * count;
  let pos = 0;
  for (let i = 0; i < count; i++) {
    const len = base + (extra > 0 ? 1 : 0);
    if (extra > 0) extra--;
    if (len <= 0) break;
    ranges.push({ start: pos, end: pos + len - 1, done: 0 });
    pos += len;
  }
  return ranges;
}

export class DownloadManager {
  private readonly opts: DownloadManagerOptions;
  private tasks: InternalTask[] = [];
  private byId = new Map<string, InternalTask>();
  private timer: NodeJS.Timeout | null = null;
  private lastEmitAt = 0;
  private emitCounter = 0;

  constructor(opts: DownloadManagerOptions) {
    this.opts = opts;
  }

  // ---------- 对外 API ----------

  enqueue(
    link: DownloadLinkInfo,
    saveDir: string,
    opts?: {
      provider?: string;
      accountId?: string;
      threads?: number;
      allowPrivateNetwork?: boolean;
      refreshLink?: () => Promise<DownloadLinkInfo | null>;
    },
  ): DownloadTaskInfo {
    const url = String(link?.url || "").trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      throw new Error("无效的下载链接：仅支持 http/https 直链");
    }
    let urlHost = "";
    try { urlHost = new URL(url).host; } catch { throw new Error("无效的下载链接格式"); }

    const dir = path.resolve(saveDir || ".");
    fs.mkdirSync(dir, { recursive: true });

    const rawName = (link.fileName || "").trim();
    let baseName = rawName ? sanitizeFileName(rawName) : "";
    const autoNamed = !baseName;
    if (!baseName) {
      const fromUrl = fileNameFromUrl(url);
      baseName = sanitizeFileName(fromUrl || "download.bin");
    }

    const { full: headers, safe: headersSafe } = sanitizeHeaders(link.headers);

    // 选择保存路径：支持断点续传或自动加 (1)(2) 防止覆盖
    const chosen = this.pickSaveTarget(dir, baseName, url);
    const sidecarPath = chosen.savePath + SIDECAR_SUFFIX;

    const now = nowMs();
    const task: InternalTask = {
      id: crypto.randomUUID(),
      fileName: chosen.fileName,
      url,
      urlHost,
      provider: opts?.provider || (link.kind === "magnet" ? "magnet" : "direct"),
      accountId: opts?.accountId,
      saveDir: dir,
      savePath: chosen.savePath,
      sidecarPath,
      headers,
      headersSafe,
      totalBytes: chosen.resume ? Math.max(0, chosen.resume.totalBytes || 0) : 0,
      receivedBytes: chosen.resume ? chosen.resume.ranges.reduce((s, r) => s + Math.max(0, r.done || 0), 0) : 0,
      speedBps: 0,
      status: "queued",
      createdAt: now,
      updatedAt: now,
      ranges: chosen.resume ? chosen.resume.ranges : [],
      mode: chosen.resume ? chosen.resume.mode : "range",
      supportsRange: true,
      probed: Boolean(chosen.resume && chosen.resume.totalBytes > 0),
      activeChunks: 0,
      speedHistory: [],
      speedSamples: [],
      autoNamed,
      runSeq: 0,
      running: false,
      threadsHint: opts?.threads,
      refreshLink: opts?.refreshLink,
      refreshCount: 0,
      lastRefreshAt: 0,
      allowPrivateNetwork: opts?.allowPrivateNetwork !== false,
    };
    // 若调用方/探测已知文件大小，可直接用于预先规划
    if (!chosen.resume && typeof link.size === "number" && link.size > 0) {
      task.totalBytes = link.size;
    }

    this.tasks.push(task);
    this.byId.set(task.id, task);
    this.emitNow();
    this.schedulePump();
    return this.snapshot(task);
  }

  pause(id: string): void {
    const task = this.byId.get(id);
    if (!task) return;
    if (task.status === "completed" || task.status === "failed") return;
    if (task.status === "paused" || task.status === "cancelled") return;
    task.pauseRequested = true;
    task.cancelRequested = false;
    task.runSeq++;
    if (task.status === "queued") {
      task.status = "paused";
      task.updatedAt = nowMs();
      this.persistSidecar(task).catch(() => {});
      this.emitNow();
      this.schedulePump();
      return;
    }
    task.status = "paused";
    task.updatedAt = nowMs();
    task.activeChunks = 0;
    task.speedBps = 0;
    try { task.controller?.abort(); } catch {}
    this.persistSidecar(task).catch(() => {});
    this.emitNow();
  }

  async resume(id: string): Promise<void> {
    const task = this.byId.get(id);
    if (!task) return;
    if (!["paused", "failed", "cancelled"].includes(task.status)) return;
    task.pauseRequested = false;
    task.cancelRequested = false;
    task.error = undefined;
    task.finishedAt = undefined;
    task.status = "queued";
    task.activeChunks = 0;
    task.speedBps = 0;
    task.updatedAt = nowMs();
    // 终止残留运行（如仍在 unwind）
    try { task.controller?.abort(); } catch {}
    task.runSeq++;
    task.running = false;
    this.emitNow();
    this.schedulePump();
  }

  cancel(id: string): void {
    const task = this.byId.get(id);
    if (!task) return;
    if (task.status === "completed" || task.status === "failed" || task.status === "cancelled") return;
    task.cancelRequested = true;
    task.pauseRequested = false;
    task.runSeq++;
    if (task.status === "queued" || task.status === "paused") {
      task.status = "cancelled";
      task.activeChunks = 0;
      task.speedBps = 0;
      task.updatedAt = nowMs();
      task.finishedAt = nowMs();
      this.persistSidecar(task).catch(() => {});
      this.emitNow();
      this.schedulePump();
      return;
    }
    task.status = "cancelled";
    task.activeChunks = 0;
    task.speedBps = 0;
    task.updatedAt = nowMs();
    task.finishedAt = nowMs();
    try { task.controller?.abort(); } catch {}
    this.persistSidecar(task).catch(() => {});
    this.emitNow();
  }

  async retry(id: string): Promise<void> {
    const task = this.byId.get(id);
    if (!task) return;
    if (task.status === "downloading" || task.status === "queued") return;
    if (task.status === "completed") return;
    // 清理错误的断点并尽量续传
    task.pauseRequested = false;
    task.cancelRequested = false;
    task.error = undefined;
    task.finishedAt = undefined;
    task.status = "queued";
    task.activeChunks = 0;
    task.speedBps = 0;
    task.updatedAt = nowMs();
    try { task.controller?.abort(); } catch {}
    task.runSeq++;
    task.running = false;
    this.emitNow();
    this.schedulePump();
  }

  async remove(id: string, deleteFile?: boolean): Promise<void> {
    const task = this.byId.get(id);
    if (!task) return;
    task.cancelRequested = true;
    task.runSeq++;
    task.running = false;
    try { task.controller?.abort(); } catch {}
    this.tasks = this.tasks.filter((t) => t.id !== id);
    this.byId.delete(id);
    if (deleteFile) {
      try { fs.rmSync(task.savePath, { force: true }); } catch {}
      try { fs.rmSync(task.sidecarPath, { force: true }); } catch {}
      try {
        const part = `${task.savePath}.part`;
        if (fs.existsSync(part)) fs.rmSync(part, { force: true });
      } catch {}
    }
    this.emitNow();
    this.schedulePump();
  }

  clearCompleted(): void {
    this.tasks = this.tasks.filter((t) => {
      if (t.status === "completed") {
        this.byId.delete(t.id);
        return false;
      }
      return true;
    });
    this.emitNow();
  }

  list(): DownloadTaskInfo[] {
    return this.tasks.map((t) => this.snapshot(t));
  }

  activeCount(): number {
    return this.tasks.filter((t) => t.status === "downloading").length;
  }

  // ---------- 快照与事件 ----------

  private snapshot(t: InternalTask): DownloadTaskInfo {
    return {
      id: t.id,
      fileName: t.fileName,
      urlHost: t.urlHost,
      provider: t.provider,
      accountId: t.accountId,
      savePath: t.savePath,
      totalBytes: t.totalBytes,
      receivedBytes: t.receivedBytes,
      speedBps: Math.round(t.speedBps),
      status: t.status,
      error: t.error,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      startedAt: t.startedAt,
      finishedAt: t.finishedAt,
      chunkCount: t.ranges.length,
      activeChunks: t.activeChunks,
      speedHistory: t.speedHistory.slice(),
    };
  }

  private emitNow(): void {
    this.lastEmitAt = nowMs();
    try {
      this.opts.onChange?.(this.list());
    } catch {
      // 回调异常不影响下载引擎
    }
  }

  private ensureTimer(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.onTick(), SAMPLE_INTERVAL_MS);
  }

  private stopTimerIfIdle(): void {
    const anyRunning = this.tasks.some((t) => t.running || t.status === "downloading");
    if (!anyRunning && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private onTick(): void {
    const now = nowMs();
    let anyRunning = false;
    for (const task of this.tasks) {
      if (task.status !== "downloading") {
        if (task.speedBps !== 0 && !task.running) task.speedBps = 0;
        continue;
      }
      anyRunning = true;
      task.speedSamples.push({ t: now, bytes: task.receivedBytes });
      while (task.speedSamples.length > 2 && now - task.speedSamples[0].t > WINDOW_MS) {
        task.speedSamples.shift();
      }
      const first = task.speedSamples[0];
      const last = task.speedSamples[task.speedSamples.length - 1];
      const dt = (last.t - first.t) / 1000;
      const instant = dt > 0 ? Math.max(0, (last.bytes - first.bytes) / dt) : 0;
      task.speedBps = task.speedBps > 0 ? task.speedBps * 0.45 + instant * 0.55 : instant;
    }
    this.emitCounter += SAMPLE_INTERVAL_MS;
    if (this.emitCounter >= EMIT_INTERVAL_MS) {
      this.emitCounter = 0;
      for (const task of this.tasks) {
        if (task.status === "downloading") {
          task.speedHistory.push(Math.round(task.speedBps));
          if (task.speedHistory.length > MAX_SPEED_POINTS) task.speedHistory.splice(0, task.speedHistory.length - MAX_SPEED_POINTS);
        }
      }
      this.emitNow();
    }
    if (!anyRunning) this.stopTimerIfIdle();
  }

  // ---------- 路径选择 / 断点 ----------

  private pickSaveTarget(dir: string, baseName: string, url: string): { fileName: string; savePath: string; resume?: SidecarData } {
    const ext = path.extname(baseName);
    const stem = ext ? baseName.slice(0, -ext.length) : baseName;
    for (let i = 0; i < 500; i++) {
      const fileName = i === 0 ? baseName : `${stem} (${i})${ext}`;
      const savePath = path.join(dir, fileName);
      const sidecarPath = savePath + SIDECAR_SUFFIX;
      if (fs.existsSync(sidecarPath)) {
        const data = this.readSidecar(sidecarPath);
        if (data && data.url === url && Array.isArray(data.ranges)) {
          // 校验断点数据是否合理
          const ranges = data.ranges
            .filter((r) => r && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end >= r.start)
            .map((r) => ({ start: r.start, end: r.end, done: Math.max(0, Math.min(r.end - r.start + 1, Number(r.done) || 0)) }));
          if (ranges.length && (data.totalBytes > 0 || data.mode === "single")) {
            return {
              fileName,
              savePath,
              resume: {
                fileName,
                url: data.url,
                totalBytes: Math.max(0, Number(data.totalBytes) || 0),
                mode: data.mode === "single" ? "single" : "range",
                ranges,
                headersSafe: data.headersSafe || {},
                updatedAt: data.updatedAt || 0,
              },
            };
          }
        }
        // 断点不匹配：换下一个名字
        continue;
      }
      if (fs.existsSync(savePath)) {
        // 已存在且不是断点续传文件 → 自动加 (1)/(2)
        continue;
      }
      return { fileName, savePath };
    }
    const fallback = `${stem}-${Date.now()}${ext || ".bin"}`;
    return { fileName: fallback, savePath: path.join(dir, fallback) };
  }

  private readSidecar(sidecarPath: string): SidecarData | null {
    try {
      if (!fs.existsSync(sidecarPath)) return null;
      const raw = fs.readFileSync(sidecarPath, "utf8");
      const data = JSON.parse(raw);
      if (!data || typeof data !== "object") return null;
      return data as SidecarData;
    } catch {
      return null;
    }
  }

  private async persistSidecar(task: InternalTask): Promise<void> {
    if (task.status === "completed") return;
    // 已完成或尚未开始探测且无进度的 queued 任务不写 sidecar（避免占用文件名）
    const hasProgress = task.receivedBytes > 0 || task.ranges.some((r) => r.done > 0);
    if (!hasProgress && task.status === "queued") return;
    if (!hasProgress && task.status !== "paused" && task.status !== "cancelled" && task.status !== "failed") return;
    const data: SidecarData = {
      fileName: task.fileName,
      url: task.url,
      totalBytes: task.totalBytes,
      mode: task.mode,
      ranges: task.ranges.map((r) => ({ start: r.start, end: r.end, done: r.done })),
      headersSafe: task.headersSafe,
      updatedAt: nowMs(),
    };
    try {
      await fsp.mkdir(path.dirname(task.sidecarPath), { recursive: true });
      const tmp = `${task.sidecarPath}.${process.pid}.tmp`;
      await fsp.writeFile(tmp, JSON.stringify(data), "utf8");
      await fsp.rename(tmp, task.sidecarPath);
    } catch {
      // sidecar 写入失败不影响主流程
    }
  }

  private async removeSidecar(task: InternalTask): Promise<void> {
    try { await fsp.rm(task.sidecarPath, { force: true }); } catch {}
  }

  // ---------- 队列调度 ----------

  private schedulePump(): void {
    queueMicrotask(() => {
      try { this.pump(); } catch {}
    });
  }

  private pump(): void {
    let maxConcurrent = 2;
    try {
      const v = Math.floor(Number(this.opts.getMaxConcurrent()));
      if (Number.isFinite(v) && v >= 1) maxConcurrent = Math.min(32, v);
    } catch {}
    let active = this.tasks.filter((t) => t.status === "downloading" || t.running).length;
    for (const task of this.tasks) {
      if (active >= maxConcurrent) break;
      if (task.status !== "queued" || task.running) continue;
      active++;
      void this.runTask(task);
    }
    if (active > 0) this.ensureTimer();
    else this.stopTimerIfIdle();
  }

  // ---------- 任务执行主流程 ----------

  private getDispatcher(): Dispatcher | undefined {
    try {
      const proxy = this.opts.getProxy?.();
      return getProxyAgent(proxy);
    } catch {
      return undefined;
    }
  }

  private getTimeout(): number {
    try {
      const v = Number(this.opts.getTimeoutMs());
      if (Number.isFinite(v) && v >= 1000) return Math.min(10 * 60 * 1000, v);
    } catch {}
    return 30000;
  }

  private async runTask(task: InternalTask): Promise<void> {
    const runId = ++task.runSeq;
    task.running = true;
    task.status = "downloading";
    task.startedAt = task.startedAt || nowMs();
    task.updatedAt = nowMs();
    task.finishedAt = undefined;
    task.error = undefined;
    task.speedSamples = [];
    task.refreshCount = 0;
    task.refreshPromise = undefined;
    const controller = new AbortController();
    task.controller = controller;
    this.ensureTimer();

    const isStale = () => task.runSeq !== runId;
    const wasStopped = () => task.pauseRequested || task.cancelRequested || controller.signal.aborted;

    let fh: fsp.FileHandle | null = null;
    let mode: "probe" | "download" = "probe";

    try {
      // 1) 探测（HEAD 或 Range: bytes=0-0）
      if (!task.probed) {
        let info: { totalBytes: number; supportsRange: boolean; fileName?: string } | undefined;
        let probeRefreshes = 0;
        for (;;) {
          try {
            info = await this.probe(task, controller.signal);
            break;
          } catch (err) {
            if (isStale() || !(err instanceof FatalDownloadError) || !err.expiredHint) throw err;
            if (probeRefreshes >= 3 || !(await this.tryRefreshLink(task, controller.signal))) throw err;
            probeRefreshes++;
          }
        }
        if (isStale()) return;
        task.probed = true;
        if (info.totalBytes > 0) task.totalBytes = info.totalBytes;
        task.supportsRange = info.supportsRange && info.totalBytes > 0;
        if (info.totalBytes === 0 && !info.supportsRange) task.supportsRange = false;
        // Content-Disposition 补全文件名
        if (info.fileName && task.autoNamed && task.receivedBytes === 0) {
          const better = sanitizeFileName(info.fileName);
          if (better && better !== task.fileName && !fs.existsSync(path.join(task.saveDir, better))) {
            try {
              task.fileName = better;
              task.savePath = path.join(task.saveDir, better);
              task.sidecarPath = task.savePath + SIDECAR_SUFFIX;
            } catch {}
          }
        }
        if (task.totalBytes <= 0) {
          task.supportsRange = false;
        }
        if (task.supportsRange) {
          if (!task.ranges.length) {
            const threadCount = Math.max(1, Math.floor(Number(task.threadsHint) || this.opts.getThreadCount()) || 4);
            task.ranges = splitRanges(task.totalBytes, threadCount, this.opts.getChunkSizeMb());
          }
          task.mode = "range";
        } else {
          task.mode = "single";
          task.ranges = task.totalBytes > 0 ? [{ start: 0, end: task.totalBytes - 1, done: 0 }] : [];
          task.receivedBytes = 0;
        }
      }

      mode = "download";
      // 2) 零字节文件直接完成
      if (task.totalBytes === 0 && task.supportsRange) {
        await fsp.writeFile(task.savePath, Buffer.alloc(0));
        this.markCompleted(task);
        return;
      }

      if (task.mode === "range" && task.supportsRange && task.totalBytes > 0) {
        // 断点校验：range 数据必须合法
        if (!task.ranges.length) {
          const threadCount = Math.max(1, Math.floor(Number(task.threadsHint) || this.opts.getThreadCount()) || 4);
          task.ranges = splitRanges(task.totalBytes, threadCount, this.opts.getChunkSizeMb());
        }
        let fallback = false;
        try {
          fh = await this.openTarget(task, true);
          task.activeChunks = 0;
          task.receivedBytes = task.ranges.reduce((s, r) => s + r.done, 0);
          await this.downloadRanges(task, fh, controller, runId);
        } catch (err) {
          if (err instanceof RangeIgnoredError) {
            fallback = true;
          } else {
            throw err;
          }
        } finally {
          if (fh) {
            try { await fh.close(); } catch {}
            fh = null;
          }
        }
        if (isStale()) return;
        if (wasStopped()) {
          // 暂停/取消：由统一 catch/收尾处理（实际上此处不会抛出，需主动抛以进入收尾）
          throw new AbortErrorLike();
        }
        if (fallback) {
          // 服务器不支持 Range：退回单流
          task.supportsRange = false;
          task.mode = "single";
          task.ranges = task.totalBytes > 0 ? [{ start: 0, end: task.totalBytes - 1, done: 0 }] : [];
          task.receivedBytes = 0;
          await this.downloadSingle(task, controller, runId);
          if (isStale()) return;
          if (wasStopped()) throw new AbortErrorLike();
          this.markCompleted(task);
          return;
        }
        // 校验完整性
        const committed = task.ranges.reduce((s, r) => s + r.done, 0);
        if (committed < task.totalBytes) {
          throw new FatalDownloadError("下载数据不完整（写入字节少于文件总大小），请重试");
        }
        this.markCompleted(task);
        return;
      }

      // 单流模式
      if (task.mode === "single") {
        await this.downloadSingle(task, controller, runId);
        if (isStale()) return;
        if (wasStopped()) throw new AbortErrorLike();
        this.markCompleted(task);
        return;
      }

      // 未知大小且无 Range：单流
      task.mode = "single";
      await this.downloadSingle(task, controller, runId);
      if (isStale()) return;
      if (wasStopped()) throw new AbortErrorLike();
      this.markCompleted(task);
    } catch (err) {
      if (fh) {
        try { await (fh as fsp.FileHandle).close(); } catch {}
        fh = null;
      }
      if (isStale()) return;
      task.running = false;
      task.activeChunks = 0;
      task.controller = undefined;
      task.updatedAt = nowMs();
      task.speedBps = 0;
      if (task.cancelRequested) {
        task.status = "cancelled";
        task.finishedAt = nowMs();
        await this.persistSidecar(task);
        this.emitNow();
      } else if (task.pauseRequested) {
        task.status = "paused";
        await this.persistSidecar(task);
        this.emitNow();
      } else if (err instanceof AbortErrorLike || isAbortError(err)) {
        // 未经 pause/cancel 的意外中止：按暂停处理，可续传
        task.status = "paused";
        await this.persistSidecar(task);
        this.emitNow();
      } else {
        task.status = "failed";
        task.error = friendlyError(err, mode);
        task.finishedAt = nowMs();
        await this.persistSidecar(task);
        this.emitNow();
      }
      this.schedulePump();
      return;
    } finally {
      if (!isStale()) {
        task.running = false;
        task.activeChunks = 0;
        if (task.controller === controller) task.controller = undefined;
      }
      if (fh) {
        try { await (fh as fsp.FileHandle).close(); } catch {}
      }
      this.schedulePump();
    }
  }

  private markCompleted(task: InternalTask): void {
    task.running = false;
    task.activeChunks = 0;
    task.controller = undefined;
    task.status = "completed";
    task.error = undefined;
    task.speedBps = 0;
    task.finishedAt = nowMs();
    task.updatedAt = nowMs();
    if (task.totalBytes > 0) task.receivedBytes = task.totalBytes;
    // 最后一次速度采样
    task.speedHistory.push(0);
    if (task.speedHistory.length > MAX_SPEED_POINTS) task.speedHistory.splice(0, task.speedHistory.length - MAX_SPEED_POINTS);
    void this.removeSidecar(task);
    this.emitNow();
  }

  private async openTarget(task: InternalTask, preallocate: boolean): Promise<fsp.FileHandle> {
    let handle: fsp.FileHandle;
    try {
      handle = await fsp.open(task.savePath, "r+");
    } catch {
      handle = await fsp.open(task.savePath, "w+");
    }
    if (preallocate && task.totalBytes > 0) {
      try { await handle.truncate(task.totalBytes); } catch {}
    }
    return handle;
  }

  // ---------- HTTP 请求（手动跟随重定向，保留 Range） ----------

  private async requestFollow(
    task: InternalTask,
    method: "GET" | "HEAD",
    extraHeaders: Record<string, string>,
    signal: AbortSignal,
  ): Promise<Awaited<ReturnType<typeof undiciRequest>>> {
    let currentUrl = task.url;
    let headers: Record<string, string> = { ...task.headers, ...extraHeaders };
    let origin = new URL(currentUrl).origin;
    const dispatcher = this.getDispatcher();
    const timeout = this.getTimeout();
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      this.assertHostAllowed(task, currentUrl);
      const reqOpts: NonNullable<Parameters<typeof undiciRequest>[1]> = {
        method,
        headers,
        signal,
        headersTimeout: timeout,
        bodyTimeout: timeout,
      };
      if (dispatcher) reqOpts.dispatcher = dispatcher;
      const res = await undiciRequest(currentUrl, reqOpts);
      const status = res.statusCode;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const loc = headerValue(res.headers as Record<string, string | string[] | undefined>, "location");
        try { (res.body as unknown as { dump?: () => Promise<void>; destroy?: () => void }).dump?.().catch(() => {}); } catch {}
        try { (res.body as unknown as { destroy?: () => void }).destroy?.(); } catch {}
        if (!loc) return res;
        let nextUrl: string;
        try { nextUrl = new URL(String(loc), currentUrl).toString(); } catch { return res; }
        this.assertHostAllowed(task, nextUrl);
        const nextOrigin = new URL(nextUrl).origin;
        if (nextOrigin !== origin) {
          // 跨域重定向时不携带 Cookie/Authorization
          const cleaned: Record<string, string> = {};
          for (const [k, v] of Object.entries(headers)) {
            const lk = k.toLowerCase();
            if (lk === "cookie" || lk === "authorization" || lk === "host") continue;
            cleaned[k] = v;
          }
          headers = cleaned;
        }
        origin = nextOrigin;
        currentUrl = nextUrl;
        continue;
      }
      return res;
    }
    throw new Error("too many redirects");
  }

  private async drain(res: { body?: unknown }): Promise<void> {
    const body = res.body as { dump?: () => Promise<void>; destroy?: () => void } | undefined;
    if (!body) return;
    try {
      if (typeof body.dump === "function") {
        await Promise.race([body.dump().catch(() => {}), sleep(2000)]);
      } else {
        body.destroy?.();
      }
    } catch {
      try { body.destroy?.(); } catch {}
    }
  }

  // ---------- 探测 ----------

  /** 逐跳校验下载地址：未显式允许内网时，拒绝本机/私有/链路本地/组播地址（含 IPv4-mapped IPv6） */
  private assertHostAllowed(task: InternalTask, url: string): void {
    if (task.allowPrivateNetwork) return;
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      throw new FatalDownloadError("无效的下载链接格式");
    }
    if (isPrivateHostname(host)) {
      throw new FatalDownloadError(
        "出于安全考虑，当前下载任务不允许访问本机、内网或链路本地地址；请在「扩展与设置」开启「允许直链访问内网地址」后重试。",
      );
    }
  }

  private async probe(task: InternalTask, signal: AbortSignal): Promise<{ totalBytes: number; supportsRange: boolean; fileName?: string }> {
    const timeout = this.getTimeout();
    let fileName: string | undefined;

    // 1) HEAD
    try {
      const headSignal = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
      const res = await this.requestFollow(task, "HEAD", {}, headSignal);
      const ct = headerValue(res.headers as Record<string, string | string[] | undefined>, "content-type");
      const lenRaw = headerValue(res.headers as Record<string, string | string[] | undefined>, "content-length");
      const acceptRanges = String(headerValue(res.headers as Record<string, string | string[] | undefined>, "accept-ranges") || "").toLowerCase();
      const cd = parseContentDisposition(headerValue(res.headers as Record<string, string | string[] | undefined>, "content-disposition"));
      if (cd) fileName = cd;
      await this.drain(res);
      if (res.statusCode >= 200 && res.statusCode < 300 && !isHtmlContentType(ct)) {
        const len = Number(lenRaw);
        if (Number.isFinite(len) && len > 0) {
          return { totalBytes: len, supportsRange: !acceptRanges || acceptRanges.includes("bytes"), fileName };
        }
      }
    } catch (err) {
      if (signal.aborted) throw err;
      // HEAD 失败则继续用 Range GET 探测
    }

    // 2) GET Range: bytes=0-0
    try {
      const probeSignal = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
      const res = await this.requestFollow(task, "GET", { Range: "bytes=0-0" }, probeSignal);
      const status = res.statusCode;
      const h = res.headers as Record<string, string | string[] | undefined>;
      const ct = headerValue(h, "content-type");
      const lenRaw = headerValue(h, "content-length");
      const cd = parseContentDisposition(headerValue(h, "content-disposition"));
      if (cd) fileName = cd;
      if (status === 206) {
        const cr = parseContentRange(headerValue(h, "content-range"));
        await this.drain(res);
        if (cr && cr.start === 0 && cr.end === 0 && cr.total !== null && cr.total > 0) {
          return { totalBytes: cr.total, supportsRange: true, fileName };
        }
        if (cr && cr.total !== null && cr.total >= 0) {
          return { totalBytes: cr.total, supportsRange: true, fileName };
        }
        throw new Error("服务器返回的 Content-Range 格式异常");
      }
      if (status === 200) {
        const len = Number(lenRaw);
        // 200 响应体是完整文件：只取头，立刻销毁流
        try { (res.body as unknown as { destroy?: () => void }).destroy?.(); } catch {}
        if (isHtmlContentType(ct)) {
          throw new FatalDownloadError("下载链接已失效或需要防盗链请求头（服务器返回了 HTML 页面）");
        }
        if (Number.isFinite(len) && len >= 0) {
          return { totalBytes: len, supportsRange: false, fileName };
        }
        return { totalBytes: 0, supportsRange: false, fileName };
      }
      await this.drain(res);
      if (status === 401 || status === 403) {
        throw new FatalDownloadError(`下载链接被拒绝（HTTP ${status}），可能已过期或需要登录凭证`, true);
      }
      if (status === 404 || status === 410) {
        throw new FatalDownloadError(`下载链接不存在或已失效（HTTP ${status}）`);
      }
      if (status >= 500) {
        return { totalBytes: 0, supportsRange: false, fileName };
      }
      throw new FatalDownloadError(`服务器返回异常状态（HTTP ${status}），无法下载`);
    } catch (err) {
      if (signal.aborted) throw err;
      if (err instanceof FatalDownloadError) throw err;
      if (isAbortError(err)) throw err;
      // 退一步：直接按单流 200 尝试（不探测大小）
      return { totalBytes: 0, supportsRange: false, fileName };
    }
  }

  /** 401/403 直链过期时并发共享一次重取链接（单飞），更新任务 URL/防盗链头后从断点续传 */
  private async tryRefreshLink(task: InternalTask, signal: AbortSignal): Promise<boolean> {
    if (!task.refreshLink || signal.aborted || task.pauseRequested || task.cancelRequested) return false;
    // 2 秒内其他分片刚换过新链接，直接复用，避免 N 个分片同时触发 N 次重新解析
    if (Date.now() - task.lastRefreshAt < 2000 && task.refreshCount > 0) return true;
    if (task.refreshCount >= 12) return false;

    if (!task.refreshPromise) {
      task.refreshPromise = (async () => {
        try {
          const fresh = await task.refreshLink!();
          if (!fresh || !fresh.url || !/^https?:\/\//i.test(fresh.url.trim())) return false;
          const nextUrl = fresh.url.trim();
          const { full, safe } = sanitizeHeaders(fresh.headers);
          task.url = nextUrl;
          try { task.urlHost = new URL(nextUrl).host; } catch {}
          task.headers = full;
          task.headersSafe = safe;
          task.refreshCount++;
          task.lastRefreshAt = Date.now();
          task.updatedAt = task.lastRefreshAt;
          return true;
        } catch {
          return false;
        } finally {
          task.refreshPromise = undefined;
        }
      })();
    }

    const ok = await task.refreshPromise;
    if (ok) await sleep(150 + Math.floor(Math.random() * 250), signal);
    return ok;
  }

  // ---------- Range 并发下载 ----------

  private async downloadRanges(task: InternalTask, fh: fsp.FileHandle, controller: AbortController, runId: number): Promise<void> {
    const signal = controller.signal;
    const threadCount = Math.max(1, Math.floor(Number(task.threadsHint) || this.opts.getThreadCount()) || 4);
    const pending = task.ranges.filter((r) => r.done < r.end - r.start + 1);
    if (!pending.length) return;
    let cursor = 0;
    let firstError: unknown = null;
    let rangeIgnored = false;
    let aborted = false;

    const worker = async (): Promise<void> => {
      while (true) {
        if (signal.aborted || task.runSeq !== runId || task.pauseRequested || task.cancelRequested || firstError || rangeIgnored) return;
        const idx = cursor++;
        if (idx >= pending.length) return;
        const range = pending[idx];
        task.activeChunks++;
        try {
          await this.downloadOneRange(task, fh, range, signal);
        } catch (err) {
          if (err instanceof RangeIgnoredError) {
            rangeIgnored = true;
          } else if (isAbortError(err) || signal.aborted) {
            aborted = true;
          } else if (!firstError) {
            firstError = err;
          }
          // 让其他 worker 尽快停下
          try { controller.abort(); } catch {}
          return;
        } finally {
          task.activeChunks = Math.max(0, task.activeChunks - 1);
        }
      }
    };

    const workerCount = Math.min(threadCount, pending.length);
    const workers: Promise<void>[] = [];
    for (let i = 0; i < workerCount; i++) workers.push(worker());
    await Promise.all(workers);

    if (task.runSeq !== runId) return;
    if (rangeIgnored) throw new RangeIgnoredError();
    if (firstError) throw firstError;
    if (task.pauseRequested || task.cancelRequested) return;
    if (aborted && !signal.aborted) {
      throw new Error("下载连接被中断");
    }
  }

  private async downloadOneRange(task: InternalTask, fh: fsp.FileHandle, range: RangeState, signal: AbortSignal): Promise<void> {
    const fullLen = range.end - range.start + 1;
    let lastErr: unknown = null;
    let linkRefreshes = 0;
    for (let attempt = 0; attempt < RANGE_RETRIES; attempt++) {
      if (signal.aborted) throw new AbortErrorLike();
      const from = range.start + range.done;
      if (from > range.end) return;
      let res: Awaited<ReturnType<typeof undiciRequest>> | null = null;
      try {
        res = await this.requestFollow(task, "GET", { Range: `bytes=${from}-${range.end}` }, signal);
        const status = res.statusCode;
        const h = res.headers as Record<string, string | string[] | undefined>;
        const ct = headerValue(h, "content-type");
        if (isHtmlContentType(ct)) {
          await this.drain(res);
          throw new FatalDownloadError("下载链接已失效或需要防盗链请求头（服务器返回了 HTML 页面）");
        }
        if (status === 200) {
          try { (res.body as unknown as { destroy?: () => void }).destroy?.(); } catch {}
          throw new RangeIgnoredError();
        }
        if (status === 206) {
          const cr = parseContentRange(headerValue(h, "content-range"));
          if (!cr || cr.start !== from) {
            await this.drain(res);
            throw new Error("服务器返回的分片区间与请求不一致");
          }
          const serverEnd = Math.min(cr.end, range.end);
          let writePos = from;
          let writtenThisAttempt = 0;
          try {
            for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
              if (signal.aborted) throw new AbortErrorLike();
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              const remaining = serverEnd - writePos + 1;
              if (remaining <= 0) break;
              const allow = Math.min(buf.length, remaining);
              let offset = 0;
              while (offset < allow) {
                const { bytesWritten } = await fh.write(buf, offset, allow - offset, writePos);
                if (!bytesWritten) throw new Error("写入磁盘失败（返回 0 字节）");
                offset += bytesWritten;
                writePos += bytesWritten;
              }
              range.done += allow;
              task.receivedBytes += allow;
              writtenThisAttempt += allow;
              task.updatedAt = nowMs();
              if (writePos > serverEnd) break;
            }
          } catch (streamErr) {
            if (signal.aborted || isAbortError(streamErr) || streamErr instanceof AbortErrorLike) throw streamErr;
            // 流中断：保留已写字节，下一轮从未完成处续传
            lastErr = streamErr;
            try { (res.body as unknown as { destroy?: () => void }).destroy?.(); } catch {}
            if (attempt < RANGE_RETRIES - 1) {
              await sleep(400 * (attempt + 1), signal);
              continue;
            }
            throw streamErr;
          }
          // 读流结束：检查是否写满本次预期
          if (writePos <= serverEnd) {
            lastErr = new Error("连接提前结束，分片未写满");
            if (attempt < RANGE_RETRIES - 1) {
              await sleep(400 * (attempt + 1), signal);
              continue;
            }
            throw lastErr;
          }
          if (range.start + range.done > range.end) {
            range.done = fullLen;
          }
          return;
        }
        // 其他状态码
        const statusCode = status;
        let bodyText = "";
        try { bodyText = await res.body.text(); } catch { try { (res.body as unknown as { destroy?: () => void }).destroy?.(); } catch {} }
        if (statusCode === 401 || statusCode === 403) {
          if (linkRefreshes < 3 && (await this.tryRefreshLink(task, signal))) { linkRefreshes++; attempt--; continue; }
          throw new FatalDownloadError(`下载凭证被拒绝（HTTP ${statusCode}），下载链接可能已过期，请重新解析后再试`, true);
        }
        if (statusCode === 404 || statusCode === 410) {
          throw new FatalDownloadError(`下载链接已失效（HTTP ${statusCode}），请重新解析后再试`);
        }
        if (statusCode === 416) {
          // 请求区间不可满足：若已到文件末尾视为完成，否则失败
          if (from >= range.end) return;
          throw new FatalDownloadError("服务器拒绝分片请求（HTTP 416），文件可能已发生变化");
        }
        lastErr = new Error(`服务器返回 HTTP ${statusCode}${bodyText ? "" : ""}`);
      } catch (err) {
        if (signal.aborted || err instanceof AbortErrorLike || isAbortError(err)) throw new AbortErrorLike();
        if (err instanceof RangeIgnoredError || err instanceof FatalDownloadError) throw err;
        lastErr = err;
        try { (res?.body as unknown as { destroy?: () => void } | undefined)?.destroy?.(); } catch {}
        if (attempt < RANGE_RETRIES - 1) {
          await sleep(400 * (attempt + 1), signal);
          continue;
        }
        throw err;
      }
    }
    throw lastErr || new Error("分片下载失败");
  }

  // ---------- 单流下载（不支持 Range 回退） ----------

  private async downloadSingle(task: InternalTask, controller: AbortController, runId: number): Promise<void> {
    const signal = controller.signal;
    let lastErr: unknown = null;
    let linkRefreshes = 0;
    for (let attempt = 0; attempt < RANGE_RETRIES; attempt++) {
      if (signal.aborted) throw new AbortErrorLike();
      const prevDone = task.ranges[0]?.done || 0;
      let res: Awaited<ReturnType<typeof undiciRequest>> | null = null;
      let fh: fsp.FileHandle | null = null;
      try {
        const extra: Record<string, string> = {};
        if (prevDone > 0 && task.totalBytes > prevDone) extra.Range = `bytes=${prevDone}-`;
        res = await this.requestFollow(task, "GET", extra, signal);
        const status = res.statusCode;
        const h = res.headers as Record<string, string | string[] | undefined>;
        const ct = headerValue(h, "content-type");
        if (isHtmlContentType(ct)) {
          await this.drain(res);
          throw new FatalDownloadError("下载链接已失效或需要防盗链请求头（服务器返回了 HTML 页面）");
        }
        if (status !== 200 && status !== 206) {
          await this.drain(res);
          if (status === 401 || status === 403) {
            if (linkRefreshes < 3 && (await this.tryRefreshLink(task, signal))) { linkRefreshes++; attempt--; continue; }
            throw new FatalDownloadError(`下载凭证被拒绝（HTTP ${status}），下载链接可能已过期`, true);
          }
          if (status === 404 || status === 410) throw new FatalDownloadError(`下载链接不存在或已失效（HTTP ${status}）`);
          throw new Error(`服务器返回 HTTP ${status}`);
        }
        const len = Number(headerValue(h, "content-length"));
        let existing = 0;
        if (status === 206 && prevDone > 0) {
          const cr = parseContentRange(headerValue(h, "content-range"));
          if (!cr || cr.start !== prevDone) {
            await this.drain(res);
            throw new Error("服务器返回的分片区间与请求不一致");
          }
          existing = prevDone;
          if (task.totalBytes <= 0 && cr.total) task.totalBytes = cr.total;
        } else {
          // 200：从头开始，丢弃旧前缀
          existing = 0;
          task.receivedBytes = 0;
          if (Number.isFinite(len) && len >= 0) task.totalBytes = len;
        }
        if (!task.ranges.length) {
          task.ranges = [{ start: 0, end: Math.max(0, task.totalBytes - 1), done: existing }];
        } else {
          task.ranges[0].done = existing;
        }
        task.receivedBytes = existing;

        fh = await this.openTarget(task, false);
        if (existing === 0) {
          try { await fh.truncate(0); } catch {}
        }
        let writePos = existing;
        const expectedTotal = task.totalBytes > 0 ? task.totalBytes : 0;
        for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
          if (signal.aborted) throw new AbortErrorLike();
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          let allow = buf.length;
          if (expectedTotal > 0 && writePos + allow > expectedTotal) allow = Math.max(0, expectedTotal - writePos);
          if (allow <= 0) break;
          let offset = 0;
          while (offset < allow) {
            const { bytesWritten } = await fh.write(buf, offset, allow - offset, writePos);
            if (!bytesWritten) throw new Error("写入磁盘失败");
            offset += bytesWritten;
            writePos += bytesWritten;
          }
          task.receivedBytes += allow;
          task.ranges[0].done = task.receivedBytes;
          task.ranges[0].end = Math.max(task.ranges[0].end, task.receivedBytes - 1);
          task.updatedAt = nowMs();
          if (expectedTotal > 0 && writePos >= expectedTotal) break;
        }
        try { await fh.close(); } catch {}
        fh = null;
        // 未知大小时用已收字节作为总大小
        if (task.totalBytes <= 0 && task.receivedBytes > 0) {
          task.totalBytes = task.receivedBytes;
          task.ranges[0].end = task.receivedBytes - 1;
        }
        if (expectedTotal > 0 && task.receivedBytes < expectedTotal) {
          lastErr = new Error("连接提前结束，文件未下载完整");
          if (attempt < RANGE_RETRIES - 1) {
            await sleep(400 * (attempt + 1), signal);
            // 下一轮若支持 Range 会从断点继续；否则会被截断重下
            continue;
          }
          throw lastErr;
        }
        return;
      } catch (err) {
        if (fh) { try { await fh.close(); } catch {} }
        if (signal.aborted || err instanceof AbortErrorLike || isAbortError(err)) throw new AbortErrorLike();
        if (err instanceof FatalDownloadError || err instanceof RangeIgnoredError) throw err;
        lastErr = err;
        try { (res?.body as unknown as { destroy?: () => void } | undefined)?.destroy?.(); } catch {}
        if (task.runSeq !== runId) return;
        if (attempt < RANGE_RETRIES - 1) {
          // 若已知支持 Range，下轮从断点继续；否则清空进度重下
          await sleep(400 * (attempt + 1), signal);
          continue;
        }
        throw err;
      }
    }
    throw lastErr || new Error("下载失败");
  }
}

class AbortErrorLike extends Error {
  constructor() {
    super("aborted");
    this.name = "AbortError";
  }
}
