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
          <div className="eyebrow"><Sparkles size={12} /> PLUMEDRIVE · 工作台概览</div>
          <h1 className="hero-title">把网盘，交给一句话。</h1>
          <div className="hero-sub">
            <span>已登录 {activeAccounts} 个网盘账号</span>
            <span className="sep">·</span>
            <span>MCP 服务{mcpStatus.enabled ? "运行中" : "已关闭"}</span>
            <span className="sep">·</span>
            <span>共支持 {providers.length || 12} 个平台</span>
          </div>
        </div>
        <div className="dash-hero-actions">
          <button type="button" className="btn btn-primary" onClick={() => navigate("parse")}>
            <Sparkles size={15} />
            极速解析链接
            <ArrowRight size={14} />
          </button>
          <button type="button" className="btn" onClick={() => openAccountModal()}>
            <Plus size={15} />
            添加网盘账号
          </button>
        </div>
      </motion.section>

      {/* 统计卡排：点击直达对应功能页 */}
      <div className="stat-grid dash-stat-clickable">
        <div onClick={() => navigate("accounts")} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && navigate("accounts")}>
          <StatCard
            label="已连接网盘账号"
            icon={<ShieldCheck size={15} />}
            tint="#38bdf8"
            tint2="#6366f1"
            value={<><AnimatedNumber value={activeAccounts} /><span className="stat-unit">/ {providers.length || 12}</span></>}
            foot={accounts.length > activeAccounts ? `${accounts.length - activeAccounts} 个账号需重新登录` : accounts.length ? "全部账号状态正常 · 点击查看" : "尚未登录网盘 · 点击前往添加"}
          />
        </div>
        <div onClick={() => navigate("downloads")} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && navigate("downloads")}>
          <StatCard
            label="下载中任务"
            icon={<Download size={15} />}
            tint="#a855f7"
            tint2="#ec4899"
            value={<><AnimatedNumber value={activeTasks.length} /><span className="stat-unit">个</span></>}
            foot={totalSpeed > 0 ? `实时总速度 ${formatSpeed(totalSpeed)}` : "当前没有进行中的下载"}
          />
        </div>
        <div onClick={() => navigate("downloads")} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && navigate("downloads")}>
          <StatCard
            label="累计下载流量"
            icon={<CloudDownload size={15} />}
            tint="#34d399"
            tint2="#10b981"
            value={<AnimatedNumber value={totalDownloaded / 1024 ** 2} decimals={totalDownloaded > 0 && totalDownloaded < 10 * 1024 ** 2 ? 1 : 0} suffix="MB" />}
            foot={`已完成 ${completedTasks.length} 个任务${overview?.completedDownloads ? ` · 历史累计 ${Math.max(overview.completedDownloads, completedTasks.length)} 个` : ""}`}
          />
        </div>
        <div onClick={() => navigate("mcp")} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && navigate("mcp")}>
          <StatCard
            label="MCP 已暴露工具"
            icon={<Bot size={15} />}
            tint="#fbbf24"
            tint2="#fb7185"
            value={<><AnimatedNumber value={mcpToolCount} /><span className="stat-unit">个</span></>}
            foot={mcpStatus.enabled ? `服务运行中 · 端口 ${settings.mcp.port} · 点击配置` : "MCP 服务已关闭 · 点击前往开启"}
          />
        </div>
      </div>

      {/* 主区域两栏：最近下载 + 已登录账号速览（无重复功能面板） */}
      <div className="dash-overview-grid">
        <GlassCard className="dash-panel">
          <div className="dash-panel-head">
            <span className="dash-panel-title"><Download size={16} style={{ color: "var(--accent-1)" }} /> 最近下载</span>
            <button type="button" className="link-btn" style={{ fontSize: 12.5 }} onClick={() => navigate("downloads")}>
              查看全部 <ChevronRight size={14} />
            </button>
          </div>
          {recentTasks.length === 0 ? (
            <div className="dash-empty-box">
              <CloudDownload size={26} style={{ color: "var(--text-3)" }} />
              <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-2)" }}>还没有下载任务</div>
              <p style={{ margin: 0, fontSize: "12px", color: "var(--text-3)", textAlign: "center" }}>去「极速解析」粘贴分享链接，文件会直接多线程下载到本机硬盘。</p>
              <button type="button" className="btn btn-primary btn-sm" style={{ marginTop: 4 }} onClick={() => navigate("parse")}>
                <Sparkles size={13} /> 去极速解析
              </button>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {recentTasks.map((t) => {
                const pct = t.totalBytes > 0 ? Math.min(100, (t.receivedBytes / t.totalBytes) * 100) : t.status === "completed" ? 100 : 0;
                const tone = t.status === "completed" ? "green" : t.status === "failed" ? "red" : t.status === "paused" ? "amber" : "accent";
                return (
                  <div key={t.id} className="dash-list-row" onClick={() => navigate("downloads")} title="点击查看下载管理">
                    <ProviderIcon id={t.provider || "direct"} size={34} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="truncate" style={{ fontSize: 13, fontWeight: 600 }}>{t.fileName}</div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 5 }}>
                        <ProgressBar value={pct} tone={tone} thin className="grow" striped={t.status === "downloading"} />
                        <span className="num" style={{ fontSize: 11.5, color: "var(--text-2)", minWidth: 76, textAlign: "right" }}>
                          {t.status === "downloading" ? formatSpeed(t.speedBps) : t.status === "completed" ? formatBytes(t.totalBytes) : t.status === "failed" ? "下载失败" : `${pct.toFixed(0)}%`}
                        </span>
                      </div>
                    </div>
                    <span style={{ fontSize: 11, color: "var(--text-3)", flex: "none" }}>{formatTime(t.updatedAt || t.createdAt).slice(5, 16)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>

        <GlassCard className="dash-panel">
          <div className="dash-panel-head">
            <span className="dash-panel-title"><FolderOpen size={16} style={{ color: "var(--accent-1)" }} /> 已登录网盘</span>
            <button type="button" className="link-btn" style={{ fontSize: 12.5 }} onClick={() => navigate("accounts")}>
              管理账号 <ChevronRight size={14} />
            </button>
          </div>
          {accounts.length === 0 ? (
            <div className="dash-empty-box">
              <ShieldCheck size={26} style={{ color: "var(--text-3)" }} />
              <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-2)" }}>尚未登录网盘</div>
              <p style={{ margin: 0, fontSize: "12px", color: "var(--text-3)", textAlign: "center" }}>在账号中心网页登录一次后，AI 和你都可以直接下载网盘文件。</p>
              <button type="button" className="btn btn-primary btn-sm" style={{ marginTop: 4 }} onClick={() => navigate("accounts")}>
                前往账号中心 <ArrowRight size={13} />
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
                    title={ok ? "点击浏览该网盘文件" : "点击查看账号详情"}
                  >
                    <ProviderIcon id={acc.provider} size={32} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="truncate" style={{ fontSize: 13, fontWeight: 600 }}>{acc.nickname || acc.label}</div>
                      <div className="truncate" style={{ fontSize: 11.5, color: "var(--text-3)", marginTop: 2 }}>{meta?.shortName || acc.provider} · {acc.label}</div>
                    </div>
                    <span className={cn("pill xs", ok ? "green" : "gray")}>
                      <span className={cn("dot", ok ? "green" : "gray")} style={{ width: 5, height: 5 }} />
                      {ok ? "正常" : "需验证"}
                    </span>
                  </div>
                );
              })}
              {accounts.length > 6 && (
                <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 8, alignSelf: "center" }} onClick={() => navigate("accounts")}>
                  查看其余 {accounts.length - 6} 个账号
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
