/**
 * 应用界面语言标识与规范化（Web / 桌面壳 / 后端设置共用同一组语言代码）
 * License: AGPL-3.0-or-later
 */

export const APP_LANGUAGES = [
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

export type AppLanguage = (typeof APP_LANGUAGES)[number];

export function isAppLanguage(value: unknown): value is AppLanguage {
  return typeof value === "string" && (APP_LANGUAGES as readonly string[]).includes(value);
}

/** 把 zh-Hant-TW / pt_BR / en-US 等常见写法归一到受支持的 10 种界面语言；无法识别返回 undefined */
export function normalizeAppLanguage(value: unknown): AppLanguage | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim().replace(/_/g, "-");
  if (!raw) return undefined;
  if (isAppLanguage(raw)) return raw;
  const lower = raw.toLowerCase();
  const exact = APP_LANGUAGES.find((l) => l.toLowerCase() === lower);
  if (exact) return exact;

  if (lower.startsWith("zh")) {
    if (/^zh-(tw|hk|mo)\b/.test(lower) || lower.includes("hant")) return "zh-TW";
    return "zh-CN";
  }
  if (lower.startsWith("pt")) return "pt-BR";
  const primary = lower.split("-")[0];
  const map: Record<string, AppLanguage> = {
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

/**
 * 合并设置中的界面语言：补丁给出合法语言（含地区别名）时归一化采用；
 * 补丁为非法语言时保留原有合法语言；补丁未提供时归一化原有值。
 */
export function resolveLanguageSetting(base: unknown, patch: unknown): AppLanguage | undefined {
  if (patch !== undefined) {
    const fromPatch = normalizeAppLanguage(patch);
    if (fromPatch) return fromPatch;
  }
  return normalizeAppLanguage(base);
}
