/**
 * 轻量多语言核心：字典查表 + 参数插值 + 语言识别 + 非 React 场景全局取值
 * 纯 TS 模块（不依赖 React / DOM 全局副作用），可同时供浏览器、Electron 与 Vitest 使用。
 * License: AGPL-3.0-or-later
 */
import { zhCN, type MessageKey } from "./locales/zh-CN";
import { zhTW } from "./locales/zh-TW";
import { en } from "./locales/en";
import { ja } from "./locales/ja";
import { ko } from "./locales/ko";
import { es } from "./locales/es";
import { fr } from "./locales/fr";
import { de } from "./locales/de";
import { ru } from "./locales/ru";
import { ptBR } from "./locales/pt-BR";

export type { MessageKey };

export const SUPPORTED_LOCALES = [
  "zh-CN",
  "zh-TW",
  "en",
  "ja",
  "ko",
  "es",
  "fr",
  "de",
  "ru",
  "pt-BR",
] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const LOCALE_LABELS: Record<Locale, string> = {
  "zh-CN": "简体中文",
  "zh-TW": "繁體中文",
  en: "English",
  ja: "日本語",
  ko: "한국어",
  es: "Español",
  fr: "Français",
  de: "Deutsch",
  ru: "Русский",
  "pt-BR": "Português (Brasil)",
};

export const LOCALE_STORAGE_KEY = "plumedrive.locale";
/** 本地已切换但尚未成功同步到后端的语言；跨刷新保留，后端恢复后重试 */
export const LOCALE_PENDING_KEY = "plumedrive.locale.pending";

export interface LocaleStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultLocaleStorage(): LocaleStorageLike | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* 隐私模式等场景忽略 */
  }
  return null;
}

export const DICTIONARIES: Record<Locale, Record<MessageKey, string>> = {
  "zh-CN": zhCN,
  "zh-TW": zhTW,
  en,
  ja,
  ko,
  es,
  fr,
  de,
  ru,
  "pt-BR": ptBR,
};

export type TranslateParams = Record<string, string | number | null | undefined>;

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/** 把 zh-Hant-HK / pt_BR / en-US 等写法归一到 10 种受支持语言；无法识别返回 undefined */
export function normalizeLocale(value: unknown): Locale | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim().replace(/_/g, "-");
  if (!raw) return undefined;
  if (isLocale(raw)) return raw;
  const lower = raw.toLowerCase();
  const exact = SUPPORTED_LOCALES.find((l) => l.toLowerCase() === lower);
  if (exact) return exact;
  if (lower.startsWith("zh")) {
    if (/^zh-(tw|hk|mo)\b/.test(lower) || lower.includes("hant")) return "zh-TW";
    return "zh-CN";
  }
  if (lower.startsWith("pt")) return "pt-BR";
  const primary = lower.split("-")[0];
  const map: Record<string, Locale> = {
    en: "en",
    ja: "ja",
    ko: "ko",
    es: "es",
    fr: "fr",
    de: "de",
    ru: "ru",
  };
  return map[primary];
}

/** 初始语言优先级：本机 localStorage 显式选择 > 浏览器/系统语言 > 简体中文 */
export function resolveInitialLocale(stored?: string | null, navigatorLanguage?: string | null): Locale {
  const fromStore = normalizeLocale(stored);
  if (fromStore) return fromStore;
  const fromNav = normalizeLocale(navigatorLanguage);
  if (fromNav) return fromNav;
  return "zh-CN";
}

export function readStoredLocale(storage: LocaleStorageLike | null = defaultLocaleStorage()): string | null {
  try {
    return storage?.getItem(LOCALE_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function writeStoredLocale(locale: Locale, storage: LocaleStorageLike | null = defaultLocaleStorage()): void {
  try {
    storage?.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    /* ignore */
  }
}

export function readPendingLocale(storage: LocaleStorageLike | null = defaultLocaleStorage()): Locale | null {
  try {
    const raw = storage?.getItem(LOCALE_PENDING_KEY);
    const loc = normalizeLocale(raw);
    if (!loc && raw) storage?.removeItem(LOCALE_PENDING_KEY);
    return loc ?? null;
  } catch {
    return null;
  }
}

export function writePendingLocale(locale: Locale, storage: LocaleStorageLike | null = defaultLocaleStorage()): void {
  try {
    storage?.setItem(LOCALE_PENDING_KEY, locale);
  } catch {
    /* ignore */
  }
}

export function clearPendingLocale(storage: LocaleStorageLike | null = defaultLocaleStorage()): void {
  try {
    storage?.removeItem(LOCALE_PENDING_KEY);
  } catch {
    /* ignore */
  }
}

export type ServerLanguageSyncDecision = { type: "ignore" } | { type: "ack" } | { type: "apply"; locale: Locale };

/**
 * 服务端 settings.language 到达时的处理决策：
 * - 本地有待同步语言（离线切换/保存中）时忽略服务端旧值，避免覆盖本地选择；
 * - 服务端值与上次已确认值相同则忽略（挡住过期响应）；
 * - 服务端出现新的合法语言时才应用（SSE 跨窗口/远端修改）。
 */
export function resolveServerLanguageSync(
  server: unknown,
  state: { pending: Locale | null; applied: Locale | undefined; current: Locale },
): ServerLanguageSyncDecision {
  if (!isLocale(server)) return { type: "ignore" };
  if (state.pending) return { type: "ignore" };
  if (state.applied === server) return { type: "ignore" };
  return server === state.current ? { type: "ack" } : { type: "apply", locale: server };
}

/** 保存语言请求完成后，只清除未被后续点击替换且已确认的 pending。 */
export function resolveLanguageSaveResult(
  target: Locale,
  pending: Locale | null,
  saved: unknown,
): { pending: Locale | null; confirmed: boolean } {
  if (pending === target && isLocale(saved) && saved === target) return { pending: null, confirmed: true };
  return { pending, confirmed: false };
}

function detectBrowserLocale(): Locale {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.language === "string") {
      return normalizeLocale(navigator.language) ?? "zh-CN";
    }
  } catch {
    /* ignore */
  }
  return "zh-CN";
}

let activeLocale: Locale = resolveInitialLocale(readStoredLocale(), detectBrowserLocale());

export function getActiveLocale(): Locale {
  return activeLocale;
}

export function setActiveLocale(locale: Locale): void {
  activeLocale = locale;
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = locale;
  }
}

/** 仅替换单花括号参数（{name}），不动 {{...}} 等特殊字面量 */
export function interpolate(template: string, params?: TranslateParams): string {
  if (!params) return template;
  return template.replace(/(?<!\{)\{([a-zA-Z_][a-zA-Z0-9_]*)\}(?!\})/g, (whole, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) return whole;
    const v = params[name];
    return v === null || v === undefined ? "" : String(v);
  });
}

export function translate(locale: Locale, key: MessageKey, params?: TranslateParams): string {
  const dict = DICTIONARIES[locale] || DICTIONARIES["zh-CN"];
  const template = dict[key] ?? DICTIONARIES.en[key] ?? zhCN[key] ?? key;
  return interpolate(template, params);
}

/** 给非组件模块（utils/api/store 回调等）使用的同步翻译函数，始终跟随当前激活语言 */
export function tGlobal(key: MessageKey, params?: TranslateParams): string {
  return translate(activeLocale, key, params);
}
