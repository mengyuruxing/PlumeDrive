/**
 * 左侧悬浮毛玻璃导航栏：品牌区 + 分组导航（layoutId 滑动胶囊）+ 底部下载目录/MCP 状态卡
 * License: AGPL-3.0-or-later
 */
import { useState } from "react";
import { motion } from "motion/react";
import {
  Bot,
  Check,
  Cloud,
  Download,
  FolderOpen,
  FolderSearch,
  Home,
  Layers,
  Pencil,
  ScanSearch,
  Settings2,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { useApp, type PageId } from "../store";
import { cn, copyText, getDesktop } from "../utils";
import { formatVersionPill } from "../version-label";
import { useI18n } from "../i18n/context";
import type { MessageKey } from "../i18n/core";
import { BrandLogo } from "./BrandLogo";

interface NavDef {
  id: PageId;
  labelKey: MessageKey;
  icon: React.ReactNode;
  groupKey: MessageKey;
}

const NAV: NavDef[] = [
  { id: "dashboard", labelKey: "nav.dashboard", icon: <Home size={16.5} />, groupKey: "nav.groupWorkspace" },
  { id: "parse", labelKey: "nav.parse", icon: <Sparkles size={16.5} />, groupKey: "nav.groupWorkspace" },
  { id: "files", labelKey: "nav.files", icon: <FolderOpen size={16.5} />, groupKey: "nav.groupWorkspace" },
  { id: "accounts", labelKey: "nav.accounts", icon: <Users size={16.5} />, groupKey: "nav.groupManage" },
  { id: "transfers", labelKey: "nav.transfers", icon: <Layers size={16.5} />, groupKey: "nav.groupManage" },
  { id: "downloads", labelKey: "nav.downloads", icon: <Download size={16.5} />, groupKey: "nav.groupManage" },
  { id: "mcp", labelKey: "nav.mcp", icon: <Bot size={16.5} />, groupKey: "nav.groupAi" },
  { id: "tools", labelKey: "nav.tools", icon: <Settings2 size={16.5} />, groupKey: "nav.groupAi" },
];

export function Sidebar() {
  const { t } = useI18n();
  const {
    page,
    navigate,
    accounts,
    tasks,
    settings,
    mcpStatus,
    backendOnline,
    toast,
    saveSettings,
    version,
  } = useApp();

  const [editingDir, setEditingDir] = useState(false);
  const [dirDraft, setDirDraft] = useState("");
  const [savingDir, setSavingDir] = useState(false);

  const startEditDir = () => {
    setDirDraft(settings.downloadDir || "");
    setEditingDir(true);
  };

  const browseDir = async () => {
    const desk = getDesktop();
    if (desk?.pickDirectory) {
      const picked = await desk.pickDirectory(dirDraft || settings.downloadDir);
      if (picked) setDirDraft(picked);
    } else {
      toast("info", t("app.browserPreviewHint"));
    }
  };

  const confirmEditDir = async () => {
    const target = dirDraft.trim();
    if (!target) {
      toast("warning", t("common.downloadDirEmpty"));
      return;
    }
    setSavingDir(true);
    try {
      const saved = await saveSettings({ downloadDir: target }, { toast: t("common.downloadDirUpdated") });
      if (saved) setEditingDir(false);
    } finally {
      setSavingDir(false);
    }
  };

  const activeCount = accounts.filter((a) => a.status === "active").length;
  const downloading = tasks.filter((t) => t.status === "downloading" || t.status === "queued");
  const dlCount = downloading.length;
  // 进行中任务的平均进度，用于迷你进度条
  const avgProgress = dlCount
    ? downloading.reduce((s, t) => s + (t.totalBytes > 0 ? Math.min(1, t.receivedBytes / t.totalBytes) : 0), 0) / dlCount
    : 0;

  const groups: Array<{ key: string; name: string; items: NavDef[] }> = [];
  for (const n of NAV) {
    let g = groups.find((x) => x.key === n.groupKey);
    if (!g) {
      g = { key: n.groupKey, name: t(n.groupKey), items: [] };
      groups.push(g);
    }
    g.items.push(n);
  }

  const openDownloadDir = async () => {
    const dir = settings.downloadDir || t("common.defaultDir");
    const desk = getDesktop();
    if (desk) {
      try {
        await desk.openPath(dir);
        return;
      } catch {
        /* fallthrough */
      }
    }
    const ok = await copyText(dir);
    toast("info", ok ? t("app.copiedDownloadPath", { dir }) : t("app.downloadPathLabel", { dir }));
  };

  return (
    <aside className="sidebar glass" aria-label={t("nav.ariaLabel")}>
      {/* 品牌区 */}
      <div className="sidebar-brand">
        <div className="brand-logo-wrap">
          <BrandLogo size={38} glow />
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span className="sidebar-brand-title">PlumeDrive</span>
            <span className="version-pill">{formatVersionPill(version)}</span>
          </div>
          <div className="sidebar-brand-sub">{t("brand.subtitle")}</div>
        </div>
      </div>

      {/* 导航 */}
      <nav className="nav-scroll">
        {groups.map((g) => (
          <div key={g.key}>
            <div className="nav-group-label">{g.name}</div>
            {g.items.map((item) => {
              const active = page === item.id;
              const label = t(item.labelKey);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={cn("nav-item", active && "active")}
                  onClick={() => navigate(item.id)}
                  aria-current={active ? "page" : undefined}
                  title={label}
                >
                  {active && (
                    <motion.span
                      layoutId="sidebar-active-pill"
                      className="nav-pill-bg"
                      transition={{ type: "spring", stiffness: 480, damping: 36, mass: 0.7 }}
                    />
                  )}
                  <span className="nav-icon">{item.icon}</span>
                  <span className="nav-item-label">{label}</span>

                  {item.id === "accounts" && (
                    <span className={cn("nav-badge", activeCount > 0 && "live")} title={t("nav.activeAccounts")}>
                      {activeCount}/{accounts.length || 0}
                    </span>
                  )}
                  {item.id === "downloads" && dlCount > 0 && (
                    <>
                      <span className="nav-badge live num">{dlCount}</span>
                      <span className="nav-mini-bar" aria-hidden="true">
                        <i style={{ transform: `scaleX(${avgProgress.toFixed(3)})` }} />
                      </span>
                    </>
                  )}
                  {item.id === "files" && accounts.length > 0 && (
                    <span className="nav-badge">{accounts.length}</span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* 底部卡片：支持用户直接修改默认下载目录 */}
      <div className="sidebar-foot glass-soft">
        <div>
          <div className="sidebar-foot-title" style={{ justifyContent: "space-between" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <FolderOpen size={12} />
              {t("common.defaultDownloadLocation")}
            </span>
            {!editingDir && (
              <button
                type="button"
                className="link-btn sidebar-dir-edit-btn"
                onClick={startEditDir}
                title={t("app.editDefaultDirTitle")}
              >
                <Pencil size={11} />
                {t("common.modify")}
              </button>
            )}
          </div>
          {!editingDir && (
            <div className="sidebar-foot-path" title={settings.downloadDir} style={{ marginTop: 4, display: "flex", alignItems: "center", gap: 4 }}>
              <span className="truncate" style={{ flex: 1, direction: "ltr" }}>
                {settings.downloadDir || t("common.notSet")}
              </span>
            </div>
          )}
        </div>

        {editingDir ? (
          <div className="sidebar-dir-editor">
            <input
              className="input sidebar-dir-input"
              value={dirDraft}
              autoFocus
              onChange={(e) => setDirDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); void confirmEditDir(); }
                else if (e.key === "Escape") setEditingDir(false);
              }}
              placeholder={t("app.dirExample")}
              spellCheck={false}
            />
            <div className="sidebar-dir-editor-btns">
              {getDesktop()?.pickDirectory && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void browseDir()} title={t("app.openFolderPicker")}>
                  <FolderSearch size={12} /> {t("common.browse")}
                </button>
              )}
              <button type="button" className="btn btn-primary btn-sm" disabled={savingDir} onClick={() => void confirmEditDir()}>
                <Check size={12} /> {savingDir ? t("common.saving") : t("common.save")}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingDir(false)} title={t("common.cancel")}>
                <X size={12} />
              </button>
            </div>
          </div>
        ) : (
          <div className="sidebar-foot-row">
            {getDesktop() && (
              <button
                type="button"
                className="link-btn"
                style={{ fontSize: 11.5, whiteSpace: "nowrap" }}
                onClick={() => void openDownloadDir()}
                title={t("app.openExplorerTitle")}
              >
                <FolderOpen size={12} />
                {t("common.openFolder")}
              </button>
            )}
            <button
              type="button"
              className="link-btn"
              style={{ fontSize: 11.5, whiteSpace: "nowrap", marginLeft: getDesktop() ? "auto" : undefined }}
              onClick={() => void copyText(settings.downloadDir).then(() => toast("success", t("app.downloadPathCopied")))}
              title={t("app.copyPathTitle")}
            >
              {t("common.copy")}
            </button>
          </div>
        )}
        {!backendOnline && (
          <div style={{ fontSize: 10.5, color: "var(--text-3)", display: "flex", alignItems: "center", gap: 5 }}>
            <Cloud size={11} />
            {t("app.backendOfflinePreview")}
          </div>
        )}
      </div>
    </aside>
  );
}
