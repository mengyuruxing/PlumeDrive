/**
 * 概览页 Dashboard — 门面页：Hero 超大粘贴解析框 + 统计卡 + 网盘矩阵 + 最近下载 + AI 一句话接入
 * License: AGPL-3.0-or-later
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import gsap from "gsap";
import {
  ArrowRight,
  Bot,
  Check,
  ChevronRight,
  ClipboardPaste,
  CloudDownload,
  Copy,
  Download,
  FolderOpen,
  KeyRound,
  LoaderCircle,
  Plus,
  QrCode,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { api } from "../api";
import { useApp } from "../store";
import type { ParsedUrl, ProviderCapabilities, ProviderMeta } from "../../../core/src/types";
import { cn, copyText, formatBytes, formatSpeed, formatTime, getDesktop } from "../utils";
import { ProviderIcon } from "../components/ProviderIcon";
import { GlassCard, ProgressBar, SPRING_CRISP, SPRING_SOFT, useMouseGlow } from "../components/ui";

// ── GSAP 数字滚动 ────────────────────────────────────────────
function useCountUp(target: number, decimals = 0, enabled = true): string {
  const [display, setDisplay] = useState<string>(() => target.toFixed(decimals));
  const prevRef = useRef(0);
  useEffect(() => {
    const reduce = document.documentElement.dataset.motion === "off" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce || !enabled) {
      prevRef.current = target;
      setDisplay(target.toFixed(decimals));
      return;
    }
    const obj = { v: prevRef.current };
    const tween = gsap.to(obj, {
      v: target,
      duration: 1.05,
      ease: "power3.out",
      onUpdate: () => setDisplay(obj.v.toFixed(decimals)),
      onComplete: () => {
        prevRef.current = target;
        setDisplay(target.toFixed(decimals));
      },
    });
    return () => {
      tween.kill();
      prevRef.current = target;
    };
  }, [target, decimals, enabled]);
  return display;
}

function AnimatedNumber({ value, decimals = 0, suffix }: { value: number; decimals?: number; suffix?: string }) {
  const text = useCountUp(value, decimals);
  return (
    <span className="num">
      {text}
      {suffix && <span className="stat-unit" style={{ marginLeft: 3 }}>{suffix}</span>}
    </span>
  );
}

// ── 能力标签 ────────────────────────────────────────────────
function capabilityTags(cap: ProviderCapabilities, authMethods: string[]): string[] {
  const tags: string[] = [];
  if (cap.directLocalDownload) tags.push("直链下载");
  if (cap.parseShare) tags.push("分享解析");
  if (cap.saveShare) tags.push("转存");
  if (authMethods.includes("qr")) tags.push("扫码登录");
  if (cap.listOwnFiles) tags.push("目录浏览");
  if (cap.search) tags.push("搜索");
  if (cap.offlineDownload) tags.push("离线");
  if (!cap.parseShare && cap.directLocalDownload) tags.push("免登录解析");
  return Array.from(new Set(tags)).slice(0, 3);
}

const EXAMPLES: Array<{ label: string; text: string }> = [
  {
    label: "夸克分享示例",
    text: "我用夸克网盘分享了「2026 前端工程实践.pdf」，点击链接即可保存。\n链接：https://pan.quark.cn/s/6f1e0d2b9a7c 提取码：pd26",
  },
  {
    label: "百度网盘示例",
    text: "链接：https://pan.baidu.com/s/1PlumeDriveDemo 提取码：pldr 复制这段内容后打开百度网盘手机App，操作更方便哦",
  },
  {
    label: "123 云盘示例",
    text: "https://www.123pan.com/s/PlumeDemo-1234 提取码:pd123",
  },
  {
    label: "多链接混排",
    text:
      "资料合集：\nhttps://pan.quark.cn/s/demo1 提取码：aaaa\nhttps://www.123pan.com/s/demo2 密码:bbbb\nhttps://pan.xunlei.com/s/demo3?pwd=cccc",
  },
];

const QUICK_PROMPTS = [
  "帮我把这个夸克链接下载到电脑 D:\\Downloads",
  "解析这个分享链接，只下载里面的视频文件",
  "把这份资料转存到我的 123 云盘目录 0",
];

export function DashboardPage() {
  const {
    navigate,
    openAccountModal,
    providers,
    accounts,
    tasks,
    transfers,
    overview,
    settings,
    mcpStatus,
    backendOnline,
    detectText,
    toast,
  } = useApp();

  const [text, setText] = useState("");
  const [detected, setDetected] = useState<ParsedUrl[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState<number | null>(null);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const statsRef = useRef<HTMLDivElement>(null);

  // 本地兜底识别（后端不可用时）
  const localDetect = useCallback((raw: string): ParsedUrl[] => {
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
      else provider = "direct";
      out.push({ raw: url, url, provider, valid: true });
    }
    return out;
  }, []);

  // 自动识别（防抖 420ms）
  useEffect(() => {
    const t = text.trim();
    if (!t) {
      setDetected([]);
      setDetecting(false);
      return;
    }
    let cancelled = false;
    setDetecting(true);
    const timer = window.setTimeout(async () => {
      try {
        const list = await detectText(t);
        if (!cancelled) setDetected(Array.isArray(list) ? list : []);
      } catch {
        if (!cancelled) setDetected(localDetect(t));
      } finally {
        if (!cancelled) setDetecting(false);
      }
    }, 420);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text, detectText, localDetect]);

  // 网盘矩阵 GSAP stagger 进场
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const reduce = document.documentElement.dataset.motion === "off" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const cards = el.querySelectorAll<HTMLElement>("[data-pcard]");
    if (!cards.length) return;
    if (reduce) {
      gsap.set(cards, { clearProps: "all" });
      return;
    }
    const ctx = gsap.context(() => {
      gsap.fromTo(
        cards,
        { y: 22, opacity: 0, scale: 0.96 },
        { y: 0, opacity: 1, scale: 1, duration: 0.6, ease: "power3.out", stagger: { each: 0.045, from: "start" }, clearProps: "transform,opacity" },
      );
    }, el);
    return () => ctx.revert();
  }, [providers.length]);

  // 统计卡进场
  useEffect(() => {
    const el = statsRef.current;
    if (!el) return;
    const reduce = document.documentElement.dataset.motion === "off" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const cards = el.querySelectorAll<HTMLElement>("[data-scard]");
    if (!cards.length || reduce) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(cards, { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 0.55, ease: "power3.out", stagger: 0.06, clearProps: "transform,opacity" });
    }, el);
    return () => ctx.revert();
  }, []);

  const handleParse = useCallback(
    async (raw?: string) => {
      const content = (raw ?? text).trim();
      if (!content) {
        toast("info", "请先粘贴分享链接或整段分享文案");
        textareaRef.current?.focus();
        return;
      }
      if (parsing) return;
      setParsing(true);
      try {
        // 交给极速解析页完整展示（同一份文本，自动触发解析）
        navigate("parse", { text: content, autoParse: true });
      } finally {
        setParsing(false);
      }
    },
    [text, parsing, navigate, toast],
  );

  const readClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip?.trim()) {
        toast("info", "剪贴板里没有文本内容");
        return;
      }
      setText(clip.trim());
      textareaRef.current?.focus();
    } catch {
      toast("warning", "浏览器未授权读取剪贴板，请直接 Ctrl+V 粘贴");
      textareaRef.current?.focus();
    }
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      if (file.size > 256 * 1024) {
        toast("warning", "文本文件过大（超过 256 KB），请只拖入包含分享链接的文本文件");
        return;
      }
      try {
        const content = await file.text();
        setText(content.trim());
        toast("success", `已读取文本文件「${file.name}」`);
      } catch {
        toast("error", "读取文件失败");
      }
      return;
    }
    const dropped = e.dataTransfer?.getData("text/plain");
    if (dropped?.trim()) setText(dropped.trim());
  };

  // 统计
  const activeTasks = tasks.filter((t) => t.status === "downloading" || t.status === "queued");
  const completedTasks = tasks.filter((t) => t.status === "completed");
  const totalSpeed = tasks.reduce((s, t) => s + (t.status === "downloading" ? t.speedBps || 0 : 0), 0);
  const totalDownloaded = tasks.reduce((s, t) => s + (t.receivedBytes || 0), 0);
  const activeAccounts = accounts.filter((a) => a.status === "active").length;
  const recentTasks = useMemo(
    () => [...tasks].sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)).slice(0, 4),
    [tasks],
  );
  const connectedByProvider = useMemo(() => {
    const map = new Map<string, typeof accounts>();
    for (const a of accounts) {
      const arr = map.get(a.provider) || [];
      arr.push(a);
      map.set(a.provider, arr);
    }
    return map;
  }, [accounts]);

  const mcpUrl = mcpStatus.url || `http://${settings.mcp.host}:${settings.mcp.port}/mcp`;
  const promptIndex = useMemo(() => new Date().getDate() % QUICK_PROMPTS.length, []);
  const quickPrompt = QUICK_PROMPTS[promptIndex];

  const detectSummary = useMemo(() => {
    const valid = detected.filter((d) => d.valid !== false && d.provider !== "unknown");
    if (!valid.length) return "支持一次粘贴多条链接或整段分享文案，自动识别提取码";
    const names = Array.from(new Set(valid.map((d) => d.provider)));
    return `识别到 ${valid.length} 条链接（${names.length} 个平台）`;
  }, [detected]);

  return (
    <div className="page-wrap">
      {/* ── Hero ─────────────────────────────────────────────── */}
      <motion.section
        className="glass hero-card"
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={SPRING_SOFT}
      >
        <div className="eyebrow">
          <Sparkles size={12} />
          PLUMEDRIVE · 多网盘工作台
        </div>
        <h1 className="hero-title">把网盘，交给一句话。</h1>
        <div className="hero-sub">
          <span>粘贴分享文案自动识别提取码</span>
          <span className="sep">·</span>
          <span>直连高速下载到本机</span>
          <span className="sep">·</span>
          <span>原生 AI MCP 接入</span>
        </div>

        {/* 云析式超大粘贴解析框 */}
        <div
          className={cn("paste-box", dragging && "dragging")}
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragging) setDragging(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDragging(false);
          }}
          onDrop={(e) => void onDrop(e)}
        >
          <textarea
            ref={textareaRef}
            className="paste-textarea"
            placeholder="在此粘贴分享链接或整段分享文案（支持一次粘贴多条）…&#10;例如：我用夸克网盘分享了「xxx」，链接：https://pan.quark.cn/s/xxxx 提取码：abcd"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void handleParse();
              }
            }}
            spellCheck={false}
          />
          <div className="paste-toolbar">
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
              <span className="pill sm" style={{ maxWidth: "100%" }}>
                {detecting ? (
                  <>
                    <LoaderCircle size={11} className="spin" />
                    识别中…
                  </>
                ) : detected.length > 0 ? (
                  <>
                    <Check size={11} style={{ color: "#34d399" }} />
                    <span className="truncate">{detectSummary}</span>
                  </>
                ) : (
                  <>
                    <ClipboardPaste size={11} />
                    <span className="truncate">Ctrl+V 粘贴 · 支持拖入文本文件</span>
                  </>
                )}
              </span>
            </div>
            <div className="paste-actions">
              <motion.button
                type="button"
                className="btn btn-icon btn-sm"
                onClick={() => void readClipboard()}
                title="读取剪贴板"
                aria-label="读取剪贴板"
                whileTap={{ scale: 0.95 }}
              >
                <ClipboardPaste size={15} />
              </motion.button>
              <motion.button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleParse()}
                disabled={parsing || !text.trim()}
                whileTap={{ scale: 0.97 }}
                style={{ minWidth: 118 }}
              >
                {parsing ? <LoaderCircle size={15} className="spin" /> : <Zap size={15} fill="currentColor" fillOpacity={0.24} />}
                立即解析
              </motion.button>
            </div>
          </div>
        </div>

        {/* 轻量示例文字链接（去掉成排胶囊标签，减少视觉噪音） */}
        <div className="hero-example-links">
          <span>示例：</span>
          {EXAMPLES.slice(0, 3).map((ex) => (
            <button key={ex.label} type="button" className="link-btn" onClick={() => setText(ex.text)}>
              {ex.label.replace("示例", "")}
            </button>
          ))}
        </div>
      </motion.section>

      {/* ── 统计卡排 ─────────────────────────────────────────── */}
      <div className="stat-grid" ref={statsRef}>
        <StatCard
          label="已连接网盘账号"
          icon={<ShieldCheck size={15} />}
          tint="#38bdf8"
          tint2="#6366f1"
          value={<><AnimatedNumber value={activeAccounts} /><span className="stat-unit">/ {providers.length || 12}</span></>}
          foot={accounts.length > activeAccounts ? `${accounts.length - activeAccounts} 个账号需要重新验证` : accounts.length ? "全部账号状态正常" : "点击下方网盘卡片即可登录"}
        />
        <StatCard
          label="下载中任务"
          icon={<Download size={15} />}
          tint="#a855f7"
          tint2="#ec4899"
          value={<><AnimatedNumber value={activeTasks.length} /><span className="stat-unit">个</span></>}
          foot={totalSpeed > 0 ? `实时总速度 ${formatSpeed(totalSpeed)}` : activeTasks.length ? "正在解析直链或排队中" : "当前没有进行中的下载"}
        />
        <StatCard
          label="累计下载流量"
          icon={<CloudDownload size={15} />}
          tint="#34d399"
          tint2="#10b981"
          value={<AnimatedNumber value={totalDownloaded / 1024 ** 2} decimals={totalDownloaded > 0 && totalDownloaded < 10 * 1024 ** 2 ? 1 : 0} suffix="MB" />}
          foot={`已完成 ${completedTasks.length} 个任务${overview?.completedDownloads ? ` · 历史累计 ${Math.max(overview.completedDownloads, completedTasks.length)} 个` : ""}`}
        />
        <StatCard
          label="MCP 已暴露工具"
          icon={<Bot size={15} />}
          tint="#fbbf24"
          tint2="#fb7185"
          value={<><AnimatedNumber value={mcpStatus.toolCount || mcpStatus.tools.length} /><span className="stat-unit">个</span></>}
          foot={mcpStatus.enabled ? `服务运行中 · 端口 ${settings.mcp.port}` : "MCP 服务已关闭，点击前往开启"}
        />
      </div>

      {/* ── 我的网盘矩阵 ─────────────────────────────────────── */}
      <div className="section-head">
        <div className="section-title">
          我的网盘矩阵
          <span className="section-count">
            一整排 {providers.length} 个平台 · 已登录 {accounts.length} 个账号
          </span>
        </div>
        <button type="button" className="link-btn" style={{ fontSize: 12.5 }} onClick={() => navigate("accounts")}>
          管理账号
          <ChevronRight size={14} />
        </button>
      </div>

      <div className="provider-grid" ref={gridRef}>
        {providers.map((p) => (
          <ProviderMatrixCard
            key={p.id}
            meta={p}
            accs={connectedByProvider.get(p.id) || []}
            onClick={() => {
              const accs = connectedByProvider.get(p.id) || [];
              if (accs.length === 0) {
                openAccountModal(p.id);
              } else if (accs.length === 1) {
                navigate("files", { accountId: accs[0].id });
              } else {
                navigate("accounts");
              }
            }}
          />
        ))}
      </div>

      {/* ── 底部两栏：最近下载 + AI 一句话接入 ─────────────────── */}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.35fr) minmax(0, 1fr)", gap: 14, marginTop: 16 }}>
        {/* 最近下载 */}
        <GlassCard style={{ padding: "16px 16px 12px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: "-0.018em", display: "flex", alignItems: "center", gap: 7 }}>
              <Download size={16} style={{ color: "var(--accent-1)" }} />
              最近下载
            </div>
            <button type="button" className="link-btn" style={{ fontSize: 12.5 }} onClick={() => navigate("downloads")}>
              查看全部
              <ChevronRight size={14} />
            </button>
          </div>
          {recentTasks.length === 0 ? (
            <div className="empty-state" style={{ padding: "22px 12px 26px" }}>
              <div className="empty-orb">
                <CloudDownload size={28} />
              </div>
              <div style={{ fontSize: 14, fontWeight: 660, color: "var(--text-1)" }}>还没有下载任务</div>
              <div style={{ fontSize: 12.5, color: "var(--text-3)", maxWidth: 320 }}>
                在上方粘贴一条分享链接，或在「极速解析」中选择文件，PlumeDrive 会以多线程分片方式把文件带到本机。
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {recentTasks.map((t) => {
                const pct = t.totalBytes > 0 ? Math.min(100, (t.receivedBytes / t.totalBytes) * 100) : t.status === "completed" ? 100 : 0;
                const meta = providers.find((p) => p.id === t.provider);
                const tone = t.status === "completed" ? "green" : t.status === "failed" ? "red" : t.status === "paused" ? "amber" : "accent";
                return (
                  <div key={t.id} className="recent-item" onClick={() => navigate("downloads")}>
                    <ProviderIcon id={meta?.id || "direct"} size={34} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                        <span className="truncate" style={{ fontSize: 13, fontWeight: 600 }}>
                          {t.fileName}
                        </span>
                        {t.id.startsWith("preview-") && <span className="pill xs gray">预览</span>}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 5 }}>
                        <ProgressBar value={pct} tone={tone} thin className="grow" striped={t.status === "downloading"} />
                        <span className="num" style={{ fontSize: 11.5, color: "var(--text-2)", minWidth: 74, textAlign: "right" }}>
                          {t.status === "downloading" ? formatSpeed(t.speedBps) : t.status === "completed" ? formatBytes(t.totalBytes) : t.status === "failed" ? "下载失败" : `${pct.toFixed(0)}%`}
                        </span>
                      </div>
                    </div>
                    <div style={{ textAlign: "right", flex: "none" }}>
                      <div className="num" style={{ fontSize: 13, fontWeight: 680 }}>{pct.toFixed(0)}%</div>
                      <div style={{ fontSize: 10.5, color: "var(--text-3)" }}>{formatTime(t.updatedAt || t.createdAt).slice(5, 16)}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>

        {/* AI 一句话接入 */}
        <GlassCard style={{ padding: "16px 18px 16px" }} glow>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: "-0.018em", display: "flex", alignItems: "center", gap: 7 }}>
              <span
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 9,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "linear-gradient(135deg, rgba(168,85,247,0.34), rgba(99,102,241,0.24))",
                  border: "1px solid rgba(168,85,247,0.42)",
                  color: "#d8b4fe",
                }}
              >
                <Bot size={15} />
              </span>
              AI 一句话接入
            </div>
            <span className={cn("pill sm", mcpStatus.enabled ? "green" : "gray")}>
              <span className={cn("dot", mcpStatus.enabled ? "green pulse" : "gray")} />
              {mcpStatus.enabled ? "MCP 运行中" : "MCP 已关闭"}
            </span>
          </div>

          <div style={{ fontSize: 12.5, color: "var(--text-2)", marginTop: 10, lineHeight: 1.65 }}>
            在 <b style={{ color: "var(--text-1)" }}>OpenCode / Claude Desktop / Cursor</b> 里接入 PlumeDrive MCP，之后只要对 AI 说一句话，它就能替你解析链接、转存并下载到本机。
          </div>

          {/* 示例指令 */}
          <div
            style={{
              marginTop: 12,
              padding: "11px 12px",
              borderRadius: 14,
              background: "var(--input-bg)",
              border: "1px solid var(--input-stroke)",
              display: "flex",
              alignItems: "flex-start",
              gap: 9,
            }}
          >
            <Sparkles size={15} style={{ color: "var(--accent-1)", flex: "none", marginTop: 2 }} />
            <div style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.55, fontWeight: 560 }}>
              「{quickPrompt}」
            </div>
            <motion.button
              type="button"
              className="icon-btn sm"
              whileTap={{ scale: 0.88 }}
              title="复制示例指令"
              aria-label="复制示例指令"
              onClick={async () => {
                const ok = await copyText(quickPrompt);
                if (ok) {
                  setCopiedPrompt(promptIndex);
                  toast("success", "已复制示例指令，发给 AI 试试看");
                  window.setTimeout(() => setCopiedPrompt(null), 1600);
                } else toast("warning", "复制失败");
              }}
            >
              <AnimatePresence mode="wait" initial={false}>
                {copiedPrompt === promptIndex ? (
                  <motion.span key="ok" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} style={{ display: "inline-flex", color: "#34d399" }}>
                    <Check size={14} />
                  </motion.span>
                ) : (
                  <motion.span key="cp" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} style={{ display: "inline-flex" }}>
                    <Copy size={14} />
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>
          </div>

          {/* MCP 地址 */}
          <div className="mcp-url-box" style={{ marginTop: 10 }}>
            <span style={{ flex: 1 }} title={mcpUrl}>
              {mcpUrl}
            </span>
            <button
              type="button"
              className="icon-btn sm"
              title="复制 MCP 地址"
              aria-label="复制 MCP 地址"
              onClick={async () => {
                const ok = await copyText(mcpUrl);
                if (ok) {
                  setCopiedMcp(true);
                  toast("success", "已复制 MCP 地址");
                  window.setTimeout(() => setCopiedMcp(false), 1600);
                } else toast("warning", "复制失败");
              }}
            >
              {copiedMcp ? <Check size={14} style={{ color: "#34d399" }} /> : <Copy size={14} />}
            </button>
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
            <motion.button type="button" className="btn btn-primary" style={{ flex: 1 }} whileTap={{ scale: 0.97 }} onClick={() => navigate("mcp")}>
              <Bot size={15} />
              去配置 MCP
              <ArrowRight size={14} />
            </motion.button>
            <button
              type="button"
              className="btn"
              title="打开默认下载目录"
              onClick={async () => {
                const desk = getDesktop();
                if (desk) {
                  try {
                    await desk.openPath(settings.downloadDir);
                    return;
                  } catch {
                    /* fallthrough */
                  }
                }
                const ok = await copyText(settings.downloadDir);
                toast("info", ok ? `已复制下载目录：${settings.downloadDir}` : settings.downloadDir);
              }}
            >
              <FolderOpen size={15} />
              下载目录
            </button>
          </div>

          {/* 转存任务摘要 */}
          {transfers.length > 0 && (
            <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--divider)", display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12, color: "var(--text-2)" }}>
              <span>
                最近转存：<b style={{ color: "var(--text-1)", fontWeight: 600 }}>{transfers[0].title}</b>
              </span>
              <button type="button" className="link-btn" onClick={() => navigate("transfers", { tab: "history" })}>
                查看
              </button>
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
  const ref = useMouseGlow<HTMLDivElement>();
  return (
    <div ref={ref} data-scard className="glass mouse-glow stat-card">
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

function ProviderMatrixCard({
  meta,
  accs,
  onClick,
}: {
  meta: ProviderMeta;
  accs: Array<{ id: string; label: string; status: string }>;
  onClick: () => void;
}) {
  const [ref] = [useMouseGlow<HTMLButtonElement>()];
  const connected = accs.length > 0;
  const primary = accs[0];
  const statusDot = primary?.status === "active" ? "green" : primary?.status === "expired" ? "red" : primary ? "amber" : "gray";
  const tags = capabilityTags(meta.capabilities, meta.authMethods);
  return (
    <button
      ref={ref}
      type="button"
      data-pcard
      className={cn("provider-card mouse-glow", connected && "connected")}
      style={{ ["--pc-color" as string]: meta.color, ["--pc-glow" as string]: meta.color }}
      onClick={onClick}
      title={connected ? `${meta.name}：${accs.map((a) => a.label).join("、")}，点击浏览文件` : `点击登录 ${meta.name}`}
    >
      <div className="provider-card-top">
        <ProviderIcon id={meta.id} size={36} />
        <div style={{ minWidth: 0 }}>
          <div className="provider-name truncate">{meta.shortName}</div>
          <div className="provider-domain truncate">{meta.domain || meta.name}</div>
        </div>
      </div>
      <div className="provider-caps">
        {tags.map((t) => (
          <span key={t} className="cap-tag">
            {t}
          </span>
        ))}
        {tags.length === 0 && <span className="cap-tag">直链下载</span>}
      </div>
      <div className="provider-foot">
        {connected ? (
          <>
            <span className="pill green sm" style={{ maxWidth: "100%", overflow: "hidden" }}>
              <span className={cn("dot", statusDot)} style={{ width: 5, height: 5 }} />
              <span className="truncate">{accs.length > 1 ? `${accs.length} 个账号` : primary.label || "已登录"}</span>
            </span>
            <ChevronRight size={14} style={{ color: "var(--text-3)", flex: "none" }} />
          </>
        ) : (
          <>
            <span className="pill gray sm">
              <Plus size={11} />
              点击登录
            </span>
            {meta.supportsQr ? <QrCode size={13} style={{ color: "var(--text-3)" }} /> : <KeyRound size={13} style={{ color: "var(--text-3)" }} />}
          </>
        )}
      </div>
    </button>
  );
}
