/**
 * 网盘文件页：账号切换胶囊 + 目录浏览 / 面包屑 / 搜索 + 勾选下载到本地
 * License: AGPL-3.0-or-later
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  FolderOpen,
  FolderSearch,
  HardDriveDownload,
  Home,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { api, errorMessage, type ApiError } from "../api";
import { useApp } from "../store";
import type { RemoteFile } from "../../../core/src/types";
import { cn, formatBytes, formatTime } from "../utils";
import { ProviderIcon } from "../components/ProviderIcon";
import { FileKindIcon } from "../components/FileVisuals";
import { EmptyState, GlassCard, InlineError, SPRING_CRISP, SPRING_SOFT } from "../components/ui";

interface Crumb {
  id: string;
  name: string;
}

export function FilesPage() {
  const {
    accounts,
    navParams,
    openAccountModal,
    navigate,
    toast,
    settings,
    providerMeta,
    refreshTasks,
    backendOnline,
  } = useApp();

  const [accountId, setAccountId] = useState<string>("");
  const [path, setPath] = useState<Crumb[]>([]);
  const [files, setFiles] = useState<RemoteFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dirInput, setDirInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<RemoteFile[] | null>(null);
  const [searchError, setSearchError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const navNonce = useRef(0);
  const reqSeq = useRef(0);

  const account = accounts.find((a) => a.id === accountId);
  const meta = providerMeta(account?.provider);

  // 选择默认账号（navParams.accountId 优先）
  useEffect(() => {
    const wanted = navParams.accountId;
    if (wanted && accounts.some((a) => a.id === wanted)) {
      if (wanted !== accountId) {
        setAccountId(wanted);
        setPath([]);
      }
      return;
    }
    if (!accountId || !accounts.some((a) => a.id === accountId)) {
      const first = accounts.find((a) => a.status === "active") || accounts[0];
      setAccountId(first?.id || "");
      setPath([]);
    }
  }, [accounts, navParams.accountId, navParams.nonce, accountId]);

  // 导航到 Files 时重置到根（支持同账号重复点击）
  useEffect(() => {
    const nonce = navParams.nonce || 0;
    if (!nonce || nonce === navNonce.current) return;
    navNonce.current = nonce;
    if (navParams.accountId) {
      setAccountId(navParams.accountId);
      setPath([]);
      setSearchResults(null);
      setKeyword("");
    }
  }, [navParams]);

  const loadDir = useCallback(
    async (accId: string, folderId: string | undefined) => {
      if (!accId) return;
      const seq = ++reqSeq.current;
      setLoading(true);
      setError("");
      setSelected(new Set());
      try {
        const res = await api.driveFiles(accId, folderId);
        if (seq !== reqSeq.current) return;
        const list = Array.isArray(res?.files) ? res.files : [];
        setFiles(list);
      } catch (e) {
        if (seq !== reqSeq.current) return;
        setFiles([]);
        setError(errorMessage(e, "读取目录失败"));
      } finally {
        if (seq === reqSeq.current) setLoading(false);
      }
    },
    [],
  );

  // 账号或路径变化时加载
  useEffect(() => {
    if (!accountId) {
      setFiles([]);
      return;
    }
    const folderId = path.length ? path[path.length - 1].id : undefined;
    void loadDir(accountId, folderId);
  }, [accountId, path, loadDir]);

  const switchAccount = (id: string) => {
    if (id === accountId) return;
    setAccountId(id);
    setPath([]);
    setSearchResults(null);
    setSearchError("");
    setKeyword("");
  };

  const enterFolder = (f: RemoteFile) => {
    setSearchResults(null);
    setPath((prev) => [...prev, { id: f.id, name: f.name }]);
    setDirInput("");
  };

  const goCrumb = (idx: number) => {
    // idx = -1 表示根
    setSearchResults(null);
    setPath((prev) => (idx < 0 ? [] : prev.slice(0, idx + 1)));
  };

  const goUp = () => {
    if (path.length === 0) return;
    goCrumb(path.length - 2);
  };

  const jumpTo = () => {
    const value = dirInput.trim();
    if (!value) return;
    if (value === "/" || value === "0" || value === "root") {
      goCrumb(-1);
      setDirInput("");
      return;
    }
    // 若与某层面包屑同名，直接跳到该层
    const idx = path.findIndex((c) => c.name === value || c.id === value);
    if (idx >= 0) {
      goCrumb(idx);
      setDirInput("");
      return;
    }
    // 否则作为目录 ID 压入路径
    setSearchResults(null);
    setPath((prev) => [...prev, { id: value, name: value }]);
    setDirInput("");
  };

  const runSearch = async () => {
    const kw = keyword.trim();
    if (!kw) {
      toast("info", "请输入要搜索的关键词");
      return;
    }
    if (!accountId) return;
    if (meta && !meta.capabilities.search && account && account.provider !== "openlist" && account.provider !== "webdav") {
      // 不强制阻止：有些适配器可能实现；交由后端返回明确错误
    }
    setSearching(true);
    setSearchError("");
    try {
      const res = await api.driveSearch(accountId, kw);
      setSearchResults(Array.isArray(res) ? res : []);
      setSelected(new Set());
    } catch (e) {
      setSearchError(errorMessage(e, "搜索失败"));
      setSearchResults(null);
    } finally {
      setSearching(false);
    }
  };

  const clearSearch = () => {
    setSearchResults(null);
    setSearchError("");
    setKeyword("");
  };

  const visibleFiles = searchResults ?? files;

  const sortedFiles = useMemo(() => {
    return [...visibleFiles].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return (a.name || "").localeCompare(b.name || "", "zh-CN");
    });
  }, [visibleFiles]);

  const allChecked = sortedFiles.length > 0 && sortedFiles.every((f) => selected.has(f.id));
  const someChecked = sortedFiles.some((f) => selected.has(f.id));

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (allChecked) setSelected(new Set());
    else setSelected(new Set(sortedFiles.map((f) => f.id)));
  };

  const selectedFiles = sortedFiles.filter((f) => selected.has(f.id));
  const selectedSize = selectedFiles.reduce((s, f) => s + (f.size || 0), 0);

  const downloadSelected = async () => {
    if (!accountId || selectedFiles.length === 0) return;
    setDownloading(true);
    try {
      const res = await api.driveDownload({
        accountId,
        fileIds: selectedFiles.map((f) => f.id),
        targetDir: settings.downloadDir || undefined,
      });
      const n = res.tasks?.length || 0;
      toast("success", `已为所选 ${selectedFiles.length} 项创建 ${n} 个下载任务，文件夹会自动递归展开`, "开始下载");
      void refreshTasks();
      navigate("downloads");
    } catch (e) {
      const err = e as ApiError;
      if (err?.isAuth) {
        toast("error", "登录态已失效，请到账号中心重新登录后再试", "需要重新登录");
      } else {
        toast("error", errorMessage(e, "创建下载任务失败"));
      }
    } finally {
      setDownloading(false);
    }
  };

  // 未登录任何账号
  if (accounts.length === 0) {
    return (
      <div className="page-wrap">
        <div className="page-head">
          <div>
            <div className="eyebrow">
              <FolderOpen size={12} />
              网盘文件
            </div>
            <h1 className="page-title">网盘文件</h1>
            <p className="page-sub">登录网盘账号后，即可像本地资源管理器一样浏览网盘目录，勾选文件直接多线程下载到本机。</p>
          </div>
        </div>
        <GlassCard style={{ padding: "40px 20px 46px" }}>
          <EmptyState
            icon={<FolderOpen size={30} />}
            title="还没有登录任何网盘账号"
            desc="PlumeDrive 不会读取你的密码。你可以通过桌面端内嵌窗口一键登录，也可以扫码或粘贴 Cookie，凭证只加密保存在本机。"
            action={
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                <motion.button type="button" className="btn btn-primary" whileTap={{ scale: 0.96 }} onClick={() => openAccountModal()}>
                  <Plus size={15} />
                  去账号中心登录
                </motion.button>
                <button type="button" className="btn" onClick={() => navigate("accounts")}>
                  查看支持的全部网盘
                </button>
              </div>
            }
          />
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="page-wrap" style={{ paddingBottom: 70 }}>
      <div className="page-head" style={{ marginBottom: 12 }}>
        <div>
          <div className="eyebrow">
            <FolderOpen size={12} />
            网盘文件
          </div>
          <h1 className="page-title">{account ? account.label : "网盘文件"}</h1>
          <p className="page-sub">
            {meta.name} · {account?.nickname || account?.maskedCredential || ""}
            {account?.status === "expired" && (
              <button type="button" className="link-btn" style={{ marginLeft: 8, fontSize: 12 }} onClick={() => openAccountModal(account.provider, { relogin: true })}>
                登录已过期，点此重新登录
              </button>
            )}
          </p>
        </div>
      </div>

      {/* 账号选择器胶囊 */}
      <div className="tab-pills" style={{ marginBottom: 12, overflowX: "auto", paddingBottom: 2 }}>
        {accounts.map((a) => {
          const active = a.id === accountId;
          const m = providersShort(a.provider, providerMeta);
          return (
            <button key={a.id} type="button" className={cn("tab-pill", active && "active")} onClick={() => switchAccount(a.id)} title={`${m} · ${a.label}`}>
              {active && <motion.span layoutId="files-account-pill" className="tab-pill-bg" transition={{ type: "spring", stiffness: 500, damping: 36 }} />}
              <ProviderIcon id={a.provider} size={24} />
              <span style={{ maxWidth: 140, overflow: "hidden", textOverflow: "ellipsis" }}>{a.label}</span>
              <span className={cn("dot", a.status === "active" ? "green" : a.status === "expired" ? "red" : "amber")} style={{ width: 6, height: 6 }} />
            </button>
          );
        })}
        <button
          type="button"
          className="tab-pill"
          style={{ padding: "0 12px 0 10px", borderStyle: "dashed" }}
          onClick={() => openAccountModal()}
          title="添加新的网盘账号"
        >
          <Plus size={14} />
          添加账号
        </button>
      </div>

      {/* 工具条 */}
      <GlassCard style={{ padding: "12px 14px", marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 4, flex: "none" }}>
            <button type="button" className="icon-btn" disabled={path.length === 0 && !searchResults} onClick={() => (searchResults ? clearSearch() : goUp())} title="返回上一级">
              <ArrowLeft size={16} />
            </button>
            <button type="button" className="icon-btn" onClick={() => { clearSearch(); void loadDir(accountId, path.length ? path[path.length - 1].id : undefined); }} title="刷新当前目录">
              <RefreshCw size={15} className={loading ? "spin" : undefined} />
            </button>
          </div>

          {/* 面包屑 */}
          <div className="breadcrumb" style={{ flex: "1 1 220px", minWidth: 160 }}>
            <button type="button" className={cn(path.length === 0 && !searchResults && "current")} onClick={() => { clearSearch(); goCrumb(-1); }} title="根目录">
              <Home size={12} style={{ display: "inline", verticalAlign: "-2px", marginRight: 3 }} />
              根目录
            </button>
            {path.map((c, i) => (
              <span key={`${c.id}-${i}`} style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                <ChevronRight size={12} style={{ color: "var(--text-4)" }} />
                <button type="button" className={cn(i === path.length - 1 && !searchResults && "current")} onClick={() => { clearSearch(); goCrumb(i); }} title={c.name}>
                  {c.name}
                </button>
              </span>
            ))}
            {searchResults && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                <ChevronRight size={12} style={{ color: "var(--text-4)" }} />
                <span className="pill accent xs" style={{ marginLeft: 2 }}>
                  <Search size={10} />
                  搜索结果「{keyword.trim()}」
                </span>
                <button type="button" className="icon-btn sm" onClick={clearSearch} title="退出搜索，回到目录">
                  <X size={12} />
                </button>
              </span>
            )}
          </div>

          {/* 目录跳转 */}
          <div style={{ display: "flex", alignItems: "center", gap: 6, flex: "0 1 250px" }}>
            <input
              className="input sm mono"
              style={{ flex: 1, minWidth: 100 }}
              placeholder="输入目录 ID 或名称跳转…"
              value={dirInput}
              onChange={(e) => setDirInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && jumpTo()}
              spellCheck={false}
            />
            <button type="button" className="btn btn-sm" disabled={!dirInput.trim()} onClick={jumpTo} title="跳转到该目录">
              <ArrowRight size={13} />
            </button>
          </div>

          {/* 本页搜索 */}
          <div style={{ display: "flex", alignItems: "center", gap: 6, flex: "0 1 250px" }}>
            <div className="input-icon-wrap" style={{ flex: 1 }}>
              <Search size={13} />
              <input
                className="input sm"
                placeholder="在本账号网盘中搜索…"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void runSearch()}
              />
            </div>
            <button type="button" className="btn btn-sm btn-primary" disabled={searching || !keyword.trim()} onClick={() => void runSearch()}>
              {searching ? <LoaderCircle size={13} className="spin" /> : <Search size={13} />}
            </button>
          </div>
        </div>
      </GlassCard>

      {/* 列表 */}
      <GlassCard style={{ padding: 0, overflow: "hidden" }}>
        {error ? (
          <div style={{ padding: 18 }}>
            <InlineError message={error} onRetry={() => void loadDir(accountId, path.length ? path[path.length - 1].id : undefined)} />
            {account?.status === "expired" && (
              <div style={{ marginTop: 10 }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => openAccountModal(account.provider, { relogin: true })}>
                  重新登录 {meta.shortName}
                </button>
              </div>
            )}
          </div>
        ) : loading ? (
          <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
            {[90, 72, 84, 60, 78].map((w, i) => (
              <motion.div
                key={i}
                style={{ height: 38, borderRadius: 11, background: "var(--glass-bg-hover)", width: `${w}%` }}
                animate={{ opacity: [0.4, 0.85, 0.4] }}
                transition={{ duration: 1.3, repeat: Infinity, delay: i * 0.12 }}
              />
            ))}
          </div>
        ) : sortedFiles.length === 0 ? (
          <EmptyState
            icon={searchResults ? <FolderSearch size={28} /> : <FolderOpen size={28} />}
            title={searchResults ? `没有找到包含「${keyword.trim()}」的文件` : "这个目录是空的"}
            desc={
              searchResults
                ? "换一个关键词试试，或确认当前账号是否有搜索权限（部分网盘不支持在线搜索）。"
                : path.length === 0
                ? `${meta.shortName} 账号的根目录下没有文件。你可以在「极速解析」中下载或转存文件后再回来查看。`
                : "返回上一级目录，或使用上方输入框直接填写目录 ID 跳转。"
            }
            action={
              path.length > 0 && !searchResults ? (
                <button type="button" className="btn" onClick={goUp}>
                  <ArrowLeft size={14} />
                  返回上一级
                </button>
              ) : (
                <button type="button" className="btn" onClick={() => navigate("parse")}>
                  <FolderSearch size={14} />
                  去极速解析
                </button>
              )
            }
          />
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="data-table" style={{ minWidth: 640 }}>
              <thead>
                <tr>
                  <th style={{ width: 40, paddingLeft: 16 }}>
                    <button
                      type="button"
                      className={cn("tree-checkbox", allChecked && "checked", !allChecked && someChecked && "indeterminate")}
                      onClick={toggleAll}
                      aria-label={allChecked ? "取消全选" : "全选"}
                    >
                      {allChecked && <Check size={12} strokeWidth={3} />}
                      {!allChecked && someChecked && <span style={{ width: 8, height: 2, background: "#fff", borderRadius: 2 }} />}
                    </button>
                  </th>
                  <th>名称</th>
                  <th style={{ width: 120, textAlign: "right" }}>大小</th>
                  <th style={{ width: 160 }}>修改时间</th>
                  <th style={{ width: 84 }} />
                </tr>
              </thead>
              <tbody>
                {sortedFiles.map((f, i) => {
                  const checked = selected.has(f.id);
                  return (
                    <motion.tr
                      key={f.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.2, delay: Math.min(i * 0.015, 0.24) }}
                      className={cn((f.isDir || searchResults) && "clickable", checked && "selected")}
                      onDoubleClick={() => {
                        if (searchResults) {
                          if (f.isDir) {
                            clearSearch();
                            setPath([{ id: f.id, name: f.name }]);
                          } else {
                            toggle(f.id);
                          }
                        } else if (f.isDir) enterFolder(f);
                      }}
                      onClick={() => {
                        if (searchResults && f.isDir) return;
                        if (searchResults) toggle(f.id);
                      }}
                    >
                      <td style={{ paddingLeft: 16 }}>
                        <button
                          type="button"
                          className={cn("tree-checkbox", checked && "checked")}
                          role="checkbox"
                          aria-checked={checked}
                          aria-label={`选择 ${f.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggle(f.id);
                          }}
                        >
                          {checked && <Check size={12} strokeWidth={3} />}
                        </button>
                      </td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                          <FileKindIcon file={f} />
                          <div style={{ minWidth: 0 }}>
                            <div className="truncate" style={{ fontWeight: f.isDir ? 620 : 520, maxWidth: "46vw" }} title={f.name}>
                              {f.name}
                            </div>
                            {f.isDir && (
                              <div className="text-xs text-3">文件夹 · 双击进入</div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td style={{ textAlign: "right" }} className="num text-2">
                        {f.isDir ? "—" : formatBytes(f.size)}
                      </td>
                      <td className="text-xs text-3 num">{f.modifiedAt ? formatTime(f.modifiedAt) : "—"}</td>
                      <td>
                        {f.isDir ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (searchResults) {
                                clearSearch();
                                setPath([{ id: f.id, name: f.name }]);
                              } else enterFolder(f);
                            }}
                          >
                            打开
                            <ChevronRight size={13} />
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            title="下载这个文件到本地"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelected(new Set([f.id]));
                            }}
                          >
                            选择
                          </button>
                        )}
                      </td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      {/* 底部浮出操作栏 */}
      <AnimatePresence>
        {selectedFiles.length > 0 && (
          <motion.div
            className="action-dock"
            style={{ position: "fixed", left: "calc(var(--sidebar-w) + 34px)", right: 26, bottom: 22, marginTop: 0, zIndex: 60, flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}
            initial={{ opacity: 0, y: 30, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 30, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 440, damping: 32 }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <span className="pill accent">
                <Check size={12} />
                已选 {selectedFiles.length} 项
              </span>
              <span className="text-2 text-sm num">共 {formatBytes(selectedSize)}</span>
              <button type="button" className="link-btn" style={{ fontSize: 12 }} onClick={() => setSelected(new Set())}>
                取消选择
              </button>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                title="复制所选文件的完整保存路径规则"
                onClick={async () => {
                  const lines = selectedFiles.map((f) => `${settings.downloadDir}\\${f.name}`).join("\n");
                  try {
                    await navigator.clipboard.writeText(lines);
                    toast("info", `已复制 ${selectedFiles.length} 个文件的预计保存路径（下载完成后可在下载管理中打开所在位置）`);
                  } catch {
                    toast("info", "下载完成后可在「下载管理」中一键打开所在文件夹");
                  }
                }}
              >
                <FolderOpen size={14} />
                打开所在位置
              </button>
              <motion.button
                type="button"
                className="btn btn-primary"
                disabled={downloading}
                whileTap={{ scale: 0.96 }}
                onClick={() => void downloadSelected()}
              >
                {downloading ? <LoaderCircle size={15} className="spin" /> : <HardDriveDownload size={15} />}
                {downloading ? "正在创建任务…" : "下载所选到本地"}
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function providersShort(provider: string, providerMeta: (id: string | undefined | null) => { shortName: string }): string {
  try {
    return providerMeta(provider).shortName;
  } catch {
    return provider;
  }
}
