/**
 * 极速解析页：多条链接识别 → 批量解析 → 可展开文件夹树 → 下载到本地 / 转存到我的网盘
 * 另含解析历史与收藏夹（localStorage 持久化）
 * License: AGPL-3.0-or-later
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  FolderOpen,
  FolderPlus,
  Globe,
  History,
  KeyRound,
  LoaderCircle,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { api, errorMessage, isNetworkError, type ApiError } from "../api";
import { useApp } from "../store";
import type { ParsedUrl, ProviderId, RemoteFile, ShareParseResult } from "../../../core/src/types";
import { cn, copyText, formatBytes, formatTime } from "../utils";
import { ProviderIcon } from "../components/ProviderIcon";
import { FileKindIcon } from "../components/FileVisuals";
import { EmptyState, GlassCard, InlineError, ModalCloseButton, ModalShell, SPRING_CRISP, useMouseGlow } from "../components/ui";

// ── 解析会话本地结构 ─────────────────────────────────────────
interface FolderCache {
  files: RemoteFile[];
  loaded: boolean;
  loading: boolean;
  error?: string;
}

interface ParseItem {
  key: string;
  source: ParsedUrl;
  status: "parsing" | "ok" | "error";
  error?: string;
  errorCode?: string;
  result?: ShareParseResult;
  /** 已选中的文件/文件夹 ID */
  selected: Set<string>;
  /** folderId（"__root__" 表示根）→ 子项缓存 */
  cache: Map<string, FolderCache>;
  /** 当前浏览路径（面包屑） */
  path: Array<{ id: string; name: string }>;
}

const ROOT = "__root__";

function totalStats(item: ParseItem): { count: number; size: number } {
  const res = item.result;
  if (!res) return { count: 0, size: 0 };
  let count = 0;
  let size = 0;
  // 顶层
  for (const f of res.files) {
    if (item.selected.has(f.id)) {
      count++;
      size += f.size || 0;
    }
  }
  // 已加载的子目录
  for (const [, fc] of item.cache) {
    if (!fc.loaded) continue;
    for (const f of fc.files) {
      if (item.selected.has(f.id)) {
        count++;
        size += f.size || 0;
      }
    }
  }
  return { count, size };
}

export function ParsePage() {
  const {
    navParams,
    parseText,
    detectText,
    accounts,
    providers,
    settings,
    openAccountModal,
    navigate,
    saveSettings,
    toast,
    parseHistory,
    toggleFavorite,
    removeHistory,
    clearHistory,
    backendOnline,
    providerMeta,
    refreshTasks,
  } = useApp();

  const [input, setInput] = useState("");
  const [detected, setDetected] = useState<ParsedUrl[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState("");
  const [activeUrl, setActiveUrl] = useState<string>("");
  const [items, setItems] = useState<ParseItem[]>([]);
  const [parsingAll, setParsingAll] = useState(false);
  const [targetDir, setTargetDir] = useState(settings.downloadDir || "");
  const [sideTab, setSideTab] = useState<"history" | "fav">("history");
  const [downloadingKeys, setDownloadingKeys] = useState<Set<string>>(new Set());
  const [saveDialog, setSaveDialog] = useState<{ open: boolean; keys: string[] }>({ open: false, keys: [] });
  const [saveAccountId, setSaveAccountId] = useState("");
  const [saveDir, setSaveDir] = useState("0");
  const [saving, setSaving] = useState(false);
  const [globalError, setGlobalError] = useState("");
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const lastNavNonce = useRef<number>(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // 目标目录跟随设置（用户在页面内没改过时自动同步）
  useEffect(() => {
    setTargetDir((prev) => prev || settings.downloadDir || "");
  }, [settings.downloadDir]);

  // ── 识别链接（防抖）─────────────────────────────────────────
  const fallbackDetect = useCallback((raw: string): ParsedUrl[] => {
    const out: ParsedUrl[] = [];
    const re = /https?:\/\/[^\s"'<>，。；、）)]+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw))) {
      const url = m[0];
      let provider: ParsedUrl["provider"] = "unknown";
      if (/quark\.cn/i.test(url)) provider = "quark";
      else if (/pan\.baidu\.com|yun\.baidu\.com/i.test(url)) provider = "baidu";
      else if (/123pan\.com|123865\.com|123912\.com/i.test(url)) provider = "pan123";
      else if (/115\.com/i.test(url)) provider = "pan115";
      else if (/xunlei\.com/i.test(url)) provider = "xunlei";
      else if (/uc\.cn/i.test(url)) provider = "uc";
      else if (/139\.com/i.test(url)) provider = "c139";
      else if (/lanzou/i.test(url)) provider = "lanzou";
      else if (/guangya/i.test(url)) provider = "guangya";
      else if (/magnet:/i.test(url)) provider = "magnet";
      else provider = "direct";
      out.push({ raw: url, url, provider, valid: true });
    }
    return out;
  }, []);

  useEffect(() => {
    const t = input.trim();
    setDetectError("");
    if (!t) {
      setDetected([]);
      setActiveUrl("");
      return;
    }
    let cancelled = false;
    setDetecting(true);
    const timer = window.setTimeout(async () => {
      try {
        const list = await detectText(t);
        if (cancelled) return;
        setDetected(Array.isArray(list) ? list : []);
        // 仅当已单选的链接不在新列表里时清除单选；不自动选中，保证默认「解析全部」
        setActiveUrl((prev) => (list.some((d) => d.url === prev) ? prev : ""));
      } catch {
        if (cancelled) return;
        const list = fallbackDetect(t);
        setDetected(list);
        setActiveUrl((prev) => (list.some((d) => d.url === prev) ? prev : ""));
      } finally {
        if (!cancelled) setDetecting(false);
      }
    }, 380);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [input, detectText, fallbackDetect]);

  // ── 解析核心 ────────────────────────────────────────────────
  const updateItem = useCallback((key: string, updater: (it: ParseItem) => ParseItem) => {
    setItems((prev) => prev.map((it) => (it.key === key ? updater(it) : it)));
  }, []);

  const defaultSelection = (files: RemoteFile[]): Set<string> => {
    // 默认选中顶层所有非空项；目录默认不选（需要先展开或全选）
    const sel = new Set<string>();
    for (const f of files) if (!f.isDir || (f.size || 0) > 0) sel.add(f.id);
    return sel;
  };

  const parseOne = useCallback(
    async (src: ParsedUrl, pwd?: string) => {
      const key = `${src.url}#${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      const placeholder: ParseItem = {
        key,
        source: src,
        status: "parsing",
        selected: new Set(),
        cache: new Map(),
        path: [],
      };
      setItems((prev) => [placeholder, ...prev]);
      setGlobalError("");
      try {
        const accountId = accounts.find((a) => a.provider === src.provider && a.status === "active")?.id;
        const res = await parseText(src.raw || src.url, pwd || src.pwd, accountId);
        updateItem(key, (it) => ({
          ...it,
          status: "ok",
          result: res,
          selected: defaultSelection(res.files || []),
        }));
        return true;
      } catch (e) {
        const err = e as ApiError;
        updateItem(key, (it) => ({ ...it, status: "error", error: errorMessage(e, "解析失败"), errorCode: err?.code }));
        if (isNetworkError(e)) {
          // 全部失败时不再逐个弹 Toast，由页面错误卡片展示
        }
        return false;
      }
    },
    [accounts, parseText, updateItem],
  );

  const handleDetectAndParse = useCallback(
    async (rawText?: string) => {
      const content = (rawText ?? input).trim();
      if (!content) {
        toast("info", "请先粘贴分享链接或整段文案");
        textareaRef.current?.focus();
        return;
      }
      if (parsingAll) return;
      setParsingAll(true);
      setGlobalError("");
      try {
        // 先识别（避免依赖防抖结果）
        let list: ParsedUrl[] = [];
        try {
          list = await detectText(content);
        } catch (e) {
          if (isNetworkError(e)) {
            // 预览态或后端离线：使用本地识别结果并尝试解析（会失败给出友好提示）
            list = fallbackDetect(content);
          } else {
            throw e;
          }
        }
        if (!Array.isArray(list) || list.length === 0) {
          // 也可能是后端未识别出的单条链接：仍然尝试把整段文本交给 parse
          list = fallbackDetect(content);
        }
        setDetected(list);
        const targetUrl = activeUrl && list.some((d) => d.url === activeUrl) ? activeUrl : "";
        // 若用户明确单点了某条 chip，则只解析那一条；否则解析全部有效链接
        let toParse = list.filter((d) => d.valid !== false && d.provider !== "unknown");
        if (targetUrl && list.length > 1 && targetUrl === activeUrl) {
          // 用户主动选了某条：只解析那一条
          toParse = list.filter((d) => d.url === targetUrl);
        }
        if (toParse.length === 0) {
          if (/https?:\/\//i.test(content) || /magnet:/i.test(content)) {
            toParse = [{ raw: content, url: content, provider: "unknown", valid: true }];
          } else {
            setGlobalError("没有识别到可解析的网盘分享链接。请检查链接是否完整（支持夸克、百度、123、115、迅雷、UC、139、蓝奏、iLanzou、光鸭等）。");
            return;
          }
        }
        // 逐条解析（并发 3）
        const queue = [...toParse];
        const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
          while (queue.length) {
            const next = queue.shift();
            if (!next) break;
            await parseOne(next);
          }
        });
        await Promise.all(workers);
      } catch (e) {
        setGlobalError(errorMessage(e, "解析失败"));
      } finally {
        setParsingAll(false);
      }
    },
    [input, parsingAll, detectText, fallbackDetect, activeUrl, parseOne, toast],
  );

  // 来自 Dashboard / 命令面板 / 历史的导航参数
  useEffect(() => {
    const nonce = navParams.nonce;
    if (!nonce || nonce === lastNavNonce.current) return;
    if (navParams.text) {
      lastNavNonce.current = nonce;
      setInput(navParams.text);
      if (navParams.autoParse) {
        window.setTimeout(() => {
          void handleDetectAndParse(navParams.text);
        }, 60);
      }
    }
  }, [navParams, handleDetectAndParse]);

  // ── 文件夹树交互 ────────────────────────────────────────────
  const loadChildren = useCallback(
    async (itemKey: string, folderId: string) => {
      const it = itemsRef.current.find((x) => x.key === itemKey);
      if (!it || !it.result) return;
      const existing = it.cache.get(folderId);
      if (existing?.loaded || existing?.loading) return;
      updateItem(itemKey, (cur) => {
        const cache = new Map(cur.cache);
        cache.set(folderId, { files: existing?.files || [], loaded: false, loading: true });
        return { ...cur, cache };
      });
      try {
        const files = await api.shareChildren(it.result.id, folderId);
        updateItem(itemKey, (cur) => {
          const cache = new Map(cur.cache);
          cache.set(folderId, { files: Array.isArray(files) ? files : [], loaded: true, loading: false });
          // 默认：新加载的普通文件若父目录已被选中，或者用户尚未手动取消，则自动选中新出现的普通文件
          const selected = new Set(cur.selected);
          const parentSelected = folderId === ROOT ? true : cur.selected.has(folderId);
          if (parentSelected) {
            for (const f of files) if (!f.isDir) selected.add(f.id);
            if (folderId !== ROOT) selected.add(folderId);
          }
          return { ...cur, cache, selected };
        });
      } catch (e) {
        updateItem(itemKey, (cur) => {
          const cache = new Map(cur.cache);
          cache.set(folderId, { files: [], loaded: false, loading: false, error: errorMessage(e, "加载子目录失败") });
          return { ...cur, cache };
        });
      }
    },
    [updateItem],
  );

  const openFolder = useCallback(
    (itemKey: string, folder: { id: string; name: string }) => {
      updateItem(itemKey, (cur) => {
        const cache = new Map(cur.cache);
        if (!cache.has(folder.id)) cache.set(folder.id, { files: [], loaded: false, loading: false });
        // 根目录用 "__root__" 占位
        return { ...cur, cache, path: [...cur.path, { id: folder.id, name: folder.name }] };
      });
      void loadChildren(itemKey, folder.id);
    },
    [updateItem, loadChildren],
  );

  const goRoot = useCallback(
    (itemKey: string) => {
      updateItem(itemKey, (cur) => ({ ...cur, path: [] }));
      // 确保根目录缓存
      const it = itemsRef.current.find((x) => x.key === itemKey);
      if (it && !it.cache.has(ROOT)) {
        updateItem(itemKey, (cur) => {
          const cache = new Map(cur.cache);
          cache.set(ROOT, { files: cur.result?.files || [], loaded: true, loading: false });
          return { ...cur, cache };
        });
      }
    },
    [updateItem],
  );

  // 首次解析成功后初始化 ROOT 缓存
  useEffect(() => {
    for (const it of items) {
      if (it.status === "ok" && it.result && !it.cache.has(ROOT)) {
        updateItem(it.key, (cur) => {
          const cache = new Map(cur.cache);
          cache.set(ROOT, { files: cur.result?.files || [], loaded: true, loading: false });
          return { ...cur, cache };
        });
      }
    }
  }, [items, updateItem]);

  const toggleSelect = (itemKey: string, file: RemoteFile) => {
    updateItem(itemKey, (cur) => {
      const selected = new Set(cur.selected);
      if (selected.has(file.id)) selected.delete(file.id);
      else selected.add(file.id);
      return { ...cur, selected };
    });
  };

  const currentFolderFiles = (it: ParseItem): RemoteFile[] => {
    const folderId = it.path.length ? it.path[it.path.length - 1].id : ROOT;
    if (folderId === ROOT) return it.result?.files || [];
    return it.cache.get(folderId)?.files || [];
  };

  const currentFolderState = (it: ParseItem): FolderCache | undefined => {
    const folderId = it.path.length ? it.path[it.path.length - 1].id : ROOT;
    if (folderId === ROOT) return { files: it.result?.files || [], loaded: true, loading: false };
    return it.cache.get(folderId);
  };

  const selectAllInFolder = (itemKey: string, select: boolean) => {
    updateItem(itemKey, (cur) => {
      const files = currentFolderFiles(cur);
      const selected = new Set(cur.selected);
      for (const f of files) {
        if (select) selected.add(f.id);
        else selected.delete(f.id);
      }
      return { ...cur, selected };
    });
  };

  const invertFolder = (itemKey: string) => {
    updateItem(itemKey, (cur) => {
      const files = currentFolderFiles(cur);
      const selected = new Set(cur.selected);
      for (const f of files) {
        if (selected.has(f.id)) selected.delete(f.id);
        else selected.add(f.id);
      }
      return { ...cur, selected };
    });
  };

  const removeItem = (key: string) => setItems((prev) => prev.filter((x) => x.key !== key));

  const reparseItem = (key: string) => {
    const it = itemsRef.current.find((x) => x.key === key);
    if (!it) return;
    removeItem(key);
    void parseOne(it.source, it.source.pwd);
  };

  // ── 下载到本地 ──────────────────────────────────────────────
  const downloadItem = async (it: ParseItem) => {
    if (!it.result || it.status !== "ok") return;
    const ids = Array.from(it.selected);
    if (ids.length === 0) {
      toast("info", "请先勾选要下载的文件或文件夹");
      return;
    }
    setDownloadingKeys((prev) => new Set(prev).add(it.key));
    try {
      const res = await api.shareDownload({
        parseId: it.result.id,
        fileIds: ids,
        targetDir: targetDir.trim() || undefined,
      });
      const n = res.tasks?.length || 0;
      toast("success", `已创建 ${n} 个下载任务，保存至 ${targetDir || settings.downloadDir}${res.message ? ` · ${res.message}` : ""}`, "开始下载");
      void refreshTasks();
      // 清除该条已选项，方便继续下下一批
      updateItem(it.key, (cur) => ({ ...cur, selected: new Set() }));
    } catch (e) {
      const err = e as ApiError;
      if (err?.isAuth) {
        openAccountModal(it.result.provider as ProviderId, { reason: "下载该分享需要登录对应网盘账号，请先登录后重试。" });
      }
      toast("error", errorMessage(e, "创建下载任务失败"), "下载失败");
    } finally {
      setDownloadingKeys((prev) => {
        const next = new Set(prev);
        next.delete(it.key);
        return next;
      });
    }
  };

  const pickDirectory = async () => {
    const desk = window.plumeDesktop;
    if (desk) {
      try {
        const dir = await desk.pickDirectory(targetDir || settings.downloadDir);
        if (dir) setTargetDir(dir);
        return;
      } catch {
        /* fallthrough */
      }
    }
    const cur = targetDir || settings.downloadDir;
    const entered = window.prompt("请输入目标保存目录（浏览器环境无法调起系统文件夹选择器）", cur);
    if (entered && entered.trim()) setTargetDir(entered.trim());
  };

  // ── 转存到我的网盘 ──────────────────────────────────────────
  const openSaveDialog = (it: ParseItem) => {
    const ids = Array.from(it.selected);
    if (ids.length === 0) {
      toast("info", "请先勾选要转存的文件或文件夹");
      return;
    }
    const prov = it.result?.provider;
    const prefer = accounts.find((a) => a.provider === prov && a.status === "active") || accounts.find((a) => a.status === "active") || accounts[0];
    setSaveAccountId(prefer?.id || "");
    setSaveDir("0");
    setSaveDialog({ open: true, keys: [it.key] });
  };

  const submitSave = async () => {
    if (!saveAccountId) {
      toast("info", "请选择要转存到的网盘账号");
      return;
    }
    const keys = saveDialog.keys;
    setSaving(true);
    let okCount = 0;
    try {
      for (const key of keys) {
        const it = itemsRef.current.find((x) => x.key === key);
        if (!it?.result) continue;
        const ids = Array.from(it.selected);
        if (!ids.length) continue;
        try {
          const res = await api.shareSave({
            parseId: it.result.id,
            fileIds: ids,
            targetAccountId: saveAccountId,
            targetDir: saveDir.trim() || "0",
          });
          okCount++;
          toast("success", res.message || `已转存 ${res.savedCount} 项到目标目录 ${res.targetDir || saveDir}`, "转存成功");
          updateItem(key, (cur) => ({ ...cur, selected: new Set() }));
        } catch (e) {
          toast("error", errorMessage(e, "转存失败"), "转存失败");
        }
      }
      if (okCount > 0) setSaveDialog({ open: false, keys: [] });
    } finally {
      setSaving(false);
    }
  };

  // ── 历史 / 收藏 ─────────────────────────────────────────────
  const favs = useMemo(() => parseHistory.filter((h) => h.fav), [parseHistory]);
  const historyList = sideTab === "fav" ? favs : parseHistory;
  const openHistory = (url: string, pwd?: string) => {
    setInput(url);
    setActiveUrl(url);
    window.setTimeout(() => void handleDetectAndParse(pwd ? `${url} 提取码：${pwd}` : url), 40);
  };

  // ── 统计 ────────────────────────────────────────────────────
  const parsingCount = items.filter((i) => i.status === "parsing").length;
  const okItems = items.filter((i) => i.status === "ok");
  const selectedAllKeys = okItems.filter((i) => i.selected.size > 0).map((i) => i.key);
  const totalSelected = okItems.reduce((s, it) => s + totalStats(it).count, 0);
  const totalSelectedSize = okItems.reduce((s, it) => s + totalStats(it).size, 0);

  const saveAccount = accounts.find((a) => a.id === saveAccountId);

  return (
    <div className="page-wrap">
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Sparkles size={12} />
            极速解析
          </div>
          <h1 className="page-title">粘贴链接，剩下的交给云羽。</h1>
          <p className="page-sub">一次粘贴多条分享链接或整段分享文案，自动识别平台与提取码，展开文件夹挑选文件，再一键直连下载到本机或转存到自己的网盘。</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn" onClick={() => navigate("transfers", { tab: "batch" })}>
            <FolderPlus size={15} />
            批量转存工作台
          </button>
          <button type="button" className="btn" onClick={() => navigate("downloads")}>
            <Download size={15} />
            下载管理
          </button>
        </div>
      </div>

      <div className="parse-layout">
        {/* 主列 */}
        <div style={{ minWidth: 0 }}>
          {/* 输入卡 */}
          <GlassCard className="parse-input-card" style={{ padding: "18px 18px 14px", borderRadius: 24 }}>
            <div className="paste-box" style={{ marginTop: 0 }}>
              <textarea
                ref={textareaRef}
                className="paste-textarea"
                style={{ minHeight: 104 }}
                placeholder="一次粘贴多条分享链接或整段分享文案…&#10;例如：&#10;https://pan.quark.cn/s/xxxx 提取码：abcd&#10;https://www.123pan.com/s/xxxx 密码:1234"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    void handleDetectAndParse();
                  }
                }}
                spellCheck={false}
              />
              <div className="paste-toolbar">
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", flex: 1, minWidth: 0 }}>
                  {detecting ? (
                    <span className="pill sm">
                      <LoaderCircle size={11} className="spin" />
                      正在识别链接…
                    </span>
                  ) : detected.length > 0 ? (
                    <span className="pill sm accent">
                      <Zap size={11} />
                      已识别 {detected.length} 条链接
                      {detected.filter((d) => d.pwd).length > 0 ? ` · ${detected.filter((d) => d.pwd).length} 个提取码` : ""}
                    </span>
                  ) : (
                    <span className="text-xs text-3">支持一次粘贴多条，也可粘贴磁力链接 / HTTP 直链</span>
                  )}
                </div>
                <div className="paste-actions">
                  {input && (
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setInput(""); setDetected([]); setActiveUrl(""); }}>
                      <X size={13} />
                      清空
                    </button>
                  )}
                  <motion.button
                    type="button"
                    className="btn btn-primary"
                    disabled={parsingAll || !input.trim()}
                    onClick={() => void handleDetectAndParse()}
                    whileTap={{ scale: 0.96 }}
                  >
                    {parsingAll ? <LoaderCircle size={15} className="spin" /> : <Zap size={15} fill="currentColor" fillOpacity={0.24} />}
                    {parsingAll ? "正在解析…" : activeUrl && detected.length > 1 ? "解析所选链接" : detected.length > 1 ? `解析全部 ${detected.length} 条` : "识别并解析"}
                  </motion.button>
                </div>
              </div>
            </div>

            {/* 识别出的链接 chips */}
            <AnimatePresence>
              {detected.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  style={{ overflow: "hidden" }}
                >
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 7, paddingTop: 12 }}>
                    {detected.map((d, i) => {
                      const meta = providerMeta(d.provider);
                      const selected = activeUrl === d.url;
                      const known = d.provider !== "unknown";
                      return (
                        <motion.button
                          key={`${d.url}-${i}`}
                          type="button"
                          layout
                          className={cn("detect-chip", selected && "selected")}
                          onClick={() => setActiveUrl(selected && detected.length > 1 ? "" : d.url)}
                          title={`${d.url}\n点击选择只解析这一条；再次点击取消单选（解析全部）`}
                          initial={{ opacity: 0, scale: 0.9, y: 6 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          transition={{ ...SPRING_CRISP, delay: i * 0.03 }}
                        >
                          <ProviderIcon id={d.provider === "unknown" ? "direct" : d.provider} size={22} />
                          <span style={{ maxWidth: 190, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 600, color: "var(--text-1)" }}>
                            {meta.shortName}
                          </span>
                          <span className="mono text-xs text-3" style={{ maxWidth: 120, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {(() => {
                              try {
                                return new URL(d.url).hostname;
                              } catch {
                                return d.url.slice(0, 22);
                              }
                            })()}
                          </span>
                          {d.pwd && (
                            <span className="pill accent xs mono">
                              <KeyRound size={9} />
                              {d.pwd}
                            </span>
                          )}
                          {!known && <span className="pill amber xs">未识别平台</span>}
                          {selected && detected.length > 1 && (
                            <span className="pill xs" style={{ background: "var(--accent-solid)", color: "#fff", borderColor: "transparent" }}>
                              单选
                            </span>
                          )}
                        </motion.button>
                      );
                    })}
                  </div>
                  {detected.length > 1 && (
                    <div style={{ fontSize: 11.5, color: "var(--text-3)", marginTop: 7 }}>
                      提示：默认批量解析全部有效链接；点击某条链接可切换为「只解析这一条」。
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </GlassCard>

          {/* 全局错误 */}
          {globalError && (
            <div style={{ marginTop: 12 }}>
              <InlineError message={globalError} />
            </div>
          )}

          {/* 解析结果 */}
          <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 14 }}>
            <AnimatePresence initial={false}>
              {items.map((it) => (
                <ParseResultCard
                  key={it.key}
                  item={it}
                  onRemove={() => removeItem(it.key)}
                  onReparse={() => reparseItem(it.key)}
                  onOpenFolder={(f) => openFolder(it.key, f)}
                  onGoRoot={() => goRoot(it.key)}
                  onGoPath={(idx) => updateItem(it.key, (cur) => ({ ...cur, path: cur.path.slice(0, idx) }))}
                  onToggle={(f) => toggleSelect(it.key, f)}
                  onSelectAll={(v) => selectAllInFolder(it.key, v)}
                  onInvert={() => invertFolder(it.key)}
                  onDownload={() => void downloadItem(it)}
                  onSave={() => openSaveDialog(it)}
                  downloading={downloadingKeys.has(it.key)}
                  onLogin={() => {
                    const prov = String(it.result?.provider || it.source.provider || "");
                    openAccountModal(prov && prov !== "unknown" && prov !== "direct" ? (prov as ProviderId) : undefined, {
                      reason: "解析或下载该链接需要对应网盘账号的登录态，登录后会自动重试。",
                    });
                  }}
                />
              ))}
            </AnimatePresence>

            {items.length === 0 && !parsingAll && (
              <GlassCard style={{ padding: 0 }}>
                <EmptyState
                  icon={<Sparkles size={28} />}
                  title="解析结果会出现在这里"
                  desc="粘贴分享链接后点击「识别并解析」。你可以展开分享里的文件夹逐层挑选文件，勾选后直接下载到本机，或转存到自己的网盘。"
                />
              </GlassCard>
            )}
          </div>

          {/* 底部悬停操作栏 */}
          <AnimatePresence>
            {okItems.length > 0 && (
              <motion.div
                className="action-dock"
                initial={{ opacity: 0, y: 26, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 26, scale: 0.97 }}
                transition={{ type: "spring", stiffness: 420, damping: 32 }}
              >
                <div className="dock-row">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "1 1 260px", minWidth: 0 }}>
                    <FolderOpen size={16} style={{ color: "var(--accent-1)", flex: "none" }} />
                    <span style={{ fontSize: 12.5, fontWeight: 620, color: "var(--text-2)", flex: "none" }}>保存到</span>
                    <input
                      className="input sm mono"
                      style={{ flex: 1, minWidth: 120 }}
                      value={targetDir}
                      placeholder={settings.downloadDir || "默认下载目录"}
                      onChange={(e) => setTargetDir(e.target.value)}
                      onBlur={() => {
                        const v = targetDir.trim();
                        if (v && v !== settings.downloadDir && backendOnline) {
                          void saveSettings({ downloadDir: v }, { toast: "默认下载位置已更新" });
                        }
                      }}
                      title="目标保存路径（修改并失焦后会同步为默认下载目录）"
                    />
                    <button type="button" className="btn btn-sm" onClick={() => void pickDirectory()} title="选择文件夹">
                      <FolderOpen size={13} />
                      选择文件夹
                    </button>
                    {targetDir !== settings.downloadDir && (
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setTargetDir(settings.downloadDir)} title="恢复默认下载目录">
                        <RotateCcw size={13} />
                      </button>
                    )}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginLeft: "auto", flexWrap: "wrap" }}>
                    <span className="text-sm text-2" style={{ whiteSpace: "nowrap" }}>
                      已选 <b style={{ color: "var(--text-1)" }} className="num">{totalSelected}</b> 项 · 共{" "}
                      <b style={{ color: "var(--text-1)" }} className="num">{formatBytes(totalSelectedSize)}</b>
                    </span>
                    <motion.button
                      type="button"
                      className="btn btn-primary"
                      disabled={selectedAllKeys.length === 0 || downloadingKeys.size > 0}
                      whileTap={{ scale: 0.96 }}
                      onClick={() => {
                        // 依次为每个已选的解析结果创建下载任务
                        for (const key of selectedAllKeys) {
                          const it = itemsRef.current.find((x) => x.key === key);
                          if (it) void downloadItem(it);
                        }
                      }}
                    >
                      {downloadingKeys.size > 0 ? <LoaderCircle size={15} className="spin" /> : <Download size={15} />}
                      下载到本地
                    </motion.button>
                    <motion.button
                      type="button"
                      className="btn"
                      disabled={selectedAllKeys.length === 0 || accounts.length === 0}
                      whileTap={{ scale: 0.96 }}
                      onClick={() => {
                        if (accounts.length === 0) {
                          openAccountModal();
                          return;
                        }
                        const prov = itemsRef.current.find((x) => selectedAllKeys.includes(x.key))?.result?.provider;
                        const prefer = accounts.find((a) => a.provider === prov && a.status === "active") || accounts.find((a) => a.status === "active") || accounts[0];
                        setSaveAccountId(prefer?.id || "");
                        setSaveDir("0");
                        setSaveDialog({ open: true, keys: selectedAllKeys });
                      }}
                      title={accounts.length === 0 ? "还没有登录任何网盘账号" : "转存到我的网盘"}
                    >
                      <Save size={15} />
                      转存到我的网盘
                    </motion.button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* 侧栏：解析历史 / 收藏夹 */}
        <GlassCard style={{ padding: "14px 12px 10px", position: "sticky", top: 4 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "0 4px 10px" }}>
            <div style={{ fontSize: 14, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
              <History size={15} style={{ color: "var(--accent-1)" }} />
              {sideTab === "fav" ? "收藏夹" : "解析历史"}
            </div>
            {parseHistory.length > 0 && sideTab === "history" && (
              <button type="button" className="icon-btn sm" title="清空未收藏的历史" onClick={() => clearHistory()}>
                <Trash2 size={13} />
              </button>
            )}
          </div>
          <div className="segmented full" style={{ marginBottom: 8 }}>
            <button type="button" className={cn("segmented-item", sideTab === "history" && "active")} onClick={() => setSideTab("history")}>
              {sideTab === "history" && <motion.span layoutId="parse-side-tab" className="segmented-thumb" />}
              <span>历史 {parseHistory.length}</span>
            </button>
            <button type="button" className={cn("segmented-item", sideTab === "fav" && "active")} onClick={() => setSideTab("fav")}>
              {sideTab === "fav" && <motion.span layoutId="parse-side-tab" className="segmented-thumb" />}
              <span>收藏 {favs.length}</span>
            </button>
          </div>

          <div style={{ maxHeight: 460, overflowY: "auto", display: "flex", flexDirection: "column", gap: 1 }}>
            {historyList.length === 0 ? (
              <div style={{ padding: "22px 10px", textAlign: "center", fontSize: 12.5, color: "var(--text-3)", lineHeight: 1.6 }}>
                {sideTab === "fav" ? (
                  <>
                    还没有收藏的链接。
                    <br />
                    在历史记录上点击 <Star size={11} style={{ display: "inline", verticalAlign: "-1px" }} /> 即可收藏常用分享。
                  </>
                ) : (
                  "解析过的分享链接会记录在这里（仅保存在本机），点击可一键重新解析。"
                )}
              </div>
            ) : (
              historyList.map((h) => {
                const meta = providerMeta(h.provider);
                return (
                  <div key={h.id} className="history-item" onClick={() => openHistory(h.url, h.pwd)} role="button" tabIndex={0}
                    onKeyDown={(e) => { if (e.key === "Enter") openHistory(h.url, h.pwd); }}>
                    <ProviderIcon id={h.provider || "direct"} size={24} style={{ marginTop: 2 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="history-title">{h.title}</div>
                      <div className="history-meta">
                        <span>{meta.shortName}</span>
                        <span>·</span>
                        <span>{formatTime(h.at).slice(5, 16)}</span>
                        {h.pwd && (
                          <>
                            <span>·</span>
                            <span className="mono">码 {h.pwd}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 0 }} onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="icon-btn sm"
                        title={h.fav ? "取消收藏" : "收藏"}
                        onClick={() => toggleFavorite(h.id)}
                        style={{ color: h.fav ? "#fbbf24" : undefined }}
                      >
                        <Star size={13} fill={h.fav ? "currentColor" : "none"} />
                      </button>
                      <button type="button" className="icon-btn sm" title="删除记录" onClick={() => removeHistory(h.id)}>
                        <X size={13} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </GlassCard>
      </div>

      {/* 转存弹窗 */}
      <ModalShell open={saveDialog.open} onClose={() => !saving && setSaveDialog({ open: false, keys: [] })} className="narrow">
        <div className="modal-head">
          <div style={{ fontSize: 16, fontWeight: 720, display: "flex", alignItems: "center", gap: 8 }}>
            <Save size={16} style={{ color: "var(--accent-1)" }} />
            转存到我的网盘
          </div>
          <ModalCloseButton onClick={() => !saving && setSaveDialog({ open: false, keys: [] })} />
        </div>
        <div className="modal-body">
          {accounts.length === 0 ? (
            <EmptyState
              compact
              icon={<KeyRound size={24} />}
              title="还没有登录网盘账号"
              desc="转存需要目标网盘的登录态，请先添加账号。"
              action={
                <button type="button" className="btn btn-primary" onClick={() => { setSaveDialog({ open: false, keys: [] }); openAccountModal(); }}>
                  去添加账号
                </button>
              }
            />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="field">
                <label className="field-label">目标网盘账号</label>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  {accounts.map((a) => {
                    const meta = providerMeta(a.provider);
                    const active = a.id === saveAccountId;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => setSaveAccountId(a.id)}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 9,
                          padding: "8px 10px",
                          borderRadius: 13,
                          cursor: "pointer",
                          textAlign: "left",
                          color: "var(--text-1)",
                          border: active ? "1px solid color-mix(in srgb, var(--accent-solid) 60%, transparent)" : "1px solid var(--glass-stroke)",
                          background: active ? "color-mix(in srgb, var(--accent-solid) 16%, transparent)" : "var(--glass-bg-soft)",
                          transition: "all 0.2s ease",
                        }}
                      >
                        <ProviderIcon id={a.provider} size={26} />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="truncate" style={{ fontSize: 13, fontWeight: 620 }}>{a.label}</div>
                          <div className="truncate" style={{ fontSize: 11, color: "var(--text-3)" }}>
                            {meta.shortName}
                            {a.nickname ? ` · ${a.nickname}` : ""}
                          </div>
                        </div>
                        {a.status !== "active" && <span className="pill amber xs">待验证</span>}
                        {active && <Check size={15} style={{ color: "var(--accent-1)", flex: "none" }} />}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="save-dir">
                  目标目录 ID / 路径
                </label>
                <input
                  id="save-dir"
                  className="input mono"
                  value={saveDir}
                  onChange={(e) => setSaveDir(e.target.value)}
                  placeholder='默认 "0" 为根目录；WebDAV / OpenList 请填路径如 /downloads'
                />
                <div className="field-hint">
                  大多数网盘根目录为 <span className="mono">0</span>；WebDAV / OpenList 使用路径（例如 <span className="mono">/Plume</span>）。
                  {saveAccount && saveAccount.provider === "webdav" && " 当前目标为 WebDAV，请填写目录路径。"}
                </div>
              </div>
              <div className="field-hint">
                将转存 <b style={{ color: "var(--text-1)" }}>{saveDialog.keys.length}</b> 个解析结果中已勾选的文件/文件夹，文件夹会由后端自动递归处理。
              </div>
            </div>
          )}
        </div>
        {accounts.length > 0 && (
          <div className="modal-foot">
            <button type="button" className="btn" disabled={saving} onClick={() => setSaveDialog({ open: false, keys: [] })}>
              取消
            </button>
            <motion.button type="button" className="btn btn-primary" disabled={saving || !saveAccountId} whileTap={{ scale: 0.96 }} onClick={() => void submitSave()}>
              {saving ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />}
              {saving ? "正在转存…" : "确认转存"}
            </motion.button>
          </div>
        )}
      </ModalShell>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
// 单条解析结果卡片
// ══════════════════════════════════════════════════════════════
function ParseResultCard({
  item,
  onRemove,
  onReparse,
  onOpenFolder,
  onGoRoot,
  onGoPath,
  onToggle,
  onSelectAll,
  onInvert,
  onDownload,
  onSave,
  downloading,
  onLogin,
}: {
  item: ParseItem;
  onRemove: () => void;
  onReparse: () => void;
  onOpenFolder: (folder: { id: string; name: string }) => void;
  onGoRoot: () => void;
  onGoPath: (idx: number) => void;
  onToggle: (f: RemoteFile) => void;
  onSelectAll: (select: boolean) => void;
  onInvert: () => void;
  onDownload: () => void;
  onSave: () => void;
  downloading: boolean;
  onLogin: () => void;
}) {
  const { providerMeta, toast } = useApp();
  const meta = providerMeta(item.result?.provider || item.source.provider);
  const res = item.result;
  const folderId = item.path.length ? item.path[item.path.length - 1].id : ROOT;
  const folderCache: FolderCache | undefined =
    folderId === ROOT ? { files: res?.files || [], loaded: true, loading: false } : item.cache.get(folderId);
  const files = folderCache?.files || [];
  const stats = totalStats(item);
  const allChecked = files.length > 0 && files.every((f) => item.selected.has(f.id));
  const someChecked = files.some((f) => item.selected.has(f.id));
  const isAuthError = item.status === "error" && /AUTH|LOGIN|COOKIE|INVALID_CREDENTIAL|UNAUTHORIZED|PERMISSION/i.test(`${item.errorCode || ""} ${item.error || ""}`);
  const needsLogin = isAuthError || /登录|会员|权限/.test(item.error || "");
  const ref = useMouseGlow<HTMLDivElement>();

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 18, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -10, scale: 0.98 }}
      transition={{ type: "spring", stiffness: 380, damping: 32 }}
    >
      <div ref={ref} className="glass mouse-glow parse-result-card">
        {/* 顶部信息 */}
        <div className="parse-result-head">
          <ProviderIcon id={item.result?.provider || (item.source.provider === "unknown" ? "direct" : item.source.provider)} size={40} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap", marginBottom: 3 }}>
              <span className="pill sm" style={{ color: meta.color }}>
                {meta.shortName}
              </span>
              {item.status === "parsing" && (
                <span className="pill accent sm">
                  <LoaderCircle size={11} className="spin" />
                  正在解析分享…
                </span>
              )}
              {res && (
                <>
                  <span className="pill sm">
                    <FolderOpen size={11} />
                    共 {res.totalCount ?? res.files.length} 项
                  </span>
                  <span className="pill sm">
                    <Download size={11} />
                    {formatBytes(res.totalSize ?? res.files.reduce((s, f) => s + (f.size || 0), 0))}
                  </span>
                  {res.pwd && (
                    <span className="pill accent sm mono">
                      <KeyRound size={10} />
                      提取码 {res.pwd}
                    </span>
                  )}
                  {res.owner && <span className="pill sm gray">分享者：{res.owner}</span>}
                </>
              )}
            </div>
            <div className="parse-result-title">{res?.title || item.source.url}</div>
            {res?.url && (
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
                <span className="mono text-xs text-3 truncate" style={{ maxWidth: 380 }} title={res.url}>
                  {res.url}
                </span>
                <button
                  type="button"
                  className="icon-btn sm"
                  title="复制分享链接"
                  onClick={async () => {
                    const ok = await copyText(res.pwd ? `${res.url} 提取码：${res.pwd}` : res.url);
                    toast(ok ? "success" : "warning", ok ? "已复制分享链接" : "复制失败");
                  }}
                >
                  <Copy size={12} />
                </button>
              </div>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 2, flex: "none" }}>
            <button type="button" className="icon-btn" title="重新解析" onClick={onReparse}>
              <RefreshCw size={15} />
            </button>
            <button type="button" className="icon-btn danger" title="移除这条结果" onClick={onRemove}>
              <X size={16} />
            </button>
          </div>
        </div>

        {/* 解析中骨架 */}
        {item.status === "parsing" && (
          <div style={{ padding: "18px 18px 20px", display: "flex", flexDirection: "column", gap: 10 }}>
            {[82, 64, 74, 48].map((w, i) => (
              <motion.div
                key={i}
                style={{ height: 34, borderRadius: 11, background: "var(--glass-bg-hover)", width: `${w}%` }}
                animate={{ opacity: [0.45, 0.9, 0.45] }}
                transition={{ duration: 1.4, repeat: Infinity, delay: i * 0.14 }}
              />
            ))}
            <div style={{ fontSize: 12, color: "var(--text-3)", display: "flex", alignItems: "center", gap: 6, marginTop: 2 }}>
              <LoaderCircle size={13} className="spin" />
              正在向 {meta.shortName} 请求分享信息，较大的分享可能需要几秒钟…
            </div>
          </div>
        )}

        {/* 错误态 */}
        {item.status === "error" && (
          <div style={{ padding: "18px 18px 18px" }}>
            <div
              style={{
                display: "flex",
                gap: 12,
                alignItems: "flex-start",
                padding: "14px 14px",
                borderRadius: 16,
                background: needsLogin ? "rgba(245,158,11,0.1)" : "rgba(248,113,113,0.1)",
                border: `1px solid ${needsLogin ? "rgba(245,158,11,0.32)" : "rgba(248,113,113,0.3)"}`,
              }}
            >
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 12,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flex: "none",
                  background: needsLogin ? "rgba(245,158,11,0.2)" : "rgba(248,113,113,0.2)",
                  color: needsLogin ? "#fbbf24" : "#f87171",
                }}
              >
                {needsLogin ? <Lock size={18} /> : <AlertTriangle size={18} />}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 680, marginBottom: 3 }}>
                  {needsLogin ? `这条 ${meta.shortName} 分享需要登录后解析` : "解析失败"}
                </div>
                <div style={{ fontSize: 12.5, color: "var(--text-2)", lineHeight: 1.6, wordBreak: "break-word" }}>{item.error}</div>
                {item.errorCode && <div className="mono" style={{ fontSize: 11, color: "var(--text-3)", marginTop: 4 }}>错误码：{item.errorCode}</div>}
                <div style={{ display: "flex", gap: 8, marginTop: 11, flexWrap: "wrap" }}>
                  {needsLogin && item.source.provider !== "unknown" && (
                    <motion.button type="button" className="btn btn-primary btn-sm" whileTap={{ scale: 0.96 }} onClick={onLogin}>
                      <KeyRound size={13} />
                      一键登录 {meta.shortName}
                    </motion.button>
                  )}
                  <button type="button" className="btn btn-sm" onClick={onReparse}>
                    <RefreshCw size={13} />
                    重试解析
                  </button>
                  {item.source.pwd && (
                    <span className="pill sm gray mono" style={{ alignSelf: "center" }}>
                      已带提取码 {item.source.pwd}
                    </span>
                  )}
                </div>
              </div>
            </div>
            {!isAuthError && /提取码|密码/.test(item.error || "") && (
              <div style={{ marginTop: 10, display: "flex", gap: 8, alignItems: "center" }}>
                <KeyRound size={14} style={{ color: "var(--text-3)" }} />
                <span className="text-xs text-3">提取码识别错误时，可以把它附在链接文本后面重新粘贴（例如：链接 提取码：abcd）。</span>
              </div>
            )}
          </div>
        )}

        {/* 成功态：文件树 */}
        {item.status === "ok" && res && (
          <>
            {res.warnings && res.warnings.length > 0 && (
              <div style={{ padding: "10px 18px 0" }}>
                {res.warnings.map((w, i) => (
                  <div key={i} style={{ display: "flex", gap: 7, alignItems: "flex-start", fontSize: 12, color: "#fbbf24", lineHeight: 1.55 }}>
                    <ShieldAlert size={14} style={{ flex: "none", marginTop: 2 }} />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {/* 工具栏：面包屑 + 全选 */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "10px 14px 8px 18px", flexWrap: "wrap" }}>
              <div className="breadcrumb">
                <button type="button" className={cn(item.path.length === 0 && "current")} onClick={onGoRoot}>
                  根目录
                </button>
                {item.path.map((seg, i) => (
                  <span key={`${seg.id}-${i}`} style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                    <ChevronRight size={12} style={{ color: "var(--text-4)" }} />
                    <button type="button" className={cn(i === item.path.length - 1 && "current")} onClick={() => onGoPath(i + 1)}>
                      {seg.name}
                    </button>
                  </span>
                ))}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => onSelectAll(!allChecked)}>
                  {allChecked ? "取消全选" : "全选本层"}
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={onInvert}>
                  反选
                </button>
                <span className="pill sm accent">
                  已选 {stats.count} 项 · {formatBytes(stats.size)}
                </span>
              </div>
            </div>

            {/* 列表 */}
            <div style={{ padding: "0 8px 8px", maxHeight: 340, overflowY: "auto" }}>
              {((fileRows(files, item, folderCache, onOpenFolder, onToggle) as unknown as any[])?.length ?? 0) > 0 ? (
                fileRows(files, item, folderCache, onOpenFolder, onToggle)
              ) : folderCache?.loading ? (
                <div style={{ padding: "26px 10px", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, color: "var(--text-2)", fontSize: 13 }}>
                  <LoaderCircle size={16} className="spin" />
                  正在读取文件夹内容…
                </div>
              ) : folderCache?.error ? (
                <div style={{ padding: "16px 10px" }}>
                  <InlineError message={folderCache.error} />
                </div>
              ) : (
                <div className="empty-state" style={{ padding: "24px 12px" }}>
                  <div className="empty-orb" style={{ width: 48, height: 48, borderRadius: 16 }}>
                    <FolderOpen size={22} />
                  </div>
                  <div style={{ fontSize: 13, color: "var(--text-2)" }}>这个文件夹是空的</div>
                </div>
              )}
            </div>

            {/* 卡片底部操作 */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "11px 16px 13px 18px",
                borderTop: "1px solid var(--divider)",
                flexWrap: "wrap",
              }}
            >
              <div style={{ fontSize: 12, color: "var(--text-3)", lineHeight: 1.5, flex: "1 1 200px" }}>
                提示：勾选文件夹会由后端自动递归展开其中所有文件；双击文件夹可进入查看。
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <motion.button
                  type="button"
                  className="btn btn-primary"
                  disabled={stats.count === 0 || downloading}
                  whileTap={{ scale: 0.96 }}
                  onClick={onDownload}
                >
                  {downloading ? <LoaderCircle size={15} className="spin" /> : <Download size={15} />}
                  {downloading ? "正在创建任务…" : "下载到本地"}
                </motion.button>
                <motion.button type="button" className="btn" disabled={stats.count === 0} whileTap={{ scale: 0.96 }} onClick={onSave}>
                  <Save size={15} />
                  转存到我的网盘
                </motion.button>
              </div>
            </div>
          </>
        )}
      </div>
    </motion.div>
  );
}

function fileRows(
  files: RemoteFile[],
  item: ParseItem,
  folderCache: FolderCache | undefined,
  onOpenFolder: (f: { id: string; name: string }) => void,
  onToggle: (f: RemoteFile) => void,
): React.ReactNode {
  if (!folderCache?.loaded && files.length === 0 && folderCache?.loading) return [];
  // 文件夹在前、文件在后，按名称排序
  const sorted = [...files].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return (a.name || "").localeCompare(b.name || "", "zh-CN");
  });
  return sorted.map((f, idx) => {
    const checked = item.selected.has(f.id);
    return (
      <motion.div
        key={f.id}
        className={cn("tree-row", checked && "selected")}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, delay: Math.min(idx * 0.018, 0.3) }}
      >
        <button
          type="button"
          className={cn("tree-checkbox", checked && "checked")}
          role="checkbox"
          aria-checked={checked}
          aria-label={`选择 ${f.name}`}
          onClick={() => onToggle(f)}
        >
          {checked && <Check size={12} strokeWidth={3} />}
        </button>
        <div
          className="tree-row-inner"
          onDoubleClick={() => f.isDir && onOpenFolder({ id: f.id, name: f.name })}
          onClick={() => {
            if (f.isDir) onOpenFolder({ id: f.id, name: f.name });
          }}
          title={f.isDir ? "点击进入文件夹" : f.name}
          style={{ cursor: f.isDir ? "pointer" : "default" }}
        >
          <FileKindIcon file={f} />
          <span className="truncate" style={{ flex: 1, fontWeight: f.isDir ? 600 : 500 }}>
            {f.name}
          </span>
          {f.isDir ? (
            <span className="pill xs gray">文件夹</span>
          ) : (
            <span className="num text-xs text-2" style={{ flex: "none", minWidth: 72, textAlign: "right" }}>
              {formatBytes(f.size)}
            </span>
          )}
          {f.isDir && <ChevronRight size={14} style={{ color: "var(--text-3)", flex: "none" }} />}
        </div>
      </motion.div>
    );
  });
}

export { Globe };
