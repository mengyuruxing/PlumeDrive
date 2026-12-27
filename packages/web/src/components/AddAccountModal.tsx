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
import { useI18n } from "../i18n/context";
import { tGlobal } from "../i18n/core";
import { localizeProviderMeta, localizedProviderDescription, localizedProviderRisk, localizedProviderTips } from "../i18n/providerCopy";
import { localizedBackendText } from "../i18n/backendText";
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
    case "qr": return tGlobal("auth.qr");
    case "oauth": return tGlobal("auth.webLogin");
    case "password": return tGlobal("auth.accountPassword");
    case "token": return "Token";
    case "none": return tGlobal("auth.noLogin");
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
    providers: rawProviders,
    accounts,
    refreshAccounts,
    refreshProviders,
    toast,
    navigate,
    backendOnline,
    openAccountModal,
  } = useApp();
  const { t, locale } = useI18n();
  const providers = useMemo(() => rawProviders.map((p) => localizeProviderMeta(p, locale)), [rawProviders, locale]);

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
  const metaDescription = meta ? localizedProviderDescription(meta.id, meta.description, locale) : "";
  const metaRiskNote = meta ? localizedProviderRisk(meta.id, meta.riskNote, locale) : "";
  const metaTips = useMemo(() => (meta ? localizedProviderTips(meta, locale) : []), [meta, locale]);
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
      toast("success", (extraMsg ? localizedBackendText(extraMsg) : "") || t("login.connectedToast", { provider: metaName, label: acc.label }), t("login.accountSavedTitle"));
      onConnected?.(acc);
      // 若预览态 providers 为空，顺手刷新一次
      if (!providers.length) void refreshProviders();
    },
    [onConnected, providers, refreshAccounts, refreshProviders, stopQr, toast, t],
  );

  // ── 网页登录（Electron 内嵌窗口）────────────────────────────
  const startWebLogin = async () => {
    if (!meta) return;
    setError("");
    setWebHint("");
    const desk = getDesktop();
    if (!desk) {
      setError(t("login.browserCookieError"));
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
        locale,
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
            setWebHint(t("login.cookieCapturedSaveFailed"));
            setError(errorMessage(e, t("login.saveAccountFailed")));
          }
        } else {
          await refreshAccounts();
          toast("success", res.message || t("login.completedProviderLogin", { name: meta.shortName }));
          setSuccess({
            id: "pending",
            provider: meta.id,
            label: label.trim() || t("login.accountSuffix", { name: meta.shortName }),
            maskedCredential: t("login.encryptedSaved"),
            authMethod: "cookie",
            createdAt: Date.now(),
            updatedAt: Date.now(),
            status: "active",
          });
        }
      } else {
        setError(res?.message || t("login.windowClosedNoState"));
      }
    } catch (e) {
      setError(errorMessage(e, t("login.startWindowFailed")));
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
            await onConnectedAccount(res.account, localizedBackendText(res.message) || t("login.qrSuccess"));
          } else {
            await refreshAccounts();
            toast("success", t("login.qrSuccess"));
            setSuccess({
              id: "pending",
              provider: meta.id,
              label: label.trim() || t("login.accountSuffix", { name: meta.shortName }),
              maskedCredential: t("login.encryptedSaved"),
              authMethod: "cookie",
              createdAt: Date.now(),
              updatedAt: Date.now(),
              status: "active",
            });
          }
          return;
        }
        if (res.status === "expired" || res.status === "error") {
          setQrErr(res.status === "error" ? (res.message ? localizedBackendText(res.message) : t("login.qrFailed")) : "");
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
        setQrErr(errorMessage(e, t("login.qrPollRetry")));
        qrTimerRef.current = window.setTimeout(() => void pollQr(sessionId, runId), 2600);
      }
    },
    [label, meta, onConnectedAccount, refreshAccounts, stopQr, toast, t],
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
      setQrErr(errorMessage(e, t("login.qrFetchFailed")));
    }
  }, [meta, pollQr, stopQr, t]);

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
      if (!olUrl.trim()) return setError(t("login.openlistUrlRequired"));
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
        setError(errorMessage(e, t("login.openlistConnectFailed")));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (providerId === "webdav") {
      if (!davUrl.trim()) return setError(t("login.davUrlRequired"));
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
        setError(errorMessage(e, t("login.davConnectFailed")));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!cookie.trim()) return setError(t("login.cookieRequired"));
    setSubmitting(true);
    try {
      const acc = await api.addCookieAccount({ provider: meta.id, label: lbl, cookie: cookie.trim() });
      await onConnectedAccount(acc);
    } catch (e) {
      setError(errorMessage(e, t("login.cookieVerifyFailed")));
    } finally {
      setSubmitting(false);
    }
  };

  const pasteCookie = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setCookie(text.trim());
      else setError(t("login.clipboardEmpty"));
    } catch {
      setError(t("login.clipboardDenied"));
    }
  };

  const connectedCount = (pid: string) => accounts.filter((a) => a.provider === pid).length;

  const tabOptions = availableTabs.map((m) => ({
    value: m,
    label: m === "web" ? t("auth.webLogin") : m === "qr" ? t("auth.qrLogin") : isStructured ? t("auth.connectionInfo") : t("auth.cookieTab"),
    icon: m === "web" ? <Globe size={14} /> : m === "qr" ? <QrCode size={14} /> : <KeyRound size={14} />,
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
              {t("common.addNetdiskAccount")}
              {accountModal.relogin && <span className="pill amber sm">{t("common.reloginFull")}</span>}
            </div>
            <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 2 }}>
              {t("login.modalSub")}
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
                placeholder={t("login.searchProviderPh")}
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
                    <span className="pill green xs" title={t("accounts.loggedInCountTitle", { count })}>
                      <Check size={9} />
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
            {filteredProviders.length === 0 && (
              <div style={{ fontSize: 12, color: "var(--text-3)", padding: "14px 6px", textAlign: "center" }}>{t("login.noProviderMatch")}</div>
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
                    {t("login.connectSuccess", { name: meta?.shortName || "" })}
                  </div>
                  <div style={{ color: "var(--text-2)", fontSize: 13.5 }}>
                    {success.label}
                    {success.nickname ? ` · ${success.nickname}` : ""}
                  </div>
                  <div className="pill green sm" style={{ marginTop: 4 }}>
                    <ShieldCheck size={12} />
                    {t("login.credentialEncrypted", { masked: success.maskedCredential || "••••" })}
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
                      {t("login.continueAddOthers")}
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
                        {t("login.openDriveFiles")}
                        <ArrowRight size={15} />
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost" onClick={closeAccountModal}>
                      {t("common.done")}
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
                          <div className="brand-banner-desc">{metaDescription || meta.domain}</div>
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
                          {isNoAuth ? t("login.noLoginParse") : t("login.officialPageLogin")}
                        </span>
                      </div>

                      {/* 风控提醒 */}
                      {metaRiskNote && (
                        <div className="risk-banner" style={{ marginTop: 12 }}>
                          <AlertTriangle size={15} style={{ flex: "none", marginTop: 2 }} />
                          <span>{metaRiskNote}</span>
                        </div>
                      )}

                      {/* 分步指引 */}
                      {metaTips.length > 0 && (
                        <div style={{ marginTop: 16 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 680, color: "var(--text-2)", marginBottom: 9, display: "flex", alignItems: "center", gap: 6 }}>
                            <Sparkles size={13} style={{ color: "var(--accent-1)" }} />
                            {t("login.guideTitle")}
                          </div>
                          <div className="tip-list">
                            {metaTips.map((tip, i) => (
                              <div key={i} className="tip-item">
                                <span className="tip-num">{i + 1}</span>
                                <span>{tip}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 备注名称 */}
                      <div style={{ marginTop: 16 }}>
                        <div className="field" style={{ width: "100%" }}>
                          <label className="field-label" htmlFor="acc-label">
                            {t("accounts.labelField")} <span style={{ color: "var(--text-3)", fontWeight: 500 }}>{t("login.labelOptionalNote")}</span>
                          </label>
                          <input
                            id="acc-label"
                            className="input"
                            placeholder={t("login.labelExample", { name: meta.shortName })}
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
                            {isNoAuth ? t("login.noLoginDirectParse") : isStructured ? t("login.fillConnectionInfo") : t("login.fillCookieToken")}
                          </div>
                        )}
                        {tab === "web" && (
                          <span className="pill accent sm">
                            <Sparkles size={11} />
                            {t("login.easiestAutoCookie")}
                          </span>
                        )}
                        {tab === "qr" && (
                          <span className="pill accent sm">
                            <QrCode size={11} />
                            {t("login.scanWithApp")}
                          </span>
                        )}
                      </div>

                      {/* 登录方式内容 */}
                      <div className="login-box" style={{ minHeight: 208 }}>
                        {isNoAuth ? (
                          <div style={{ display: "flex", alignItems: "flex-start", gap: 10, fontSize: 13, color: "var(--text-2)", lineHeight: 1.7 }}>
                            <Globe size={17} style={{ flex: "none", marginTop: 2, color: "var(--accent-1)" }} />
                            <span>
                              {t("login.noAuthLine1", { name: meta.name })}
                              <br />
                              {t("login.noAuthLine2")}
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
                                  {t("login.webLoginIntro", { name: meta.name })}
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
                                        {t("login.waitingInWindow")}
                                      </>
                                    ) : (
                                      <>
                                        <ExternalLink size={17} />
                                        {t("login.openProviderWindow", { name: meta.shortName })}
                                      </>
                                    )}
                                  </motion.button>
                                  {webWaiting && (
                                    <div style={{ fontSize: 12, color: "var(--text-3)", textAlign: "center", marginTop: 9, lineHeight: 1.6 }}>
                                      {t("login.webWaitingTip")}
                                    </div>
                                  )}
                                  {!webWaiting && (
                                    <div style={{ fontSize: 12, color: "var(--text-3)", textAlign: "center", marginTop: 9 }}>
                                      {t("login.webIdleTip")}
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
                                    {t("login.browserWebNotice")}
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
                                      {t("login.openInDefaultBrowser")}
                                    </button>
                                    <button
                                      type="button"
                                      className="btn"
                                      disabled={!meta.loginUrl}
                                      onClick={async () => {
                                        const ok = await copyText(meta.loginUrl);
                                        toast(ok ? "success" : "warning", ok ? t("login.copiedLoginUrl", { name: meta.shortName }) : t("common.copyFailedManual"));
                                      }}
                                    >
                                      <Copy size={14} />
                                      {t("login.copyLoginUrl")}
                                    </button>
                                    <button type="button" className="btn" onClick={() => setTab("cookie")}>
                                      <KeyRound size={14} />
                                      {t("login.goFillCookie")}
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
                                  {t("login.requestingQr", { name: meta.shortName })}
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
                                      <div style={{ fontWeight: 650, marginBottom: 2 }}>{t("login.qrUnavailable")}</div>
                                      <div>{qrErr || t("login.qrUnavailableFallback")}</div>
                                      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                                        <button type="button" className="btn btn-sm" onClick={() => void startQr()}>
                                          <RefreshCw size={13} />
                                          {t("common.retry")}
                                        </button>
                                        <button type="button" className="btn btn-sm btn-primary" onClick={() => setTab("web")}>
                                          <Globe size={13} />
                                          {t("login.useWebLogin")}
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
                                      <img src={qr.qrImageDataUrl} alt={t("login.qrAlt", { name: meta.name })} />
                                    ) : (
                                      <div style={{ fontSize: 12, color: "#111827", wordBreak: "break-all", padding: 8, textAlign: "center" }}>
                                        {t("login.qrNoImage")}
                                      </div>
                                    )}
                                    {qrStatus === "waiting" && <span className="qr-scan-line" />}
                                    {qrStatus === "scanned" && (
                                      <div className="qr-mask" style={{ background: "rgba(8, 10, 18, 0.82)" }}>
                                        <Smartphone size={30} style={{ color: "#34d399" }} />
                                        <div>{t("login.qrScanned")}</div>
                                        <div style={{ fontSize: 11, opacity: 0.7, fontWeight: 500 }}>{t("login.qrConfirmInApp", { name: meta.shortName })}</div>
                                      </div>
                                    )}
                                    {qrStatus === "expired" && (
                                      <div className="qr-mask">
                                        <RefreshCw size={26} style={{ color: "#fbbf24" }} />
                                        <div>{t("login.qrExpired")}</div>
                                        <button type="button" className="btn btn-sm btn-primary" onClick={() => void startQr()}>
                                          {t("login.clickRefreshQr")}
                                        </button>
                                      </div>
                                    )}
                                    {qrStatus === "confirmed" && (
                                      <div className="qr-mask" style={{ background: "rgba(8, 10, 18, 0.86)" }}>
                                        <Check size={34} style={{ color: "#34d399" }} />
                                        <div>{t("login.loginSuccessSaving")}</div>
                                      </div>
                                    )}
                                  </div>

                                  {qrStatus === "waiting" && (
                                    <div style={{ textAlign: "center", fontSize: 12.5, color: "var(--text-2)" }}>
                                      {t("login.scanQrWith", { name: meta.shortName })}
                                      <div style={{ fontSize: 11.5, color: "var(--text-3)", marginTop: 3, display: "flex", alignItems: "center", gap: 5, justifyContent: "center" }}>
                                        <LoaderCircle size={11} className="spin" />
                                        {t("login.waitingScanPoll")}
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
                                            toast(ok ? "success" : "warning", ok ? t("login.qrLinkCopied") : t("common.copyFailed"));
                                          }}
                                        >
                                          <Copy size={13} />
                                          {t("login.copyLink")}
                                        </button>
                                      )}
                                      <button type="button" className="btn btn-sm" onClick={() => void startQr()} disabled={qrStatus === "confirmed"}>
                                        <RefreshCw size={13} />
                                        {t("login.refreshQr")}
                                      </button>
                                      {tabOptions.some((opt) => opt.value === "web") && (
                                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setTab("web")}>
                                          {t("login.useWebLogin")}
                                      </button>
                                    )}
                                  </div>
                                  {qr.message && qrStatus === "waiting" && (
                                    <div style={{ fontSize: 11.5, color: "var(--text-3)", textAlign: "center" }}>{localizedBackendText(qr.message)}</div>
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
                                      {t("login.serviceUrlLabel")} <span style={{ color: "var(--text-3)", fontWeight: 500 }}>({t("login.openlistAddrNote")})</span>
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
                                      Token <span style={{ color: "var(--text-3)", fontWeight: 500 }}>({t("login.openlistTokenNote")})</span>
                                    </label>
                                    <input
                                      id="ol-token"
                                      className="input mono"
                                      placeholder={t("login.openlistTokenPh")}
                                      value={olToken}
                                      onChange={(e) => setOlToken(e.target.value)}
                                      spellCheck={false}
                                      autoComplete="off"
                                    />
                                  </div>
                                  <div className="field-hint">
                                    {t("login.openlistBridgeHint")}
                                  </div>
                                </div>
                              ) : providerId === "webdav" ? (
                                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                                  <div className="field">
                                    <label className="field-label" htmlFor="dav-url">{t("login.serverAddress")}</label>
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
                                        {t("settings.username")} <span style={{ color: "var(--text-3)", fontWeight: 500 }}>({t("login.optionalKeepEmpty")})</span>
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
                                        {t("settings.password")} <span style={{ color: "var(--text-3)", fontWeight: 500 }}>({t("login.optionalKeepEmpty")})</span>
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
                                          aria-label={showPass ? t("login.hidePassword") : t("login.showPassword")}
                                        >
                                          {showPass ? <EyeOff size={14} /> : <Eye size={14} />}
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                  <div className="field-hint">
                                    {t("login.webdavSupportHint")}
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div className="field">
                                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                                      <label className="field-label" htmlFor="acc-cookie">
                                        {t("login.cookieOrToken")}
                                      </label>
                                      <button type="button" className="btn btn-sm" onClick={() => void pasteCookie()}>
                                        <ClipboardPaste size={13} />
                                        {t("login.pasteFromClipboard")}
                                      </button>
                                    </div>
                                    <div style={{ position: "relative" }}>
                                      <textarea
                                        id="acc-cookie"
                                        className="textarea mono"
                                        style={{ minHeight: 92, paddingRight: 38, filter: showCookie ? "none" : "blur(3.2px)" }}
                                        placeholder={providerId === "aliyun" ? t("login.aliyunCookiePh") : COOKIE_PLACEHOLDER[providerId] || t("login.cookiePastePh")}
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
                                        title={showCookie ? t("login.hideCredential") : t("login.showCredential")}
                                        aria-label={showCookie ? t("login.hideCredential") : t("login.showCredential")}
                                      >
                                        {showCookie ? <EyeOff size={14} /> : <Eye size={14} />}
                                      </button>
                                    </div>
                                  </div>

                                  <details className="cookie-help">
                                    <summary>
                                      <KeyRound size={13} />
                                      {t("login.howToGetCookie")}
                                      <ChevronDown size={13} style={{ marginLeft: "auto" }} />
                                    </summary>
                                    <div className="cookie-help-body">
                                      <div style={{ marginBottom: 6 }}>
                                        {t("login.cookieStep1", { name: meta.name, url: meta.loginUrl || meta.domain })}
                                      </div>
                                      <div style={{ marginBottom: 6 }}>{t("login.cookieStep2")}</div>
                                      <div style={{ marginBottom: 6 }}>{t("login.cookieStep3", { domain: meta.domain || t("login.defaultNetdiskDomain") })}</div>
                                      <div>
                                        {t("login.cookieStep4", { keys: COOKIE_KEYS[providerId] || meta.cookieSuccessKeys.join(" / ") })}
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
                            {t("login.localOnlySecurity")}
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
                                {t("login.verifyingSaving")}
                              </>
                            ) : (
                              <>
                                <ShieldCheck size={15} />
                                {isStructured ? t("login.testConnectSave") : t("login.verifyCookieConnect")}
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
