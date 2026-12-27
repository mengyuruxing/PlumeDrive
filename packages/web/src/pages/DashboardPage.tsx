/**
 * 概览页：只做全局状态总览与快捷入口，不重复承载极速解析、账号矩阵或 MCP 配置的具体面板。
 * License: AGPL-3.0-or-later
 */
import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  ArrowRight, Bot, ChevronRight, CloudDownload, Download, FolderOpen,
  Plus, ShieldCheck, Sparkles,
} from "lucide-react";
import { useApp } from "../store";
import { MCP_FALLBACK_TOOL_COUNT } from "../mcp-fallback";
import { cn, formatBytes, formatSpeed, formatTime } from "../utils";
import { useI18n } from "../i18n/context";
import { ProviderIcon } from "../components/ProviderIcon";
import { GlassCard, ProgressBar, SPRING_SOFT } from "../components/ui";

function AnimatedNumber({ value, decimals = 0, suffix }: { value: number; decimals?: number; suffix?: string }) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const from = prevRef.current;
    prevRef.current = value;
    if (from === value) return;
    const start = performance.now();
    const dur = 320;
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(from + (value - from) * eased);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return (
    <span>
      {display.toFixed(decimals)}
      {suffix && <span className="stat-unit">{suffix}</span>}
    </span>
  );
}

export function DashboardPage() {
  const { navigate, openAccountModal, providers, accounts, tasks, overview, mcpStatus, settings } = useApp();
  const { t } = useI18n();

  const activeTasks = tasks.filter((t) => t.status === "downloading" || t.status === "queued");
  const completedTasks = tasks.filter((t) => t.status === "completed");
  const totalSpeed = tasks.reduce((s, t) => s + (t.status === "downloading" ? t.speedBps || 0 : 0), 0);
  const totalDownloaded = tasks.reduce((s, t) => s + (t.receivedBytes || 0), 0);
  const activeAccounts = accounts.filter((a) => a.status === "active").length;
  const recentTasks = tasks.slice(0, 5);
  const mcpToolCount = mcpStatus.toolCount || mcpStatus.tools?.length || MCP_FALLBACK_TOOL_COUNT;

  return (
    <div className="page-wrap dashboard-clean">
      {/* 顶部状态横幅：仅保留两个主入口，具体解析与登录去各自专属页面完成 */}
      <motion.section className="glass hero-card dash-hero-compact" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={SPRING_SOFT}>
        <div className="dash-hero-main">
          <div className="eyebrow"><Sparkles size={12} /> {t("dash.eyebrow")}</div>
          <h1 className="hero-title">{t("dash.tagline")}</h1>
          <div className="hero-sub">
            <span>{t("dash.loggedInAccounts", { count: activeAccounts })}</span>
            <span className="sep">·</span>
            <span>{t("mcp.service")} · {mcpStatus.enabled ? t("status.running") : t("status.off")}</span>
            <span className="sep">·</span>
            <span>{t("dash.supportedPlatforms", { count: providers.length || 12 })}</span>
          </div>
        </div>
        <div className="dash-hero-actions">
          <button type="button" className="btn btn-primary" onClick={() => navigate("parse")}>
            <Sparkles size={15} />
            {t("dash.quickParse")}
            <ArrowRight size={14} />
          </button>
          <button type="button" className="btn" onClick={() => openAccountModal()}>
            <Plus size={15} />
            {t("common.addNetdiskAccount")}
          </button>
        </div>
      </motion.section>

      {/* 统计卡排：点击直达对应功能页 */}
      <div className="stat-grid dash-stat-clickable">
        <div onClick={() => navigate("accounts")} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && navigate("accounts")}>
          <StatCard
            label={t("dash.connectedAccounts")}
            icon={<ShieldCheck size={15} />}
            tint="#38bdf8"
            tint2="#6366f1"
            value={<><AnimatedNumber value={activeAccounts} /><span className="stat-unit">/ {providers.length || 12}</span></>}
            foot={accounts.length > activeAccounts ? t("dash.needReloginCount", { count: accounts.length - activeAccounts }) : accounts.length ? t("dash.allAccountsOk") : t("dash.noAccountsYet")}
          />
        </div>
        <div onClick={() => navigate("downloads")} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && navigate("downloads")}>
          <StatCard
            label={t("dash.activeDownloads")}
            icon={<Download size={15} />}
            tint="#a855f7"
            tint2="#ec4899"
            value={<AnimatedNumber value={activeTasks.length} />}
            foot={totalSpeed > 0 ? t("dash.realtimeSpeed", { speed: formatSpeed(totalSpeed) }) : t("dash.noActiveDownloads")}
          />
        </div>
        <div onClick={() => navigate("downloads")} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && navigate("downloads")}>
          <StatCard
            label={t("dash.totalTraffic")}
            icon={<CloudDownload size={15} />}
            tint="#34d399"
            tint2="#10b981"
            value={<AnimatedNumber value={totalDownloaded / 1024 ** 2} decimals={totalDownloaded > 0 && totalDownloaded < 10 * 1024 ** 2 ? 1 : 0} suffix="MB" />}
            foot={overview?.completedDownloads ? t("dash.completedSummaryHistory", { count: completedTasks.length, total: Math.max(overview.completedDownloads, completedTasks.length) }) : t("dash.completedSummary", { count: completedTasks.length })}
          />
        </div>
        <div onClick={() => navigate("mcp")} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && navigate("mcp")}>
          <StatCard
            label={t("dash.mcpExposedTools")}
            icon={<Bot size={15} />}
            tint="#fbbf24"
            tint2="#fb7185"
            value={<AnimatedNumber value={mcpToolCount} />}
            foot={mcpStatus.enabled ? t("dash.mcpRunningFoot", { port: settings.mcp.port }) : t("dash.mcpOffFoot")}
          />
        </div>
      </div>

      {/* 主区域两栏：最近下载 + 已登录账号速览（无重复功能面板） */}
      <div className="dash-overview-grid">
        <GlassCard className="dash-panel">
          <div className="dash-panel-head">
            <span className="dash-panel-title"><Download size={16} style={{ color: "var(--accent-1)" }} /> {t("dash.recentDownloads")}</span>
            <button type="button" className="link-btn" style={{ fontSize: 12.5 }} onClick={() => navigate("downloads")}>
              {t("dash.viewAll")} <ChevronRight size={14} />
            </button>
          </div>
          {recentTasks.length === 0 ? (
            <div className="dash-empty-box">
              <CloudDownload size={26} style={{ color: "var(--text-3)" }} />
              <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-2)" }}>{t("dash.noDownloadTasks")}</div>
              <p style={{ margin: 0, fontSize: "12px", color: "var(--text-3)", textAlign: "center" }}>{t("dash.noDownloadHint")}</p>
              <button type="button" className="btn btn-primary btn-sm" style={{ marginTop: 4 }} onClick={() => navigate("parse")}>
                <Sparkles size={13} /> {t("common.goParse")}
              </button>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {recentTasks.map((task) => {
                const pct = task.totalBytes > 0 ? Math.min(100, (task.receivedBytes / task.totalBytes) * 100) : task.status === "completed" ? 100 : 0;
                const tone = task.status === "completed" ? "green" : task.status === "failed" ? "red" : task.status === "paused" ? "amber" : "accent";
                return (
                  <div key={task.id} className="dash-list-row" onClick={() => navigate("downloads")} title={t("dash.clickForDownloads")}>
                    <ProviderIcon id={task.provider || "direct"} size={34} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="truncate" style={{ fontSize: 13, fontWeight: 600 }}>{task.fileName}</div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 5 }}>
                        <ProgressBar value={pct} tone={tone} thin className="grow" striped={task.status === "downloading"} />
                        <span className="num" style={{ fontSize: 11.5, color: "var(--text-2)", minWidth: 76, textAlign: "right" }}>
                          {task.status === "downloading" ? formatSpeed(task.speedBps) : task.status === "completed" ? formatBytes(task.totalBytes) : task.status === "failed" ? t("dash.downloadFailed") : `${pct.toFixed(0)}%`}
                        </span>
                      </div>
                    </div>
                    <span style={{ fontSize: 11, color: "var(--text-3)", flex: "none" }}>{formatTime(task.updatedAt || task.createdAt).slice(5, 16)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>

        <GlassCard className="dash-panel">
          <div className="dash-panel-head">
            <span className="dash-panel-title"><FolderOpen size={16} style={{ color: "var(--accent-1)" }} /> {t("dash.loggedInDrives")}</span>
            <button type="button" className="link-btn" style={{ fontSize: 12.5 }} onClick={() => navigate("accounts")}>
              {t("dash.manageAccounts")} <ChevronRight size={14} />
            </button>
          </div>
          {accounts.length === 0 ? (
            <div className="dash-empty-box">
              <ShieldCheck size={26} style={{ color: "var(--text-3)" }} />
              <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-2)" }}>{t("dash.noDriveLoggedIn")}</div>
              <p style={{ margin: 0, fontSize: "12px", color: "var(--text-3)", textAlign: "center" }}>{t("dash.noDriveHint")}</p>
              <button type="button" className="btn btn-primary btn-sm" style={{ marginTop: 4 }} onClick={() => navigate("accounts")}>
                {t("dash.goAccounts")} <ArrowRight size={13} />
              </button>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {accounts.slice(0, 6).map((acc) => {
                const meta = providers.find((p) => p.id === acc.provider);
                const ok = acc.status === "active";
                return (
                  <div
                    key={acc.id}
                    className="dash-list-row"
                    onClick={() => navigate("files", { accountId: acc.id })}
                    title={ok ? t("dash.clickBrowseDrive") : t("dash.clickAccountDetail")}
                  >
                    <ProviderIcon id={acc.provider} size={32} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="truncate" style={{ fontSize: 13, fontWeight: 600 }}>{acc.nickname || acc.label}</div>
                      <div className="truncate" style={{ fontSize: 11.5, color: "var(--text-3)", marginTop: 2 }}>{meta?.shortName || acc.provider} · {acc.label}</div>
                    </div>
                    <span className={cn("pill xs", ok ? "green" : "gray")}>
                      <span className={cn("dot", ok ? "green" : "gray")} style={{ width: 5, height: 5 }} />
                      {ok ? t("common.normal") : t("dash.needVerify")}
                    </span>
                  </div>
                );
              })}
              {accounts.length > 6 && (
                <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 8, alignSelf: "center" }} onClick={() => navigate("accounts")}>
                  {t("dash.viewRemainingAccounts", { count: accounts.length - 6 })}
                </button>
              )}
            </div>
          )}
        </GlassCard>
      </div>
    </div>
  );
}

function StatCard({
  label,
  icon,
  tint,
  tint2,
  value,
  foot,
}: {
  label: string;
  icon: React.ReactNode;
  tint: string;
  tint2: string;
  value: React.ReactNode;
  foot: string;
}) {
  return (
    <div className="glass stat-card dash-stat-inner" style={{ height: "100%" }}>
      <div className="stat-head">
        <span className="stat-label">{label}</span>
        <span
          className="stat-ico"
          style={{ background: `linear-gradient(135deg, ${tint}, ${tint2})`, color: "#fff", boxShadow: `inset 0 1px 0 rgba(255,255,255,0.3), 0 8px 20px -6px ${tint}88` }}
        >
          {icon}
        </span>
      </div>
      <div className="stat-value-row">
        <span className="big-number">{value}</span>
      </div>
      <div className="stat-foot" title={foot}>
        {foot}
      </div>
    </div>
  );
}
