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
import { BrandLogo } from "./BrandLogo";

interface NavDef {
  id: PageId;
  label: string;
  icon: React.ReactNode;
  group: string;
}

const NAV: NavDef[] = [
  { id: "dashboard", label: "概览", icon: <Home size={16.5} />, group: "主工作台" },
  { id: "parse", label: "极速解析", icon: <Sparkles size={16.5} />, group: "主工作台" },
  { id: "files", label: "网盘文件", icon: <FolderOpen size={16.5} />, group: "主工作台" },
  { id: "accounts", label: "账号中心", icon: <Users size={16.5} />, group: "网盘管理" },
  { id: "transfers", label: "批量转存与任务", icon: <Layers size={16.5} />, group: "网盘管理" },
  { id: "downloads", label: "下载管理", icon: <Download size={16.5} />, group: "网盘管理" },
  { id: "mcp", label: "AI · MCP 接入", icon: <Bot size={16.5} />, group: "智能与扩展" },
  { id: "tools", label: "扩展与设置", icon: <Settings2 size={16.5} />, group: "智能与扩展" },
];

export function Sidebar() {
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
      toast("info", "浏览器模式不支持系统选目录，请直接输入本机路径");
    }
  };

  const confirmEditDir = async () => {
    const target = dirDraft.trim();
    if (!target) {
      toast("warning", "下载目录不能为空");
      return;
    }
    setSavingDir(true);
    try {
      const saved = await saveSettings({ downloadDir: target }, { toast: "默认下载位置已更新" });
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

  const groups: Array<{ name: string; items: NavDef[] }> = [];
  for (const n of NAV) {
    let g = groups.find((x) => x.name === n.group);
    if (!g) {
      g = { name: n.group, items: [] };
      groups.push(g);
    }
    g.items.push(n);
  }

  const openDownloadDir = async () => {
    const dir = settings.downloadDir || "下载目录";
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
    toast("info", ok ? `已复制默认下载路径：${dir}` : `默认下载路径：${dir}`);
  };

  return (
    <aside className="sidebar glass" aria-label="主导航">
      {/* 品牌区 */}
      <div className="sidebar-brand">
        <div className="brand-logo-wrap">
          <BrandLogo size={38} glow />
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span className="sidebar-brand-title">PlumeDrive</span>
            <span className="version-pill">v0.1</span>
          </div>
          <div className="sidebar-brand-sub">云羽 · 多网盘工作台</div>
        </div>
      </div>

      {/* 导航 */}
      <nav className="nav-scroll">
        {groups.map((g) => (
          <div key={g.name}>
            <div className="nav-group-label">{g.name}</div>
            {g.items.map((item) => {
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={cn("nav-item", active && "active")}
                  onClick={() => navigate(item.id)}
                  aria-current={active ? "page" : undefined}
                  title={item.label}
                >
                  {active && (
                    <motion.span
                      layoutId="sidebar-active-pill"
                      className="nav-pill-bg"
                      transition={{ type: "spring", stiffness: 480, damping: 36, mass: 0.7 }}
                    />
                  )}
                  <span className="nav-icon">{item.icon}</span>
                  <span className="nav-item-label">{item.label}</span>

                  {item.id === "accounts" && (
                    <span className={cn("nav-badge", activeCount > 0 && "live")} title="已登录账号数">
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
                  {item.id === "mcp" && (
                    <span className="nav-badge ai" title="原生 AI MCP 接入">
                      AI
                    </span>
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
              默认下载位置
            </span>
            {!editingDir && (
              <button
                type="button"
                className="link-btn sidebar-dir-edit-btn"
                onClick={startEditDir}
                title="修改默认下载目录"
              >
                <Pencil size={11} />
                修改
              </button>
            )}
          </div>
          {!editingDir && (
            <div className="sidebar-foot-path" title={settings.downloadDir} style={{ marginTop: 4, display: "flex", alignItems: "center", gap: 4 }}>
              <span className="truncate" style={{ flex: 1, direction: "ltr" }}>
                {settings.downloadDir || "未设置"}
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
              placeholder="例如 D:\Downloads"
              spellCheck={false}
            />
            <div className="sidebar-dir-editor-btns">
              {getDesktop()?.pickDirectory && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void browseDir()} title="打开系统文件夹选择器">
                  <FolderSearch size={12} /> 浏览
                </button>
              )}
              <button type="button" className="btn btn-primary btn-sm" disabled={savingDir} onClick={() => void confirmEditDir()}>
                <Check size={12} /> {savingDir ? "保存中" : "保存"}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingDir(false)} title="取消">
                <X size={12} />
              </button>
            </div>
          </div>
        ) : (
          <div className="sidebar-foot-row">
            <button
              type="button"
              className="link-btn"
              style={{ fontSize: 11.5 }}
              onClick={() => void openDownloadDir()}
              title={getDesktop() ? "在资源管理器中打开下载目录" : "复制下载目录路径"}
            >
              <FolderOpen size={12} />
              {getDesktop() ? "打开文件夹" : "复制路径"}
            </button>
            <span
              className="pill sm"
              style={{ cursor: "pointer" }}
              onClick={() => navigate("mcp")}
              title={mcpStatus.enabled ? "MCP 服务运行中，点击查看" : "MCP 服务已关闭，点击配置"}
            >
              <span className={cn("dot", mcpStatus.enabled ? "green pulse" : "gray")} />
              MCP {mcpStatus.enabled ? `${settings.mcp.port}` : "关闭"}
            </span>
          </div>
        )}
        {!backendOnline && (
          <div style={{ fontSize: 10.5, color: "var(--text-3)", display: "flex", alignItems: "center", gap: 5 }}>
            <Cloud size={11} />
            后端未连接 · 本地预览
          </div>
        )}
      </div>
    </aside>
  );
}
