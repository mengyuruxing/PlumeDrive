import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Download, Eraser, ExternalLink, FolderOpen, Pause, Play, RotateCcw, Search, Trash2,
} from "lucide-react";
import type { DownloadTaskInfo, TaskStatus } from "../../../core/src/types";
import { api, errorMessage } from "../api";
import { useApp } from "../store";
import { cn, copyText, formatBytes, formatSpeed, formatTime, getDesktop } from "../utils";
import { useI18n } from "../i18n/context";
import { localizedBackendText } from "../i18n/backendText";
import type { MessageKey } from "../i18n/core";
import { ProviderIcon } from "../components/ProviderIcon";
import { Sparkline } from "../components/FileVisuals";
import { EmptyState, GlassCard, ProgressBar, Segmented, SPRING_SOFT } from "../components/ui";

type FilterTab = "all" | "active" | "completed" | "failed";

function statusLabel(s: TaskStatus, t: (key: MessageKey) => string): { text: string; cls: string } {
  switch (s) {
    case "downloading": return { text: t("status.downloading"), cls: "blue" };
    case "queued": return { text: t("status.queued"), cls: "amber" };
    case "completed": return { text: t("status.completed"), cls: "green" };
    case "paused": return { text: t("status.paused"), cls: "amber" };
    case "failed": return { text: t("status.failed"), cls: "red" };
    case "cancelled": return { text: t("status.cancelled"), cls: "gray" };
    default: return { text: s, cls: "gray" };
  }
}

export function DownloadsPage() {
  const { tasks, refreshTasks, settings, saveSettings, toast, providerMeta } = useApp();
  const { t } = useI18n();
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

  const ctrl = async (task: DownloadTaskInfo, action: "pause" | "resume" | "retry" | "cancel" | "remove") => {
    setBusyId(task.id + action);
    try {
      await api.controlDownload(task.id, action);
      await refreshTasks();
    } catch (e) {
      toast("error", errorMessage(e), t("common.opFailed"));
    } finally {
      setBusyId("");
    }
  };

  const openLocal = async (task: DownloadTaskInfo, inFolder: boolean) => {
    const d = getDesktop();
    try {
      if (d) {
        if (inFolder) await d.showItemInFolder(task.savePath);
        else await d.openPath(task.savePath);
        return;
      }
    } catch {}
    await copyText(task.savePath);
    toast("info", t("dl.copiedFilePath", { path: task.savePath }), t("dl.browserCannotOpenFile"));
  };

  return (
    <div className="page-wrap">
      <div className="page-head flex items-center justify-between wrap gap-3">
        <div>
          <div className="eyebrow">DOWNLOAD MANAGER</div>
          <h1 className="page-title">{t("nav.downloads")}</h1>
          <p className="page-sub">{t("dl.subtitle")}</p>
        </div>
        <button type="button" className="btn btn-ghost" onClick={() => void api.clearCompleted().then(() => refreshTasks())}>
          <Eraser size={15} /> {t("dl.clearCompleted")}
        </button>
      </div>

      <div className="stat-grid" style={{ marginBottom: 18 }}>
        <GlassCard className="stat-card" sheen>
          <div className="stat-label">{t("dl.inProgress")}</div>
          <div className="big-number num">{activeCount}</div>
          <div className="stat-foot text-xs text-3">{t("dl.realtimeSpeedShort", { speed: formatSpeed(totalSpeed) })}</div>
        </GlassCard>
        <GlassCard className="stat-card">
          <div className="stat-label">{t("status.completed")}</div>
          <div className="big-number num">{completedCount}</div>
          <div className="stat-foot text-xs text-3">{t("dl.totalRecords", { count: tasks.length })}</div>
        </GlassCard>
        <GlassCard className="stat-card">
          <div className="field-label">{t("dl.threadsPerFile")}<span className="num">{threads}</span></div>
          <input
            className="range" type="range" min={1} max={32} value={threads}
            onChange={(e) => setThreads(Number(e.target.value))}
            onPointerUp={() => void saveSettings({ threadCount: threads }, { toast: t("dl.threadsApplied") })}
          />
        </GlassCard>
        <GlassCard className="stat-card">
          <div className="field-label">{t("dl.concurrentTasks")}<span className="num">{concurrency}</span></div>
          <input
            className="range" type="range" min={1} max={8} value={concurrency}
            onChange={(e) => setConcurrency(Number(e.target.value))}
            onPointerUp={() => void saveSettings({ maxConcurrentTasks: concurrency }, { toast: t("dl.concurrencyApplied") })}
          />
        </GlassCard>
      </div>

      <div className="flex items-center justify-between wrap gap-3 mb-3">
        <Segmented
          value={tab}
          onChange={setTab}
          layoutId="dl-filter"
          options={[
            { value: "all", label: t("dl.allCount", { count: tasks.length }) },
            { value: "active", label: t("dl.activeCount", { count: activeCount }) },
            { value: "completed", label: t("status.completed") },
            { value: "failed", label: t("status.abnormal") },
          ]}
        />
        <div className="input-icon-wrap" style={{ width: 240 }}>
          <Search size={14} />
          <input className="input" placeholder={t("dl.searchFilePlaceholder")} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      {filtered.length === 0 ? (
        <GlassCard className="p-6">
          <EmptyState
            icon={<Download size={28} />}
            title={t("dash.noDownloadTasks")}
            desc={t("dl.emptyDesc")}
          />
        </GlassCard>
      ) : (
        <div className="flex" style={{ flexDirection: "column", gap: 12 }}>
          <AnimatePresence initial={false}>
            {filtered.map((task) => {
              const st = statusLabel(task.status, t);
              const pct = task.totalBytes > 0 ? (task.receivedBytes / task.totalBytes) * 100 : (task.status === "completed" ? 100 : 0);
              const running = task.status === "downloading";
              return (
                <motion.div
                  key={task.id}
                  layout
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  transition={SPRING_SOFT}
                >
                  <GlassCard className="dl-card">
                    <div className="dl-head flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3" style={{ minWidth: 0 }}>
                        <ProviderIcon id={task.provider} size={38} />
                        <div style={{ minWidth: 0 }}>
                          <div className="dl-name truncate">{task.fileName}</div>
                          <div className="dl-path truncate" title={task.savePath}>{task.savePath}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={cn("pill sm", st.cls)}>{st.text}</span>
                        {task.status === "downloading" && (
                          <button className="icon-btn" title={t("dl.pause")} onClick={() => void ctrl(task, "pause")} disabled={busyId === task.id + "pause"}><Pause size={15} /></button>
                        )}
                        {(task.status === "paused" || task.status === "queued") && (
                          <button className="icon-btn" title={t("dl.resumeDownload")} onClick={() => void ctrl(task, "resume")} disabled={busyId === task.id + "resume"}><Play size={15} /></button>
                        )}
                        {(task.status === "failed" || task.status === "cancelled") && (
                          <button className="icon-btn" title={t("common.retry")} onClick={() => void ctrl(task, "retry")}><RotateCcw size={15} /></button>
                        )}
                        {task.status === "completed" && (
                          <>
                            <button className="btn btn-sm btn-ghost" onClick={() => void openLocal(task, false)}><FolderOpen size={13} /> {t("dl.openFile")}</button>
                            <button className="icon-btn" title={t("dl.openContainingFolder")} onClick={() => void openLocal(task, true)}><ExternalLink size={14} /></button>
                          </>
                        )}
                        <button className="icon-btn" title={t("dl.removeRecord")} onClick={() => void ctrl(task, "remove")}><Trash2 size={15} /></button>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center gap-4">
                      <div className="grow">
                        <ProgressBar
                          value={pct}
                          striped={running}
                          tone={task.status === "failed" ? "red" : task.status === "completed" ? "green" : "accent"}
                        />
                        <div className="dl-stats mt-2 flex items-center justify-between text-xs text-2">
                          <span className="num">{formatBytes(task.receivedBytes)} / {task.totalBytes > 0 ? formatBytes(task.totalBytes) : t("common.unknownSize")}</span>
                          <span className="num" style={{ color: running ? "var(--accent-solid)" : undefined, fontWeight: running ? 600 : 400 }}>
                            {running ? formatSpeed(task.speedBps) : task.finishedAt ? formatTime(task.finishedAt) : ""}
                          </span>
                        </div>
                      </div>
                      <div className="shrink-0 flex items-center gap-2">
                        <span className="dl-pct num text-sm fw-600">{pct.toFixed(1)}%</span>
                        {running && <div className="dl-spark" style={{ width: 76 }}><Sparkline data={task.speedHistory || []} height={28} /></div>}
                      </div>
                    </div>
                    {task.error && (
                      <div className="mt-2 text-xs" style={{ color: "#fb7185" }}>{t("dl.errorReason", { error: localizedBackendText(task.error) })}</div>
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
