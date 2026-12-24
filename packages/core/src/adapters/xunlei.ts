import { createHash, randomBytes } from "node:crypto";
import type {
  DownloadLinkInfo,
  ProviderMeta,
  RemoteFile,
  SaveShareResult,
  ShareContext,
  StoredAccount,
} from "../types.js";
import { AdapterError, type AdapterContext, type NetdiskAdapter } from "./base.js";

const AUTH_BASE = "https://xluser-ssl.xunlei.com";
const PAN_BASE = "https://api-pan.xunlei.com";
const SHARE_PAGE_BASE = "https://pan.xunlei.com";

const WEB_CLIENT_ID = "Xqp0kJBXWhwaTpB6";
const WEB_CLIENT_VERSION = "1.93.10";
const WEB_PACKAGE_NAME = "pan.xunlei.com";
const WEB_TTL_MS = 270_000;

const APP_CLIENT_ID = "Xp6vsxz_7IYVw2BB";
const APP_CLIENT_SECRET = "Xp6vsy4tN9toTVdMSpomVdXpRmES";
const APP_CLIENT_VERSION = "8.31.0.9726";
const APP_PACKAGE_NAME = "com.xunlei.downloadprovider";
const APP_KEY = "34a062aaa22f906fca4fefe9fb3a3021";

const APP_UA =
  "ANDROID-com.xunlei.downloadprovider/8.31.0.9726 netWorkType/5G appid/40 " +
  "deviceName/Xiaomi_M2004j7ac deviceModel/M2004J7AC OSVersion/12 protocolVersion/301 " +
  "platformVersion/10 sdkVersion/512000 Oauth2Client/0.9 (Linux 4_14_186-perf-gddfs8vbb238b) (JAVA 0)";
const WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/131.0.0.0 Safari/537.36";
const PAN_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

const APP_CAPTCHA_SALTS = [
  "9uJNVj/wLmdwKrJaVj/omlQ",
  "Oz64Lp0GigmChHMf/6TNfxx7O9PyopcczMsnf",
  "Eb+L7Ce+Ej48u",
  "jKY0",
  "ASr0zCl6v8W4aidjPK5KHd1Lq3t+vBFf41dqv5+fnOd",
  "wQlozdg6r1qxh0eRmt3QgNXOvSZO6q/GXK",
  "gmirk+ciAvIgA/cxUUCema47jr/YToixTT+Q6O",
  "5IiCoM9B1/788ntB",
  "P07JH0h6qoM6TSUAK2aL9T5s2QBVeY9JWvalf",
  "+oK0AN",
];

const WEB_CAPTCHA_SALTS = [
  "DVM8BRQfJWDsIE0JbH5GCUM0z0jU1yGymBTj4Eyloazv1F+w0G7ig",
  "T",
  "a1fUxfjOO1/dW++DpGupRgw9P93L",
  "aktKbp+/lQc3MvlMHIupt65LjAgJOL6ttMFvTKK+7+WKubSf9rT",
  "SB/ne9FQUnQmWz4Wuv9KqKfGOBOCUubpHpECxOHfD4hNoMclYA2Yq",
  "sOZFBQ8IMFy3OFjAIf/eA65iqFvS9TIKzLyrhiT6",
  "ZhJdLgL7MGh2GanboB0yk",
  "Osf",
  "v",
];

const TEMP_DIR_NAME = "PlumeDrive临时转存";
const MAX_PAGES = 100;

type CaptchaKind = "web" | "app";

interface Credentials {
  accessToken: string;
  refreshToken: string;
  deviceId: string;
  captchaToken: string;
  rawCookie: string;
  sessionId: string;
  preferWebCaptcha: boolean;
}

interface CachedCaptcha {
  token: string;
  expiresAt: number;
  kind: CaptchaKind;
}

const captchaCache = new Map<string, CachedCaptcha>();
const tokenRefreshCache = new Map<string, { accessToken: string; refreshToken: string }>();
const sessionExchangeCache = new Map<string, Promise<Credentials | null>>();

function md5Hex(input: string): string {
  return createHash("md5").update(input, "utf8").digest("hex");
}

function sha1Hex(input: string): string {
  return createHash("sha1").update(input, "utf8").digest("hex");
}

function randomHex(bytes = 16): string {
  return randomBytes(bytes).toString("hex");
}

const fallbackDeviceId = randomHex(16);
const guestDeviceId = randomHex(16);

function buildDeviceSign(deviceId: string): string {
  const base = `${deviceId}${APP_PACKAGE_NAME}40${APP_KEY}`;
  return `div101.${deviceId}${md5Hex(sha1Hex(base))}`;
}

function decodeJwtPayload(token: string): Record<string, any> | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

function jwtExpMs(token: string): number {
  const exp = Number(decodeJwtPayload(token)?.exp || 0);
  return exp > 0 ? exp * 1000 : 0;
}

function stripBearer(value: string): string {
  return value.trim().replace(/^Bearer\s+/i, "").trim();
}

function isValidToken(value: string): boolean {
  return (
    value.length >= 16 &&
    value.length <= 16384 &&
    /^[A-Za-z0-9._~+/=-]+$/.test(value) &&
    value !== "null" &&
    value !== "undefined"
  );
}

function normalizeDeviceId(value: string): string {
  if (!value) return "";
  let d = value.trim();
  try {
    d = decodeURIComponent(d);
  } catch {
    // ignore malformed URI encoding
  }
  if (d.includes(".") && d.length > 32) {
    const second = d.split(".")[1] || "";
    if (second.length >= 32) d = second.slice(0, 32);
  }
  return d || value.trim();
}

function parseCookiePairs(raw: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    let val = part.slice(idx + 1).trim();
    try {
      val = decodeURIComponent(val);
    } catch {
      // keep raw value
    }
    map.set(key, val);
  }
  return map;
}

function extractTokensFromJson(input: unknown): Partial<Credentials> | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  let obj = input as Record<string, any>;
  for (let i = 0; i < 2; i++) {
    if (obj.access_token || obj.accessToken) break;
    const next = obj.credentials || obj.token || obj.data;
    if (!next || typeof next !== "object") break;
    obj = next;
  }
  const accessToken = String(obj.access_token || obj.accessToken || "").trim();
  const refreshToken = String(obj.refresh_token || obj.refreshToken || "").trim();
  if (!accessToken && !refreshToken) return null;
  return {
    accessToken: stripBearer(accessToken),
    refreshToken,
    deviceId: normalizeDeviceId(String(obj.device_id || obj.deviceId || "")),
    captchaToken: String(obj.captcha_token || obj.captchaToken || "").trim(),
  };
}

function parseCredentialText(text: string): Partial<Credentials> | null {
  let t = text.trim();
  if (!t) return null;
  if (t.startsWith('"')) {
    try {
      const unwrapped = JSON.parse(t);
      if (typeof unwrapped === "string") t = unwrapped.trim();
    } catch {
      // keep original
    }
  }
  if (t.startsWith("{")) {
    try {
      return extractTokensFromJson(JSON.parse(t));
    } catch {
      return null;
    }
  }
  if (!t.includes("=") && isValidToken(stripBearer(t))) {
    return { accessToken: stripBearer(t) };
  }
  return null;
}

function baseCredentials(ctx: AdapterContext): Credentials {
  const account = ctx.account;
  const secret = account?.secret || {};
  const rawCookie = secret.cookie?.trim() || "";
  const pairs = rawCookie ? parseCookiePairs(rawCookie) : new Map<string, string>();

  let accessToken = stripBearer(secret.accessToken || secret.token || "");
  let refreshToken = secret.refreshToken?.trim() || "";
  let captchaToken = secret.captchaToken?.trim() || "";
  let deviceId = normalizeDeviceId(secret.deviceId || String(account?.extra?.deviceId || ""));
  let preferWebCaptcha = secret.authType === "webToken" || account?.extra?.authType === "webToken";

  const cookieJson = rawCookie ? parseCredentialText(rawCookie) : null;
  if (cookieJson) {
    accessToken = accessToken || cookieJson.accessToken || "";
    refreshToken = refreshToken || cookieJson.refreshToken || "";
    captchaToken = captchaToken || cookieJson.captchaToken || "";
    deviceId = deviceId || cookieJson.deviceId || "";
    if (cookieJson.accessToken) preferWebCaptcha = true;
  }

  // YunX 网页登录桥接会把 localStorage 凭据分片写进 yunx_xl_cred_* Cookie
  const bridgeCount = Number(pairs.get("yunx_xl_cred_n") || 0);
  if (!accessToken && bridgeCount > 0 && bridgeCount <= 32) {
    let joined = "";
    for (let i = 0; i < bridgeCount; i++) joined += pairs.get(`yunx_xl_cred_${i}`) || "";
    const fromBridge = parseCredentialText(joined);
    if (fromBridge?.accessToken) {
      accessToken = fromBridge.accessToken;
      refreshToken = refreshToken || fromBridge.refreshToken || "";
      captchaToken = captchaToken || fromBridge.captchaToken || "";
      deviceId = deviceId || fromBridge.deviceId || "";
      preferWebCaptcha = true;
    }
  }

  if (!accessToken) {
    const cookieToken = pairs.get("access_token") || pairs.get("token") || "";
    if (isValidToken(cookieToken)) {
      accessToken = cookieToken;
      preferWebCaptcha = true;
    }
    for (const [, value] of pairs) {
      if (!accessToken && value.startsWith("{") && value.includes("access_token")) {
        try {
          const parsed = extractTokensFromJson(JSON.parse(value));
          if (parsed?.accessToken) {
            accessToken = parsed.accessToken;
            refreshToken = refreshToken || parsed.refreshToken || "";
            deviceId = deviceId || parsed.deviceId || "";
            preferWebCaptcha = true;
          }
        } catch {
          // not a credential JSON cookie
        }
      }
    }
  }

  if (!refreshToken) refreshToken = pairs.get("refresh_token") || "";
  if (!captchaToken) captchaToken = pairs.get("captcha_token") || "";
  if (!deviceId) deviceId = normalizeDeviceId(pairs.get("deviceid") || "");

  const sessionId = pairs.get("sessionid") || pairs.get("pan_auth") || "";
  const jwt = accessToken ? decodeJwtPayload(accessToken) : null;
  const tokenClientId = String(jwt?.client_id || jwt?.azp || "");
  if (tokenClientId === APP_CLIENT_ID) preferWebCaptcha = false;
  else if (tokenClientId === WEB_CLIENT_ID) preferWebCaptcha = true;

  if (!deviceId) deviceId = account ? fallbackDeviceId : guestDeviceId;

  return {
    accessToken,
    refreshToken,
    deviceId,
    captchaToken,
    rawCookie,
    sessionId,
    preferWebCaptcha,
  };
}

function cacheKeyFor(ctx: AdapterContext, creds: Credentials): string {
  return `${ctx.account?.id || "anon"}:${creds.deviceId}`;
}

function applyTokens(
  account: StoredAccount | undefined,
  creds: Credentials,
  tokens: { accessToken: string; refreshToken?: string },
): Credentials {
  const next: Credentials = {
    ...creds,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken || creds.refreshToken,
  };
  if (account) {
    try {
      account.secret.accessToken = next.accessToken;
      if (next.refreshToken) account.secret.refreshToken = next.refreshToken;
    } catch {
      // read-only account snapshot
    }
  }
  return next;
}

async function refreshAccessToken(
  ctx: AdapterContext,
  creds: Credentials,
): Promise<{ accessToken: string; refreshToken: string } | null> {
  if (!creds.refreshToken) return null;
  const cacheKey = `${creds.refreshToken}:${creds.preferWebCaptcha ? "web" : "app"}`;
  const cached = tokenRefreshCache.get(cacheKey);
  if (cached) return cached;

  const attempts: Array<"web" | "app"> = creds.preferWebCaptcha ? ["web", "app"] : ["app", "web"];
  for (const kind of attempts) {
    try {
      const headers: Record<string, string> =
        kind === "web"
          ? {
              "Content-Type": "application/json",
              "X-Device-Id": creds.deviceId,
              "X-Client-Id": WEB_CLIENT_ID,
              Origin: SHARE_PAGE_BASE,
              Referer: `${SHARE_PAGE_BASE}/`,
              "User-Agent": WEB_UA,
            }
          : {
              "Content-Type": "application/x-www-form-urlencoded",
              "X-Device-Id": creds.deviceId,
              "X-Client-Id": APP_CLIENT_ID,
              "User-Agent": APP_UA,
            };
      const body =
        kind === "web"
          ? JSON.stringify({
              grant_type: "refresh_token",
              client_id: WEB_CLIENT_ID,
              refresh_token: creds.refreshToken,
            })
          : `grant_type=refresh_token&client_id=${encodeURIComponent(APP_CLIENT_ID)}&client_secret=${encodeURIComponent(APP_CLIENT_SECRET)}&refresh_token=${encodeURIComponent(creds.refreshToken)}`;
      const res = await ctx.http.request<any>(`${AUTH_BASE}/v1/auth/token`, {
        method: "POST",
        headers,
        body,
        responseType: "json",
        timeoutMs: 20000,
      });
      const data: any = res.data || {};
      const at = String(data.access_token || data.accessToken || "");
      const rt = String(data.refresh_token || data.refreshToken || creds.refreshToken);
      if (res.ok && at) {
        const pair = { accessToken: at, refreshToken: rt };
        tokenRefreshCache.set(cacheKey, pair);
        creds.preferWebCaptcha = kind === "web";
        return pair;
      }
    } catch {
      // try the other OAuth client form
    }
  }
  return null;
}

async function exchangeSessionId(
  ctx: AdapterContext,
  creds: Credentials,
): Promise<Credentials | null> {
  if (!creds.sessionId) return null;
  const key = `${creds.deviceId}:${creds.sessionId}`;
  let pending = sessionExchangeCache.get(key);
  if (!pending) {
    pending = (async () => {
      try {
        const captcha = await initCaptcha(ctx, "app", creds.deviceId, "POST:/auth/signin/token", "");
        const headers: Record<string, string> = {
          "User-Agent": APP_UA,
          Accept: "application/json;charset=UTF-8",
          "Content-Type": "application/json",
          "X-Client-Id": APP_CLIENT_ID,
          "X-Device-Id": creds.deviceId,
          "X-Client-Version": APP_CLIENT_VERSION,
        };
        if (captcha?.token) headers["X-Captcha-Token"] = captcha.token;
        const res = await ctx.http.request<any>(`${AUTH_BASE}/v1/auth/signin/token`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            client_id: APP_CLIENT_ID,
            client_secret: APP_CLIENT_SECRET,
            provider: "access_end_point_token",
            signin_token: creds.sessionId,
          }),
          responseType: "json",
          timeoutMs: 20000,
        });
        const at = String(res.data?.access_token || res.data?.accessToken || "");
        if (!res.ok || !at) return null;
        const rt = String(res.data?.refresh_token || res.data?.refreshToken || "");
        tokenRefreshCache.set(`${creds.sessionId}:session`, { accessToken: at, refreshToken: rt });
        return {
          ...creds,
          accessToken: at,
          refreshToken: rt,
          preferWebCaptcha: false,
        };
      } catch {
        return null;
      } finally {
        setTimeout(() => sessionExchangeCache.delete(key), 30_000).unref?.();
      }
    })();
    sessionExchangeCache.set(key, pending);
  }
  return pending;
}

async function getUsableCredentials(ctx: AdapterContext, allowExchange: boolean): Promise<Credentials> {
  const base = baseCredentials(ctx);
  const cachedKey = `${base.sessionId || base.rawCookie}:${base.deviceId}`;
  const sessionCached = tokenRefreshCache.get(`${cachedKey}:resolved`);
  let creds = sessionCached
    ? { ...base, accessToken: sessionCached.accessToken, refreshToken: sessionCached.refreshToken || base.refreshToken }
    : base;

  if (!creds.accessToken && allowExchange && creds.sessionId) {
    const exchanged = await exchangeSessionId(ctx, creds);
    if (exchanged) {
      tokenRefreshCache.set(`${cachedKey}:resolved`, {
        accessToken: exchanged.accessToken,
        refreshToken: exchanged.refreshToken,
      });
      creds = exchanged;
    }
  }

  const exp = creds.accessToken ? jwtExpMs(creds.accessToken) : 0;
  if (creds.accessToken && exp > 0 && exp - Date.now() <= 60_000 && creds.refreshToken) {
    const refreshed = await refreshAccessToken(ctx, creds);
    if (refreshed) {
      creds = { ...creds, accessToken: refreshed.accessToken, refreshToken: refreshed.refreshToken };
      tokenRefreshCache.set(`${cachedKey}:resolved`, refreshed);
      creds = applyTokens(ctx.account, creds, refreshed);
    }
  }
  return creds;
}

function requireAccessToken(ctx: AdapterContext, creds: Credentials): string {
  if (creds.accessToken) return creds.accessToken;
  throw new AdapterError(
    "AUTH_REQUIRED",
    "请先登录迅雷账号（支持浏览器登录、粘贴 localStorage 凭据 JSON 或 access_token），匿名状态只能浏览分享目录。",
  );
}

function computeCaptchaSign(kind: CaptchaKind, deviceId: string, ts: string): string {
  const salts = kind === "web" ? WEB_CAPTCHA_SALTS : APP_CAPTCHA_SALTS;
  let h =
    kind === "web"
      ? `${WEB_CLIENT_ID}${WEB_CLIENT_VERSION}pan.xunlei.com${deviceId}${ts}`
      : `${APP_CLIENT_ID}${APP_CLIENT_VERSION}${APP_PACKAGE_NAME}${deviceId}${ts}`;
  for (const salt of salts) h = md5Hex(h + salt);
  return `1.${h}`;
}

async function initCaptcha(
  ctx: AdapterContext,
  kind: CaptchaKind,
  deviceId: string,
  action: string,
  oldToken: string,
  userId = "",
): Promise<CachedCaptcha | null> {
  const ts = String(Date.now());
  try {
    if (kind === "web") {
      const body = {
        client_id: WEB_CLIENT_ID,
        action,
        device_id: deviceId,
        meta: {
          username: "",
          phone_number: "",
          email: "",
          package_name: WEB_PACKAGE_NAME,
          client_version: WEB_CLIENT_VERSION,
          captcha_sign: computeCaptchaSign("web", deviceId, ts),
          timestamp: ts,
          user_id: userId,
        },
      };
      const res = await ctx.http.request<any>(`${AUTH_BASE}/v1/shield/captcha/init`, {
        method: "POST",
        headers: {
          Accept: "*/*",
          "Content-Type": "text/plain;charset=UTF-8",
          Origin: SHARE_PAGE_BASE,
          Referer: `${SHARE_PAGE_BASE}/`,
          "User-Agent": WEB_UA,
        },
        body: JSON.stringify(body),
        responseType: "json",
        timeoutMs: 15000,
      });
      const token = String(res.data?.captcha_token || "");
      if (!res.ok || !token) return null;
      return { token, expiresAt: Date.now() + WEB_TTL_MS, kind: "web" };
    }

    const body = {
      client_id: APP_CLIENT_ID,
      action,
      device_id: deviceId,
      redirect_uri: "xlaccsdk01://xunlei.com/callback?state=harbor",
      meta: {
        client_version: APP_CLIENT_VERSION,
        package_name: APP_PACKAGE_NAME,
        timestamp: ts,
        captcha_sign: computeCaptchaSign("app", deviceId, ts),
        user_id: userId,
      },
      captcha_token: oldToken,
    };
    const res = await ctx.http.request<any>(`${AUTH_BASE}/v1/shield/captcha/init`, {
      method: "POST",
      headers: {
        "User-Agent": APP_UA,
        Accept: "application/json;charset=UTF-8",
        "Content-Type": "application/json",
        "X-Client-Id": APP_CLIENT_ID,
        "X-Device-Id": deviceId,
        "X-Client-Version": APP_CLIENT_VERSION,
      },
      body: JSON.stringify(body),
      responseType: "json",
      timeoutMs: 15000,
    });
    const token = String(res.data?.captcha_token || "");
    if (!res.ok || !token) return null;
    return { token, expiresAt: Date.now() + 25 * 60_000, kind: "app" };
  } catch {
    return null;
  }
}

function panHeaders(
  creds: Credentials,
  accessToken: string,
  captchaToken: string,
  captchaKind: CaptchaKind,
  anonymous: boolean,
  deviceSign: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent": PAN_UA,
    "X-Device-Id": creds.deviceId,
    "X-Client-Id": captchaKind === "web" ? WEB_CLIENT_ID : APP_CLIENT_ID,
    "X-Client-Version": APP_CLIENT_VERSION,
    "x-device-sign": deviceSign,
    "Content-Type": "application/json",
    Origin: SHARE_PAGE_BASE,
    Referer: `${SHARE_PAGE_BASE}/`,
  };
  if (!anonymous && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (!anonymous && captchaToken) headers["X-Captcha-Token"] = captchaToken;
  return headers;
}

function sanitizeMessage(text: string): string {
  return text
    .replace(/Cookie\s*[:=]\s*[^\s;]+/gi, "Cookie=***")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer ***")
    .slice(0, 240);
}

interface PanCallOptions {
  method?: string;
  body?: unknown;
  auth?: "required" | "optional" | "anonymous";
  action?: string;
}

async function panFetch(ctx: AdapterContext, pathAndQuery: string, opts: PanCallOptions = {}): Promise<any> {
  const method = opts.method || (opts.body !== undefined ? "POST" : "GET");
  const action = opts.action || `${method}:${pathAndQuery.split("?")[0]}`;
  const mode = opts.auth || "required";

  let creds = await getUsableCredentials(ctx, mode !== "anonymous");
  if (mode === "required" && !creds.accessToken) {
    requireAccessToken(ctx, creds);
  }

  const anonymous = mode === "anonymous" || !creds.accessToken;
  const userId = String(decodeJwtPayload(creds.accessToken)?.sub || "");
  let kind: CaptchaKind = anonymous ? "app" : creds.preferWebCaptcha ? "web" : "app";
  const deviceSign = buildDeviceSign(creds.deviceId);
  const triedKinds = new Set<CaptchaKind>();
  let forceAnonCaptcha = false;

  for (let attempt = 0; attempt < 4; attempt++) {
    const captchaKey = `${creds.deviceId}:${kind}:${action}`;
    let cached = captchaCache.get(captchaKey);
    if ((!anonymous || forceAnonCaptcha) && (!cached || cached.expiresAt <= Date.now() + 15_000)) {
      triedKinds.add(kind);
      const fresh =
        (await initCaptcha(ctx, kind, creds.deviceId, action, creds.captchaToken || cached?.token || "", userId)) ||
        (kind === "web" ? await initCaptcha(ctx, "app", creds.deviceId, action, cached?.token || "", userId) : null);
      if (fresh) {
        captchaCache.set(captchaKey, fresh);
        cached = fresh;
        kind = fresh.kind;
      }
    }
    if (!anonymous && kind === "web" && !triedKinds.has("web")) triedKinds.add("web");

    // 匿名请求按需附带 captcha 时同样不带 Authorization（panHeaders 由 accessToken 非空决定，这里覆盖）
    const headers = panHeaders(
      creds,
      creds.accessToken,
      cached?.token || (!anonymous ? creds.captchaToken : ""),
      kind,
      anonymous,
      deviceSign,
    );
    if (anonymous) {
      delete headers.Authorization;
      if (forceAnonCaptcha && cached?.token) headers["X-Captcha-Token"] = cached.token;
    }

    let res;
    try {
      res = await ctx.http.request<any>(`${PAN_BASE}${pathAndQuery}`, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        responseType: "json",
        timeoutMs: 25000,
      });
    } catch (e: any) {
      throw new AdapterError("XUNLEI_NETWORK_ERROR", `迅雷接口网络请求失败：${sanitizeMessage(String(e?.message || e))}`);
    }

    const data: any = res.data || {};
    const errCode = typeof data === "object" ? String(data.error || data.error_code || "") : "";
    const errText = JSON.stringify(data || {}).slice(0, 500);
    const captchaInvalid = errCode === "captcha_invalid" || errText.includes("client_id not match");
    const unauthenticated = res.status === 401 || errCode === "unauthenticated";

    if (res.ok && !errCode) {
      return data?.data && typeof data.data === "object" ? data.data : data;
    }

    if (!anonymous && captchaInvalid && attempt < 3) {
      captchaCache.delete(`${creds.deviceId}:${kind}:${action}`);
      const other: CaptchaKind = kind === "web" ? "app" : "web";
      if (!triedKinds.has(other) || attempt >= 1) kind = other;
      continue;
    }

    if (!anonymous && unauthenticated && attempt === 0) {
      if (creds.refreshToken) {
        const refreshed = await refreshAccessToken(ctx, creds);
        if (refreshed) {
          creds = { ...creds, accessToken: refreshed.accessToken, refreshToken: refreshed.refreshToken };
          continue;
        }
      }
      throw new AdapterError("AUTH_REQUIRED", "迅雷登录已过期，请重新登录迅雷账号后再试。");
    }

    // 匿名分享接口一般无需验证码；个别风控响应要求 captcha 时补一次带 captcha 的匿名请求
    if (anonymous && captchaInvalid && attempt === 0) {
      captchaCache.delete(`${creds.deviceId}:app:${action}`);
      forceAnonCaptcha = true;
      kind = "app";
      continue;
    }

    if (unauthenticated && mode !== "anonymous") {
      throw new AdapterError("AUTH_REQUIRED", "请先登录迅雷账号后再执行此操作（当前凭证未通过验证）。");
    }

    const rawMsg =
      (typeof data === "object" && String(data.error_description || data.message || data.error || "")) || "";
    const msg = sanitizeMessage(rawMsg || `HTTP ${res.status}`);
    if (res.status === 401 || res.status === 403) {
      throw new AdapterError("AUTH_REQUIRED", `迅雷接口拒绝访问：${msg}`);
    }
    throw new AdapterError("XUNLEI_API_ERROR", `迅雷接口请求失败：${msg}`);
  }

  throw new AdapterError("XUNLEI_API_ERROR", "迅雷接口请求重试后仍失败，请稍后重试或重新登录账号。");
}

function mapFile(item: any): RemoteFile {
  const kind = String(item?.kind || "");
  const isDir = kind === "drive#folder" || item?.is_dir === true || item?.type === "folder";
  const modified = item?.modified_time ? Date.parse(String(item.modified_time)) : NaN;
  const links = item?.links && typeof item.links === "object" ? item.links : undefined;
  const directUrl =
    links?.["application/octet-stream"]?.url || item?.web_content_link || undefined;
  return {
    id: String(item?.id || ""),
    parentId: item?.parent_id ? String(item.parent_id) : undefined,
    name: String(item?.name || "未命名"),
    isDir,
    size: Number(item?.size || 0) || 0,
    mimeType: item?.mime_type ? String(item.mime_type) : undefined,
    modifiedAt: Number.isFinite(modified) ? modified : undefined,
    provider: "xunlei",
    meta: {
      kind,
      fileId: String(item?.id || ""),
      ...(directUrl ? { webContentLink: String(directUrl) } : {}),
    },
  };
}

function checkShareStatus(data: any): void {
  const status = String(data?.share_status || "");
  if (status === "PASS_CODE_EMPTY" || status === "PASS_CODE_NEED") {
    throw new AdapterError("PASS_CODE_REQUIRED", "该迅雷分享需要提取码，请补充提取码（pwd）后重试。");
  }
  if (status === "PASS_CODE_ERROR") {
    throw new AdapterError("PASS_CODE_ERROR", "迅雷分享提取码错误，请核对提取码后重试。");
  }
}

function extractShare(urlOrText: string, pwd?: string): { shareId: string; passCode: string } {
  const text = (urlOrText || "").trim();
  const urlMatch = text.match(/https?:\/\/[^\s]+/i);
  const candidate = (urlMatch ? urlMatch[0] : text).replace(/[。，,；;)\]}"']+$/g, "");
  const idMatch =
    candidate.match(/pan\.xunlei\.com\/s\/([A-Za-z0-9_-]+)/i) ||
    text.match(/pan\.xunlei\.com\/s\/([A-Za-z0-9_-]+)/i);
  if (!idMatch) {
    throw new AdapterError("INVALID_SHARE_URL", "无法识别迅雷分享链接，格式应为 https://pan.xunlei.com/s/<id>。");
  }
  const shareId = idMatch[1];
  const queryPwd = candidate.match(/[?&]pwd=([^&#\s]+)/i)?.[1];
  const textPwd = text.match(/(?:提取码|访问码|密码)[：:\s]*([A-Za-z0-9]{4,8})/)?.[1];
  let passCode = pwd?.trim() || (queryPwd ? safeDecode(queryPwd) : "") || textPwd || "";
  passCode = passCode.trim();
  return { shareId, passCode };
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

async function fetchShareRootPages(
  ctx: AdapterContext,
  shareId: string,
  passCode: string,
  maxPages = MAX_PAGES,
): Promise<{ title: string; owner?: string; passCodeToken: string; files: RemoteFile[] }> {
  const files: RemoteFile[] = [];
  const seen = new Set<string>();
  let pageToken = "";
  let passCodeToken = "";
  let title = "";
  let owner: string | undefined;
  let pages = 0;

  do {
    const q =
      `?share_id=${encodeURIComponent(shareId)}` +
      `&pass_code=${encodeURIComponent(passCode)}` +
      `&limit=100&page_token=${encodeURIComponent(pageToken)}&thumbnail_size=SIZE_SMALL`;
    const data = await panFetch(ctx, `/drive/v1/share${q}`, { auth: "optional" });
    checkShareStatus(data);
    if (pageToken === "") {
      title = String(data?.title || "");
      owner =
        data?.user_info?.nickname ||
        data?.user_info?.name ||
        data?.user_info?.user_name ||
        data?.nickname ||
        data?.owner_name ||
        undefined;
    }
    if (data?.pass_code_token) passCodeToken = String(data.pass_code_token);
    const arr: any[] = Array.isArray(data?.files) ? data.files : [];
    for (const raw of arr) {
      const mapped = mapFile(raw);
      if (!mapped.id || seen.has(mapped.id)) continue;
      seen.add(mapped.id);
      files.push(mapped);
    }
    pageToken = String(data?.next_page_token || "");
    pages++;
  } while (pageToken && pages < maxPages);

  return { title, owner, passCodeToken, files };
}

async function fetchShareChildrenPages(
  ctx: AdapterContext,
  shareId: string,
  parentId: string,
  passCodeToken: string,
): Promise<RemoteFile[]> {
  const files: RemoteFile[] = [];
  const seen = new Set<string>();
  let pageToken = "";
  let pages = 0;
  do {
    const q =
      `?share_id=${encodeURIComponent(shareId)}` +
      `&parent_id=${encodeURIComponent(parentId)}` +
      `&pass_code_token=${encodeURIComponent(passCodeToken)}` +
      `&limit=100&page_token=${encodeURIComponent(pageToken)}&thumbnail_size=SIZE_SMALL`;
    const data = await panFetch(ctx, `/drive/v1/share/detail${q}`, { auth: "optional" });
    const arr: any[] = Array.isArray(data?.files) ? data.files : [];
    for (const raw of arr) {
      const mapped = mapFile(raw);
      if (!mapped.id || seen.has(mapped.id)) continue;
      seen.add(mapped.id);
      files.push(mapped);
    }
    pageToken = String(data?.next_page_token || "");
    pages++;
  } while (pageToken && pages < MAX_PAGES);
  return files;
}

function isRootFolderId(id?: string): boolean {
  return !id || id === "0" || id === "root" || id === "/";
}

async function listAccountFolderIds(ctx: AdapterContext, parentId: string): Promise<RemoteFile[]> {
  const out: RemoteFile[] = [];
  let pageToken = "";
  let pages = 0;
  do {
    const filters = encodeURIComponent(JSON.stringify({ trashed: { eq: false } }));
    const q =
      `?parent_id=${encodeURIComponent(parentId)}&page_token=${encodeURIComponent(pageToken)}` +
      `&limit=100&with_audit=true&filters=${filters}`;
    const data = await panFetch(ctx, `/drive/v1/files${q}`, { auth: "required" });
    const arr: any[] = Array.isArray(data?.files) ? data.files : [];
    out.push(...arr.map(mapFile).filter((f) => f.id));
    pageToken = String(data?.next_page_token || "");
    pages++;
  } while (pageToken && pages < MAX_PAGES);
  return out;
}

async function createFolder(ctx: AdapterContext, name: string, parentId: string): Promise<string> {
  const data = await panFetch(ctx, "/drive/v1/files", {
    method: "POST",
    auth: "required",
    body: { kind: "drive#folder", name, parent_id: parentId, space: "" },
  });
  const id = String(data?.id || data?.file?.id || "");
  if (!id) throw new AdapterError("MKDIR_FAILED", `创建迅雷目录「${name}」失败。`);
  return id;
}

async function resolveTargetParentId(ctx: AdapterContext, targetDir: string): Promise<string> {
  const target = (targetDir || "").trim();
  if (isRootFolderId(target)) return "";
  if (!target.startsWith("/")) return target;

  const parts = target.split("/").filter(Boolean);
  let currentId = "";
  for (const name of parts) {
    const children = await listAccountFolderIds(ctx, currentId);
    const found = children.find((c) => c.isDir && c.name === name);
    currentId = found ? found.id : await createFolder(ctx, name, currentId);
  }
  return currentId;
}

async function ensureTempDir(ctx: AdapterContext): Promise<string> {
  const root = await listAccountFolderIds(ctx, "");
  const found = root.find((f) => f.isDir && f.name === TEMP_DIR_NAME);
  if (found) return found.id;
  return createFolder(ctx, TEMP_DIR_NAME, "");
}

function extractTraceMap(data: any): Record<string, string> {
  const raw = data?.params?.trace_file_ids ?? data?.trace_file_ids;
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof raw === "object" ? raw : {};
}

async function pollRestoreTask(ctx: AdapterContext, taskId: string): Promise<any | null> {
  for (let i = 0; i < 20; i++) {
    try {
      const data = await panFetch(ctx, `/drive/v1/tasks/${encodeURIComponent(taskId)}?type=share`, {
        auth: "required",
      });
      const status = String(data?.status || data?.phase || "");
      const errorCode = Number(data?.error_code || 0);
      if (status === "PHASE_TYPE_COMPLETE" || status === "COMPLETE" || status === "DONE") {
        return data;
      }
      if (status === "PHASE_TYPE_ERROR" || status === "ERROR" || status === "PHASE_TYPE_FAILED" || (errorCode && !status)) {
        return null;
      }
    } catch {
      // keep polling
    }
    await new Promise((resolve) => setTimeout(resolve, 800));
  }
  return null;
}

async function restoreFiles(
  ctx: AdapterContext,
  shareId: string,
  passCodeToken: string,
  parentId: string,
  fileIds: string[],
): Promise<Record<string, string>> {
  const mapping: Record<string, string> = {};
  const pending = [...fileIds];

  // 每批最多 50 个，减少单次转存请求体量并兼容官方 trace_file_ids 同步映射
  for (let i = 0; i < pending.length; i += 50) {
    const batch = pending.slice(i, i + 50);
    const data = await panFetch(ctx, "/drive/v1/share/restore", {
      method: "POST",
      auth: "required",
      body: {
        share_id: shareId,
        pass_code_token: passCodeToken,
        parent_id: parentId,
        ancestor_ids: [],
        file_ids: batch,
        specify_parent_id: true,
      },
    });
    const trace = extractTraceMap(data);
    for (const id of batch) {
      if (trace[id]) mapping[id] = String(trace[id]);
    }

    if (Object.keys(trace).length === 0) {
      const directId = String(data?.file_id || "");
      if (directId && batch.length === 1) mapping[batch[0]] = directId;

      const taskId = String(data?.task_id || (directId || trace ? "" : data?.id) || "");
      if (taskId && !mapping[batch[0]]) {
        const finished = await pollRestoreTask(ctx, taskId);
        const taskTrace = extractTraceMap(finished);
        for (const id of batch) {
          if (taskTrace[id]) mapping[id] = String(taskTrace[id]);
        }
        const filesArr: any[] = Array.isArray(finished?.files) ? finished.files : [];
        if (!Object.keys(taskTrace).length && filesArr.length) {
          batch.forEach((id, idx) => {
            const fid = filesArr[idx]?.id || filesArr[idx]?.file_id;
            if (fid) mapping[id] = String(fid);
          });
        }
      }
    }

    // 个别映射缺失时按单文件重试一次
    for (const id of batch) {
      if (mapping[id]) continue;
      try {
        const single = await panFetch(ctx, "/drive/v1/share/restore", {
          method: "POST",
          auth: "required",
          body: {
            share_id: shareId,
            pass_code_token: passCodeToken,
            parent_id: parentId,
            ancestor_ids: [],
            file_ids: [id],
            specify_parent_id: true,
          },
        });
        const singleTrace = extractTraceMap(single);
        const newId = singleTrace[id] || String(single?.file_id || "");
        if (newId) mapping[id] = String(newId);
      } catch {
        // 保留已成功的映射，统一由调用方汇报缺失项
      }
    }
  }

  return mapping;
}

async function batchDeleteFiles(ctx: AdapterContext, ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    await panFetch(ctx, "/drive/v1/files:batchDelete", {
      method: "POST",
      auth: "required",
      body: { ids, space: "" },
    });
  } catch {
    try {
      await panFetch(ctx, "/drive/v1/files:batchTrash", {
        method: "POST",
        auth: "required",
        body: { ids, space: "" },
      });
    } catch {
      // 临时文件清理失败不影响已获取的签名直链
    }
  }
}

async function getFileDetail(ctx: AdapterContext, fileId: string): Promise<any> {
  return panFetch(
    ctx,
    `/drive/v1/files/${encodeURIComponent(fileId)}?_magic=2021&usage=PLAY&thumbnail_size=SIZE_LARGE` +
      "&with=hdr10&with=subtitle_files&with=task&with=public_share_tag",
    { auth: "required", action: `GET:/drive/v1/files/${fileId}` },
  );
}

function extractDownloadUrl(detail: any): string {
  return String(
    detail?.links?.["application/octet-stream"]?.url ||
      detail?.web_content_link ||
      detail?.medias?.[0]?.link?.url ||
      "",
  );
}

function downloadHeaders(): Record<string, string> {
  return {
    "User-Agent": APP_UA,
    Referer: `${SHARE_PAGE_BASE}/`,
  };
}

function linkExpiresAt(url: string): number | undefined {
  const match = url.match(/[?&]e=(\d{9,})/);
  if (!match) return undefined;
  const sec = Number(match[1]);
  return sec > Date.now() / 1000 ? sec * 1000 : undefined;
}

async function expandRemoteFiles(
  items: RemoteFile[],
  loadChildren: (folderId: string) => Promise<RemoteFile[]>,
): Promise<RemoteFile[]> {
  const out: RemoteFile[] = [];
  const seen = new Set<string>();
  const queue = [...items];
  while (queue.length && out.length < 1000) {
    const item = queue.shift()!;
    if (item.isDir) {
      const key = `dir:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const children = await loadChildren(item.id);
      queue.push(...children);
    } else {
      out.push(item);
    }
  }
  return out;
}

export class XunleiAdapter implements NetdiskAdapter {
  readonly meta: ProviderMeta = {
    id: "xunlei",
    name: "迅雷云盘",
    shortName: "迅雷",
    color: "#1e90ff",
    gradient: ["#3b82f6", "#1e40af"],
    domain: "pan.xunlei.com",
    loginUrl: "https://pan.xunlei.com/",
    cookieDomains: [".xunlei.com"],
    cookieSuccessKeys: ["pan_auth", "cookie_auth_token", "sub", "sessionid", "uid"],
    authMethods: ["cookie", "token"],
    supportsQr: false,
    capabilities: {
      parseShare: true,
      saveShare: true,
      listOwnFiles: true,
      getDownloadLink: true,
      directLocalDownload: false,
      offlineDownload: false,
      search: true,
      mkdir: true,
    },
    description: "迅雷云盘支持分享链接解析、转存与下载直链获取；浏览分享免登录，取直链需登录账号临时转存。",
    tips: [
      "推荐点击「打开迅雷云盘登录窗口」，使用迅雷 App 扫码或账号密码登录 pan.xunlei.com。",
      "若浏览器只抓到普通 Cookie 无法换取令牌，可在 pan.xunlei.com 按 F12 → Console 执行 JSON.stringify(JSON.parse(localStorage.getItem('credentials_Xqp0kJBXWhwaTpB6')||'{}')) 并粘贴输出内容。",
      "迅雷分享下载会先转存到网盘内「PlumeDrive临时转存」目录，取得签名直链后自动清理临时文件（直链下载需携带返回的 User-Agent）。",
    ],
  };

  async validateAccount(ctx: AdapterContext) {
    const base = baseCredentials(ctx);
    if (!base.rawCookie && !base.accessToken && !base.sessionId) {
      return { ok: false, message: "请提供迅雷登录 Cookie、localStorage 凭据 JSON 或 access_token。" };
    }
    try {
      const creds = await getUsableCredentials(ctx, true);
      const token = requireAccessToken(ctx, creds);
      await panFetch(ctx, "/drive/v1/about", { auth: "required", action: "GET:/drive/v1/about" });
      const jwt = decodeJwtPayload(token);
      const nickname = String(jwt?.nickname || jwt?.name || jwt?.username || "迅雷用户");
      return { ok: true, nickname };
    } catch (e: any) {
      return {
        ok: false,
        message: e instanceof AdapterError ? e.message : "迅雷账号验证失败，请重新登录或补充 access_token。",
      };
    }
  }

  async parseShare(
    ctx: AdapterContext,
    url: string,
    pwd?: string,
  ): Promise<{
    context: Omit<ShareContext, "accountId">;
    title: string;
    owner?: string;
    files: RemoteFile[];
  }> {
    const { shareId, passCode } = extractShare(url, pwd);
    const result = await fetchShareRootPages(ctx, shareId, passCode);
    return {
      context: {
        provider: "xunlei",
        shareKey: shareId,
        pwd: passCode || undefined,
        raw: {
          passCodeToken: result.passCodeToken,
          passCode,
          shareId,
        },
      },
      title: result.title || `迅雷分享 ${shareId}`,
      owner: result.owner,
      files: result.files,
    };
  }

  async listShareChildren(ctx: AdapterContext, context: ShareContext, folderId?: string): Promise<RemoteFile[]> {
    const shareId = String(context.shareKey || context.raw?.shareId || "");
    if (!shareId) throw new AdapterError("INVALID_CONTEXT", "分享上下文缺少 share_id，请重新解析分享链接。");
    if (isRootFolderId(folderId)) {
      const passCode = String(context.pwd ?? context.raw?.passCode ?? "");
      const root = await fetchShareRootPages(ctx, shareId, passCode);
      if (root.passCodeToken) context.raw.passCodeToken = root.passCodeToken;
      return root.files;
    }
    const passCodeToken = String(context.raw?.passCodeToken || "");
    return fetchShareChildrenPages(ctx, shareId, String(folderId), passCodeToken);
  }

  async getShareDownloadLinks(
    ctx: AdapterContext,
    context: ShareContext,
    items: RemoteFile[],
  ): Promise<DownloadLinkInfo[]> {
    const shareId = String(context.shareKey || context.raw?.shareId || "");
    if (!shareId) throw new AdapterError("INVALID_CONTEXT", "分享上下文缺少 share_id，请重新解析分享链接。");

    const leaves = await expandRemoteFiles(items, (folderId) =>
      this.listShareChildren(ctx, context, folderId),
    );
    if (!leaves.length) return [];

    // 若条目本身已公开携带下载地址则直接返回，无需登录转存
    const result: DownloadLinkInfo[] = [];
    const needRestore: RemoteFile[] = [];
    for (const file of leaves) {
      const direct = file.meta?.webContentLink ? String(file.meta.webContentLink) : "";
      if (direct) {
        result.push({
          url: direct,
          fileName: file.name,
          size: file.size || undefined,
          canRange: true,
          headers: downloadHeaders(),
          expiresAt: linkExpiresAt(direct),
          kind: "http",
        });
      } else {
        needRestore.push(file);
      }
    }
    if (!needRestore.length) return result;

    const creds = await getUsableCredentials(ctx, true);
    if (!creds.accessToken) {
      throw new AdapterError(
        "AUTH_REQUIRED",
        "迅雷分享取直链需要先登录迅雷账号（官方流程为临时转存后取下载地址），请先在「账号中心」登录迅雷。",
      );
    }

    // 确保拿到最新的 pass_code_token（根目录刷新一次失败不阻断已有 token）
    let passCodeToken = String(context.raw?.passCodeToken || "");
    try {
      const root = await fetchShareRootPages(ctx, shareId, String(context.pwd ?? context.raw?.passCode ?? ""), 1);
      if (root.passCodeToken) {
        passCodeToken = root.passCodeToken;
        context.raw.passCodeToken = passCodeToken;
      }
    } catch (e) {
      if (!passCodeToken) throw e;
    }

    const tempDirId = await ensureTempDir(ctx);
    const mapping = await restoreFiles(
      ctx,
      shareId,
      passCodeToken,
      tempDirId,
      needRestore.map((f) => f.id),
    );

    const savedIds = Object.values(mapping);
    try {
      for (const file of needRestore) {
        const savedId = mapping[file.id];
        if (!savedId) {
          throw new AdapterError("RESTORE_FAILED", `文件「${file.name}」转存失败，可能是分享已失效或网盘空间不足。`);
        }
        const detail = await getFileDetail(ctx, savedId);
        const url = extractDownloadUrl(detail);
        if (!url) {
          throw new AdapterError("LINK_EMPTY", `文件「${file.name}」未返回下载地址，请稍后重试。`);
        }
        result.push({
          url,
          fileName: String(detail?.name || file.name),
          size: Number(detail?.size || file.size || 0) || undefined,
          canRange: true,
          headers: downloadHeaders(),
          expiresAt: linkExpiresAt(url),
          kind: "http",
        });
      }
    } finally {
      await batchDeleteFiles(ctx, savedIds);
    }

    return result;
  }

  async saveShareItems(
    ctx: AdapterContext,
    context: ShareContext,
    items: RemoteFile[],
    targetDir: string,
  ): Promise<SaveShareResult> {
    const creds = await getUsableCredentials(ctx, true);
    requireAccessToken(ctx, creds);

    const shareId = String(context.shareKey || context.raw?.shareId || "");
    if (!shareId) throw new AdapterError("INVALID_CONTEXT", "分享上下文缺少 share_id，请重新解析分享链接。");
    if (!items.length) return { ok: false, savedCount: 0, targetDir, message: "未选择要转存的文件。" };

    let passCodeToken = String(context.raw?.passCodeToken || "");
    if (!passCodeToken) {
      const root = await fetchShareRootPages(ctx, shareId, String(context.pwd ?? context.raw?.passCode ?? ""), 1);
      passCodeToken = root.passCodeToken;
      context.raw.passCodeToken = passCodeToken;
    }

    const parentId = await resolveTargetParentId(ctx, targetDir);
    const mapping = await restoreFiles(
      ctx,
      shareId,
      passCodeToken,
      parentId,
      items.map((i) => i.id),
    );
    const savedCount = Object.keys(mapping).length;
    return {
      ok: savedCount > 0,
      savedCount,
      targetDir: parentId || targetDir || "根目录",
      message:
        savedCount === items.length
          ? `成功转存 ${savedCount} 个条目`
          : `已转存 ${savedCount}/${items.length} 个条目，部分条目可能转存失败`,
      raw: { mapping },
    };
  }

  async listAccountFiles(
    ctx: AdapterContext,
    pathOrFolderId: string,
  ): Promise<{ files: RemoteFile[]; folderId?: string }> {
    const creds = await getUsableCredentials(ctx, true);
    requireAccessToken(ctx, creds);
    const folderId = await resolveTargetParentId(ctx, pathOrFolderId || "");
    const files = await listAccountFolderIds(ctx, folderId);
    return { files, folderId: folderId || "0" };
  }

  async getAccountFileDownloadLinks(
    ctx: AdapterContext,
    items: RemoteFile[],
  ): Promise<DownloadLinkInfo[]> {
    const creds = await getUsableCredentials(ctx, true);
    requireAccessToken(ctx, creds);

    const leaves = await expandRemoteFiles(items, async (folderId) => {
      const listed = await this.listAccountFiles(ctx, folderId);
      return listed.files;
    });

    const out: DownloadLinkInfo[] = [];
    for (const item of leaves) {
      const detail = await getFileDetail(ctx, item.id);
      const url = extractDownloadUrl(detail);
      if (!url) throw new AdapterError("LINK_EMPTY", `文件「${item.name}」未返回下载地址。`);
      out.push({
        url,
        fileName: String(detail?.name || item.name),
        size: Number(detail?.size || item.size || 0) || undefined,
        canRange: true,
        headers: downloadHeaders(),
        expiresAt: linkExpiresAt(url),
        kind: "http",
      });
    }
    return out;
  }

  async searchAccountFiles(ctx: AdapterContext, keyword: string, folderId?: string): Promise<RemoteFile[]> {
    const creds = await getUsableCredentials(ctx, true);
    requireAccessToken(ctx, creds);
    const kw = keyword.trim();
    if (!kw) return [];

    const out: RemoteFile[] = [];
    let pageToken = "";
    let pages = 0;
    do {
      const filters = encodeURIComponent(JSON.stringify({ trashed: { eq: false }, name: { contains: kw } }));
      const parent = isRootFolderId(folderId) ? "" : String(folderId);
      const parentPart = parent ? `&parent_id=${encodeURIComponent(parent)}` : "";
      const q = `?page_token=${encodeURIComponent(pageToken)}&limit=100&filters=${filters}${parentPart}`;
      const data = await panFetch(ctx, `/drive/v1/files${q}`, { auth: "required" });
      const arr: any[] = Array.isArray(data?.files) ? data.files : [];
      out.push(...arr.map(mapFile).filter((f) => f.id));
      pageToken = String(data?.next_page_token || "");
      pages++;
    } while (pageToken && pages < 20);
    return out;
  }
}
