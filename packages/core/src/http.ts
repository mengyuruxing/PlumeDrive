/**
 * 统一 HTTP 客户端封装（基于 undici，支持代理、超时、Cookie 合并、重定向）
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
}

export interface HttpResponse<T = unknown> {
  status: number;
  ok: boolean;
  url: string;
  headers: Record<string, string>;
  data: T;
}

const proxyAgents = new Map<string, ProxyAgent>();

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

export class HttpClient {
  constructor(private defaultProxy?: string) {}

  withProxy(proxy?: string): HttpClient {
    return new HttpClient(proxy || this.defaultProxy);
  }

  async request<T = unknown>(url: string, opts: HttpRequestOptions = {}): Promise<HttpResponse<T>> {
    const {
      method = "GET",
      headers = {},
      body,
      timeoutMs = 30000,
      responseType = "auto",
      proxy,
    } = opts;

    const dispatcher = getProxyAgent(proxy || this.defaultProxy);
    const resp = await undiciFetch(url, {
      method,
      headers,
      body: body as never,
      dispatcher,
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });

    const setCookies =
      (resp.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
    const h: Record<string, string> = {};
    resp.headers.forEach((v, k) => { h[k.toLowerCase()] = v; });
    if (setCookies.length) h["set-cookie"] = setCookies.join("; ");

    let data: unknown;
    if (responseType === "arraybuffer") {
      data = await resp.arrayBuffer();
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

    return {
      status: resp.status,
      ok: resp.status >= 200 && resp.status < 300,
      url: resp.url || url,
      headers: h,
      data: data as T,
    };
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
