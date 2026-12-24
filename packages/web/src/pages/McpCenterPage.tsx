import { useEffect, useState } from "react";
import {
  Bot, Copy, KeyRound, RefreshCw, ShieldCheck, Sparkles, Terminal, Wand2,
} from "lucide-react";
import { api, errorMessage } from "../api";
import { useApp } from "../store";
import { cn, copyText, formatTime } from "../utils";
import { JsonHighlight } from "../components/FileVisuals";
import { GlassCard, Segmented, Toggle } from "../components/ui";

type ClientKey = "opencode" | "opencodeStdio" | "claudeDesktop" | "cursor";

const PROMPTS = [
  "以后我发网盘分享链接给你，请直接用 plumedrive 的 parse_share 和 download_share 下载到我的默认下载目录，完成后直接读取本地文件。",
  "帮我解析这个分享链接，列出里面的视频文件，只把最大的 3 个下载到 D:\\Downloads，并告诉我保存路径。",
  "把夸克链接 https://pan.quark.cn/s/xxxx 转存到我已登录的夸克主账号根目录（先用 list_accounts 找账号 ID）。",
];

const STEPS = [
  { num: "1", title: "开启本地服务", desc: "仅监听本机 127.0.0.1，账号凭证由本地加密库保管，不经过第三方服务器。" },
  { num: "2", title: "写入客户端配置", desc: "一键合并写入 OpenCode 全局配置并自动备份原文件，也可手动复制 JSON。" },
  { num: "3", title: "直接把链接发给 AI", desc: "在账号中心登录一次后，直接把分享文案发给 AI 即可解析并下载到本机。" },
];

export function McpCenterPage() {
  const { mcpStatus, mcpConfig, settings, refreshMcp, refreshMcpConfig, saveSettings, toast, backendOnline } = useApp();
  const [client, setClient] = useState<ClientKey>("opencode");
  const [toggling, setToggling] = useState(false);
  const [applying, setApplying] = useState(false);
  const [tokenDraft, setTokenDraft] = useState(settings.mcp.token || "");
  const [hideLogs, setHideLogs] = useState(false);

  useEffect(() => {
    void refreshMcpConfig();
    const timer = window.setInterval(() => { void refreshMcp(); }, 5000);
    return () => window.clearInterval(timer);
  }, [refreshMcp, refreshMcpConfig]);

  useEffect(() => { setTokenDraft(settings.mcp.token || ""); }, [settings.mcp.token]);

  const onToggle = async (next: boolean) => {
    setToggling(true);
    try {
      await api.mcpToggle(next);
      await refreshMcp();
      toast(next ? "success" : "info", next ? "MCP 服务已开启" : "MCP 服务已关闭");
    } catch (e) {
      toast("error", errorMessage(e), "切换 MCP 失败");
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
    <div className="page-wrap mcp-page">
      {/* 顶部标题区 */}
      <div className="page-head">
        <h1 className="page-title">AI · MCP 接入</h1>
        <p className="page-sub">让 Claude、OpenCode、Cursor 等 AI 直接调用你的网盘：发链接、自动解析、下载到本机硬盘。</p>
      </div>

      {/* 1. 服务状态横幅 */}
      <GlassCard className="mcp-banner">
        <div className="mcp-banner-left">
          <div className="mcp-banner-icon"><Bot size={20} /></div>
          <div className="mcp-banner-info">
            <div className="mcp-banner-title">
              <span>MCP 服务</span>
              <span className={cn("mcp-state-tag", mcpStatus.enabled ? "on" : "off")}>
                {mcpStatus.enabled ? "运行中" : "已关闭"}
              </span>
            </div>
            <div className="mcp-url-row mono">
              {mcpStatus.url || "http://127.0.0.1:18923/mcp"}
            </div>
          </div>
        </div>
        <div className="mcp-banner-right">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void copyText(mcpStatus.url || "http://127.0.0.1:18923/mcp").then(() => toast("success", "MCP 地址已复制"))}
          >
            <Copy size={13} /> 复制地址
          </button>
          <Toggle checked={mcpStatus.enabled} onChange={(v) => void onToggle(v)} loading={toggling} size="lg" ariaLabel="开启 MCP 服务" />
        </div>
      </GlassCard>

      {/* 2. 三步说明（纵向排版：标题一行，说明在下，绝不挤成竖条） */}
      <div className="mcp-steps">
        {STEPS.map((s) => (
          <div key={s.num} className="mcp-step-card glass-soft">
            <div className="mcp-step-head">
              <span className="mcp-step-num">{s.num}</span>
              <span className="mcp-step-title">{s.title}</span>
            </div>
            <p className="mcp-step-desc">{s.desc}</p>
          </div>
        ))}
      </div>

      {/* 3. 主区域：左配置 + 右令牌与示例话术 */}
      <div className="mcp-main-grid">
        <GlassCard className="mcp-panel-card">
          <div className="mcp-card-head">
            <span className="mcp-card-title"><Terminal size={15} /> 客户端接入配置</span>
            <Segmented
              value={client}
              onChange={setClient}
              layoutId="mcp-client-seg-v2"
              options={[
                { value: "opencode", label: "OpenCode" },
                { value: "opencodeStdio", label: "stdio" },
                { value: "claudeDesktop", label: "Claude" },
                { value: "cursor", label: "Cursor" },
              ]}
            />
          </div>
          <div className="mcp-code-box"><JsonHighlight value={configObj} /></div>
          <div className="mcp-btn-row">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void copyText(JSON.stringify(configObj, null, 2)).then(() => toast("success", "配置 JSON 已复制"))}
            >
              <Copy size={13} /> 复制配置
            </button>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button type="button" className="btn btn-ghost btn-sm" disabled={applying} onClick={() => void applyOpenCode("project")}>
                写入当前项目
              </button>
              <button type="button" className="btn btn-primary btn-sm" disabled={applying || !backendOnline} onClick={() => void applyOpenCode("global")}>
                <Wand2 size={13} /> {applying ? "正在写入…" : "一键写入 OpenCode 全局配置"}
              </button>
            </div>
          </div>
          <div className="mcp-foot-note">写入后请重开 OpenCode 会话，或在 OpenCode 内输入 <code>/mcps</code> 查看连接状态。</div>
        </GlassCard>

        <div className="mcp-side-col">
          <GlassCard className="mcp-panel-card">
            <div className="mcp-card-head">
              <span className="mcp-card-title"><ShieldCheck size={15} /> 访问令牌保护（可选）</span>
            </div>
            <p className="mcp-muted-text">默认仅监听本机回环地址。设置 Bearer Token 后，外部客户端需携带令牌连接。</p>
            <div className="mcp-token-row">
              <div className="input-icon-wrap grow">
                <KeyRound size={14} />
                <input className="input" type="password" value={tokenDraft} placeholder="留空则不校验令牌" onChange={(e) => setTokenDraft(e.target.value)} />
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void saveSettings({ mcp: { ...settings.mcp, token: tokenDraft.trim() } }, { toast: "MCP 令牌设置已保存" }).then(() => refreshMcpConfig())}
              >
                保存
              </button>
            </div>
          </GlassCard>

          <GlassCard className="mcp-panel-card mcp-prompts-card">
            <div className="mcp-card-head">
              <span className="mcp-card-title"><Sparkles size={15} /> 直接复制给 AI 的示例话术</span>
            </div>
            <div className="mcp-prompt-list">
              {PROMPTS.map((p, i) => (
                <div key={i} className="mcp-prompt-row">
                  <span>{p}</span>
                  <button type="button" className="icon-btn shrink-0" title="复制这条话术" onClick={() => void copyText(p).then(() => toast("success", "示例话术已复制"))}>
                    <Copy size={13} />
                  </button>
                </div>
              ))}
            </div>
          </GlassCard>
        </div>
      </div>

      {/* 4. 底部：工具清单 + 调用日志（干净两栏，无砖块感） */}
      <div className="mcp-bottom-grid">
        <GlassCard className="mcp-panel-card">
          <div className="mcp-card-head">
            <span className="mcp-card-title">已暴露给 AI 的 MCP 工具</span>
            <span className="mcp-muted-text">{mcpStatus.tools?.length || 14} 个</span>
          </div>
          <div className="mcp-tools-grid">
            {(mcpStatus.tools || []).map((t) => (
              <div key={t.name} className="mcp-tool-item">
                <div className="mcp-tool-code">plumedrive_{t.name}</div>
                <div className="mcp-tool-desc" title={t.description}>{t.description}</div>
              </div>
            ))}
          </div>
        </GlassCard>

        <GlassCard className="mcp-panel-card">
          <div className="mcp-card-head">
            <span className="mcp-card-title">实时调用日志</span>
            <div style={{ display: "flex", gap: 4 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void refreshMcp()}><RefreshCw size={12} /> 刷新</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHideLogs(!hideLogs)}>{hideLogs ? "显示" : "隐藏"}</button>
            </div>
          </div>
          <div className="mcp-log-box">
            {hideLogs || (mcpStatus.logs || []).length === 0 ? (
              <div className="mcp-empty-tip">暂无调用记录。接入 AI 客户端后，每次工具调用都会显示在这里。</div>
            ) : (
              mcpStatus.logs.map((l) => (
                <div key={l.id} className="mcp-log-row">
                  <div className="mcp-log-left">
                    <span className={cn("mcp-state-tag", l.ok ? "on" : "err")}>{l.ok ? "OK" : "ERR"}</span>
                    <code className="mono">{l.tool}</code>
                    <span className="mcp-log-summary">{l.summary}</span>
                  </div>
                  <span className="mcp-log-time num">{l.durationMs}ms · {formatTime(l.time)}</span>
                </div>
              ))
            )}
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
