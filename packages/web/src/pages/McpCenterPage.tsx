import { useEffect, useState } from "react";
import {
  Bot, Copy, FileCode2, KeyRound, RefreshCw, ShieldCheck, Terminal, Wand2,
} from "lucide-react";
import { api, errorMessage } from "../api";
import { MCP_FALLBACK_INSTRUCTIONS, MCP_FALLBACK_TOOL_COUNT } from "../mcp-fallback";
import { useApp } from "../store";
import { cn, copyText, formatTime } from "../utils";
import { useI18n } from "../i18n/context";
import type { MessageKey } from "../i18n/core";
import { localizedBackendText } from "../i18n/backendText";
import { localizedMcpInstructions, localizedMcpToolDescription } from "../i18n/mcpCopy";
import { JsonHighlight } from "../components/FileVisuals";
import { GlassCard, Segmented, Toggle } from "../components/ui";

type ClientKey = "opencode" | "opencodeStdio" | "claudeDesktop" | "cursor";

const STEP_DEFS: Array<{ num: string; titleKey: MessageKey; descKey: MessageKey }> = [
  { num: "1", titleKey: "mcp.step1Title", descKey: "mcp.step1Desc" },
  { num: "2", titleKey: "mcp.step2Title", descKey: "mcp.step2Desc" },
  { num: "3", titleKey: "mcp.step3Title", descKey: "mcp.step3Desc" },
];

const TARGET_HINTS: Record<ClientKey, MessageKey> = {
  opencode: "mcp.hintOpencode",
  opencodeStdio: "mcp.hintOpencodeStdio",
  claudeDesktop: "mcp.hintClaude",
  cursor: "mcp.hintCursor",
};

export function McpCenterPage() {
  const { mcpStatus, mcpConfig, settings, refreshMcp, refreshMcpConfig, saveSettings, toast, backendOnline } = useApp();
  const { t, locale } = useI18n();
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
      toast(next ? "success" : "info", next ? t("mcp.toggledOn") : t("mcp.toggledOff"));
    } catch (e) {
      toast("error", errorMessage(e), t("mcp.toggleFailed"));
    } finally {
      setToggling(false);
    }
  };

  const applyOpenCode = async (scope: "global" | "project") => {
    setApplying(true);
    try {
      const res = await api.applyOpenCode(scope);
      toast("success", localizedBackendText(res.message), t("mcp.openCodeWrittenTitle"));
    } catch (e) {
      toast("error", errorMessage(e), t("mcp.writeFailed"));
    } finally {
      setApplying(false);
    }
  };

  const mcpUrl = mcpStatus.url || "http://127.0.0.1:18923/mcp";
  const rawInstructions = mcpConfig?.instructions || "";
  // 简体中文保留后端 instructions 原文；其它语言展示与复制本地化说明，协议侧原文不变
  const displayedInstructions = locale === "zh-CN"
    ? (rawInstructions || MCP_FALLBACK_INSTRUCTIONS)
    : localizedMcpInstructions(locale);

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
      t("mcp.aiPromptIntro"),
      "",
      t("mcp.aiPromptStep1"),
      t("mcp.aiPromptServerName", { name: "plumedrive" }),
      t("mcp.aiPromptEndpoint", { url: mcpUrl }),
      t("mcp.aiPromptTransport", { url: mcpUrl }),
      settings.mcp.token ? t("mcp.aiPromptAuthHeader", { token: settings.mcp.token }) : t("mcp.aiPromptNoAuth"),
      "",
      t("mcp.aiPromptClientJson"),
      "```json",
      configJsonText,
      "```",
      "",
      t("mcp.aiPromptStep2"),
      displayedInstructions,
    ].join("\n");
  };

  const copyAiOnboarding = async () => {
    const ok = await copyText(buildAiOnboardingText());
    if (ok) toast("success", t("mcp.onboardingCopied"));
    else toast("warning", t("common.copyFailedManual"));
  };

  const isOpenCodeTab = client === "opencode" || client === "opencodeStdio";

  return (
    <div className="page-wrap mcp-page">
      {/* 顶部标题区 */}
      <div className="page-head">
        <h1 className="page-title">{t("nav.mcp")}</h1>
        <p className="page-sub">{t("mcp.subtitle")}</p>
      </div>

      {/* 1. 服务状态横幅 */}
      <GlassCard className="mcp-banner">
        <div className="mcp-banner-left">
          <div className="mcp-banner-icon"><Bot size={20} /></div>
          <div className="mcp-banner-info">
            <div className="mcp-banner-title">
              <span>{t("mcp.service")}</span>
              <span className={cn("mcp-state-tag", mcpStatus.enabled ? "on" : "off")}>
                {mcpStatus.enabled ? t("status.running") : t("status.off")}
              </span>
            </div>
            <div className="mcp-url-row mono">{mcpUrl}</div>
          </div>
        </div>
        <div className="mcp-banner-right">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void copyText(mcpUrl).then(() => toast("success", t("mcp.urlCopied")))}
          >
            <Copy size={13} /> {t("mcp.copyUrl")}
          </button>
          <Toggle checked={mcpStatus.enabled} onChange={(v) => void onToggle(v)} loading={toggling} size="lg" ariaLabel={t("mcp.toggleAria")} />
        </div>
      </GlassCard>

      {/* 2. 三步说明 */}
      <div className="mcp-steps">
        {STEP_DEFS.map((s) => (
          <div key={s.num} className="mcp-step-card glass-soft">
            <div className="mcp-step-head">
              <span className="mcp-step-num">{s.num}</span>
              <span className="mcp-step-title">{t(s.titleKey)}</span>
            </div>
            <p className="mcp-step-desc">{t(s.descKey)}</p>
          </div>
        ))}
      </div>

      {/* 3. 主区域：左客户端配置 + 右令牌与 AI 接入说明 */}
      <div className="mcp-main-grid">
        <GlassCard className="mcp-panel-card">
          <div className="mcp-card-head">
            <span className="mcp-card-title"><Terminal size={15} /> {t("mcp.clientConfig")}</span>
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
          <div className="mcp-target-hint">{t(TARGET_HINTS[client])}</div>
          <div className="mcp-btn-row">
            <button
              type="button"
              className={cn("btn btn-sm", !isOpenCodeTab && "btn-primary")}
              onClick={() => void copyText(configJsonText).then(() => toast("success", t("mcp.configCopied")))}
            >
              <Copy size={13} /> {t("mcp.copyConfigJson")}
            </button>
            {isOpenCodeTab && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-ghost btn-sm" disabled={applying} onClick={() => void applyOpenCode("project")}>
                  {t("mcp.writeProject")}
                </button>
                <button type="button" className="btn btn-primary btn-sm" disabled={applying || !backendOnline} onClick={() => void applyOpenCode("global")}>
                  <Wand2 size={13} /> {applying ? t("mcp.writing") : t("mcp.writeGlobal")}
                </button>
              </div>
            )}
          </div>
          <div className="mcp-foot-note">
            {isOpenCodeTab
              ? t("mcp.footOpenCode")
              : t("mcp.footOther")}
          </div>
        </GlassCard>

        <div className="mcp-side-col">
          <GlassCard className="mcp-panel-card">
            <div className="mcp-card-head">
              <span className="mcp-card-title"><ShieldCheck size={15} /> {t("mcp.tokenTitle")}</span>
            </div>
            <p className="mcp-muted-text">{t("mcp.tokenDesc")}</p>
            <div className="mcp-token-row">
              <div className="input-icon-wrap grow">
                <KeyRound size={14} />
                <input className="input" type="password" value={tokenDraft} placeholder={t("mcp.tokenPlaceholder")} onChange={(e) => setTokenDraft(e.target.value)} />
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void saveSettings({ mcp: { ...settings.mcp, token: tokenDraft.trim() } }, { toast: t("mcp.tokenSaved") }).then(() => refreshMcpConfig())}
              >
                {t("common.save")}
              </button>
            </div>
          </GlassCard>

          <GlassCard className="mcp-panel-card">
            <div className="mcp-card-head">
              <span className="mcp-card-title"><FileCode2 size={15} /> {t("mcp.aiSpecTitle")}</span>
              <span className="mcp-state-tag on">{t("mcp.autoInject")}</span>
            </div>
            <p className="mcp-muted-text" style={{ marginBottom: 8 }}>
              {t("mcp.aiSpecDesc")}
            </p>
            <div className="mcp-instructions-box">
              <pre>{displayedInstructions || t("mcp.specLoading")}</pre>
            </div>
            <button type="button" className="btn btn-primary btn-sm" style={{ width: "100%", marginTop: 12, justifyContent: "center" }} onClick={() => void copyAiOnboarding()}>
              <Copy size={13} /> {t("mcp.copyOnboarding")}
            </button>
            <div className="mcp-foot-note" style={{ marginTop: 8 }}>
              {t("mcp.onboardingFoot")}
            </div>
          </GlassCard>
        </div>
      </div>

      {/* 4. 底部：工具清单 + 调用日志 */}
      <div className="mcp-bottom-grid">
        <GlassCard className="mcp-panel-card">
          <div className="mcp-card-head">
            <span className="mcp-card-title">{t("mcp.toolsExposed")}</span>
            <span className="mcp-muted-text" style={{ marginBottom: 0 }}>{t("mcp.toolsCountLabel", { count: mcpStatus.tools?.length || MCP_FALLBACK_TOOL_COUNT })}</span>
          </div>
          <div className="mcp-tools-grid">
            {(mcpStatus.tools || []).map((tool) => {
              const desc = localizedMcpToolDescription(tool.name, tool.description, locale);
              return (
                <div key={tool.name} className="mcp-tool-item">
                  <div className="mcp-tool-code">{tool.name}</div>
                  <div className="mcp-tool-desc" title={desc}>{desc}</div>
                </div>
              );
            })}
          </div>
        </GlassCard>

        <GlassCard className="mcp-panel-card">
          <div className="mcp-card-head">
            <span className="mcp-card-title">{t("mcp.logsTitle")}</span>
            <div style={{ display: "flex", gap: 4 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void refreshMcp()}><RefreshCw size={12} /> {t("common.refresh")}</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHideLogs(!hideLogs)}>{hideLogs ? t("common.show") : t("common.hide")}</button>
            </div>
          </div>
          <div className="mcp-log-box">
            {hideLogs || (mcpStatus.logs || []).length === 0 ? (
              <div className="mcp-empty-tip">{t("mcp.noLogs")}</div>
            ) : (
              mcpStatus.logs.map((l) => (
                <div key={l.id} className="mcp-log-row">
                  <div className="mcp-log-left">
                    <span className={cn("mcp-state-tag", l.ok ? "on" : "err")}>{l.ok ? "OK" : "ERR"}</span>
                    <code className="mono">{l.tool}</code>
                    <span className="mcp-log-summary">{localizedBackendText(l.summary)}</span>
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
