/**
 * 顶部窗口栏：面向 Windows 原生窗口体验（右上角由 Windows 原生 titleBarOverlay 绘制窗口按钮）
 * 左侧保留应用自身的品牌与当前页名称，学习苹果的系统质感与顺滑动效，不模仿苹果窗口按钮。
 * License: AGPL-3.0-or-later
 */
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Download, Moon, Search, Settings2, Sun } from "lucide-react";
import type { PageId } from "../store";
import { useApp } from "../store";
import { formatSpeed, getDesktop } from "../utils";
import { BrandLogo } from "./BrandLogo";

const PAGE_TITLES: Record<PageId, string> = {
  dashboard: "概览",
  parse: "极速解析",
  files: "网盘文件",
  accounts: "账号中心",
  transfers: "批量转存与任务",
  downloads: "下载管理",
  mcp: "AI · MCP 接入",
  tools: "扩展与设置",
};

export function Titlebar() {
  const { tasks, settings, quickToggleTheme, navigate, setCommandOpen, page, isElectron } = useApp();
  const desktop = getDesktop();
  const isWinNativeCaptions = Boolean(isElectron && desktop && desktop.platform === "win32");

  const totalSpeed = tasks.reduce((s, t) => s + (t.status === "downloading" ? t.speedBps || 0 : 0), 0);
  const activeCount = tasks.filter((t) => t.status === "downloading" || t.status === "queued").length;

  const [resolvedTheme, setResolvedTheme] = useState<"dark" | "light">("dark");
  useEffect(() => {
    const read = () => setResolvedTheme((document.documentElement.dataset.theme as "dark" | "light") || "dark");
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, [settings.theme]);

  // 告知 CSS 给 Windows 原生窗口按钮（右上约 138px 宽）预留位置，并同步原生按钮栏颜色
  useEffect(() => {
    const root = document.documentElement;
    if (isWinNativeCaptions) root.dataset.nativeCaptions = "win";
    else delete root.dataset.nativeCaptions;
    return () => { delete root.dataset.nativeCaptions; };
  }, [isWinNativeCaptions]);

  useEffect(() => {
    if (!isWinNativeCaptions || !desktop?.setTitleBarOverlay) return;
    void desktop.setTitleBarOverlay(
      resolvedTheme === "dark"
        ? { color: "rgba(0, 0, 0, 0)", symbolColor: "#d7dae6" }
        : { color: "rgba(0, 0, 0, 0)", symbolColor: "#2c3040" },
    ).catch(() => undefined);
  }, [isWinNativeCaptions, desktop, resolvedTheme]);

  return (
    <header className="titlebar">
      {/* 左：应用自身品牌标识与当前位置（不再是红黄绿窗口灯） */}
      <div className="titlebar-app no-drag" title={`PlumeDrive 云羽 · ${PAGE_TITLES[page] || ""}`}>
        <BrandLogo size={20} />
        <span className="titlebar-app-name">PlumeDrive 云羽</span>
        <span className="titlebar-sep" />
        <span className="titlebar-crumb">{PAGE_TITLES[page] || "概览"}</span>
      </div>

      {/* 全局搜索 / 命令面板 */}
      <button type="button" className="titlebar-search no-drag" onClick={() => setCommandOpen(true)} aria-label="打开命令面板">
        <Search size={14} style={{ flex: "none", opacity: 0.75 }} />
        <span style={{ flex: 1, textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          快速解析、跳转或搜索网盘…
        </span>
        <span className="kbd">Ctrl K</span>
      </button>

      <div style={{ flex: 1 }} />

      <AnimatePresence mode="popLayout">
        {(totalSpeed > 0 || activeCount > 0) && (
          <motion.button
            key="speed"
            type="button"
            className="speed-badge no-drag"
            title="点击前往下载管理"
            onClick={() => navigate("downloads")}
            initial={{ opacity: 0, scale: 0.9, x: 12 }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={{ opacity: 0, scale: 0.9, x: 12 }}
            transition={{ type: "spring", stiffness: 480, damping: 32 }}
            style={{ cursor: "pointer" }}
          >
            <span className="pulse-dot" style={{ color: "#34d399" }} />
            <Download size={12} />
            <span className="num">{totalSpeed > 0 ? formatSpeed(totalSpeed) : `${activeCount} 个任务`}</span>
          </motion.button>
        )}
      </AnimatePresence>

      <div className="no-drag" style={{ display: "flex", alignItems: "center", gap: 4 }}>
        <motion.button
          type="button"
          className="icon-btn"
          onClick={() => void quickToggleTheme()}
          aria-label="切换浅色 / 深色主题"
          title={resolvedTheme === "dark" ? "切换到浅色毛玻璃" : "切换到深色毛玻璃"}
          whileTap={{ scale: 0.9 }}
          transition={{ type: "spring", stiffness: 500, damping: 26 }}
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={resolvedTheme}
              style={{ display: "inline-flex" }}
              initial={{ opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.7 }}
              transition={{ duration: 0.16 }}
            >
              {resolvedTheme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </motion.span>
          </AnimatePresence>
        </motion.button>
        <motion.button
          type="button"
          className="icon-btn"
          onClick={() => navigate("tools")}
          aria-label="扩展与设置"
          title="扩展与设置"
          whileTap={{ scale: 0.9 }}
        >
          <Settings2 size={16} />
        </motion.button>
      </div>
    </header>
  );
}
