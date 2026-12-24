import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  CheckCircle2, Download, Eraser, FolderOpen, Pause, Play, RotateCcw, Search, Square, Trash2,
} from "lucide-react";
import type { DownloadTaskInfo, TaskStatus } from "../../../core/src/types";
import { api, errorMessage } from "../api";
import { useApp } from "../store";
import { cn, copyText, formatBytes, formatSpeed, formatTime, getDesktop } from "../utils";
import { ProviderIcon } from "../components/ProviderIcon";
import { Sparkline } from "../components/FileVisuals";
import { EmptyState, GlassCard, ProgressBar, Segmented, SPRING_SOFT } from "../components/ui";

type FilterTab = "all" | "active" | "completed" | "failed";

function statusLabel(s: TaskStatus): { text: string; cls: string } {
  switch (s) {
    case "downloading": return { text: "下载中", cls: "blue" };
    case "queued": return { text: "排队中", cls: "amber" };
    case "completed": return { text: "已完成", cls: "green" };
    case "paused": return { text: "已暂停", cls: "amber" };
    case "failed": return { text: "失败", cls: "red" };
    case "cancelled": return { text: "已取消", cls: "gray" };
    default: return { text: s, cls: "gray" };
  }
}

export function DownloadsPage() {
  const { tasks, refreshTasks, settings, saveSettings, toast, providerMeta } = useApp();
  const [tab, setTab] = useState<FilterTab>("all");
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string>("");
  const [threads, setThreads] = useState(settings.threadCount);
  const [concurrency, setConcurrency] = useState(settings.maxConcurrentTasks);

  useEffect(() => {
    setThreads(settings.threadCount);
    setConcurrency(settings.maxConcurrentTasks);
  }, [settings.threadCount, settings.maxConcurrentTasks]);

  useEffect(() => {
    const hasActive = tasks.some((t) => t.status === "downloading" || t.status === "queued");
    if (!hasActive) return;
    const timer = window.setInterval(() => { void refreshTasks(); }, 1500);
    return () => window.clearInterval(timer);
  }, [tasks, refreshTasks]);

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      if (tab === "active" && t.status !== "downloading" && t.status !== "queued" && t.status !== "paused") return false;
      if (tab === "completed" && t.status !== "completed") return false;
      if (tab === "failed" && t.status !== "failed" && t.status !== "cancelled") return false;
      if (query && !t.fileName.toLowerCase().includes(query.toLowerCase())) return false;
      return true;
    });
  }, [tasks, tab, query]);

  const activeCount = tasks.filter((t) => t.status === "downloading" || t.status === "queued").length;
  const completedCount = tasks.filter((t) => t.status === "completed").length;
  const totalSpeed = tasks.filter((t) => t.status === "downloading").reduce((s, t) => s + (t.speedBps || 0), 0);

  const ctrl = async (t: DownloadTaskInfo, action: "pause" | "resume" | "retry" | "cancel" | "remove") => {
    setBusyId(t.id + action);
    try {
      await api.controlDownload(t.id, action);
      await refreshTasks();
    } catch (e) {
      toast("error", errorMessage(e), "操作失败");
    } finally {
      setBusyId("");
    }
  };

  const openLocal = async (t: DownloadTaskInfo, inFolder: boolean) => {
    const d = getDesktop();
    try {
      if (d) {
        if (inFolder) await d.showItemInFolder(t.savePath);
        else await d.openPath(t.savePath);
        return;
      }
    } catch {}
    await copyText(t.savePath);
    toast("info", "已复制文件路径：" + t.savePath, "浏览器环境无法直接打开文件");
  };

  return (
    <div className="page-wrap">
      <div className="page-head flex items-center justify-between wrap gap-3">
        <div>
          <div className="eyebrow">DOWNLOAD MANAGER</div>
          <h1 className="page-title">下载管理</h1>
          <p className="page-sub">多线程 Range 分片并发下载 · 自动断点续传 · 直接落盘到本地电脑</p>
        </div>
        <button type="button" className="btn btn-ghost" onClick={() => void api.clearCompleted().then(() => refreshTasks())}>
          <Eraser size={15} /> 清空已完成
        </button>
      </div>

      <div className="stat-grid" style={{ marginBottom: 18 }}>
        <GlassCard className="stat-card" sheen>
          <div className="stat-label">进行中</div>
          <div className="big-number num">{activeCount}</div>
          <div className="stat-foot text-xs text-3">实时速度 {formatSpeed(totalSpeed)}</div>
        </GlassCard>
        <GlassCard className="stat-card">
          <div className="stat-label">已完成</div>
          <div className="big-number num">{completedCount}</div>
          <div className="stat-foot text-xs text-3">共 {tasks.length} 个任务记录</div>
        </GlassCard>
        <GlassCard className="stat-card">
          <div className="field-label">单文件线程数：<span className="num">{threads}</span></div>
          <input
            className="range" type="range" min={1} max={32} value={threads}
            onChange={(e) => setThreads(Number(e.target.value))}
            onPointerUp={() => void saveSettings({ threadCount: threads }, { toast: "分片线程数已生效" })}
          />
        </GlassCard>
        <GlassCard className="stat-card">
          <div className="field-label">同时下载任务：<span className="num">{concurrency}</span></div>
          <input
            className="range" type="range" min={1} max={8} value={concurrency}
            onChange={(e) => setConcurrency(Number(e.target.value))}
            onPointerUp={() => void saveSettings({ maxConcurrentTasks: concurrency }, { toast: "并发任务数已生效" })}
          />
        </GlassCard>
      </div>

      <div className="flex items-center justify-between wrap gap-3 mb-3">
        <Segmented
          value={tab}
          onChange={setTab}
          layoutId="dl-filter"
          options={[
            { value: "all", label: `全部 (${tasks.length})` },
            { value: "active", label: `进行中 (${activeCount})` },
            { value: "completed", label: "已完成" },
            { value: "failed", label: "异常" },
          ]}
        />
        <div className="input-icon-wrap" style={{ width: 240 }}>
          <Search size={14} />
          <input className="input" placeholder="搜索文件名…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      {filtered.length === 0 ? (
        <GlassCard className="p-6">
          <EmptyState
            icon={<Download size={28} />}
            title="还没有下载任务"
            desc="去「极速解析」粘贴网盘分享链接，或直接给 AI 发一句话让它用 plumedrive 工具帮你下载。"
          />
        </GlassCard>
      ) : (
        <div className="flex" style={{ flexDirection: "column", gap: 12 }}>
          <AnimatePresence initial={false}>
            {filtered.map((t) => {
              const st = statusLabel(t.status);
              const pct = t.totalBytes > 0 ? (t.receivedBytes / t.totalBytes) * 100 : (t.status === "completed" ? 100 : 0);
              const running = t.status === "downloading";
              return (
                <motion.div
                  key={t.id}
                  layout
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  transition={SPRING_SOFT}
                >
                  <GlassCard className="dl-card">
                    <div className="dl-head flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3" style={{ minWidth: 0 }}>
                        <ProviderIcon id={t.provider} size={38} />
                        <div style={{ minWidth: 0 }}>
                          <div className="dl-name truncate">{t.fileName}</div>
                          <div className="dl-path truncate" title={t.savePath}>{t.savePath}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={cn("pill sm", st.cls)}>{st.text}</span>
                        {t.status === "downloading" && (
                          <button className="icon-btn" title="暂停" onClick={() => void ctrl(t, "pause")} disabled={busyId === t.id + "pause"}><Pause size={15} /></button>
                        )}
                        {(t.status === "paused" || t.status === "queued") && (
                          <button className="icon-btn" title="继续下载" onClick={() => void ctrl(t, "resume")} disabled={busyId === t.id + "resume"}><Play size={15} /></button>
                        )}
                        {(t.status === "failed" || t.status === "cancelled") && (
                          <button className="icon-btn" title="重试" onClick={() => void ctrl(t, "retry")}><RotateCcw size={15} /></button>
                        )}
                        {t.status === "completed" && (
                          <>
                            <button className="btn btn-sm btn-ghost" onClick={() => void openLocal(t, false)}><FolderOpen size={13} /> 打开文件</button>
                            <button className="icon-btn" title="打开所在文件夹" onClick={() => void openLocal(t, true)}><Square size={13} /></button>
                          </>
                        )}
                        <button className="icon-btn" title="移除记录" onClick={() => void ctrl(t, "remove")}><Trash2 size={15} /></button>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center gap-4">
                      <div className="grow">
                        <ProgressBar
                          value={pct}
                          striped={running}
                          tone={t.status === "failed" ? "red" : t.status === "completed" ? "green" : "accent"}
                        />
                        <div className="dl-stats mt-2 flex items-center justify-between text-xs text-2">
                          <span className="num">{formatBytes(t.receivedBytes)} / {t.totalBytes > 0 ? formatBytes(t.totalBytes) : "未知大小"}</span>
                          <span className="num" style={{ color: running ? "var(--accent-solid)" : undefined, fontWeight: running ? 600 : 400 }}>
                            {running ? formatSpeed(t.speedBps) : t.finishedAt ? formatTime(t.finishedAt) : ""}
                          </span>
                        </div>
                      </div>
                      <div className="shrink-0 flex items-center gap-2">
                        <span className="dl-pct num text-sm fw-600">{pct.toFixed(1)}%</span>
                        {running && <div className="dl-spark" style={{ width: 76 }}><Sparkline data={t.speedHistory || []} height={28} /></div>}
                      </div>
                    </div>
                    {t.error && (
                      <div className="mt-2 text-xs" style={{ color: "#fb7185" }}>错误原因：{t.error}</div>
                    )}
                  </GlassCard>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
