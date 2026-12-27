/**
 * 添加网盘账号向导：左侧网盘选择 + 右侧品牌 Banner / 分步指引 / 网页登录·扫码·Cookie 三种登录方式
 * License: AGPL-3.0-or-later
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ClipboardPaste,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  LoaderCircle,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  XCircle,
} from "lucide-react";
import { api, errorMessage, resolveApiBase, type ApiError } from "../api";
import { useApp } from "../store";
import type { AccountInfo, AuthKind, ProviderId, ProviderMeta, QrPollResult, QrSession } from "../../../core/src/types";
import { cn, copyText, getDesktop } from "../utils";
import { ProviderIcon } from "./ProviderIcon";
import { ModalCloseButton, ModalShell, Segmented, SPRING_SOFT } from "./ui";

type MethodTab = "web" | "qr" | "cookie";

const COOKIE_PLACEHOLDER: Partial<Record<ProviderId, string>> = {
  quark: "kps=...; __pus=...; __puus=...",
  uc: "__puus=...; __pus=...; kps=...",
  baidu: "BDUSS=...; STOKEN=...; BDUSS_BFESS=...",
  pan123: "authorToken=...; passport=...",
  pan115: "UID=...; CID=...; SEID=...; KID=...",
  xunlei: "sub=...; sessionid=...; uid=...",
  c139: "MMCASESSID=...; Osessionid=...; RMKEY=...",
  lanzou: "phpdisk_info=...; yhAPPSESSID=...",
  ilanzou: "sso_token=...; PHPSESSID=...",
  guangya: "token=...; session=...; uid=...",
  aliyun: "refresh_token=...（也可直接粘贴裸 refresh_token 或整段 token JSON）",
  aligo: "COOKIE_LOGIN_USER=...; JSESSIONID=...",
};

const COOKIE_KEYS: Partial<Record<ProviderId, string>> = {
  quark: "__puus / __pus / kps",
  uc: "__puus / __pus / kps",
  baidu: "BDUSS / STOKEN",
  pan123: "authorToken",
  pan115: "UID / CID / SEID / KID",
  xunlei: "sub / sessionid / uid",
  c139: "MMCASESSID / Osessionid",
  lanzou: "phpdisk_info",
  ilanzou: "sso_token",
  guangya: "token / session",
  aliyun: "refresh_token / access_token",
  aligo: "COOKIE_LOGIN_USER / JSESSIONID",
};

function methodLabel(m: AuthKind): string {
  switch (m) {
    case "cookie": return "Cookie";
    case "qr": return "扫码";
    case "oauth": return "网页登录";
    case "password": return "账号密码";
    case "token": return "Token";
    case "none": return "免登录";
    default: return m;
  }
}

interface Props {
  onConnected?: (account: AccountInfo) => void;
}

export function AddAccountModal({ onConnected }: Props) {
  const {
    accountModal,
    closeAccountModal,
    providers,
    accounts,
    refreshAccounts,
    refreshProviders,
    toast,
    navigate,
    backendOnline,
    openAccountModal,
  } = useApp();

  const open = accountModal.open;
  const isDesktop = Boolean(getDesktop());
  const [search, setSearch] = useState("");
  const [providerId, setProviderId] = useState<ProviderId>("quark");
  const [tab, setTab] = useState<MethodTab>("web");
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<AccountInfo | null>(null);

  // 网页登录
  const [webWaiting, setWebWaiting] = useState(false);
  const [webHint, setWebHint] = useState("");

  // 扫码
  const [qr, setQr] = useState<QrSession | null>(null);
  const [qrStatus, setQrStatus] = useState<QrPollResult["status"] | "idle" | "starting">("idle");
  const [qrMsg, setQrMsg] = useState("");
  const [qrErr, setQrErr] = useState("");
  const qrTimerRef = useRef<number | undefined>(undefined);
  const qrRunRef = useRef(0);

  // Cookie / 结构化表单
  const [cookie, setCookie] = useState("");
  const [showCookie, setShowCookie] = useState(false);
  const [olUrl, setOlUrl] = useState("http://127.0.0.1:5244");
  const [olToken, setOlToken] = useState("");
  const [davUrl, setDavUrl] = useState("http://192.168.1.10:5244/dav");
  const [davUser, setDavUser] = useState("");
  const [davPass, setDavPass] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const meta: ProviderMeta | undefined = useMemo(() => providers.find((p) => p.id === providerId), [providers, providerId]);
  const isStructured = providerId === "openlist" || providerId === "webdav";
  // 免登录网盘（Google Drive / OneDrive / 通用直链）：只解析公开分享，不需要也不应该让用户粘贴 Cookie
  const isNoAuth = Boolean(meta && meta.authMethods.length === 1 && meta.authMethods[0] === "none");

  const stopQr = useCallback(() => {
    qrRunRef.current += 1;
    if (qrTimerRef.current) {
      window.clearTimeout(qrTimerRef.current);
      qrTimerRef.current = undefined;
    }
  }, []);

  // 可用方式
  const availableTabs = useMemo<MethodTab[]>(() => {
    if (!meta) return ["cookie"];
    if (isNoAuth) return [];
    if (isStructured) return ["cookie"];
    const list: MethodTab[] = [];
    if (meta.loginUrl) list.push("web");
    if (meta.supportsQr || meta.authMethods.includes("qr")) list.push("qr");
    list.push("cookie");
    return list;
  }, [meta, isStructured, isNoAuth]);

  const resetAll = useCallback(() => {
    stopQr();
    setError("");
    setSuccess(null);
    setLabel("");
    setCookie("");
    setShowCookie(false);
    setOlToken("");
    setDavUser("");
    setDavPass("");
    setQr(null);
    setQrStatus("idle");
    setQrMsg("");
    setQrErr("");
    setWebWaiting(false);
    setWebHint("");
    setSubmitting(false);
  }, [stopQr]);

  // 打开弹窗时预选 provider
  useEffect(() => {
    if (!open) {
      stopQr();
      return;
    }
    resetAll();
    setSearch("");
    const wanted = accountModal.provider || providerId || "quark";
    setProviderId(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, accountModal.provider]);

  // 切 provider 时重置子状态
  useEffect(() => {
    if (!open || !meta) return;
    stopQr();
    setError("");
    setSuccess(null);
    setQr(null);
    setQrStatus("idle");
    setQrErr("");
    setQrMsg("");
    setCookie("");
    setWebWaiting(false);
    setWebHint("");
    // 默认选择最省事的方式
    const tabs: MethodTab[] = isStructured ? ["cookie"] : meta.loginUrl ? ["web"] : [];
    if (!isStructured && (meta.supportsQr || meta.authMethods.includes("qr"))) {
      // 默认仍首选网页登录；如果没有 loginUrl 则扫码
      setTab(meta.loginUrl ? "web" : "qr");
    } else if (tabs[0]) setTab(tabs[0]);
    else setTab("cookie");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId, open]);

  // 离开弹窗时清理
  useEffect(() => {
    if (open) return;
    stopQr();
    setWebWaiting(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => () => stopQr(), [stopQr]);

  const filteredProviders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return providers;
    return providers.filter((p) => `${p.name} ${p.shortName} ${p.id} ${p.description}`.toLowerCase().includes(q));
  }, [providers, search]);

  const onConnectedAccount = useCallback(
    async (acc: AccountInfo, extraMsg?: string) => {
      stopQr();
      setSuccess(acc);
      await refreshAccounts();
      const metaName = providers.find((p) => p.id === acc.provider)?.shortName || acc.provider;
      toast("success", extraMsg || `${metaName}「${acc.label}」已连接`, "账号已保存");
      onConnected?.(acc);
      // 若预览态 providers 为空，顺手刷新一次
      if (!providers.length) void refreshProviders();
    },
    [onConnected, providers, refreshAccounts, refreshProviders, stopQr, toast],
  );

  // ── 网页登录（Electron 内嵌窗口）────────────────────────────
  const startWebLogin = async () => {
    if (!meta) return;
    setError("");
    setWebHint("");
    const desk = getDesktop();
    if (!desk) {
      setError("当前在浏览器环境中运行，无法自动抓取 Cookie。请点击「在浏览器打开登录页」登录后，切换到「Cookie 填写」粘贴凭证；桌面版可一键自动完成。");
      return;
    }
    if (!backendOnline && !resolveApiBase()) {
      // 仍允许尝试：Electron 环境下 apiBase 一般由 plumeDesktopEnv 提供
    }
    setWebWaiting(true);
    try {
      const res = await desk.startBrowserLogin({
        provider: meta.id,
        loginUrl: meta.loginUrl,
        label: label.trim() || undefined,
        apiBase: resolveApiBase() || "http://127.0.0.1:8787",
        sessionToken: "",
      });
      if (res?.ok) {
        if (res.account) {
          await onConnectedAccount(res.account);
        } else if (res.cookiePreview) {
          // 兜底：桥接层只拿到 Cookie 时由前端调用 from-login-cookies 建账号
          try {
            const acc = await api.addAccountFromLoginCookies({
              provider: meta.id,
              label: label.trim() || undefined,
              cookies: res.cookiePreview,
            });
            await onConnectedAccount(acc);
          } catch (e) {
            setWebHint("已捕获登录 Cookie，但保存账号失败");
            setError(errorMessage(e, "保存账号失败"));
          }
        } else {
          await refreshAccounts();
          toast("success", res.message || `已完成 ${meta.shortName} 登录`);
          setSuccess({
            id: "pending",
            provider: meta.id,
            label: label.trim() || `${meta.shortName} 账号`,
            maskedCredential: "已加密保存",
            authMethod: "cookie",
            createdAt: Date.now(),
            updatedAt: Date.now(),
            status: "active",
          });
        }
      } else {
        setError(res?.message || "登录窗口已关闭，但未检测到登录态。请重试，或在登录完成后停留几秒等待凭证抓取。");
      }
    } catch (e) {
      setError(errorMessage(e, "无法启动内嵌登录窗口"));
    } finally {
      setWebWaiting(false);
    }
  };

  const openInBrowser = (url: string) => {
    const desk = getDesktop();
    if (desk) void desk.openExternal(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  };

  // ── 扫码登录 ────────────────────────────────────────────────
  const pollQr = useCallback(
    async (sessionId: string, runId: number) => {
      if (!meta || qrRunRef.current !== runId) return;
      try {
        const res = await api.qrPoll(meta.id, sessionId, label.trim() || undefined);
        if (qrRunRef.current !== runId) return;
        setQrStatus(res.status);
        setQrMsg(res.message || "");
        if (res.status === "confirmed") {
          stopQr();
          if (res.account) {
            await onConnectedAccount(res.account, res.message || "扫码登录成功");
          } else {
            await refreshAccounts();
            toast("success", "扫码登录成功");
            setSuccess({
              id: "pending",
              provider: meta.id,
              label: label.trim() || `${meta.shortName} 账号`,
              maskedCredential: "已加密保存",
              authMethod: "cookie",
              createdAt: Date.now(),
              updatedAt: Date.now(),
              status: "active",
            });
          }
          return;
        }
        if (res.status === "expired" || res.status === "error") {
          setQrErr(res.status === "error" ? res.message || "扫码登录失败" : "");
          stopQr();
          return;
        }
        qrTimerRef.current = window.setTimeout(() => void pollQr(sessionId, runId), 2000);
      } catch (e) {
        if (qrRunRef.current !== runId) return;
        // 网络抖动：继续重试；二维码会话过期则停止
        const err = e as ApiError;
        if (err?.code === "PARSE_NOT_FOUND" || err?.code === "NOT_FOUND") {
          setQrStatus("expired");
          setQrErr(errorMessage(e));
          stopQr();
          return;
        }
        setQrErr(errorMessage(e, "轮询扫码状态失败，正在重试…"));
        qrTimerRef.current = window.setTimeout(() => void pollQr(sessionId, runId), 2600);
      }
    },
    [label, meta, onConnectedAccount, refreshAccounts, stopQr, toast],
  );

  const startQr = useCallback(async () => {
    if (!meta) return;
    stopQr();
    const runId = qrRunRef.current;
    setQrErr("");
    setQrMsg("");
    setQr(null);
    setQrStatus("starting");
    try {
      const session = await api.qrStart(meta.id);
      if (qrRunRef.current !== runId) return;
      setQr(session);
      setQrStatus("waiting");
      qrTimerRef.current = window.setTimeout(() => void pollQr(session.sessionId, runId), 1600);
    } catch (e) {
      if (qrRunRef.current !== runId) return;
      setQrStatus("error");
      setQrErr(errorMessage(e, "获取二维码失败"));
    }
  }, [meta, pollQr, stopQr]);

  // 切到扫码 tab 自动启动一次
  useEffect(() => {
    if (!open || tab !== "qr" || !meta) return;
    if (qr || qrStatus === "starting" || qrStatus === "waiting" || qrStatus === "scanned") return;
    if (qrStatus === "error" && qrErr) return; // 等用户手动刷新
    void startQr();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, open, meta]);

  // 切走扫码 tab 时停止轮询
  useEffect(() => {
    if (tab !== "qr") stopQr();
  }, [tab, stopQr]);

  // ── Cookie / 结构化提交 ─────────────────────────────────────
  const submitCredential = async () => {
    if (!meta) return;
    setError("");
    const lbl = label.trim() || undefined;

    if (providerId === "openlist") {
      if (!olUrl.trim()) return setError("请填写 OpenList 服务地址，例如 http://127.0.0.1:5244");
      setSubmitting(true);
      try {
        const acc = await api.addSecretAccount({
          provider: "openlist",
          label: lbl,
          secret: { url: olUrl.trim(), token: olToken.trim() },
          authMethod: "token",
        });
        await onConnectedAccount(acc);
      } catch (e) {
        setError(errorMessage(e, "连接 OpenList 失败"));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (providerId === "webdav") {
      if (!davUrl.trim()) return setError("请填写 WebDAV 服务器地址，例如 http://192.168.1.10:5244/dav");
      setSubmitting(true);
      try {
        const acc = await api.addSecretAccount({
          provider: "webdav",
          label: lbl,
          secret: { url: davUrl.trim(), username: davUser.trim(), password: davPass },
          authMethod: "password",
        });
        await onConnectedAccount(acc);
      } catch (e) {
        setError(errorMessage(e, "连接 WebDAV 失败"));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!cookie.trim()) return setError("请粘贴 Cookie 后再连接");
    setSubmitting(true);
    try {
      const acc = await api.addCookieAccount({ provider: meta.id, label: lbl, cookie: cookie.trim() });
      await onConnectedAccount(acc);
    } catch (e) {
      setError(errorMessage(e, "Cookie 验证失败，请检查是否完整或已过期"));
    } finally {
      setSubmitting(false);
    }
  };

  const pasteCookie = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setCookie(text.trim());
      else setError("剪贴板为空");
    } catch {
      setError("浏览器未授权读取剪贴板，请使用 Ctrl+V 手动粘贴");
    }
  };

  const connectedCount = (pid: string) => accounts.filter((a) => a.provider === pid).length;

  const tabOptions = availableTabs.map((t) => ({
    value: t,
    label: t === "web" ? "网页登录" : t === "qr" ? "扫码登录" : isStructured ? "连接信息" : "Cookie 填写",
    icon: t === "web" ? <Globe size={14} /> : t === "qr" ? <QrCode size={14} /> : <KeyRound size={14} />,
  }));

  const bannerGrad = meta ? `linear-gradient(135deg, ${meta.gradient[0]}, ${meta.gradient[1]})` : undefined;

  return (
    <ModalShell open={open} onClose={closeAccountModal} className="wide" labelledBy="add-account-title">
      <div style={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1, overflow: "hidden" }}>
        {/* 头部 */}
        <div className="modal-head" style={{ paddingLeft: 22 }}>
          <div>
            <div id="add-account-title" style={{ fontSize: 16.5, fontWeight: 720, letterSpacing: "-0.02em", display: "flex", alignItems: "center", gap: 8 }}>
              <Sparkles size={16} style={{ color: "var(--accent-1)" }} />
              添加网盘账号
              {accountModal.relogin && <span className="pill amber sm">重新登录</span>}
            </div>
            <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 2 }}>
              按界面指引跳转登录，凭证仅在本机以 AES-256-GCM 加密保存，绝不上传
            </div>
          </div>
          <ModalCloseButton onClick={closeAccountModal} />
        </div>

        {/* 主体 */}
        <div className="acc-modal-body">
          {/* 左侧网盘列表 */}
          <div className="acc-modal-left">
            <div className="input-icon-wrap" style={{ marginBottom: 8 }}>
              <Search size={13} />
              <input
                className="input sm"
                placeholder="搜索网盘…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ paddingLeft: 30, height: 30 }}
              />
            </div>
            {filteredProviders.map((p) => {
              const count = connectedCount(p.id);
              const active = p.id === providerId;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={cn("acc-prov-item", active && "active")}
                  onClick={() => setProviderId(p.id)}
                >
                  <ProviderIcon id={p.id} size={24} />
                  <span className="truncate" style={{ flex: 1 }}>
                    {p.shortName}
                  </span>
                  {count > 0 && (
                    <span className="pill green xs" title={`已登录 ${count} 个账号`}>
                      <Check size={9} />
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
            {filteredProviders.length === 0 && (
              <div style={{ fontSize: 12, color: "var(--text-3)", padding: "14px 6px", textAlign: "center" }}>没有匹配的网盘</div>
            )}
          </div>

          {/* 右侧主区 */}
          <div className="acc-modal-right">
            <AnimatePresence mode="wait">
              {success ? (
                <motion.div
                  key="success"
                  initial={{ opacity: 0, scale: 0.94, y: 12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={SPRING_SOFT}
                  style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", padding: "34px 12px 20px", gap: 6 }}
                >
                  <div
                    style={{
                      width: 84,
                      height: 84,
                      borderRadius: 28,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "linear-gradient(145deg, rgba(52,211,153,0.28), rgba(16,185,129,0.12))",
                      border: "1px solid rgba(52,211,153,0.45)",
                      boxShadow: "0 22px 50px -16px rgba(16,185,129,0.6), inset 0 1px 0 rgba(255,255,255,0.3)",
                      marginBottom: 12,
                    }}
                  >
                    <svg width="46" height="46" viewBox="0 0 52 52" fill="none">
                      <motion.circle
                        cx="26" cy="26" r="22" stroke="#34d399" strokeWidth="3" strokeOpacity="0.3"
                        initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.5, ease: "easeOut" }}
                      />
                      <motion.path
                        d="M15.5 27.2 23 34.4l14-16.2" stroke="#34d399" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round"
                        initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.42, delay: 0.18, ease: "easeOut" }}
                      />
                    </svg>
                  </div>
                  {meta && <ProviderIcon id={meta.id} size={40} />}
                  <div style={{ fontSize: 20, fontWeight: 760, letterSpacing: "-0.025em", marginTop: 8 }}>
                    {meta?.shortName || ""} 连接成功
                  </div>
                  <div style={{ color: "var(--text-2)", fontSize: 13.5 }}>
                    {success.label}
                    {success.nickname ? ` · ${success.nickname}` : ""}
                  </div>
                  <div className="pill green sm" style={{ marginTop: 4 }}>
                    <ShieldCheck size={12} />
                    凭证已加密保存 · {success.maskedCredential || "••••"}
                  </div>
                  <div style={{ display: "flex", gap: 10, marginTop: 22, flexWrap: "wrap", justifyContent: "center" }}>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        resetAll();
                      }}
                    >
                      <Plus2Icon />
                      继续添加其他网盘
                    </button>
                    {success.id !== "pending" && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => {
                          closeAccountModal();
                          navigate("files", { accountId: success.id });
                        }}
                      >
                        打开网盘文件
                        <ArrowRight size={15} />
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost" onClick={closeAccountModal}>
                      完成
                    </button>
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key={providerId}
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -8 }}
                  transition={{ duration: 0.2 }}
                >
                  {meta && (
                    <>
                      {/* 品牌 Banner */}
                      <div className="brand-banner" style={{ background: bannerGrad }}>
                        <div
                          style={{
                            width: 58,
                            height: 58,
                            borderRadius: 18,
                            background: "rgba(255,255,255,0.18)",
                            border: "1px solid rgba(255,255,255,0.34)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flex: "none",
                            backdropFilter: "blur(10px)",
                            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.3)",
                          }}
                        >
                          <ProviderIcon id={meta.id} size={40} />
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="brand-banner-name">{meta.name}</div>
                          <div className="brand-banner-desc">{meta.description || meta.domain}</div>
                          <div style={{ display: "flex", gap: 5, marginTop: 7, flexWrap: "wrap" }}>
                            {meta.authMethods.map((m) => (
                              <span
                                key={m}
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: 600,
                                  padding: "2px 7px",
                                  borderRadius: 99,
                                  background: "rgba(255,255,255,0.2)",
                                  border: "1px solid rgba(255,255,255,0.3)",
                                }}
                              >
                                {methodLabel(m)}
                              </span>
                            ))}
                            {meta.domain && (
                              <span style={{ fontSize: 10.5, padding: "2px 7px", borderRadius: 99, background: "rgba(0,0,0,0.16)" }}>
                                {meta.domain}
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="pill sm" style={{ background: "rgba(255,255,255,0.2)", borderColor: "rgba(255,255,255,0.32)", color: "#fff" }}>
                          <ShieldCheck size={12} />
                          {isNoAuth ? "免登录解析" : "官方页面登录"}
                        </span>
                      </div>

                      {/* 风控提醒 */}
                      {meta.riskNote && (
                        <div className="risk-banner" style={{ marginTop: 12 }}>
                          <AlertTriangle size={15} style={{ flex: "none", marginTop: 2 }} />
                          <span>{meta.riskNote}</span>
                        </div>
                      )}

                      {/* 分步指引 */}
                      {meta.tips.length > 0 && (
                        <div style={{ marginTop: 16 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 680, color: "var(--text-2)", marginBottom: 9, display: "flex", alignItems: "center", gap: 6 }}>
                            <Sparkles size={13} style={{ color: "var(--accent-1)" }} />
                            按这几步操作，最省事
                          </div>
                          <div className="tip-list">
                            {meta.tips.map((t, i) => (
                              <div key={i} className="tip-item">
                                <span className="tip-num">{i + 1}</span>
                                <span>{t}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 备注名称 */}
                      <div style={{ marginTop: 16 }}>
                        <div className="field" style={{ width: "100%" }}>
                          <label className="field-label" htmlFor="acc-label">
                            备注名称 <span style={{ color: "var(--text-3)", fontWeight: 500 }}>（可选，方便区分多个账号）</span>
                          </label>
                          <input
                            id="acc-label"
                            className="input"
                            placeholder={`例如：我的 ${meta.shortName} 主号`}
                            value={label}
                            maxLength={40}
                            onChange={(e) => setLabel(e.target.value)}
                          />
                        </div>
                      </div>

                      {/* 登录方式 Tabs */}
                      <div style={{ marginTop: 16, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                        {tabOptions.length > 1 ? (
                          <Segmented value={tab} options={tabOptions} onChange={setTab} layoutId="acc-login-tab" />
                        ) : (
                          <div style={{ fontSize: 13.5, fontWeight: 680, display: "flex", alignItems: "center", gap: 7 }}>
                            <KeyRound size={15} style={{ color: "var(--accent-1)" }} />
                            {isNoAuth ? "无需登录，直接解析分享链接" : isStructured ? "填写连接信息" : "填写 Cookie / Token"}
                          </div>
                        )}
                        {tab === "web" && (
                          <span className="pill accent sm">
                            <Sparkles size={11} />
                            最省事 · 自动抓取 Cookie
                          </span>
                        )}
                        {tab === "qr" && (
                          <span className="pill accent sm">
                            <QrCode size={11} />
                            手机 App 扫一扫
                          </span>
                        )}
                      </div>

                      {/* 登录方式内容 */}
                      <div className="login-box" style={{ minHeight: 208 }}>
                        {isNoAuth ? (
                          <div style={{ display: "flex", alignItems: "flex-start", gap: 10, fontSize: 13, color: "var(--text-2)", lineHeight: 1.7 }}>
                            <Globe size={17} style={{ flex: "none", marginTop: 2, color: "var(--accent-1)" }} />
                            <span>
                              <b style={{ color: "var(--text-1)" }}>{meta.name}</b> 的公开分享解析不需要登录账号，也不会保存任何凭证。
                              <br />
                              关闭本窗口后，直接把分享链接粘贴到「极速解析」即可查看文件并下载。
                            </span>
                          </div>
                        ) : (
                        <AnimatePresence mode="wait">
                          {tab === "web" && (
                            <motion.div
                              key="web"
                              initial={{ opacity: 0, y: 8 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -6 }}
                              transition={{ duration: 0.2 }}
                            >
                              <div style={{ display: "flex", alignItems: "flex-start", gap: 10, fontSize: 12.5, color: "var(--text-2)", lineHeight: 1.6 }}>
                                <Globe size={16} style={{ flex: "none", marginTop: 2, color: "var(--accent-1)" }} />
                                <span>
                                  将在独立窗口打开 <b style={{ color: "var(--text-1)" }}>{meta.name}</b> 官方登录页，扫码或账号登录后自动识别并加密保存凭证，
                                  <b style={{ color: "var(--text-1)" }}>密码不经过 PlumeDrive</b>。
                                </span>
                              </div>

                              {isDesktop ? (
                                <div style={{ marginTop: 14 }}>
                                  <motion.button
                                    type="button"
                                    className="btn btn-primary btn-lg"
                                    style={{ width: "100%" }}
                                    disabled={webWaiting}
                                    onClick={() => void startWebLogin()}
                                    whileTap={{ scale: 0.98 }}
                                  >
                                    {webWaiting ? (
                                      <>
                                        <LoaderCircle size={17} className="spin" />
                                        等待在登录窗口中完成登录…
                                      </>
                                    ) : (
                                      <>
                                        <ExternalLink size={17} />
                                        打开 {meta.shortName} 登录窗口
                                      </>
                                    )}
                                  </motion.button>
                                  {webWaiting && (
                                    <div style={{ fontSize: 12, color: "var(--text-3)", textAlign: "center", marginTop: 9, lineHeight: 1.6 }}>
                                      请在登录窗口内完成扫码或账号登录；也可以点击登录窗口底部的「完成」按钮。
                                    </div>
                                  )}
                                  {!webWaiting && (
                                    <div style={{ fontSize: 12, color: "var(--text-3)", textAlign: "center", marginTop: 9 }}>
                                      登录窗口由桌面端内置浏览器打开，登录成功后会自动关闭并回到这里。
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <div style={{ marginTop: 14 }}>
                                  <div
                                    style={{
                                      padding: "9px 11px",
                                      borderRadius: 11,
                                      background: "rgba(56,189,248,0.1)",
                                      border: "1px solid rgba(56,189,248,0.26)",
                                      fontSize: 12,
                                      color: "var(--text-2)",
                                      lineHeight: 1.6,
                                    }}
                                  >
                                    内嵌浏览器自动抓取 Cookie 需在桌面版中使用。浏览器中您可以先登录官方页面，再切换到「Cookie 填写」粘贴凭证。
                                  </div>
                                  <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                                    <button
                                      type="button"
                                      className="btn btn-primary"
                                      style={{ flex: 1 }}
                                      disabled={!meta.loginUrl}
                                      onClick={() => openInBrowser(meta.loginUrl)}
                                    >
                                      <ExternalLink size={15} />
                                      在默认浏览器打开登录页
                                    </button>
                                    <button
                                      type="button"
                                      className="btn"
                                      disabled={!meta.loginUrl}
                                      onClick={async () => {
                                        const ok = await copyText(meta.loginUrl);
                                        toast(ok ? "success" : "warning", ok ? `已复制 ${meta.shortName} 登录链接` : "复制失败，请手动复制");
                                      }}
                                    >
                                      <Copy size={14} />
                                      复制登录链接
                                    </button>
                                    <button type="button" className="btn" onClick={() => setTab("cookie")}>
                                      <KeyRound size={14} />
                                      去填写 Cookie
                                      <ArrowRight size={14} />
                                    </button>
                                  </div>
                                </div>
                              )}
                            </motion.div>
                          )}

                          {tab === "qr" && (
                            <motion.div
                              key="qr"
                              initial={{ opacity: 0, y: 8 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -6 }}
                              transition={{ duration: 0.2 }}
                              className="qr-wrap"
                            >
                              {qrStatus === "starting" && (
                                <div style={{ height: 200, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10, color: "var(--text-2)", fontSize: 12.5 }}>
                                  <LoaderCircle size={26} className="spin" style={{ color: "var(--accent-1)" }} />
                                  正在向 {meta.shortName} 申请登录二维码…
                                </div>
                              )}

                              {qrStatus === "error" && (
                                <div style={{ width: "100%" }}>
                                  <div
                                    style={{
                                      display: "flex",
                                      gap: 10,
                                      alignItems: "flex-start",
                                      padding: "12px 14px",
                                      borderRadius: 14,
                                      background: "rgba(248,113,113,0.1)",
                                      border: "1px solid rgba(248,113,113,0.3)",
                                      color: "#fca5a5",
                                      fontSize: 12.5,
                                      lineHeight: 1.6,
                                    }}
                                  >
                                    <XCircle size={16} style={{ flex: "none", marginTop: 2 }} />
                                    <div style={{ flex: 1 }}>
                                      <div style={{ fontWeight: 650, marginBottom: 2 }}>扫码登录暂不可用</div>
                                      <div>{qrErr || "该网盘暂未开放二维码登录接口"}</div>
                                      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                                        <button type="button" className="btn btn-sm" onClick={() => void startQr()}>
                                          <RefreshCw size={13} />
                                          重试
                                        </button>
                                        <button type="button" className="btn btn-sm btn-primary" onClick={() => setTab("web")}>
                                          <Globe size={13} />
                                          改用网页登录
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              )}

                              {(qrStatus === "waiting" || qrStatus === "scanned" || qrStatus === "expired" || qrStatus === "confirmed") && qr && (
                                <>
                                  <div className="qr-frame">
                                    {qr.qrImageDataUrl ? (
                                      <img src={qr.qrImageDataUrl} alt={`${meta.name} 登录二维码`} />
                                    ) : (
                                      <div style={{ fontSize: 12, color: "#111827", wordBreak: "break-all", padding: 8, textAlign: "center" }}>
                                        二维码内容已生成，请点击下方「复制链接」在手机中打开。
                                      </div>
                                    )}
                                    {qrStatus === "waiting" && <span className="qr-scan-line" />}
                                    {qrStatus === "scanned" && (
                                      <div className="qr-mask" style={{ background: "rgba(8, 10, 18, 0.82)" }}>
                                        <Smartphone size={30} style={{ color: "#34d399" }} />
                                        <div>已扫码，请在手机上确认登录</div>
                                        <div style={{ fontSize: 11, opacity: 0.7, fontWeight: 500 }}>{meta.shortName} App 内点击「确认登录」</div>
                                      </div>
                                    )}
                                    {qrStatus === "expired" && (
                                      <div className="qr-mask">
                                        <RefreshCw size={26} style={{ color: "#fbbf24" }} />
                                        <div>二维码已过期</div>
                                        <button type="button" className="btn btn-sm btn-primary" onClick={() => void startQr()}>
                                          点击刷新二维码
                                        </button>
                                      </div>
                                    )}
                                    {qrStatus === "confirmed" && (
                                      <div className="qr-mask" style={{ background: "rgba(8, 10, 18, 0.86)" }}>
                                        <Check size={34} style={{ color: "#34d399" }} />
                                        <div>登录成功，正在保存账号…</div>
                                      </div>
                                    )}
                                  </div>

                                  {qrStatus === "waiting" && (
                                    <div style={{ textAlign: "center", fontSize: 12.5, color: "var(--text-2)" }}>
                                      请使用 <b style={{ color: "var(--text-1)" }}>{meta.shortName} App</b> 扫描二维码
                                      <div style={{ fontSize: 11.5, color: "var(--text-3)", marginTop: 3, display: "flex", alignItems: "center", gap: 5, justifyContent: "center" }}>
                                        <LoaderCircle size={11} className="spin" />
                                        等待扫码中… 每 2 秒自动检查状态
                                      </div>
                                    </div>
                                  )}

                                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                                    {qr.qrContent && (
                                      <button
                                        type="button"
                                        className="btn btn-sm"
                                        onClick={async () => {
                                          const ok = await copyText(qr.qrContent || "");
                                          toast(ok ? "success" : "warning", ok ? "已复制二维码链接" : "复制失败");
                                        }}
                                      >
                                        <Copy size={13} />
                                        复制链接
                                      </button>
                                    )}
                                    <button type="button" className="btn btn-sm" onClick={() => void startQr()} disabled={qrStatus === "confirmed"}>
                                      <RefreshCw size={13} />
                                      刷新二维码
                                    </button>
                                    {tabOptions.some((opt) => opt.value === "web") && (
                                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setTab("web")}>
                                        改用网页登录
                                      </button>
                                    )}
                                  </div>
                                  {qr.message && qrStatus === "waiting" && (
                                    <div style={{ fontSize: 11.5, color: "var(--text-3)", textAlign: "center" }}>{qr.message}</div>
                                  )}
                                </>
                              )}
                            </motion.div>
                          )}

                          {tab === "cookie" && (
                            <motion.div
                              key="cookie"
                              initial={{ opacity: 0, y: 8 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -6 }}
                              transition={{ duration: 0.2 }}
                            >
                              {providerId === "openlist" ? (
                                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                                  <div className="field">
                                    <label className="field-label" htmlFor="ol-url">
                                      服务地址 URL <span style={{ color: "var(--text-3)", fontWeight: 500 }}>（本机或 NAS 上的 OpenList）</span>
                                    </label>
                                    <input
                                      id="ol-url"
                                      className="input mono"
                                      placeholder="http://127.0.0.1:5244"
                                      value={olUrl}
                                      onChange={(e) => setOlUrl(e.target.value)}
                                      spellCheck={false}
                                    />
                                  </div>
                                  <div className="field">
                                    <label className="field-label" htmlFor="ol-token">
                                      Token <span style={{ color: "var(--text-3)", fontWeight: 500 }}>（OpenList 后台「个人资料 / 设置」中复制）</span>
                                    </label>
                                    <input
                                      id="ol-token"
                                      className="input mono"
                                      placeholder="openlist-xxxxxxxx 或留空（未开启令牌校验时）"
                                      value={olToken}
                                      onChange={(e) => setOlToken(e.target.value)}
                                      spellCheck={false}
                                      autoComplete="off"
                                    />
                                  </div>
                                  <div className="field-hint">
                                    OpenList 聚合桥会把你在 OpenList 中挂载的全部网盘（含分享挂载目录）直接变成 PlumeDrive 里可浏览与多线程下载的目录。
                                  </div>
                                </div>
                              ) : providerId === "webdav" ? (
                                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                                  <div className="field">
                                    <label className="field-label" htmlFor="dav-url">
                                      服务器地址
                                    </label>
                                    <input
                                      id="dav-url"
                                      className="input mono"
                                      placeholder="http://192.168.1.10:5244/dav"
                                      value={davUrl}
                                      onChange={(e) => setDavUrl(e.target.value)}
                                      spellCheck={false}
                                    />
                                  </div>
                                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                                    <div className="field">
                                      <label className="field-label" htmlFor="dav-user">
                                        用户名 <span style={{ color: "var(--text-3)", fontWeight: 500 }}>（可留空）</span>
                                      </label>
                                      <input
                                        id="dav-user"
                                        className="input"
                                        placeholder="username"
                                        value={davUser}
                                        onChange={(e) => setDavUser(e.target.value)}
                                        autoComplete="off"
                                      />
                                    </div>
                                    <div className="field">
                                      <label className="field-label" htmlFor="dav-pass">
                                        密码 <span style={{ color: "var(--text-3)", fontWeight: 500 }}>（可留空）</span>
                                      </label>
                                      <div style={{ position: "relative" }}>
                                        <input
                                          id="dav-pass"
                                          className="input"
                                          type={showPass ? "text" : "password"}
                                          placeholder="password"
                                          value={davPass}
                                          onChange={(e) => setDavPass(e.target.value)}
                                          autoComplete="off"
                                          style={{ paddingRight: 36 }}
                                        />
                                        <button
                                          type="button"
                                          className="icon-btn sm"
                                          style={{ position: "absolute", right: 4, top: 3 }}
                                          onClick={() => setShowPass((v) => !v)}
                                          aria-label={showPass ? "隐藏密码" : "显示密码"}
                                        >
                                          {showPass ? <EyeOff size={14} /> : <Eye size={14} />}
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                  <div className="field-hint">
                                    支持任意标准 WebDAV 服务：Nextcloud、Alist / OpenList 的 /dav、群晖、坚果云等。凭证同样会加密保存在本机。
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div className="field">
                                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                                      <label className="field-label" htmlFor="acc-cookie">
                                        Cookie 或 Token
                                      </label>
                                      <button type="button" className="btn btn-sm" onClick={() => void pasteCookie()}>
                                        <ClipboardPaste size={13} />
                                        从剪贴板粘贴
                                      </button>
                                    </div>
                                    <div style={{ position: "relative" }}>
                                      <textarea
                                        id="acc-cookie"
                                        className="textarea mono"
                                        style={{ minHeight: 92, paddingRight: 38, filter: showCookie ? "none" : "blur(3.2px)" }}
                                        placeholder={COOKIE_PLACEHOLDER[providerId] || "粘贴浏览器请求头中的整段 Cookie…"}
                                        value={cookie}
                                        onChange={(e) => setCookie(e.target.value)}
                                        spellCheck={false}
                                        autoComplete="off"
                                        onFocus={() => setShowCookie(true)}
                                      />
                                      <button
                                        type="button"
                                        className="icon-btn sm"
                                        style={{ position: "absolute", right: 6, top: 7 }}
                                        onClick={() => setShowCookie((v) => !v)}
                                        title={showCookie ? "隐藏凭证" : "显示凭证"}
                                        aria-label={showCookie ? "隐藏凭证" : "显示凭证"}
                                      >
                                        {showCookie ? <EyeOff size={14} /> : <Eye size={14} />}
                                      </button>
                                    </div>
                                  </div>

                                  <details className="cookie-help">
                                    <summary>
                                      <KeyRound size={13} />
                                      如何获取 Cookie？
                                      <ChevronDown size={13} style={{ marginLeft: "auto" }} />
                                    </summary>
                                    <div className="cookie-help-body">
                                      <div style={{ marginBottom: 6 }}>
                                        1. 在浏览器中打开并登录 <b style={{ color: "var(--text-1)" }}>{meta.name}</b>（{meta.loginUrl || meta.domain}）。
                                      </div>
                                      <div style={{ marginBottom: 6 }}>2. 按 <span className="kbd">F12</span> 打开开发者工具，切换到 <b style={{ color: "var(--text-1)" }}>Network（网络）</b> 面板并刷新页面。</div>
                                      <div style={{ marginBottom: 6 }}>3. 点击任意一条发往 {meta.domain || "该网盘"} 的请求，在 Request Headers 中找到 <b style={{ color: "var(--text-1)" }}>Cookie</b>，复制完整内容粘贴到上方。</div>
                                      <div>
                                        4. 关键字段：<span className="mono" style={{ color: "var(--text-1)" }}>{COOKIE_KEYS[providerId] || meta.cookieSuccessKeys.join(" / ")}</span>。嫌麻烦？直接使用
                                        <b style={{ color: "var(--text-1)" }}>「网页登录」</b>按钮，由桌面端自动抓取。
                                      </div>
                                    </div>
                                  </details>
                                </>
                              )}
                            </motion.div>
                          )}
                        </AnimatePresence>
                        )}
                      </div>

                      {/* 错误提示 */}
                      <AnimatePresence>
                        {error && (
                          <motion.div
                            initial={{ opacity: 0, height: 0, marginTop: 0 }}
                            animate={{ opacity: 1, height: "auto", marginTop: 12 }}
                            exit={{ opacity: 0, height: 0, marginTop: 0 }}
                            style={{ overflow: "hidden" }}
                          >
                            <div
                              style={{
                                display: "flex",
                                gap: 9,
                                alignItems: "flex-start",
                                padding: "10px 12px",
                                borderRadius: 12,
                                background: "rgba(248,113,113,0.12)",
                                border: "1px solid rgba(248,113,113,0.32)",
                                color: "#fca5a5",
                                fontSize: 12.5,
                                lineHeight: 1.55,
                              }}
                            >
                              <AlertTriangle size={15} style={{ flex: "none", marginTop: 2 }} />
                              <span style={{ flex: 1, wordBreak: "break-word" }}>{error}</span>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      {/* 底部提交（Cookie 方式；网页登录与扫码在各自面板内触发） */}
                      {tab === "cookie" && !isNoAuth && (
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 16, flexWrap: "wrap" }}>
                          <div style={{ fontSize: 11.5, color: "var(--text-3)", display: "flex", alignItems: "center", gap: 5 }}>
                            <ShieldCheck size={13} />
                            凭证仅保存在本机，使用系统级加密，不会上传到任何服务器
                          </div>
                          <motion.button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => void submitCredential()}
                            disabled={submitting}
                            whileTap={{ scale: 0.97 }}
                          >
                            {submitting ? (
                              <>
                                <LoaderCircle size={15} className="spin" />
                                正在验证并保存…
                              </>
                            ) : (
                              <>
                                <ShieldCheck size={15} />
                                {isStructured ? "测试连接并保存" : `验证 Cookie 并连接`}
                              </>
                            )}
                          </motion.button>
                        </div>
                      )}

                      {accountModal.reason && (
                        <div style={{ marginTop: 12, fontSize: 12, color: "var(--text-3)", display: "flex", alignItems: "center", gap: 6 }}>
                          <ShieldCheck size={12} />
                          {accountModal.reason}
                        </div>
                      )}
                    </>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}

function Plus2Icon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** 供其他页面复用的快捷入口：以某个 provider 打开弹窗 */
export function useOpenAccountFor() {
  const { openAccountModal } = useApp();
  return useCallback((provider?: ProviderId, reason?: string) => openAccountModal(provider, { reason }), [openAccountModal]);
}
