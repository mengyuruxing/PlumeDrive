/**
 * PlumeDrive 全局状态中心（AppContext）
 * 统一管理 overview / providers / accounts / tasks / transfers / settings / mcpStatus / toasts / 导航 / 弹窗栈。
 * License: AGPL-3.0-or-later
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  api,
  errorMessage,
  isNetworkError,
  type McpConfigInfo,
  type McpStatusInfo,
} from "./api";
import type {
  AccountInfo,
  AppSettings,
  DownloadTaskInfo,
  MonitorRule,
  ParsedUrl,
  ProviderId,
  ProviderMeta,
  ServerEvent,
  ShareParseResult,
  SystemOverview,
  TransferTaskInfo,
  WebDavStatus,
} from "../../core/src/types";
import {
  defaultSettings,
  loadParseHistory,
  previewMcpStatus,
  previewOverview,
  previewTasks,
  previewTransfers,
  PREVIEW_PROVIDERS,
  saveParseHistory,
  type ParseHistoryItem,
} from "./preview";
import { clamp } from "./utils";
import { getActiveLocale, readPendingLocale, tGlobal } from "./i18n/core";
import { localizedBackendText } from "./i18n/backendText";
import { localizeProviderMeta, localizedProviderName, localizedProviderShortName } from "./i18n/providerCopy";

export type PageId = "dashboard" | "parse" | "files" | "accounts" | "transfers" | "downloads" | "mcp" | "tools";

export interface NavParams {
  /** 传给目标页的预填文本（如 ParsePage 自动解析） */
  text?: string;
  /** 是否在进入 ParsePage 后自动解析 */
  autoParse?: boolean;
  /** FilesPage 预选账号 */
  accountId?: string;
  /** 子标签（TransfersPage: "batch" | "monitors" 等） */
  tab?: string;
  /** 递增随机数，强制目标页响应同参数的新导航 */
  nonce?: number;
}

export type ToastLevel = "success" | "error" | "warning" | "info";

export interface ToastItem {
  id: string;
  level: ToastLevel;
  message: string;
  title?: string;
  createdAt: number;
}

export interface AccountModalState {
  open: boolean;
  provider?: ProviderId;
  relogin?: boolean;
  reason?: string;
}

interface AppContextValue {
  // 连接状态
  backendOnline: boolean;
  bootstrapped: boolean;
  version: string;

  // 数据
  overview: SystemOverview | null;
  providers: ProviderMeta[];
  accounts: AccountInfo[];
  tasks: DownloadTaskInfo[];
  transfers: TransferTaskInfo[];
  settings: AppSettings;
  mcpStatus: McpStatusInfo;
  mcpConfig: McpConfigInfo | null;
  webdav: WebDavStatus | null;
  monitors: MonitorRule[];
  toasts: ToastItem[];
  parseHistory: ParseHistoryItem[];
  motionEnabled: boolean;

  // 导航
  page: PageId;
  navParams: NavParams;
  navigate: (page: PageId, params?: NavParams) => void;
  commandOpen: boolean;
  setCommandOpen: (open: boolean) => void;

  // 添加账号弹窗
  accountModal: AccountModalState;
  openAccountModal: (provider?: ProviderId, opts?: { relogin?: boolean; reason?: string }) => void;
  closeAccountModal: () => void;

  // 刷新
  refreshAll: () => Promise<boolean>;
  refreshProviders: () => Promise<ProviderMeta[]>;
  refreshAccounts: () => Promise<AccountInfo[]>;
  refreshTasks: () => Promise<DownloadTaskInfo[]>;
  refreshTransfers: () => Promise<TransferTaskInfo[]>;
  refreshSettings: () => Promise<AppSettings | null>;
  refreshMcp: () => Promise<McpStatusInfo | null>;
  refreshMcpConfig: () => Promise<McpConfigInfo | null>;
  refreshWebdav: () => Promise<WebDavStatus | null>;
  refreshMonitors: () => Promise<MonitorRule[]>;
  refreshOverview: () => Promise<SystemOverview | null>;

  // 设置
  saveSettings: (patch: Partial<AppSettings>, opts?: { toast?: string | boolean }) => Promise<AppSettings | null>;
  setMotionEnabled: (enabled: boolean) => void;
  quickToggleTheme: () => Promise<void>;

  // 解析
  parseText: (text: string, pwd?: string, accountId?: string) => Promise<ShareParseResult>;
  detectText: (text: string) => Promise<ParsedUrl[]>;
  toggleFavorite: (id: string) => void;
  removeHistory: (id: string) => void;
  clearHistory: () => void;

  // Toast
  toast: (level: ToastLevel, message: string, title?: string) => void;
  dismissToast: (id: string) => void;

  // 工具
  providerMeta: (id: string | undefined | null) => ProviderMeta;
  isElectron: boolean;
}

interface StoreBridge {
  get(): AppContextValue;
  subscribe(fn: (next: AppContextValue, prev: AppContextValue) => void): () => void;
}
const AppContext = createContext<StoreBridge | null>(null);
const MOTION_KEY = "plumedrive.motion";

function readMotionPref(): boolean {
  try {
    const v = localStorage.getItem(MOTION_KEY);
    return v === null ? true : v === "1";
  } catch {
    return true;
  }
}

function resolveTheme(theme: AppSettings["theme"]): "dark" | "light" {
  if (theme === "dark" || theme === "light") return theme;
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "dark";
  }
}

export function applyVisualSettings(settings: AppSettings, motionEnabled: boolean): void {
  const root = document.documentElement;
  const resolved = resolveTheme(settings.theme);
  root.dataset.theme = resolved;
  root.dataset.accent = settings.accent || "aurora";
  const intensity = clamp(Number(settings.glassIntensity) || 1, 0.5, 1.5);
  // 毛玻璃浓度：影响 backdrop blur 半径与卡片不透明度（CSS 中按 --glass-alpha 相乘）
  root.style.setProperty("--glass-blur", `${Math.round(32 * intensity)}px`);
  root.style.setProperty("--glass-alpha", intensity.toFixed(2));
  root.dataset.motion = motionEnabled ? "on" : "off";
  root.style.colorScheme = resolved;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [backendOnline, setBackendOnline] = useState(false);
  const [bootstrapped, setBootstrapped] = useState(false);
  const [overview, setOverview] = useState<SystemOverview | null>(null);
  const [providers, setProviders] = useState<ProviderMeta[]>(PREVIEW_PROVIDERS);
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [tasks, setTasks] = useState<DownloadTaskInfo[]>([]);
  const [transfers, setTransfers] = useState<TransferTaskInfo[]>([]);
  const [settings, setSettings] = useState<AppSettings>(() => defaultSettings());
  const [mcpStatus, setMcpStatus] = useState<McpStatusInfo>(() => previewMcpStatus(defaultSettings()));
  const [mcpConfig, setMcpConfig] = useState<McpConfigInfo | null>(null);
  const [webdav, setWebdav] = useState<WebDavStatus | null>(null);
  const [monitors, setMonitors] = useState<MonitorRule[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [parseHistory, setParseHistory] = useState<ParseHistoryItem[]>(() => loadParseHistory());
  const [motionEnabled, setMotionEnabledState] = useState<boolean>(() => readMotionPref());
  const [page, setPage] = useState<PageId>("dashboard");
  const [navParams, setNavParams] = useState<NavParams>({});
  const [commandOpen, setCommandOpen] = useState(false);
  const [accountModal, setAccountModal] = useState<AccountModalState>({ open: false });

  const setTasksSmart = useCallback<typeof setTasks>((action) => {
    setTasks((prev) => {
      const next = typeof action === "function" ? (action as (p: typeof prev) => typeof prev)(prev) : action;
      if (prev.length !== next.length) return next;
      for (let i = 0; i < prev.length; i++) {
        const a = prev[i], b = next[i];
        if (!a || !b || a.id !== b.id || a.status !== b.status || a.receivedBytes !== b.receivedBytes ||
            a.totalBytes !== b.totalBytes || a.error !== b.error || Math.round(a.speedBps || 0) !== Math.round(b.speedBps || 0)) return next;
      }
      return prev;
    });
  }, []);

  const setMcpStatusSmart = useCallback<typeof setMcpStatus>((action) => {
    setMcpStatus((prev) => {
      const next = typeof action === "function" ? (action as (p: typeof prev) => typeof prev)(prev) : action;
      if (prev.enabled !== next.enabled || prev.url !== next.url || prev.toolCount !== next.toolCount) return next;
      const pa = prev.logs || [], pb = next.logs || [];
      const sameLogs = pa.length === pb.length && (pa.length === 0 || (pa[0]?.id === pb[0]?.id && pa[pa.length - 1]?.id === pb[pb.length - 1]?.id));
      const sameTools = (prev.tools?.length || 0) === (next.tools?.length || 0);
      return sameLogs && sameTools ? prev : next;
    });
  }, []);


  const onlineRef = useRef(backendOnline);
  onlineRef.current = backendOnline;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const languageRevRef = useRef(0);
  const pollTickRef = useRef(0);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const bootRef = useRef(false);

  // ── Toast ──────────────────────────────────────────────────
  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
  }, []);

  const toast = useCallback(
    (level: ToastLevel, message: string, title?: string) => {
      const id = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const item: ToastItem = { id, level, message, title, createdAt: Date.now() };
      setToasts((prev) => [...prev.slice(-4), item]);
      const timer = window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
        toastTimersRef.current.delete(id);
      }, level === "error" ? 6000 : 4200);
      toastTimersRef.current.set(id, timer);
    },
    [],
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const t of timers.values()) window.clearTimeout(t);
      timers.clear();
    };
  }, []);

  // ── 主题 / 视觉设置副作用 ────────────────────────────────────
  useEffect(() => {
    applyVisualSettings(settings, motionEnabled);
  }, [settings, motionEnabled]);

  useEffect(() => {
    if (settings.theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyVisualSettings(settingsRef.current, document.documentElement.dataset.motion !== "off");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [settings.theme]);

  const setMotionEnabled = useCallback((enabled: boolean) => {
    setMotionEnabledState(enabled);
    try {
      localStorage.setItem(MOTION_KEY, enabled ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, []);

  // ── 刷新方法 ────────────────────────────────────────────────
  const refreshProviders = useCallback(async () => {
    try {
      const list = await api.providers();
      if (Array.isArray(list) && list.length) setProviders(list);
      return list;
    } catch {
      return providers;
    }
  }, [providers]);

  const refreshAccounts = useCallback(async () => {
    try {
      const list = await api.accounts();
      if (Array.isArray(list)) setAccounts(list);
      return list;
    } catch (e) {
      if (isNetworkError(e)) setBackendOnline(false);
      return [];
    }
  }, []);

  const refreshTasks = useCallback(async () => {
    try {
      const list = await api.downloads();
      if (Array.isArray(list)) setTasksSmart(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const refreshTransfers = useCallback(async () => {
    try {
      const list = await api.transfers();
      if (Array.isArray(list)) setTransfers(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const refreshSettings = useCallback(async () => {
    const revAtStart = languageRevRef.current;
    try {
      const s = await api.settings();
      if (s && typeof s === "object") {
        setSettings((prev) => {
          const merged = { ...prev, ...s, webdav: { ...prev.webdav, ...s.webdav }, mcp: { ...prev.mcp, ...s.mcp } };
          // 本地语言变更后，旧请求的响应不能把语言覆盖回旧值
          if (languageRevRef.current !== revAtStart && prev.language !== undefined) merged.language = prev.language;
          const pendingLocale = readPendingLocale();
          if (pendingLocale) merged.language = pendingLocale;
          return merged;
        });
        return s;
      }
      return null;
    } catch {
      return null;
    }
  }, []);

  const refreshMcp = useCallback(async () => {
    try {
      const s = await api.mcpStatus();
      if (s) setMcpStatusSmart(s);
      return s;
    } catch {
      return null;
    }
  }, []);

  const refreshMcpConfig = useCallback(async () => {
    try {
      const c = await api.mcpConfig();
      if (c) setMcpConfig(c);
      return c;
    } catch {
      return null;
    }
  }, []);

  const refreshWebdav = useCallback(async () => {
    try {
      const w = await api.webdavStatus();
      if (w) setWebdav(w);
      return w;
    } catch {
      return null;
    }
  }, []);

  const refreshMonitors = useCallback(async () => {
    try {
      const list = await api.monitors();
      if (Array.isArray(list)) setMonitors(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const refreshOverview = useCallback(async () => {
    try {
      const o = await api.overview();
      if (o) setOverview(o);
      return o;
    } catch {
      return null;
    }
  }, []);

  const refreshAll = useCallback(async () => {
    const revAtStart = languageRevRef.current;
    const [ov, prov, acc, tk, tr, st, mc, wd, mon] = await Promise.allSettled([
      api.overview(),
      api.providers(),
      api.accounts(),
      api.downloads(),
      api.transfers(),
      api.settings(),
      api.mcpStatus(),
      api.webdavStatus(),
      api.monitors(),
    ]);
    let anyOk = false;
    if (ov.status === "fulfilled" && ov.value) {
      setOverview(ov.value);
      anyOk = true;
    }
    if (prov.status === "fulfilled" && Array.isArray(prov.value) && prov.value.length) {
      setProviders(prov.value);
      anyOk = true;
    }
    if (acc.status === "fulfilled" && Array.isArray(acc.value)) {
      setAccounts(acc.value);
      anyOk = true;
    }
    if (tk.status === "fulfilled" && Array.isArray(tk.value)) {
      setTasksSmart(tk.value);
      anyOk = true;
    }
    if (tr.status === "fulfilled" && Array.isArray(tr.value)) {
      setTransfers(tr.value);
      anyOk = true;
    }
    if (st.status === "fulfilled" && st.value) {
      const s = st.value;
      setSettings((prev) => {
        const merged = { ...prev, ...s, webdav: { ...prev.webdav, ...s.webdav }, mcp: { ...prev.mcp, ...s.mcp } };
        if (languageRevRef.current !== revAtStart && prev.language !== undefined) merged.language = prev.language;
        const pendingLocale = readPendingLocale();
        if (pendingLocale) merged.language = pendingLocale;
        return merged;
      });
      anyOk = true;
      const extraMotion = (s as unknown as { motionEnabled?: unknown }).motionEnabled;
      if (typeof extraMotion === "boolean") {
        setMotionEnabledState(extraMotion);
        try {
          localStorage.setItem(MOTION_KEY, extraMotion ? "1" : "0");
        } catch {
          /* ignore */
        }
      }
    }
    if (mc.status === "fulfilled" && mc.value) {
      setMcpStatusSmart(mc.value);
      anyOk = true;
    }
    if (wd.status === "fulfilled" && wd.value) {
      setWebdav(wd.value);
      anyOk = true;
    }
    if (mon.status === "fulfilled" && Array.isArray(mon.value)) {
      setMonitors(mon.value);
      anyOk = true;
    }
    setBackendOnline(anyOk);
    return anyOk;
  }, []);

  // ── 首次挂载：拉取初始数据 ───────────────────────────────────
  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;
    let cancelled = false;
    (async () => {
      await refreshAll();
      if (cancelled) return;
      setBootstrapped(true);
      // 拉取 MCP 配置（在 MCP 页也会再次拉取）
      api.mcpConfig().then((c) => !cancelled && c && setMcpConfig(c)).catch(() => undefined);
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshAll]);

  // ── SSE 订阅（自动重连 + 3 秒轮询兜底）────────────────────────
  useEffect(() => {
    let es: EventSource | null = null;
    let closed = false;
    let reconnectTimer: number | undefined;

    const handleEvent = (ev: ServerEvent) => {
      switch (ev.type) {
        case "tasks":
          if (Array.isArray(ev.tasks)) setTasksSmart(ev.tasks);
          break;
        case "transfers":
          if (Array.isArray(ev.transfers)) setTransfers(ev.transfers);
          break;
        case "accounts":
          if (Array.isArray(ev.accounts)) setAccounts(ev.accounts);
          break;
        case "settings":
          if (ev.settings) {
            setSettings((prev) => ({
              ...prev,
              ...ev.settings,
              webdav: { ...prev.webdav, ...ev.settings.webdav },
              mcp: { ...prev.mcp, ...ev.settings.mcp },
            }));
          }
          break;
        case "mcp-log":
          if (ev.entry) {
            setMcpStatusSmart((prev) => {
              if (prev.logs.some((l) => l.id === ev.entry.id)) return prev;
              return { ...prev, logs: [ev.entry, ...prev.logs].slice(0, 100) };
            });
          }
          break;
        case "toast":
          if (ev.message) toast(ev.level === "warning" ? "warning" : ev.level || "info", localizedBackendText(ev.message));
          break;
        default:
          break;
      }
    };

    const connect = () => {
      if (closed || typeof EventSource === "undefined") return;
      try {
        es?.close();
      } catch {
        /* ignore */
      }
      try {
        es = new EventSource(api.eventsUrl());
      } catch {
        reconnectTimer = window.setTimeout(connect, 3000);
        return;
      }
      es.onopen = () => {
        if (!closed) setBackendOnline(true);
      };
      es.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data) as ServerEvent;
          if (data && typeof data === "object" && "type" in data) handleEvent(data);
        } catch {
          /* 忽略无法解析的心跳/注释 */
        }
      };
      es.onerror = () => {
        if (closed) return;
        // 浏览器会自动重连；若已 CLOSED 则手动重建
        if (es && es.readyState === EventSource.CLOSED) {
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      };
    };
    connect();

    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      try {
        es?.close();
      } catch {
        /* ignore */
      }
    };
  }, [toast]);

  // ── 3 秒轮询兜底（保证进度永远会动）+ 离线时探测后端恢复 ────────
  useEffect(() => {
    let stopped = false;
    let running = false;
    const tick = async () => {
      if (stopped || running) return;
      running = true;
      try {
        const [tk, tr] = await Promise.allSettled([api.downloads(), api.transfers()]);
        const tkOk = tk.status === "fulfilled" && Array.isArray(tk.value);
        const trOk = tr.status === "fulfilled" && Array.isArray(tr.value);
        if (tkOk) setTasksSmart(tk.value as DownloadTaskInfo[]);
        if (trOk) setTransfers(tr.value as TransferTaskInfo[]);
        if (tkOk || trOk) {
          if (!onlineRef.current) {
            // 后端刚刚恢复：全量刷新
            const ok = await refreshAll();
            if (ok) toast("success", tGlobal("app.reconnected"));
          }
          pollTickRef.current += 1;
          if (pollTickRef.current % 5 === 0) {
            api.overview().then((o) => o && setOverview(o)).catch(() => undefined);
          }
          if (pollTickRef.current % 4 === 0) {
            api.mcpStatus().then((s) => s && setMcpStatusSmart(s)).catch(() => undefined);
          }
        } else if (onlineRef.current) {
          setBackendOnline(false);
        }
      } finally {
        running = false;
      }
    };
    const timer = window.setInterval(tick, 3000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [refreshAll, toast]);

  // ── 命令面板快捷键 Ctrl/Cmd+K ────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((v) => !v);
      } else if (e.key === "Escape") {
        setCommandOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ── 导航 ────────────────────────────────────────────────────
  const navigate = useCallback((next: PageId, params?: NavParams) => {
    setPage(next);
    setNavParams(params ? { ...params, nonce: Date.now() + Math.random() } : {});
    setCommandOpen(false);
  }, []);

  const openAccountModal = useCallback((provider?: ProviderId, opts?: { relogin?: boolean; reason?: string }) => {
    setAccountModal({ open: true, provider, relogin: opts?.relogin, reason: opts?.reason });
    setCommandOpen(false);
  }, []);

  const closeAccountModal = useCallback(() => setAccountModal((prev) => ({ ...prev, open: false })), []);

  // ── 设置保存 ────────────────────────────────────────────────
  const saveSettings = useCallback(
    async (patch: Partial<AppSettings>, opts?: { toast?: string | boolean }): Promise<AppSettings | null> => {
      const revAtStart = languageRevRef.current;
      const touchesLanguage = patch.language !== undefined;
      // 乐观更新（外观/滑杆即时反馈）
      if (touchesLanguage) languageRevRef.current += 1;
      setSettings((prev) => ({
        ...prev,
        ...patch,
        webdav: patch.webdav ? { ...prev.webdav, ...patch.webdav } : prev.webdav,
        mcp: patch.mcp ? { ...prev.mcp, ...patch.mcp } : prev.mcp,
      }));
      try {
        const next = await api.updateSettings(patch);
        if (next) {
          setSettings((prev) => {
            const merged = { ...prev, ...next, webdav: { ...prev.webdav, ...next.webdav }, mcp: { ...prev.mcp, ...next.mcp } };
            // 请求期间若发生了更新的本地语言切换（含其他并发设置写入），保留本地语言，避免旧响应回滚
            if ((touchesLanguage ? languageRevRef.current !== revAtStart + 1 : languageRevRef.current !== revAtStart) && prev.language !== undefined) {
              merged.language = prev.language;
            }
            const pendingLocale = readPendingLocale();
            if (pendingLocale) merged.language = pendingLocale;
            return merged;
          });
          if (typeof opts?.toast === "string") toast("success", opts.toast);
          else if (opts?.toast === true) toast("success", tGlobal("app.settingsSaved"));
        }
        return next;
      } catch (e) {
        if (isNetworkError(e)) {
          setBackendOnline(false);
          // 预览态：允许外观本地生效
          if (opts?.toast) toast("info", tGlobal("app.offlineLocalPreview"));
          return null;
        }
        toast("error", errorMessage(e, tGlobal("app.saveSettingsFailed")));
        refreshSettings();
        return null;
      }
    },
    [refreshSettings, toast],
  );

  const quickToggleTheme = useCallback(async () => {
    const current = resolveTheme(settingsRef.current.theme);
    const next = current === "dark" ? "light" : "dark";
    const revAtStart = languageRevRef.current;
    setSettings((prev) => ({ ...prev, theme: next }));
    try {
      const saved = await api.updateSettings({ theme: next });
      if (saved) {
        setSettings((prev) => {
          const merged = { ...prev, ...saved, webdav: { ...prev.webdav, ...saved.webdav }, mcp: { ...prev.mcp, ...saved.mcp } };
          if (languageRevRef.current !== revAtStart && prev.language !== undefined) merged.language = prev.language;
          const pendingLocale = readPendingLocale();
          if (pendingLocale) merged.language = pendingLocale;
          return merged;
        });
      }
    } catch {
      /* 预览态：主题仅本地生效 */
    }
  }, []);

  // ── 解析 ────────────────────────────────────────────────────
  const detectText = useCallback(async (text: string): Promise<ParsedUrl[]> => {
    return api.detectLinks(text);
  }, []);

  const addHistory = useCallback((res: ShareParseResult) => {
    setParseHistory((prev) => {
      const filtered = prev.filter((h) => h.url !== res.url);
      const existing = prev.find((h) => h.url === res.url);
      const item: ParseHistoryItem = {
        id: res.id,
        title: res.title || tGlobal("app.untitledShare"),
        url: res.url,
        pwd: res.pwd,
        provider: res.provider,
        at: Date.now(),
        fav: existing?.fav,
      };
      const next = [item, ...filtered].slice(0, 40);
      saveParseHistory(next);
      return next;
    });
  }, []);

  const parseText = useCallback(
    async (text: string, pwd?: string, accountId?: string): Promise<ShareParseResult> => {
      const res = await api.parseShare({ text, pwd, accountId });
      addHistory(res);
      return res;
    },
    [addHistory],
  );

  const toggleFavorite = useCallback((id: string) => {
    setParseHistory((prev) => {
      const next = prev.map((h) => (h.id === id ? { ...h, fav: !h.fav } : h));
      saveParseHistory(next);
      return next;
    });
  }, []);

  const removeHistory = useCallback((id: string) => {
    setParseHistory((prev) => {
      const next = prev.filter((h) => h.id !== id);
      saveParseHistory(next);
      return next;
    });
  }, []);

  const clearHistory = useCallback(() => {
    setParseHistory((prev) => {
      const next = prev.filter((h) => h.fav);
      saveParseHistory(next);
      return next;
    });
  }, []);

  // ── 派生工具 ────────────────────────────────────────────────
  const providerMeta = useCallback(
    (id: string | undefined | null): ProviderMeta => {
      const activeLocale = getActiveLocale();
      if (!id) {
        const directName = localizedProviderName("direct", tGlobal("accounts.capDirectDownload"), activeLocale);
        const directShort = localizedProviderShortName("direct", "", activeLocale);
        return {
          id: "direct" as unknown as ProviderId,
          name: directName,
          shortName: directShort,
          color: "#94a3b8",
          gradient: ["#94a3b8", "#475569"],
          domain: "",
          loginUrl: "",
          cookieDomains: [],
          cookieSuccessKeys: [],
          authMethods: [],
          supportsQr: false,
          capabilities: {
            parseShare: false,
            saveShare: false,
            listOwnFiles: false,
            getDownloadLink: true,
            directLocalDownload: true,
            offlineDownload: false,
            search: false,
          },
          description: "",
          tips: [],
        };
      }
      const found = providers.find((p) => p.id === id);
      if (found) return localizeProviderMeta(found, activeLocale);
      return {
        id: id as ProviderId,
        name: localizedProviderName(id, id, activeLocale),
        shortName: localizedProviderShortName(id, id, activeLocale),
        color: "#94a3b8",
        gradient: ["#94a3b8", "#475569"],
        domain: "",
        loginUrl: "",
        cookieDomains: [],
        cookieSuccessKeys: [],
        authMethods: [],
        supportsQr: false,
        capabilities: {
          parseShare: false,
          saveShare: false,
          listOwnFiles: false,
          getDownloadLink: true,
          directLocalDownload: false,
          offlineDownload: false,
          search: false,
        },
        description: "",
        tips: [],
      };
    },
    [providers],
  );

  const isElectron = Boolean(typeof window !== "undefined" && window.plumeDesktop?.isElectron);

  // 预览态：若未连接后端且无真实任务，用示例任务装饰下载页 / 仪表盘
  const effectiveTasks = useMemo(() => {
    if (!backendOnline && tasks.length === 0 && bootstrapped) return previewTasks();
    return tasks;
  }, [backendOnline, tasks, bootstrapped]);

  const effectiveTransfers = useMemo(() => {
    if (!backendOnline && transfers.length === 0 && bootstrapped) return previewTransfers();
    return transfers;
  }, [backendOnline, transfers, bootstrapped]);

  const effectiveOverview = useMemo<SystemOverview | null>(() => {
    if (overview) {
      if (!backendOnline) {
        return { ...overview, providerCount: providers.length || overview.providerCount };
      }
      return overview;
    }
    if (!bootstrapped) return null;
    const base = previewOverview(settings);
    return {
      ...base,
      providerCount: providers.length,
      accountCount: accounts.length,
      activeAccounts: accounts.filter((a) => a.status === "active").length,
      activeDownloads: effectiveTasks.filter((t) => t.status === "downloading" || t.status === "queued").length,
      completedDownloads: effectiveTasks.filter((t) => t.status === "completed").length,
      mcpEnabled: mcpStatus.enabled,
      mcpUrl: mcpStatus.url || base.mcpUrl,
    };
  }, [overview, backendOnline, providers.length, bootstrapped, settings, accounts, effectiveTasks, mcpStatus.enabled, mcpStatus.url]);

  const value = useMemo<AppContextValue>(
    () => ({
      backendOnline,
      bootstrapped,
      version: effectiveOverview?.version || "0.3.2",
      overview: effectiveOverview,
      providers,
      accounts,
      tasks: effectiveTasks,
      transfers: effectiveTransfers,
      settings,
      mcpStatus,
      mcpConfig,
      webdav,
      monitors,
      toasts,
      parseHistory,
      motionEnabled,
      page,
      navParams,
      navigate,
      commandOpen,
      setCommandOpen,
      accountModal,
      openAccountModal,
      closeAccountModal,
      refreshAll,
      refreshProviders,
      refreshAccounts,
      refreshTasks,
      refreshTransfers,
      refreshSettings,
      refreshMcp,
      refreshMcpConfig,
      refreshWebdav,
      refreshMonitors,
      refreshOverview,
      saveSettings,
      setMotionEnabled,
      quickToggleTheme,
      parseText,
      detectText,
      toggleFavorite,
      removeHistory,
      clearHistory,
      toast,
      dismissToast,
      providerMeta,
      isElectron,
    }),
    [
      backendOnline,
      bootstrapped,
      effectiveOverview,
      providers,
      accounts,
      effectiveTasks,
      effectiveTransfers,
      settings,
      mcpStatus,
      mcpConfig,
      webdav,
      monitors,
      toasts,
      parseHistory,
      motionEnabled,
      page,
      navParams,
      navigate,
      commandOpen,
      accountModal,
      openAccountModal,
      closeAccountModal,
      refreshAll,
      refreshProviders,
      refreshAccounts,
      refreshTasks,
      refreshTransfers,
      refreshSettings,
      refreshMcp,
      refreshMcpConfig,
      refreshWebdav,
      refreshMonitors,
      refreshOverview,
      saveSettings,
      setMotionEnabled,
      quickToggleTheme,
      parseText,
      detectText,
      toggleFavorite,
      removeHistory,
      clearHistory,
      toast,
      dismissToast,
      providerMeta,
      isElectron,
    ],
  );

  const listenersRef = useRef(new Set<(next: AppContextValue, prev: AppContextValue) => void>());
  const liveValueRef = useRef<AppContextValue>(value);
  liveValueRef.current = value;
  const prevValueRef = useRef<AppContextValue>(value);

  const bridge = useMemo<StoreBridge>(() => ({
    get: () => liveValueRef.current,
    subscribe: (fn) => {
      listenersRef.current.add(fn);
      return () => { listenersRef.current.delete(fn); };
    },
  }), []);

  useEffect(() => {
    const prev = prevValueRef.current;
    if (prev === value) return;
    prevValueRef.current = value;
    for (const fn of listenersRef.current) fn(value, prev);
  });

  return <AppContext.Provider value={bridge}>{children}</AppContext.Provider>;
}

/**
 * 按字段访问追踪的细粒度订阅 Hook：
 * 组件只订阅它在 render 期间读取过的 state 字段；未读取的字段（如下载速度、MCP 日志）变化时不再触发重渲染。
 * Proxy 的 get 始终从 liveValueRef 读取最新值，事件回调里也不会读到过期闭包数据。
 */
export function useApp(): AppContextValue {
  const bridge = useContext(AppContext);
  if (!bridge) throw new Error("useApp 必须在 <AppProvider> 内部使用");

  const keysRef = useRef<Set<string>>(new Set());
  const [, force] = useState(0);
  keysRef.current = new Set();

  useEffect(() => {
    return bridge.subscribe((next, prev) => {
      for (const key of keysRef.current) {
        if (!Object.is((next as unknown as Record<string, unknown>)[key], (prev as unknown as Record<string, unknown>)[key])) {
          force((n) => n + 1);
          return;
        }
      }
    });
  }, [bridge]);

  return useMemo(() => new Proxy({} as AppContextValue, {
    get(_target, prop) {
      if (typeof prop === "string") keysRef.current.add(prop);
      return (bridge.get() as unknown as Record<PropertyKey, unknown>)[prop];
    },
    has(_target, prop) {
      return typeof prop === "string" && (prop as string) in (bridge.get() as object);
    },
    ownKeys() {
      return Reflect.ownKeys(bridge.get() as object);
    },
    getOwnPropertyDescriptor(_target, prop) {
      if (typeof prop === "string" && (prop as string) in (bridge.get() as object)) return { enumerable: true, configurable: true };
      return undefined;
    },
  }), [bridge]);
}
