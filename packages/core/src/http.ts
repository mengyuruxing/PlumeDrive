/**
 * 统一 HTTP 客户端封装（基于 undici，支持代理、超时、Cookie 合并、重定向）
 * 内置按 scope（网盘+账号）共享的轻量 Pacer：最小请求间隔、429/503 与网络错误指数退避 + 抖动、尊重 Retry-After。
 * 设计参考 rclone lib/pacer（MIT）：令牌槽位预约 + 惩罚冷却窗口，请求本体并发执行。
 */
import { fetch as undiciFetch, ProxyAgent, type Dispatcher } from "undici";

export interface HttpRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array | URLSearchParams | FormData;
  timeoutMs?: number;
  maxRedirects?: number;
  /** 返回原始 ArrayBuffer（二进制场景） */
  responseType?: "auto" | "json" | "text" | "arraybuffer";
  proxy?: string;
  /** 429/503/网络抖动最大自动重试次数（默认 2，设 0 可关闭重试） */
  maxRetries?: number;
  /** 重定向策略：默认 follow；需要逐跳校验目标地址时传 manual 并自行处理 3xx */
  redirect?: "follow" | "manual";
  /** 配合 responseType=arraybuffer 使用：最多读取这么多字节后主动取消响应体，避免整包读入内存 */
  maxBytes?: number;
}

export interface HttpClientOptions {
  proxy?: string;
  /** 共享限速/退避状态的维度（如 "quark:accountId"），同 scope 的多个 HttpClient 实例共用节奏 */
  scopeKey?: string;
  /** 同 scope 两次请求的最小间隔（毫秒），默认 100ms */
  minIntervalMs?: number;
  /** 默认重试次数，默认 2 */
  maxRetries?: number;
  /** 指数退避基数（毫秒），默认 600 */
  baseBackoffMs?: number;
  /** 单次退避上限（毫秒），默认 15000 */
  maxBackoffMs?: number;
}

export interface HttpResponse<T = unknown> {
  status: number;
  ok: boolean;
  url: string;
  headers: Record<string, string>;
  data: T;
}

const proxyAgents = new Map<string, ProxyAgent>();

/**
 * 判断主机名是否属于本机 / 内网 / 链路本地 / 组播等不应被任意直链访问的地址。
 * 处理范围：localhost 等本地主机名、IPv4 私有/保留段、IPv6 回环/唯一本地/链路本地/组播，
 * 以及 Node/WHATWG URL 规范化后的 IPv4-mapped IPv6（如 [::ffff:7f00:1] = 127.0.0.1、[::ffff:a9fe:a9fe] = 169.254.169.254）。
 */
export function isPrivateHostname(hostname: string): boolean {
  const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "metadata" || h === "metadata.google.internal") return true;

  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((n) => n > 255)) return false; // 非法 IPv4 交给 fetch 报错
    const [a, b, c] = octets;
    if (a === 0 || a === 10 || a === 127) return true; // 本网络 / 私有 / 回环
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
    if (a === 169 && b === 254) return true; // 链路本地 / 云元数据 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
    if (a === 192 && b === 168) return true; // 192.168/16
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0/24, 192.0.2/24
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18/15
    if (a === 198 && b === 51 && c === 100) return true; // 198.51.100/24
    if (a === 203 && b === 0 && c === 113) return true; // 203.0.113/24
    if (a >= 224) return true; // 组播与保留地址
    return false;
  }

  if (h.includes(":")) {
    if (h === "::" || h === "::1") return true;
    // IPv4-mapped IPv6：点分形式 ::ffff:127.0.0.1 或 WHATWG URL 规范化后的十六进制形式 ::ffff:7f00:1
    if (h.startsWith("::ffff:")) {
      const rest = h.slice("::ffff:".length);
      if (rest.includes(".")) return isPrivateHostname(rest);
      const mm = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest);
      if (mm) {
        const hi = parseInt(mm[1], 16);
        const lo = parseInt(mm[2], 16);
        const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isPrivateHostname(ipv4);
      }
    }
    if (/^f[cd][0-9a-f]{0,2}:/.test(h)) return true; // fc00::/7 唯一本地地址
    if (/^fe[89ab][0-9a-f]?:/.test(h)) return true; // fe80::/10 链路本地
    if (/^ff[0-9a-f]{2}:/.test(h)) return true; // 组播
    return false;
  }
  return false;
}

export function getProxyAgent(proxy?: string): Dispatcher | undefined {
  const p = proxy?.trim();
  if (!p) return undefined;
  let agent = proxyAgents.get(p);
  if (!agent) {
    agent = new ProxyAgent(p);
    proxyAgents.set(p, agent);
  }
  return agent;
}

export function mergeCookieString(existing: string, setCookieHeaders: string[]): string {
  const map = new Map<string, string>();
  for (const part of (existing || "").split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) map.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
  }
  for (const sc of setCookieHeaders) {
    const first = sc.split(";")[0];
    const idx = first.indexOf("=");
    if (idx > 0) {
      const k = first.slice(0, idx).trim();
      const v = first.slice(idx + 1).trim();
      if (v === "" || v === "deleted") map.delete(k);
      else map.set(k, v);
    }
  }
  return Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
}

/**
 * 请求上下文：替代直接使用全局 fetch / AbortSignal.timeout。
 *  - 测试可以注入 fetchImpl，把「请求哪个地址」变成可观测、可断言的（离线契约测试）；
 *  - 未注入时行为与原先完全一致。
 */
export interface HttpContext {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

let httpContext: HttpContext | undefined;

/** 设置/清除 HTTP 请求上下文（用于测试注入；传 undefined 恢复默认行为） */
export function setHttpContext(ctx: HttpContext | undefined): void {
  httpContext = ctx;
}

export function getHttpContext(): HttpContext | undefined {
  return httpContext;
}

/**
 * 在指定上下文内执行（异步期间生效，结束后自动恢复）。
 * 注意：底层是模块级变量，仅用于测试注入，不支持并发隔离；生产并发场景不要依赖它。
 */
export async function runWithHttpContext<T>(ctx: HttpContext, fn: () => Promise<T>): Promise<T> {
  const prev = httpContext;
  httpContext = ctx;
  try {
    return await fn();
  } finally {
    httpContext = prev;
  }
}

/** 合并「外部可中止信号」与「超时信号」 */
function combineSignals(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!external) return timeout;
  const anyFn = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
  if (typeof anyFn === "function") return anyFn([external, timeout]);
  return timeout;
}

/** fetch 信息被测试替换时返回的「只含探测信息」响应（不下载真实内容） */
export interface HttpProbeResult {
  status: number;
  ok: boolean;
  url: string;
  headers: Record<string, string>;
}

/**
 * 用当前的请求上下文做一次探测（HEAD 优先，失败回退 Range GET）。
 * 测试里注入了 fetchImpl 时只拿到响应头，不会真的请求网络、也不会传输文件内容，
 * 这样「解析直链」这类只需元数据的操作就能离线且快速地跑完。
 * 未注入时直接返回 null，调用方按原逻辑继续。
 */
export async function probeWithHttpContext(url: string, headers: Record<string, string>, timeoutMs = 20000): Promise<HttpProbeResult | null> {
  const ctxNow = httpContext;
  if (!ctxNow?.fetchImpl) return null;
  const attempt = async (method: string, extra: Record<string, string>): Promise<HttpProbeResult> => {
    const resp = await (ctxNow.fetchImpl as typeof fetch)(url, {
      method,
      headers: { ...headers, ...extra },
      redirect: "follow",
      signal: combineSignals(timeoutMs, ctxNow.signal),
    } as never);
    const h: Record<string, string> = {};
    resp.headers.forEach((v, k) => {
      h[k.toLowerCase()] = v;
    });
    try {
      // 丢弃响应体，避免测试注入的 fetch 把整个文件读进内存
      await (resp.body as ReadableStream | null)?.cancel?.();
    } catch {
      /* 忽略 */
    }
    return { status: resp.status, ok: resp.status >= 200 && resp.status < 300, url: resp.url || url, headers: h };
  };
  try {
    const head = await attempt("HEAD", {});
    if (head.status < 400) return head;
  } catch {
    /* HEAD 被拒或网络异常，尝试 Range GET */
  }
  try {
    return await attempt("GET", { Range: "bytes=0-0" });
  } catch {
    return null;
  }
}

/** 流式读取响应体，最多 maxBytes 字节后取消，防止探测请求把整个大文件读进内存 */
async function readResponseLimited(resp: Response, maxBytes: number): Promise<Uint8Array> {
  const body = resp.body as ReadableStream<Uint8Array> | null;
  if (!body || typeof body.getReader !== "function") {
    const buf = new Uint8Array(await resp.arrayBuffer());
    return buf.length > maxBytes ? buf.subarray(0, maxBytes) : buf;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || !value.length) continue;
      const remaining = maxBytes - total;
      const slice = value.length > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.length;
      if (slice.length < value.length) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* 忽略取消异常 */
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

interface PacerState {
  /** 下一个允许发出的槽位时间戳 */
  nextSlotAt: number;
  /** 服务端限流冷却截止（所有该 scope 请求在冷却结束前都要等待） */
  cooldownUntil: number;
  /** 当前基础间隔（遇到限流会临时抬升，成功后逐步回落） */
  intervalMs: number;
  /** 预约链：保证并发请求预约到的槽位互不重叠 */
  chain: Promise<void>;
}

const pacerStates = new Map<string, PacerState>();

function getPacerState(key: string): PacerState {
  let s = pacerStates.get(key);
  if (!s) {
    s = { nextSlotAt: 0, cooldownUntil: 0, intervalMs: 0, chain: Promise.resolve() };
    pacerStates.set(key, s);
  }
  return s;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(value: string | undefined): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.max(0, Math.round(Number(trimmed) * 1000));
  }
  const ts = Date.parse(trimmed);
  if (Number.isFinite(ts)) return Math.max(0, ts - Date.now());
  return null;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function isRetryableNetworkError(err: unknown): boolean {
  const e = err as { name?: string; code?: string; cause?: { code?: string }; message?: string } | null;
  if (!e) return false;
  if (e.name === "TimeoutError" || e.name === "AbortError") return true;
  const code = String(e.code || e.cause?.code || "");
  if (/UND_ERR|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|EPIPE|SOCKET/i.test(code)) return true;
  // undici fetch failed 包装在 TypeError 中
  return e.name === "TypeError" && /fetch failed|terminated|other side closed|network/i.test(String(e.message || ""));
}

export class HttpClient {
  private readonly opts: HttpClientOptions;

  constructor(defaultProxyOrOptions?: string | HttpClientOptions) {
    this.opts = typeof defaultProxyOrOptions === "object" && defaultProxyOrOptions !== null
      ? { ...defaultProxyOrOptions }
      : { proxy: defaultProxyOrOptions };
  }

  private get defaultProxy(): string | undefined {
    return this.opts.proxy;
  }

  withProxy(proxy?: string): HttpClient {
    return new HttpClient({ ...this.opts, proxy: proxy || this.defaultProxy });
  }

  /** 预约一个发送槽位：遵守同 scope 最小间隔与限流冷却，返回本次预约完成后使用的最小间隔 */
  private reserveSlot(state: PacerState, minIntervalMs: number): Promise<void> {
    const slot = state.chain.then(async () => {
      const now = Date.now();
      const earliest = Math.max(state.nextSlotAt, state.cooldownUntil);
      const startAt = Math.max(now, earliest);
      const interval = Math.max(minIntervalMs, state.intervalMs || 0);
      state.nextSlotAt = startAt + interval;
      await sleep(startAt - now);
    });
    state.chain = slot.catch(() => {});
    return slot;
  }

  private noteResult(state: PacerState, baseInterval: number, ok: boolean, retryAfterMs: number | null, baseBackoffMs: number, maxBackoffMs: number, attempt: number): void {
    if (ok) {
      state.intervalMs = Math.max(baseInterval, Math.round((state.intervalMs || baseInterval) * 0.7));
      state.nextSlotAt = Math.min(state.nextSlotAt, Date.now() + state.intervalMs);
      return;
    }
    // 失败退避：优先 Retry-After，其次指数退避 + 抖动；同时抬高整个 scope 的节奏并设置冷却窗口
    const exp = Math.min(maxBackoffMs, baseBackoffMs * Math.pow(2, Math.min(attempt, 6)));
    const jitter = Math.floor(Math.random() * Math.min(500, exp * 0.25 + 50));
    const backoff = retryAfterMs !== null ? Math.min(maxBackoffMs * 2, Math.max(retryAfterMs, 200)) : exp + jitter;
    state.cooldownUntil = Math.max(state.cooldownUntil, Date.now() + Math.min(backoff, maxBackoffMs * 2));
    state.intervalMs = Math.min(2000, Math.max(state.intervalMs || baseInterval, baseInterval * Math.pow(2, Math.min(attempt + 1, 4))));
  }

  async request<T = unknown>(url: string, opts: HttpRequestOptions = {}): Promise<HttpResponse<T>> {
    const {
      method = "GET",
      headers = {},
      body,
      timeoutMs = 30000,
      responseType = "auto",
      proxy,
      redirect = "follow",
      maxBytes,
    } = opts;

    const maxRetries = Math.max(0, Math.min(8, opts.maxRetries ?? this.opts.maxRetries ?? 2));
    const baseInterval = Math.max(0, this.opts.minIntervalMs ?? 120);
    const baseBackoffMs = Math.max(100, this.opts.baseBackoffMs ?? 600);
    const maxBackoffMs = Math.max(baseBackoffMs, this.opts.maxBackoffMs ?? 15000);
    const scopeKey = this.opts.scopeKey;
    let state: PacerState | undefined;
    try {
      const key = scopeKey || `host:${new URL(url).host}`;
      state = getPacerState(key);
    } catch {
      state = undefined;
    }

    const dispatcher = getProxyAgent(proxy || this.defaultProxy);
    let lastError: unknown = null;
    const ctxNow = httpContext;
    const doFetch: typeof fetch = ctxNow?.fetchImpl || (undiciFetch as unknown as typeof fetch);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (state && (baseInterval > 0 || state.intervalMs > 0 || state.cooldownUntil > Date.now())) {
        await this.reserveSlot(state, baseInterval);
      }

      try {
        const resp = await doFetch(url, {
          method,
          headers,
          body: body as never,
          ...(dispatcher ? { dispatcher } : {}),
          redirect,
          signal: combineSignals(timeoutMs, ctxNow?.signal),
        } as never);

        const setCookies =
          (resp.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
        const h: Record<string, string> = {};
        resp.headers.forEach((v, k) => { h[k.toLowerCase()] = v; });
        if (setCookies.length) h["set-cookie"] = setCookies.join("; ");

        let data: unknown;
        if (responseType === "arraybuffer") {
          data = maxBytes && maxBytes > 0 ? await readResponseLimited(resp, maxBytes) : await resp.arrayBuffer();
        } else {
          const text = await resp.text();
          if (responseType === "text") {
            data = text;
          } else {
            const ct = (h["content-type"] || "").toLowerCase();
            if (ct.includes("json") || text.trim().startsWith("{") || text.trim().startsWith("[")) {
              try { data = JSON.parse(text); } catch { data = text; }
            } else {
              data = text;
            }
          }
        }

        const result: HttpResponse<T> = {
          status: resp.status,
          ok: resp.status >= 200 && resp.status < 300,
          url: resp.url || url,
          headers: h,
          data: data as T,
        };

        const retryAfterMs = parseRetryAfterMs(h["retry-after"]);
        if (isRetryableStatus(resp.status) && attempt < maxRetries) {
          if (state) this.noteResult(state, baseInterval, false, retryAfterMs, baseBackoffMs, maxBackoffMs, attempt);
          continue;
        }
        if (state) this.noteResult(state, baseInterval, !isRetryableStatus(resp.status), retryAfterMs, baseBackoffMs, maxBackoffMs, attempt);
        return result;
      } catch (err) {
        lastError = err;
        if (!isRetryableNetworkError(err) || attempt >= maxRetries) throw err;
        if (state) this.noteResult(state, baseInterval, false, null, baseBackoffMs, maxBackoffMs, attempt);
      }
    }

    throw lastError || new Error("HTTP 请求重试耗尽");
  }

  async getJson<T = any>(url: string, headers?: Record<string, string>, timeoutMs = 30000): Promise<T> {
    const r = await this.request<T>(url, { headers, timeoutMs, responseType: "json" });
    return r.data;
  }

  async postJson<T = any>(
    url: string,
    payload: unknown,
    headers?: Record<string, string>,
    timeoutMs = 30000,
  ): Promise<T> {
    const r = await this.request<T>(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(headers || {}) },
      body: JSON.stringify(payload),
      timeoutMs,
      responseType: "json",
    });
    return r.data;
  }
}

export function cookieHeaderFromRecord(record: Record<string, string>): string {
  return Object.entries(record)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

export function maskSecret(value?: string, keep = 4): string {
  if (!value) return "未设置";
  if (value.length <= keep * 2) return `${value.slice(0, 2)}••••`;
  return `${value.slice(0, keep)}••••${value.slice(-keep)}`;
}

export const defaultHttp = new HttpClient();
