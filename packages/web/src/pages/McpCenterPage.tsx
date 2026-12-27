import { useEffect, useState } from "react";
import {
  Bot, Copy, FileCode2, KeyRound, RefreshCw, ShieldCheck, Terminal, Wand2,
} from "lucide-react";
import { api, errorMessage } from "../api";
import { MCP_FALLBACK_INSTRUCTIONS, MCP_FALLBACK_TOOL_COUNT } from "../mcp-fallback";
import { useApp } from "../store";
import { cn, copyText, formatTime } from "../utils";
import { JsonHighlight } from "../components/FileVisuals";
import { GlassCard, Segmented, Toggle } from "../components/ui";

type ClientKey = "opencode" | "opencodeStdio" | "claudeDesktop" | "cursor";

const STEPS = [
  { num: "1", title: "开启本地服务", desc: "仅监听本机 127.0.0.1，账号凭证加密保存在本机，不经过第三方服务器。" },
  { num: "2", title: "写入客户端配置", desc: "OpenCode 支持一键写入并自动热加载；其他客户端复制对应格式的配置 JSON。" },
  { num: "3", title: "直接发链接给 AI", desc: "使用规范已通过 MCP 标准 instructions 自动注入，连接后直接发分享链接即可。" },
];

const TARGET_HINTS: Record<ClientKey, string> = {
  opencode: "写入位置：全局 ~/.config/opencode/opencode.json（或项目根目录 opencode.json）的 mcp.servers 字段",
  opencodeStdio: "写入位置：同 OpenCode 配置文件的 mcp.servers 字段（stdio 模式由 OpenCode 拉起本地桥接进程）",
  claudeDesktop: "写入位置：Claude Desktop 配置文件 claude_desktop_config.json 的 mcpServers 字段（或 Claude Code 的 MCP 配置）",
  cursor: "写入位置：Cursor 全局配置 ~/.cursor/mcp.json 的 mcpServers 字段，或 Settings → MCP → Add Custom MCP",
};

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

  const mcpUrl = mcpStatus.url || "http://127.0.0.1:18923/mcp";
  const instructions = mcpConfig?.instructions || "";

  const configObj = mcpConfig
    ? client === "opencode"
      ? mcpConfig.openCode
      : client === "opencodeStdio"
        ? mcpConfig.openCodeStdio || mcpConfig.openCode
        : client === "claudeDesktop"
          ? mcpConfig.claudeDesktop
          : mcpConfig.cursor
    : { mcp: { servers: { plumedrive: { type: "remote", url: mcpUrl, oauth: false, codemode: false } } } };

  const configJsonText = JSON.stringify(configObj, null, 2);

  /** 给 AI 的完整接入说明块：连接配置 + 调用规范（不再是聊天话术） */
  const buildAiOnboardingText = () => {
    return [
      "请接入并使用本机已运行的 PlumeDrive MCP 网盘服务器（支持解析网盘分享、下载到本地硬盘、浏览已登录网盘）。",
      "",
      "## 1. 连接配置（MCP Streamable HTTP）",
      `服务器名称：plumedrive`,
      `端点地址：${mcpUrl}`,
      `传输方式：Streamable HTTP（POST ${mcpUrl}）`,
      settings.mcp.token ? `鉴权请求头：Authorization: Bearer ${settings.mcp.token}` : "鉴权：无需鉴权（仅监听本机回环地址）",
      "",
      "客户端配置文件 JSON：",
      "```json",
      configJsonText,
      "```",
      "",
      "## 2. 工具调用规范",
      instructions || MCP_FALLBACK_INSTRUCTIONS,
    ].join("\n");
  };

  const copyAiOnboarding = async () => {
    const ok = await copyText(buildAiOnboardingText());
    if (ok) toast("success", "已复制「连接配置 + 接入规范」，直接发给 AI 或粘贴到自定义指令即可");
    else toast("warning", "复制失败，请手动选择文本复制");
  };

  const isOpenCodeTab = client === "opencode" || client === "opencodeStdio";

  return (
    <div className="page-wrap mcp-page">
      {/* 顶部标题区 */}
      <div className="page-head">
        <h1 className="page-title">AI · MCP 接入</h1>
        <p className="page-sub">让 OpenCode、Claude、Cursor 等 AI 直接调用本机网盘：连接后规范自动注入，发链接就能下载到本机。</p>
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
            <div className="mcp-url-row mono">{mcpUrl}</div>
          </div>
        </div>
        <div className="mcp-banner-right">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void copyText(mcpUrl).then(() => toast("success", "MCP 地址已复制"))}
          >
            <Copy size={13} /> 复制地址
          </button>
          <Toggle checked={mcpStatus.enabled} onChange={(v) => void onToggle(v)} loading={toggling} size="lg" ariaLabel="开启 MCP 服务" />
        </div>
      </GlassCard>

      {/* 2. 三步说明 */}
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

      {/* 3. 主区域：左客户端配置 + 右令牌与 AI 接入说明 */}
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
          <div className="mcp-target-hint">{TARGET_HINTS[client]}</div>
          <div className="mcp-btn-row">
            <button
              type="button"
              className={cn("btn btn-sm", !isOpenCodeTab && "btn-primary")}
              onClick={() => void copyText(configJsonText).then(() => toast("success", "配置 JSON 已复制"))}
            >
              <Copy size={13} /> 复制配置 JSON
            </button>
            {isOpenCodeTab && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-ghost btn-sm" disabled={applying} onClick={() => void applyOpenCode("project")}>
                  写入当前项目
                </button>
                <button type="button" className="btn btn-primary btn-sm" disabled={applying || !backendOnline} onClick={() => void applyOpenCode("global")}>
                  <Wand2 size={13} /> {applying ? "正在写入…" : "一键写入 OpenCode 全局配置"}
                </button>
              </div>
            )}
          </div>
          <div className="mcp-foot-note">
            {isOpenCodeTab
              ? "OpenCode 官方规范：写入后自动热加载，无需重启；在 OpenCode 会话中输入 /mcps 或 /reload 即可查看 plumedrive 连接状态。"
              : "将上方 mcpServers JSON 合并进对应客户端配置文件后保存；连接成功后 AI 会自动获得下方使用规范。"}
          </div>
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

          <GlassCard className="mcp-panel-card">
            <div className="mcp-card-head">
              <span className="mcp-card-title"><FileCode2 size={15} /> AI 接入说明与工具规范</span>
              <span className="mcp-state-tag on">自动注入</span>
            </div>
            <p className="mcp-muted-text" style={{ marginBottom: 8 }}>
              以下规范已写入 MCP 标准 <code>instructions</code>，AI 连接时自动读取，无需手写提示词。
            </p>
            <div className="mcp-instructions-box">
              <pre>{instructions || "正在加载 MCP 规范…"}</pre>
            </div>
            <button type="button" className="btn btn-primary btn-sm" style={{ width: "100%", marginTop: 12, justifyContent: "center" }} onClick={() => void copyAiOnboarding()}>
              <Copy size={13} /> 复制「连接配置 + 接入规范」给 AI
            </button>
            <div className="mcp-foot-note" style={{ marginTop: 8 }}>
              用于不支持自动读取 instructions 的客户端：复制后可粘贴到 AI 的「自定义指令 / System Prompt」或直接发给 AI。
            </div>
          </GlassCard>
        </div>
      </div>

      {/* 4. 底部：工具清单 + 调用日志 */}
      <div className="mcp-bottom-grid">
        <GlassCard className="mcp-panel-card">
          <div className="mcp-card-head">
            <span className="mcp-card-title">已暴露给 AI 的 MCP 工具</span>
            <span className="mcp-muted-text" style={{ marginBottom: 0 }}>{mcpStatus.tools?.length || MCP_FALLBACK_TOOL_COUNT} 个</span>
          </div>
          <div className="mcp-tools-grid">
            {(mcpStatus.tools || []).map((t) => (
              <div key={t.name} className="mcp-tool-item">
                <div className="mcp-tool-code">{t.name}</div>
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
