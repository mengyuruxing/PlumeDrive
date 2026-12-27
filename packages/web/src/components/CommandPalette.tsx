/**
 * ⌘K 全局命令面板：快速跳转页面、搜索网盘/账号、一键把剪贴板/输入文本送去极速解析
 * License: AGPL-3.0-or-later
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Bot,
  Download,
  FolderOpen,
  Home,
  Layers,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Users,
  Zap,
} from "lucide-react";
import { useApp, type PageId } from "../store";
import { cn } from "../utils";
import { useI18n } from "../i18n/context";
import type { MessageKey } from "../i18n/core";
import { localizeProviderMeta } from "../i18n/providerCopy";
import { ProviderIcon } from "./ProviderIcon";

interface CmdItem {
  id: string;
  group: string;
  label: string;
  sub?: string;
  icon: React.ReactNode;
  keywords: string;
  run: () => void;
}

const PAGE_ITEMS: Array<{ id: PageId; labelKey: MessageKey; icon: React.ReactNode; kw: string }> = [
  { id: "dashboard", labelKey: "nav.dashboard", icon: <Home size={16} />, kw: "dashboard home overview 首页 概览" },
  { id: "parse", labelKey: "nav.parse", icon: <Sparkles size={16} />, kw: "parse link share 解析 链接 分享" },
  { id: "files", labelKey: "nav.files", icon: <FolderOpen size={16} />, kw: "files folder browse 文件 目录" },
  { id: "accounts", labelKey: "nav.accounts", icon: <Users size={16} />, kw: "accounts login cookie 账号 登录" },
  { id: "transfers", labelKey: "nav.transfers", icon: <Layers size={16} />, kw: "transfers batch monitor 转存 批量" },
  { id: "downloads", labelKey: "nav.downloads", icon: <Download size={16} />, kw: "downloads speed progress 下载 进度" },
  { id: "mcp", labelKey: "nav.mcp", icon: <Bot size={16} />, kw: "mcp ai opencode claude cursor 工具" },
  { id: "tools", labelKey: "nav.tools", icon: <Settings2 size={16} />, kw: "settings tools webdav theme language 设置" },
];

export function CommandPalette() {
  const { commandOpen, setCommandOpen, navigate, openAccountModal, providers: rawProviders, accounts, parseText, toast } = useApp();
  const { t, locale } = useI18n();
  const providers = useMemo(() => rawProviders.map((p) => localizeProviderMeta(p, locale)), [rawProviders, locale]);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (commandOpen) {
      setQ("");
      setActive(0);
      const t = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(t);
    }
  }, [commandOpen]);

  const trimmed = q.trim();
  const looksLikeLink = /https?:\/\/|magnet:|ed2k:/i.test(trimmed);

  const items = useMemo<CmdItem[]>(() => {
    const out: CmdItem[] = [];
    const ql = trimmed.toLowerCase();

    if (trimmed) {
      out.push({
        id: "parse-text",
        group: t("cmd.groupActions"),
        label: looksLikeLink ? t("cmd.parseNow") : t("cmd.searchInParse", { text: trimmed }),
        sub: t("nav.parse"),
        icon: <Zap size={16} />,
        keywords: "",
        run: () => navigate("parse", { text: trimmed, autoParse: looksLikeLink }),
      });
    }

    out.push({
      id: "add-account",
      group: t("cmd.groupActions"),
      label: t("cmd.addAccountEllipsis"),
      sub: t("nav.accounts"),
      icon: <Plus size={16} />,
      keywords: "add account connect 添加 账号",
      run: () => openAccountModal(),
    });

    for (const p of PAGE_ITEMS) {
      const label = t(p.labelKey);
      if (!ql || label.toLowerCase().includes(ql) || p.kw.toLowerCase().includes(ql)) {
        out.push({
          id: `page-${p.id}`,
          group: t("cmd.groupPages"),
          label,
          icon: p.icon,
          keywords: p.kw,
          run: () => navigate(p.id),
        });
      }
    }

    for (const meta of providers) {
      if (ql && !`${meta.name} ${meta.shortName} ${meta.id} ${meta.domain}`.toLowerCase().includes(ql)) continue;
      const accs = accounts.filter((a) => a.provider === meta.id);
      out.push({
        id: `prov-${meta.id}`,
        group: t("cmd.groupProviders"),
        label: accs.length ? t("cmd.browseProvider", { name: meta.name, label: accs[0].label }) : t("cmd.loginProvider", { name: meta.name }),
        sub: accs.length ? t("nav.files") : t("common.addAccount"),
        icon: <ProviderIcon id={meta.id} size={19} />,
        keywords: "",
        run: () => {
          if (accs.length) navigate("files", { accountId: accs[0].id });
          else openAccountModal(meta.id);
        },
      });
    }

    if (ql) {
      for (const acc of accounts) {
        if (!`${acc.label} ${acc.nickname || ""}`.toLowerCase().includes(ql)) continue;
        out.push({
          id: `acc-${acc.id}`,
          group: t("cmd.groupAccounts"),
          label: acc.label,
          sub: acc.nickname || acc.maskedCredential,
          icon: <ProviderIcon id={acc.provider} size={19} />,
          keywords: "",
          run: () => navigate("files", { accountId: acc.id }),
        });
      }
    }
    return out.slice(0, 24);
  }, [trimmed, looksLikeLink, providers, accounts, navigate, openAccountModal, t]);

  useEffect(() => {
    setActive(0);
  }, [trimmed]);

  // 滚动到可见
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const close = () => setCommandOpen(false);

  const runItem = async (item: CmdItem) => {
    close();
    // 延迟让关闭动画先开始，避免页面切换卡顿
    window.setTimeout(() => item.run(), 10);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (items.length ? (a + 1) % items.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (items.length ? (a - 1 + items.length) % items.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const it = items[active];
      if (it) void runItem(it);
    } else if (e.key === "Escape") {
      close();
    }
  };

  // 分组渲染
  const grouped: Array<{ name: string; list: Array<{ item: CmdItem; idx: number }> }> = [];
  items.forEach((item, idx) => {
    let g = grouped.find((x) => x.name === item.group);
    if (!g) {
      g = { name: item.group, list: [] };
      grouped.push(g);
    }
    g.list.push({ item, idx });
  });

  return (
    <AnimatePresence>
      {commandOpen && (
        <motion.div
          className="cmd-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <motion.div
            className="cmd-panel"
            role="dialog"
            aria-modal="true"
            aria-label={t("cmd.ariaLabel")}
            initial={{ opacity: 0, y: -14, scale: 0.96, filter: "blur(8px)" }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -10, scale: 0.97, filter: "blur(6px)" }}
            transition={{ type: "spring", stiffness: 440, damping: 32 }}
          >
            <div className="cmd-input-row">
              <Search size={18} style={{ color: "var(--text-3)", flex: "none" }} />
              <input
                ref={inputRef}
                className="cmd-input"
                placeholder={t("cmd.placeholder")}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={onKeyDown}
                spellCheck={false}
              />
              <span className="kbd">ESC</span>
            </div>
            <div className="cmd-list" ref={listRef}>
              {items.length === 0 && (
                <div style={{ padding: "26px 12px", textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>
                  {t("cmd.empty")}
                </div>
              )}
              {grouped.map((g) => (
                <div key={g.name}>
                  <div className="cmd-group">{g.name}</div>
                  {g.list.map(({ item, idx }) => (
                    <button
                      key={item.id}
                      type="button"
                      data-idx={idx}
                      className={cn("cmd-item", idx === active && "active")}
                      onMouseEnter={() => setActive(idx)}
                      onClick={() => void runItem(item)}
                    >
                      <span style={{ display: "inline-flex", width: 20, justifyContent: "center", flex: "none", color: "var(--text-2)" }}>
                        {item.icon}
                      </span>
                      <span className="truncate" style={{ flex: 1 }}>
                        {item.label}
                      </span>
                      {item.sub && <span className="sub">{item.sub}</span>}
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <div
              style={{
                display: "flex",
                gap: 14,
                padding: "8px 16px 10px",
                borderTop: "1px solid var(--divider)",
                fontSize: 11,
                color: "var(--text-3)",
              }}
            >
              <span>{t("cmd.selectHint")}</span>
              <span>{t("cmd.runHint")}</span>
              <span>{t("cmd.closeHint")}</span>
              <span style={{ marginLeft: "auto" }}>{t("cmd.pasteHint")}</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
