/**
 * 多语言 React Context：提供当前语言、原生语言名称列表与 t()，并负责持久化与桌面壳同步
 * License: AGPL-3.0-or-later
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  LOCALE_LABELS,
  SUPPORTED_LOCALES,
  isLocale,
  readStoredLocale,
  resolveInitialLocale,
  setActiveLocale,
  translate,
  writeStoredLocale,
  type Locale,
  type MessageKey,
  type TranslateParams,
} from "./core";
import { useApp } from "../store";

interface I18nContextValue {
  locale: Locale;
  locales: readonly Locale[];
  localeLabels: Record<Locale, string>;
  setLocale: (next: Locale) => void;
  t: (key: MessageKey, params?: TranslateParams) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function initialLocale(settingsLang?: string): Locale {
  if (settingsLang && isLocale(settingsLang)) return settingsLang;
  let navLang: string | null = null;
  try {
    if (typeof navigator !== "undefined") navLang = navigator.language;
  } catch {
    /* ignore */
  }
  return resolveInitialLocale(readStoredLocale(), navLang);
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const { settings, saveSettings, toast } = useApp();
  const [locale, setLocaleState] = useState<Locale>(() => initialLocale(settings.language));
  const appliedServerLangRef = useRef<string | undefined>(
    settings.language && isLocale(settings.language) ? settings.language : undefined,
  );
  const localeRef = useRef(locale);
  localeRef.current = locale;

  // 同步模块级激活语言、<html lang> 与浏览器标签页标题（仅在副作用阶段写 DOM）
  useEffect(() => {
    setActiveLocale(locale);
    if (typeof document !== "undefined") {
      document.title = translate(locale, "app.documentTitle");
    }
  }, [locale]);

  // 同步到 Electron 桌面壳（托盘、系统对话框、登录窗口；主进程同时落盘）
  useEffect(() => {
    try {
      window.plumeDesktop?.setLanguage?.(locale);
    } catch {
      /* 浏览器环境或桥不可用时忽略 */
    }
  }, [locale]);

  // 后端加密配置库中的语言变更（初次拉取 / SSE 推送）同步到界面
  useEffect(() => {
    const sl = settings.language;
    if (sl && isLocale(sl) && appliedServerLangRef.current !== sl) {
      appliedServerLangRef.current = sl;
      if (sl !== localeRef.current) {
        setLocaleState(sl);
        writeStoredLocale(sl);
      }
    }
  }, [settings.language]);

  const setLocale = useCallback(
    (next: Locale) => {
      if (!isLocale(next)) return;
      appliedServerLangRef.current = next;
      setLocaleState(next);
      setActiveLocale(next);
      writeStoredLocale(next);
      void saveSettings({ language: next }, { toast: false });
      toast("success", translate(next, "lang.savedToast", { name: LOCALE_LABELS[next] }));
    },
    [saveSettings, toast],
  );

  const t = useCallback(
    (key: MessageKey, params?: TranslateParams) => translate(locale, key, params),
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({ locale, locales: SUPPORTED_LOCALES, localeLabels: LOCALE_LABELS, setLocale, t }),
    [locale, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used within <I18nProvider>");
  return ctx;
}
