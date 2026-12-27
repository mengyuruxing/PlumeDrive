/**
 * 账号中心：多账号管理 + 跨账号搜索 + 加密备份导入导出 + 支持的全部 12 个网盘目录
 * License: AGPL-3.0-or-later
 */
import { useCallback, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  Copy,
  Download,
  Eye,
  FileJson,
  FolderOpen,
  KeyRound,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UserRoundCheck,
  X,
} from "lucide-react";
import { api, errorMessage } from "../api";
import { useApp } from "../store";
import type { AccountInfo, ProviderId, ProviderMeta, RemoteFile } from "../../../core/src/types";
import { cn, copyText, formatBytes, formatTime, timeAgo } from "../utils";
import { useI18n } from "../i18n/context";
import { tGlobal } from "../i18n/core";
import { localizeProviderMeta, localizedProviderDescription, localizedProviderTips } from "../i18n/providerCopy";
import { localizedBackendText } from "../i18n/backendText";
import { ProviderIcon } from "../components/ProviderIcon";
import { FileKindIcon } from "../components/FileVisuals";
import { EmptyState, GlassCard, InlineError, ModalCloseButton, ModalShell, SPRING_CRISP, useMouseGlow } from "../components/ui";

function statusMeta(status: AccountInfo["status"]): { dot: string; label: string; cls: string } {
  switch (status) {
    case "active":
      return { dot: "green", label: tGlobal("account.statusActive"), cls: "green" };
    case "checking":
      return { dot: "amber pulse", label: tGlobal("account.statusChecking"), cls: "amber" };
    case "expired":
      return { dot: "red", label: tGlobal("account.statusExpired"), cls: "red" };
    default:
      return { dot: "gray", label: tGlobal("account.statusUnknown"), cls: "gray" };
  }
}

function authLabel(auth: AccountInfo["authMethod"]): string {
  switch (auth) {
    case "cookie": return "Cookie";
    case "qr": return tGlobal("auth.qr");
    case "token": return "Token";
    case "password": return tGlobal("auth.password");
    case "oauth": return "OAuth";
    default: return auth || "—";
  }
}

export function AccountsPage() {
  const {
    accounts,
    providers: rawProviders,
    refreshAccounts,
    openAccountModal,
    navigate,
    toast,
    backendOnline,
  } = useApp();
  const { t, locale } = useI18n();
  const providers = useMemo(() => rawProviders.map((p) => localizeProviderMeta(p, locale)), [rawProviders, locale]);

  const [search, setSearch] = useState("");
  const [keyword, setKeyword] = useState("");
  const [searchAccountId, setSearchAccountId] = useState<string>("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<RemoteFile[] | null>(null);
  const [searchError, setSearchError] = useState("");
  const [verifying, setVerifying] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<AccountInfo | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const [savingLabel, setSavingLabel] = useState(false);

  // 备份弹窗
  const [backupMode, setBackupMode] = useState<"export" | "import" | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [importData, setImportData] = useState("");
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState("");
  const [importFile, setImportFile] = useState<string>("");
  const fileRef = useRef<HTMLInputElement>(null);

  const q = search.trim().toLowerCase();
  const filteredAccounts = useMemo(
    () => accounts.filter((a) => !q || `${a.label} ${a.nickname || ""} ${a.maskedCredential} ${a.provider}`.toLowerCase().includes(q)),
    [accounts, q],
  );

  const providersWithCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of accounts) map.set(a.provider, (map.get(a.provider) || 0) + 1);
    return providers.map((p) => ({ meta: p, count: map.get(p.id) || 0 }));
  }, [accounts, providers]);

  // ── 账号操作 ────────────────────────────────────────────────
  const verify = async (acc: AccountInfo) => {
    setVerifying(acc.id);
    try {
      const next = await api.verifyAccount(acc.id);
      await refreshAccounts();
      if (next?.status === "active") toast("success", t("accounts.verifyOk", { label: next.label }));
      else toast("warning", t("accounts.verifyWarn", { label: next.label, message: next?.statusMessage ? localizedBackendText(next.statusMessage) : t("accounts.loginAbnormal") }), t("common.needRelogin"));
    } catch (e) {
      toast("error", errorMessage(e, t("accounts.verifyFailed")));
      void refreshAccounts();
    } finally {
      setVerifying(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeletingBusy(true);
    try {
      await api.deleteAccount(deleting.id);
      await refreshAccounts();
      toast("success", t("accounts.deletedToast", { label: deleting.label }));
      setDeleting(null);
    } catch (e) {
      toast("error", errorMessage(e, t("accounts.deleteFailed")));
    } finally {
      setDeletingBusy(false);
    }
  };

  const saveLabel = async () => {
    if (!editing) return;
    const value = editing.value.trim();
    if (!value) {
      toast("warning", t("accounts.labelEmpty"));
      return;
    }
    setSavingLabel(true);
    try {
      await api.relabelAccount(editing.id, value);
      await refreshAccounts();
      toast("success", t("accounts.labelUpdated"));
      setEditing(null);
    } catch (e) {
      toast("error", errorMessage(e, t("accounts.labelFailed")));
    } finally {
      setSavingLabel(false);
    }
  };

  // ── 跨账号搜索 ──────────────────────────────────────────────
  const runSearch = useCallback(async () => {
    const kw = keyword.trim();
    if (!kw) {
      toast("info", t("accounts.enterSearchKeyword"));
      return;
    }
    const target = accounts.find((a) => a.id === searchAccountId) || accounts.find((a) => a.status === "active") || accounts[0];
    if (!target) {
      toast("info", t("accounts.noAccountForSearch"));
      return;
    }
    setSearching(true);
    setSearchError("");
    setSearchResults(null);
    try {
      const files = await api.driveSearch(target.id, kw);
      setSearchResults(Array.isArray(files) ? files : []);
      if (!files.length) toast("info", t("accounts.noSearchResult", { label: target.label, kw }));
    } catch (e) {
      setSearchError(errorMessage(e, t("accounts.searchFailed")));
    } finally {
      setSearching(false);
    }
  }, [accounts, keyword, searchAccountId, toast, t]);

  const downloadSearchResult = async (file: RemoteFile) => {
    const target = accounts.find((a) => a.id === searchAccountId) || accounts.find((a) => a.status === "active") || accounts[0];
    if (!target) return;
    try {
      const res = await api.driveDownload({ accountId: target.id, fileIds: [file.id] });
      toast("success", t("accounts.downloadCreated", { name: file.name }), t("accounts.startDownload"));
      void res;
      navigate("downloads");
    } catch (e) {
      toast("error", errorMessage(e, t("accounts.createTaskFailed")));
    }
  };

  // ── 备份 ────────────────────────────────────────────────────
  const openBackup = (mode: "export" | "import") => {
    setPassphrase("");
    setImportData("");
    setImportFile("");
    setBackupError("");
    setBackupMode(mode);
  };

  const doExport = async () => {
    if (!passphrase.trim()) {
      setBackupError(t("accounts.errPassphraseRequired"));
      return;
    }
    setBackupBusy(true);
    setBackupError("");
    try {
      const res = await api.backupExport(passphrase);
      const data = res?.data || "";
      if (!data) throw new Error(t("accounts.errNoBackupData"));
      // 触发下载 .json 文件
      const blob = new Blob([data], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `plumedrive-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      const okCopy = await copyText(data);
      toast("success", okCopy ? t("accounts.exportOkCopied") : t("accounts.exportOk"));
      setBackupMode(null);
    } catch (e) {
      setBackupError(errorMessage(e, t("accounts.exportFailed")));
    } finally {
      setBackupBusy(false);
    }
  };

  const onPickImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      setImportData(text.trim());
      setImportFile(file.name);
      setBackupError("");
    } catch {
      setBackupError(t("accounts.errReadFile"));
    }
  };

  const doImport = async () => {
    if (!importData.trim()) {
      setBackupError(t("accounts.errNoImportData"));
      return;
    }
    if (!passphrase.trim()) {
      setBackupError(t("accounts.errNoImportPass"));
      return;
    }
    setBackupBusy(true);
    setBackupError("");
    try {
      const res = await api.backupImport(importData.trim(), passphrase);
      await refreshAccounts();
      toast("success", t("accounts.importedToast", { count: res.imported }));
      setBackupMode(null);
    } catch (e) {
      setBackupError(errorMessage(e, t("accounts.importFailed")));
    } finally {
      setBackupBusy(false);
    }
  };

  const totalActive = accounts.filter((a) => a.status === "active").length;

  return (
    <div className="page-wrap">
      {/* 头部 */}
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <ShieldCheck size={12} />
            {t("nav.accounts")}
          </div>
          <h1 className="page-title">{t("accounts.myAccounts")}</h1>
          <p className="page-sub">
            {t("accounts.summary", { total: accounts.length, active: totalActive })}
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => openBackup("export")} title={t("accounts.exportBackupTitle")}>
            <Download size={13} />
            {t("accounts.exportBackup")}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => openBackup("import")} title={t("accounts.importBackupTitle")}>
            <Upload size={13} />
            {t("accounts.importBackup")}
          </button>
          <motion.button
            type="button"
            className="btn btn-primary"
            whileTap={{ scale: 0.96 }}
            onClick={() => openAccountModal()}
          >
            <Plus size={16} />
            {t("common.addNetdiskAccount")}
          </motion.button>
        </div>
      </div>

      {!backendOnline && (
        <div className="offline-bar" style={{ marginBottom: 12 }}>
          <RefreshCw size={14} />
          {t("accounts.offlinePreview")}
        </div>
      )}

      {/* 跨账号搜索 */}
      <GlassCard style={{ padding: "12px 14px", marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, fontWeight: 650, color: "var(--text-2)", flex: "none" }}>
            <Search size={15} style={{ color: "var(--accent-1)" }} />
            {t("accounts.globalSearch")}
          </div>
          <select
            className="select sm"
            style={{ width: 170, flex: "none" }}
            value={searchAccountId}
            onChange={(e) => setSearchAccountId(e.target.value)}
            title={t("accounts.searchAccountTitle")}
          >
            <option value="">{t("accounts.autoSelectAccount")}</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} · {providers.find((p) => p.id === a.provider)?.shortName || a.provider}
              </option>
            ))}
          </select>
          <div className="input-icon-wrap" style={{ flex: 1, minWidth: 200 }}>
            <Search size={14} />
            <input
              className="input sm"
              placeholder={t("accounts.searchPlaceholder")}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void runSearch()}
            />
            {keyword && (
              <button type="button" className="icon-btn sm" style={{ position: "absolute", right: 4 }} onClick={() => { setKeyword(""); setSearchResults(null); setSearchError(""); }}>
                <X size={13} />
              </button>
            )}
          </div>
          <motion.button type="button" className="btn btn-sm btn-primary" disabled={searching} whileTap={{ scale: 0.96 }} onClick={() => void runSearch()}>
            {searching ? <LoaderCircle size={14} className="spin" /> : <Search size={14} />}
            {searching ? t("common.searching") : t("common.search")}
          </motion.button>
        </div>
        <AnimatePresence>
          {searchError && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} style={{ overflow: "hidden", marginTop: 10 }}>
              <InlineError message={searchError} onRetry={() => void runSearch()} />
            </motion.div>
          )}
          {searchResults && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} style={{ overflow: "hidden" }}>
              <div style={{ marginTop: 10, borderTop: "1px solid var(--divider)", paddingTop: 8, maxHeight: 240, overflowY: "auto" }}>
                <div style={{ fontSize: 11.5, color: "var(--text-3)", padding: "2px 4px 6px" }}>
                  {t("accounts.resultsFound", { count: searchResults.length })}
                </div>
                {searchResults.map((f) => (
                  <div key={f.id} className="recent-item" style={{ cursor: "default" }}>
                    <FileKindIcon file={f} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="truncate" style={{ fontSize: 13, fontWeight: 560 }}>{f.name}</div>
                      <div className="text-xs text-3">{f.isDir ? t("common.folder") : formatBytes(f.size)}</div>
                    </div>
                    {!f.isDir && (
                      <button type="button" className="btn btn-sm" onClick={() => void downloadSearchResult(f)}>
                        <Download size={13} />
                        {t("common.download")}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </GlassCard>

      {/* 已登录账号 */}
      <div className="section-head" style={{ marginTop: 6 }}>
        <div className="section-title">
          {t("accounts.loggedInList")}
          <span className="section-count">{t("accounts.sortedHint")}</span>
        </div>
      </div>
      {filteredAccounts.length === 0 ? (
        <GlassCard>
          <EmptyState
            icon={<UserRoundCheck size={28} />}
            title={accounts.length === 0 ? t("files.noLoginTitle") : t("accounts.noMatch")}
            desc={accounts.length === 0 ? t("accounts.emptyDesc") : t("accounts.noMatchDesc")}
            action={undefined}
          />
        </GlassCard>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(310px, 1fr))", gap: 12 }}>
          <AnimatePresence initial={false}>
            {filteredAccounts.map((acc, i) => (
              <AccountCard
                key={acc.id}
                acc={acc}
                meta={providers.find((p) => p.id === acc.provider)}
                index={i}
                verifying={verifying === acc.id}
                onVerify={() => void verify(acc)}
                onFiles={() => navigate("files", { accountId: acc.id })}
                onRelogin={() => openAccountModal(acc.provider, { relogin: true })}
                onDelete={() => setDeleting(acc)}
                onEditLabel={() => setEditing({ id: acc.id, value: acc.label })}
              />
            ))}
          </AnimatePresence>
        </div>
      )}

      {/* 支持的一整排网盘 */}
      <div className="section-head">
        <div className="section-title">
          {t("accounts.supportedProviders")}
          <span className="section-count">{t("accounts.supportedSummary", { count: providers.length })}</span>
        </div>
      </div>
      <div className="provider-grid">
        {providersWithCounts.map(({ meta, count }, i) => (
          <ProviderDirectoryCard key={meta.id} meta={meta} count={count} index={i} onConnect={() => openAccountModal(meta.id)} />
        ))}
      </div>

      {/* 修改备注 */}
      <ModalShell open={Boolean(editing)} onClose={() => !savingLabel && setEditing(null)} className="narrow">
        <div className="modal-head">
          <div style={{ fontSize: 16, fontWeight: 720, display: "flex", alignItems: "center", gap: 8 }}>
            <Pencil size={15} style={{ color: "var(--accent-1)" }} />
            {t("accounts.editLabelTitle")}
          </div>
          <ModalCloseButton onClick={() => !savingLabel && setEditing(null)} />
        </div>
        <div className="modal-body">
          <div className="field">
            <label className="field-label" htmlFor="edit-label">{t("accounts.labelField")}</label>
            <input
              id="edit-label"
              className="input"
              autoFocus
              value={editing?.value || ""}
              onChange={(e) => setEditing((ed) => (ed ? { ...ed, value: e.target.value } : ed))}
              onKeyDown={(e) => e.key === "Enter" && void saveLabel()}
              placeholder={t("accounts.labelPlaceholder")}
              maxLength={40}
            />
            <div className="field-hint">{t("accounts.labelHint")}</div>
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" disabled={savingLabel} onClick={() => setEditing(null)}>{t("common.cancel")}</button>
          <motion.button type="button" className="btn btn-primary" whileTap={{ scale: 0.96 }} disabled={savingLabel} onClick={() => void saveLabel()}>
            {savingLabel ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}
            {t("accounts.saveLabel")}
          </motion.button>
        </div>
      </ModalShell>

      {/* 删除确认 */}
      <ModalShell open={Boolean(deleting)} onClose={() => !deletingBusy && setDeleting(null)} className="narrow">
        <div className="modal-head">
          <div style={{ fontSize: 16, fontWeight: 720, display: "flex", alignItems: "center", gap: 8 }}>
            <Trash2 size={16} style={{ color: "#f87171" }} />
            {t("accounts.deleteTitle")}
          </div>
          <ModalCloseButton onClick={() => !deletingBusy && setDeleting(null)} />
        </div>
        <div className="modal-body">
          {deleting && (
            <div style={{ display: "flex", alignItems: "flex-start", gap: 11 }}>
              <ProviderIcon id={deleting.provider} size={40} />
              <div style={{ flex: 1, fontSize: 13.5, lineHeight: 1.65, color: "var(--text-2)" }}>
                <b style={{ color: "var(--text-1)" }}>
                  {t("accounts.deleteConfirmQ", { label: deleting.label, nickname: deleting.nickname ? ` (${deleting.nickname})` : "" })}
                </b>
                <div style={{ fontSize: 12.5, color: "var(--text-3)", marginTop: 4 }}>
                  {t("accounts.deleteWarn")}
                </div>
              </div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" disabled={deletingBusy} onClick={() => setDeleting(null)}>{t("common.cancel")}</button>
          <motion.button type="button" className="btn btn-danger" whileTap={{ scale: 0.96 }} disabled={deletingBusy} onClick={() => void confirmDelete()}>
            {deletingBusy ? <LoaderCircle size={15} className="spin" /> : <Trash2 size={15} />}
            {t("common.confirmDelete")}
          </motion.button>
        </div>
      </ModalShell>

      {/* 导出 / 导入加密备份 */}
      <ModalShell open={backupMode !== null} onClose={() => !backupBusy && setBackupMode(null)} className="narrow">
        <div className="modal-head">
          <div style={{ fontSize: 16, fontWeight: 720, display: "flex", alignItems: "center", gap: 8 }}>
            {backupMode === "export" ? <Download size={16} style={{ color: "var(--accent-1)" }} /> : <Upload size={16} style={{ color: "var(--accent-1)" }} />}
            {backupMode === "export" ? t("accounts.backupExportTitle") : t("accounts.backupImportTitle")}
          </div>
          <ModalCloseButton onClick={() => !backupBusy && setBackupMode(null)} />
        </div>
        <div className="modal-body">
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="field">
              <label className="field-label" htmlFor="backup-pass">
                <KeyRound size={13} />
                {t("accounts.passphraseLabel")}
              </label>
              <input
                id="backup-pass"
                className="input"
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder={backupMode === "export" ? t("accounts.passphraseExportPh") : t("accounts.passphraseImportPh")}
                autoComplete="off"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && backupMode === "export") void doExport();
                }}
              />
              <div className="field-hint">
                {backupMode === "export"
                  ? t("accounts.passphraseExportHint")
                  : t("accounts.passphraseImportHint")}
              </div>
            </div>

            {backupMode === "import" && (
              <>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
                    <FileJson size={15} />
                    {t("accounts.pickBackupFile")}
                  </button>
                  {importFile && (
                    <span className="pill sm green">
                      <Check size={11} />
                      {importFile}
                    </span>
                  )}
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".json,application/json,text/plain"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      void onPickImportFile(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="backup-data">{t("accounts.pasteBackupLabel")}</label>
                  <textarea
                    id="backup-data"
                    className="textarea mono"
                    style={{ minHeight: 110, fontSize: 11.5 }}
                    value={importData}
                    onChange={(e) => { setImportData(e.target.value); setImportFile(""); }}
                    placeholder='{"v":1,"salt":"…","iv":"…","tag":"…","data":"…"}'
                    spellCheck={false}
                  />
                </div>
              </>
            )}

            {backupMode === "export" && (
              <div style={{ fontSize: 12.5, color: "var(--text-2)", display: "flex", gap: 8, alignItems: "flex-start", padding: "10px 12px", borderRadius: 12, background: "var(--glass-bg-soft)", border: "1px solid var(--glass-stroke)" }}>
                <ShieldCheck size={15} style={{ color: "var(--accent-1)", flex: "none", marginTop: 2 }} />
                <span>{t("accounts.exportIncludes", { count: accounts.length })}</span>
              </div>
            )}

            {backupError && <InlineError message={backupError} />}
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" disabled={backupBusy} onClick={() => setBackupMode(null)}>{t("common.cancel")}</button>
          <motion.button
            type="button"
            className="btn btn-primary"
            whileTap={{ scale: 0.96 }}
            disabled={backupBusy}
            onClick={() => void (backupMode === "export" ? doExport() : doImport())}
          >
            {backupBusy ? <LoaderCircle size={15} className="spin" /> : backupMode === "export" ? <Download size={15} /> : <Upload size={15} />}
            {backupBusy ? (backupMode === "export" ? t("accounts.exporting") : t("accounts.importing")) : backupMode === "export" ? t("accounts.encryptExport") : t("accounts.decryptImport")}
          </motion.button>
        </div>
      </ModalShell>
    </div>
  );
}

function AccountCard({
  acc,
  meta,
  index,
  verifying,
  onVerify,
  onFiles,
  onRelogin,
  onDelete,
  onEditLabel,
}: {
  acc: AccountInfo;
  meta?: ProviderMeta;
  index: number;
  verifying: boolean;
  onVerify: () => void;
  onFiles: () => void;
  onRelogin: () => void;
  onDelete: () => void;
  onEditLabel: () => void;
}) {
  const ref = useMouseGlow<HTMLDivElement>();
  const { t } = useI18n();
  const st = statusMeta(acc.status);
  return (
    <motion.div
      layout
      ref={ref}
      initial={{ opacity: 0, y: 14, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95, y: -6 }}
      transition={{ type: "spring", stiffness: 380, damping: 30, delay: Math.min(index * 0.03, 0.24) }}
      onDoubleClick={onEditLabel}
      className="glass mouse-glow account-card"
      style={{ ["--ac-glow" as string]: meta?.color || "#6366f1" }}
      title={t("accounts.doubleClickCard")}
    >
      <div className="account-head">
        <ProviderIcon id={acc.provider} size={42} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="account-name-row">
            <span className="account-name">{acc.label}</span>
            <button type="button" className="icon-btn sm" title={t("accounts.editLabel")} onClick={onEditLabel} style={{ width: 20, height: 20 }}>
              <Pencil size={11} />
            </button>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 2, flexWrap: "wrap" }}>
            <span style={{ fontSize: 11.5, color: "var(--text-3)" }}>{meta?.shortName || acc.provider}</span>
            {acc.nickname && <span style={{ fontSize: 11.5, color: "var(--text-2)" }}>· {acc.nickname}</span>}
            <span className="pill xs gray">{authLabel(acc.authMethod)}</span>
          </div>
        </div>
        <span className={cn("pill sm", st.cls)} title={localizedBackendText(acc.statusMessage) || st.label}>
          <span className={cn("dot", st.dot)} style={{ width: 6, height: 6 }} />
          {st.label}
        </span>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span className="account-cred" style={{ flex: 1, minWidth: 0 }} title={acc.maskedCredential}>
          {acc.maskedCredential || "••••••••"}
        </span>
        <span className="text-xs text-3" style={{ flex: "none" }} title={formatTime(acc.lastVerifiedAt)}>
          {t("accounts.verifiedAgo", { time: timeAgo(acc.lastVerifiedAt) })}
        </span>
      </div>

      {acc.statusMessage && acc.status !== "active" && (
        <div style={{ fontSize: 11.5, color: acc.status === "expired" ? "#f87171" : "var(--text-3)", lineHeight: 1.5, wordBreak: "break-word" }}>
          {localizedBackendText(acc.statusMessage)}
        </div>
      )}

      <div className="account-actions" style={{ flexWrap: "wrap" }}>
        <button type="button" className="btn btn-sm btn-primary" onClick={onFiles} title={t("accounts.browseAccountFiles")}>
          <FolderOpen size={13} />
          {t("accounts.openFiles")}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onVerify} disabled={verifying} title={t("accounts.verifyLoginState")}>
          {verifying ? <LoaderCircle size={13} className="spin" /> : <ShieldCheck size={13} />}
          {verifying ? t("common.verifying") : t("common.verify")}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onRelogin} title={t("accounts.reloginTitle")}>
          <RefreshCw size={13} />
          {t("common.relogin")}
        </button>
        <div style={{ flex: 1 }} />
        <button type="button" className="icon-btn danger" onClick={onDelete} title={t("accounts.deleteTitle")} aria-label={t("accounts.deleteTitle")}>
          <Trash2 size={15} />
        </button>
      </div>
    </motion.div>
  );
}

function ProviderDirectoryCard({ meta, count, index, onConnect }: { meta: ProviderMeta; count: number; index: number; onConnect: () => void }) {
  const ref = useMouseGlow<HTMLDivElement>();
  const { t, locale } = useI18n();
  const desc = localizedProviderDescription(meta.id, meta.description, locale);
  const tipText = localizedProviderTips(meta, locale)[0] || desc;
  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ ...SPRING_CRISP, delay: Math.min(index * 0.03, 0.3) }}
      className="provider-card mouse-glow"
      style={{ ["--pc-color" as string]: meta.color, ["--pc-glow" as string]: meta.color, cursor: "default", ["--mx" as string]: "80%", ["--my" as string]: "0%", minHeight: 168 }}
    >
      <div className="provider-card-top">
        <ProviderIcon id={meta.id} size={38} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="provider-name truncate">{meta.name}</div>
          <div className="provider-domain truncate">{meta.domain || t("accounts.customAddress")}</div>
        </div>
        {count > 0 && (
          <span className="pill green xs" title={t("accounts.loggedInCountTitle", { count })}>
            <span className="dot green" style={{ width: 5, height: 5 }} />
            {count}
          </span>
        )}
      </div>
      <div style={{ fontSize: 11.5, color: "var(--text-2)", lineHeight: 1.55, position: "relative", zIndex: 1, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
        {desc}
      </div>
      <div className="provider-caps">
        {meta.authMethods.slice(0, 3).map((m) => (
          <span key={m} className="cap-tag">
            {m === "cookie" ? "Cookie" : m === "qr" ? t("auth.qr") : m === "token" ? "Token" : m === "password" ? t("auth.password") : m === "oauth" ? "OAuth" : m}
          </span>
        ))}
        {meta.capabilities.directLocalDownload && <span className="cap-tag">{t("accounts.capDirectDownload")}</span>}
        {meta.capabilities.parseShare && <span className="cap-tag">{t("accounts.capParseShare")}</span>}
        {meta.capabilities.saveShare && <span className="cap-tag">{t("accounts.capSaveShare")}</span>}
      </div>
      <div className="provider-foot" style={{ marginTop: "auto" }}>
        <span style={{ fontSize: 10.5, color: "var(--text-3)", lineHeight: 1.45, flex: 1, display: "-webkit-box", WebkitLineClamp: 1, WebkitBoxOrient: "vertical", overflow: "hidden" }} title={tipText}>
          {tipText}
        </span>
        <motion.button
          type="button"
          className={cn("btn btn-sm", count === 0 && "btn-primary")}
          whileTap={{ scale: 0.94 }}
          onClick={onConnect}
          style={{ flex: "none" }}
        >
          {count === 0 ? <Plus size={13} /> : <Copy size={13} />}
          {count === 0 ? t("common.connect") : t("accounts.addAnother")}
        </motion.button>
      </div>
    </motion.div>
  );
}

export type { ProviderId };
