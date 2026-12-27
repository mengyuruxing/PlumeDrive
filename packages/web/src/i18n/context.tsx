/**
 * 多语言 React Context：提供当前语言、原生语言名称列表与 t()，并负责持久化与桌面壳同步
 * License: AGPL-3.0-or-later
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  LOCALE_LABELS,
  SUPPORTED_LOCALES,
  clearPendingLocale,
  isLocale,
  readPendingLocale,
  readStoredLocale,
  resolveLanguageSaveResult,
  resolveServerLanguageSync,
  resolveInitialLocale,
  setActiveLocale,
  translate,
  writePendingLocale,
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
  const { settings, saveSettings, toast, backendOnline } = useApp();
  const bootRef = useRef<{ locale: Locale; pending: Locale | null } | null>(null);
  if (!bootRef.current) {
    const pending = readPendingLocale();
    bootRef.current = { pending, locale: pending || initialLocale(settings.language) };
  }
  const [locale, setLocaleState] = useState<Locale>(bootRef.current.locale);
  const pendingLanguageRef = useRef<Locale | null>(bootRef.current.pending);
  const appliedServerLangRef = useRef<string | undefined>(
    settings.language && isLocale(settings.language) ? settings.language : undefined,
  );
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const savingRef = useRef(false);
  const retryRef = useRef(0);
  const [syncTick, setSyncTick] = useState(0);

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
    const decision = resolveServerLanguageSync(sl, {
      pending: pendingLanguageRef.current,
      applied: appliedServerLangRef.current as Locale | undefined,
      current: localeRef.current,
    });
    if (decision.type === "ignore") return;
    appliedServerLangRef.current = sl as Locale;
    if (decision.type === "apply") {
      // 在触发重渲染前同步模块级 activeLocale，保证本次渲染里的 tGlobal 与新语言一致
      setActiveLocale(decision.locale);
      setLocaleState(decision.locale);
      writeStoredLocale(decision.locale);
    }
  }, [settings.language]);

  const syncPendingLanguage = useCallback(async () => {
    if (savingRef.current) return;
    const target = pendingLanguageRef.current;
    if (!target) return;
    savingRef.current = true;
    try {
      const saved = await saveSettings({ language: target }, { toast: false });
      const result = resolveLanguageSaveResult(target, pendingLanguageRef.current, saved?.language);
      if (result.confirmed && pendingLanguageRef.current === target) {
        pendingLanguageRef.current = null;
        clearPendingLocale();
        writeStoredLocale(target);
        appliedServerLangRef.current = target;
        retryRef.current = 0;
      }
    } finally {
      savingRef.current = false;
      if (pendingLanguageRef.current) {
        // 未确认（离线/失败）或保存期间又切换了语言：交给 effect 按退避重试/发送最新值
        retryRef.current += 1;
        setSyncTick((v) => v + 1);
      }
    }
  }, [saveSettings]);

  // 离线切换/请求失败后保留本地选择；后端恢复或到达退避时间后重试同步当前 pending 语言
  useEffect(() => {
    if (!backendOnline || !pendingLanguageRef.current) return;
    const delay = retryRef.current === 0 ? 0 : 3000;
    const timer = window.setTimeout(() => {
      void syncPendingLanguage();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [backendOnline, syncTick, syncPendingLanguage]);

  const setLocale = useCallback(
    (next: Locale) => {
      if (!isLocale(next)) return;
      pendingLanguageRef.current = next;
      retryRef.current = 0;
      setLocaleState(next);
      setActiveLocale(next);
      writeStoredLocale(next);
      writePendingLocale(next);
      setSyncTick((v) => v + 1);
      toast("success", translate(next, "lang.savedToast", { name: LOCALE_LABELS[next] }));
    },
    [toast],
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
