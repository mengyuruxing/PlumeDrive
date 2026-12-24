import { useEffect, useState } from "react";
import { motion } from "motion/react";
import {
  Bot, CheckCircle2, Copy, Cpu, KeyRound, RefreshCw, Send, ShieldCheck, Sparkles, Terminal, Wand2,
} from "lucide-react";
import { api, errorMessage } from "../api";
import { useApp } from "../store";
import { cn, copyText, formatTime } from "../utils";
import { JsonHighlight } from "../components/FileVisuals";
import { GlassCard, Segmented, Toggle, SPRING_SOFT } from "../components/ui";

type ClientKey = "opencode" | "opencodeStdio" | "claudeDesktop" | "cursor";

const PROMPTS = [
  "以后我发网盘分享链接给你，请直接用 plumedrive 的 parse_share 和 download_share 工具下载到我的默认下载目录，完成后直接读取本地文件处理。",
  "帮我解析这个分享链接，列出里面有哪些视频文件，只把最大的 3 个下载到 D:\\Downloads，并把本地保存路径告诉我。",
  "把夸克链接 https://pan.quark.cn/s/xxxx 转存到我已登录的夸克主账号根目录（先用 list_accounts 找到账号 ID）。",
];

export function McpCenterPage() {
  const { mcpStatus, mcpConfig, settings, refreshMcp, refreshMcpConfig, refreshSettings, saveSettings, toast, backendOnline } = useApp();
  const [client, setClient] = useState<ClientKey>("opencode");
  const [toggling, setToggling] = useState(false);
  const [applying, setApplying] = useState(false);
  const [tokenDraft, setTokenDraft] = useState(settings.mcp.token || "");
  const [hideCleared, setHideCleared] = useState(false);

  useEffect(() => {
    void refreshMcpConfig();
    const timer = window.setInterval(() => { void refreshMcp(); }, 4000);
    return () => window.clearInterval(timer);
  }, [refreshMcp, refreshMcpConfig]);

  useEffect(() => { setTokenDraft(settings.mcp.token || ""); }, [settings.mcp.token]);

  const onToggle = async (next: boolean) => {
    setToggling(true);
    try {
      await api.mcpToggle(next);
      await refreshMcp();
      toast(next ? "success" : "info", next ? "MCP 服务已开启，AI 客户端现在可以连接了" : "MCP 服务已关闭");
    } catch (e) {
      toast("error", errorMessage(e), "切换 MCP 状态失败");
    } finally {
      setToggling(false);
    }
  };

  const applyOpenCode = async (scope: "global" | "project") => {
    setApplying(true);
    try {
      const res = await api.applyOpenCode(scope);
      toast("success", res.message, "已写入 OpenCode 配置");
    } catch (e) {
      toast("error", errorMessage(e), "写入失败");
    } finally {
      setApplying(false);
    }
  };

  const configObj = mcpConfig
    ? client === "opencode"
      ? mcpConfig.openCode
      : client === "opencodeStdio"
        ? mcpConfig.openCodeStdio || mcpConfig.openCode
        : client === "claudeDesktop"
          ? mcpConfig.claudeDesktop
          : mcpConfig.cursor
    : { mcp: { servers: { plumedrive: { type: "remote", url: mcpStatus.url || "http://127.0.0.1:18923/mcp", oauth: false } } } };

  return (
    <div className="page-wrap">
      <GlassCard className="mcp-hero p-6 mb-4" sheen glow>
        <div className="flex items-center justify-between wrap gap-4">
          <div className="flex items-center gap-4">
            <div className="stat-ico" style={{ width: 52, height: 52, borderRadius: 18, background: "linear-gradient(135deg,#8b5cf6,#3b82f6)" }}>
              <Bot size={26} color="#fff" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="page-title" style={{ margin: 0 }}>AI · MCP 控制中心</h1>
                <span className={cn("pill sm", mcpStatus.enabled ? "green" : "gray")}>
                  <span className={cn("dot", mcpStatus.enabled ? "pulse-dot" : "")} style={{ width: 6, height: 6 }} />
                  {mcpStatus.enabled ? "运行中" : "已关闭"}
                </span>
              </div>
              <p className="page-sub mt-1 mb-0">让 Claude、OpenCode、Cursor 等 AI 直接调用你的网盘账号：发链接、自动解析、下载到本机硬盘。</p>
            </div>
          </div>
          <Toggle checked={mcpStatus.enabled} onChange={(v) => void onToggle(v)} loading={toggling} size="lg" ariaLabel="开启 MCP 服务" />
        </div>

        <div className="mcp-url-box mt-4 flex items-center justify-between wrap gap-3">
          <div className="mono text-sm truncate">
            <span className="text-3 mr-2">MCP 端点</span>
            <strong>{mcpStatus.url || "http://127.0.0.1:18923/mcp"}</strong>
          </div>
          <div className="flex items-center gap-2">
            <span className="pill sm gray mono">Streamable HTTP</span>
            <button className="btn btn-sm btn-ghost" onClick={() => void copyText(mcpStatus.url || "http://127.0.0.1:18923/mcp").then((ok) => ok && toast("success", "MCP 地址已复制"))}>
              <Copy size={13} /> 复制地址
            </button>
          </div>
        </div>
      </GlassCard>

      <div className="step-cards mb-4">
        <GlassCard className="step-card" variant="glass-soft">
          <div className="flex items-center gap-2 fw-700"><span className="tip-num">1</span> 开启本地服务</div>
          <p className="text-xs text-2 mt-2 mb-0">服务仅监听本机 127.0.0.1，账号凭证由本地加密库管理，不上传第三方。</p>
        </GlassCard>
        <GlassCard className="step-card" variant="glass-soft">
          <div className="flex items-center gap-2 fw-700"><span className="tip-num">2</span> 一键写入配置</div>
          <p className="text-xs text-2 mt-2 mb-0">点击下方「一键写入」自动合并到 OpenCode 全局配置，原文件自动备份，不影响你已有的模型与插件。</p>
        </GlassCard>
        <GlassCard className="step-card" variant="glass-soft">
          <div className="flex items-center gap-2 fw-700"><span className="tip-num">3</span> 直接给 AI 发链接</div>
          <p className="text-xs text-2 mt-2 mb-0">登录一次网盘后，直接把分享文案丢给 AI，它下载完后即可拿到你电脑上的本地文件路径。</p>
        </GlassCard>
      </div>

      <div className="grid gap-4" style={{ gridTemplateColumns: "minmax(0, 1.2fr) minmax(0, 1fr)" }}>
        <GlassCard className="p-5">
          <div className="flex items-center justify-between wrap gap-2 mb-3">
            <div className="section-title flex items-center gap-2"><Terminal size={16} /> 客户端接入配置</div>
            <Segmented
              value={client}
              onChange={setClient}
              layoutId="mcp-client-seg"
              options={[
                { value: "opencode", label: "OpenCode" },
                { value: "opencodeStdio", label: "stdio" },
                { value: "claudeDesktop", label: "Claude" },
                { value: "cursor", label: "Cursor" },
              ]}
            />
          </div>
          <pre className="code-block"><JsonHighlight value={configObj} /></pre>
          <div className="flex items-center justify-between wrap gap-2 mt-3">
            <button className="btn btn-ghost btn-sm" onClick={() => void copyText(JSON.stringify(configObj, null, 2)).then(() => toast("success", "配置 JSON 已复制"))}>
              <Copy size={14} /> 复制配置
            </button>
            <div className="flex items-center gap-2">
              <button className="btn btn-ghost btn-sm" disabled={applying} onClick={() => void applyOpenCode("project")} title="写入当前项目 opencode.json">写入当前项目</button>
              <button className="btn btn-primary" disabled={applying || !backendOnline} onClick={() => void applyOpenCode("global")}>
                {applying ? <RefreshCw size={14} className="spin" /> : <Wand2 size={15} />}
                一键写入 OpenCode 全局配置
              </button>
            </div>
          </div>
          <div className="text-xs text-3 mt-2">写入后请重开一个 OpenCode 会话，或在 OpenCode 内输入 <code>/mcps</code> 查看连接状态。</div>
        </GlassCard>

        <div className="flex" style={{ flexDirection: "column", gap: 16 }}>
          <GlassCard className="p-5">
            <div className="section-title flex items-center gap-2 mb-2"><ShieldCheck size={16} /> 访问令牌保护（可选）</div>
            <p className="text-xs text-3 mb-3">默认仅监听 127.0.0.1。设置 Bearer Token 后，外部 MCP 客户端必须携带该令牌才能连接。</p>
            <div className="flex items-center gap-2">
              <div className="input-icon-wrap grow"><KeyRound size={14} /><input className="input" type="password" value={tokenDraft} placeholder="留空则不校验令牌" onChange={(e) => setTokenDraft(e.target.value)} /></div>
              <button className="btn btn-ghost btn-sm" onClick={() => void saveSettings({ mcp: { ...settings.mcp, token: tokenDraft.trim() } }, { toast: "MCP 令牌设置已保存" }).then(() => refreshMcpConfig())}>保存</button>
            </div>
          </GlassCard>

          <GlassCard className="p-5">
            <div className="section-title flex items-center gap-2 mb-3"><Sparkles size={16} /> 直接复制给 AI 的示例话术</div>
            <div className="flex" style={{ flexDirection: "column", gap: 10 }}>
              {PROMPTS.map((p, i) => (
                <motion.div key={i} className="prompt-card flex items-start justify-between gap-3">
                  <div className="text-xs text-2">{p}</div>
                  <button className="icon-btn shrink-0" title="复制话术" onClick={() => void copyText(p).then(() => toast("success", "示例话术已复制"))}><Copy size={13} /></button>
                </motion.div>
              ))}
            </div>
          </GlassCard>
        </div>
      </div>

      <div className="mt-4 mb-3 section-head">
        <div className="section-title flex items-center gap-2"><Cpu size={16} /> 已暴露给 AI 的 MCP 工具</div>
        <span className="section-count">{mcpStatus.toolCount || mcpStatus.tools.length} 个工具</span>
      </div>
      <div className="tool-grid">
        {(mcpStatus.tools || []).map((t) => (
          <GlassCard key={t.name} className="tool-card" variant="glass-soft">
            <div className="tool-name">plumedrive_{t.name}</div>
            <div className="tool-desc mt-1">{t.description}</div>
          </GlassCard>
        ))}
      </div>

      <div className="mt-4">
        <GlassCard className="p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="section-title">实时调用日志</div>
            <div className="flex items-center gap-2">
              <button className="btn btn-sm btn-ghost" onClick={() => void refreshMcp()}><RefreshCw size={13} /> 刷新</button>
              <button className="btn btn-sm btn-ghost" onClick={() => setHideCleared(!hideCleared)}>{hideCleared ? "显示日志" : "隐藏日志"}</button>
            </div>
          </div>
          {hideCleared || (mcpStatus.logs || []).length === 0 ? (
            <div className="text-xs text-3 py-4" style={{ textAlign: "center" }}>暂无调用记录。配置到 AI 客户端后，AI 每次调用工具都会实时显示在这里。</div>
          ) : (
            <div style={{ maxHeight: 260, overflowY: "auto" }}>
              {mcpStatus.logs.map((l) => (
                <div key={l.id} className="log-row flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2" style={{ minWidth: 0 }}>
                    <span className={cn("pill sm", l.ok ? "green" : "red")}>{l.ok ? "OK" : "ERR"}</span>
                    <code className="mono fw-600 text-xs">{l.tool}</code>
                    <span className="text-xs text-3 truncate">{l.summary}</span>
                  </div>
                  <div className="text-xs text-3 num shrink-0">{l.durationMs}ms · {formatTime(l.time)}</div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>
    </div>
  );
}
