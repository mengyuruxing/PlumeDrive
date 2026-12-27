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

export function readStoredLocale(): string | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    /* 隐私模式等场景忽略 */
  }
  return null;
}

export function writeStoredLocale(locale: Locale): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    /* ignore */
  }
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
