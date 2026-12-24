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
import { ProviderIcon } from "../components/ProviderIcon";
import { FileKindIcon } from "../components/FileVisuals";
import { EmptyState, GlassCard, InlineError, ModalCloseButton, ModalShell, SPRING_CRISP, useMouseGlow } from "../components/ui";

function statusMeta(status: AccountInfo["status"]): { dot: string; label: string; cls: string } {
  switch (status) {
    case "active":
      return { dot: "green", label: "正常", cls: "green" };
    case "checking":
      return { dot: "amber pulse", label: "校验中", cls: "amber" };
    case "expired":
      return { dot: "red", label: "已过期 · 需重登", cls: "red" };
    default:
      return { dot: "gray", label: "未验证", cls: "gray" };
  }
}

function authLabel(auth: AccountInfo["authMethod"]): string {
  switch (auth) {
    case "cookie": return "Cookie";
    case "qr": return "扫码";
    case "token": return "Token";
    case "password": return "账密";
    case "oauth": return "OAuth";
    default: return auth || "—";
  }
}

export function AccountsPage() {
  const {
    accounts,
    providers,
    refreshAccounts,
    openAccountModal,
    navigate,
    toast,
    backendOnline,
  } = useApp();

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
      if (next?.status === "active") toast("success", `「${next.label}」验证通过，登录状态正常`);
      else toast("warning", `「${next.label}」${next?.statusMessage || "登录状态异常，请重新登录"}`, "需要重新登录");
    } catch (e) {
      toast("error", errorMessage(e, "验证失败"));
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
      toast("success", `已删除账号「${deleting.label}」`);
      setDeleting(null);
    } catch (e) {
      toast("error", errorMessage(e, "删除账号失败"));
    } finally {
      setDeletingBusy(false);
    }
  };

  const saveLabel = async () => {
    if (!editing) return;
    const value = editing.value.trim();
    if (!value) {
      toast("warning", "备注名称不能为空");
      return;
    }
    setSavingLabel(true);
    try {
      await api.relabelAccount(editing.id, value);
      await refreshAccounts();
      toast("success", "备注已更新");
      setEditing(null);
    } catch (e) {
      toast("error", errorMessage(e, "修改备注失败"));
    } finally {
      setSavingLabel(false);
    }
  };

  // ── 跨账号搜索 ──────────────────────────────────────────────
  const runSearch = useCallback(async () => {
    const kw = keyword.trim();
    if (!kw) {
      toast("info", "请输入要搜索的文件名关键词");
      return;
    }
    const target = accounts.find((a) => a.id === searchAccountId) || accounts.find((a) => a.status === "active") || accounts[0];
    if (!target) {
      toast("info", "还没有登录任何网盘账号，先添加一个吧");
      return;
    }
    setSearching(true);
    setSearchError("");
    setSearchResults(null);
    try {
      const files = await api.driveSearch(target.id, kw);
      setSearchResults(Array.isArray(files) ? files : []);
      if (!files.length) toast("info", `在「${target.label}」中没有找到包含「${kw}」的文件`);
    } catch (e) {
      setSearchError(errorMessage(e, "搜索失败"));
    } finally {
      setSearching(false);
    }
  }, [accounts, keyword, searchAccountId, toast]);

  const downloadSearchResult = async (file: RemoteFile) => {
    const target = accounts.find((a) => a.id === searchAccountId) || accounts.find((a) => a.status === "active") || accounts[0];
    if (!target) return;
    try {
      const res = await api.driveDownload({ accountId: target.id, fileIds: [file.id] });
      toast("success", `已为「${file.name}」创建下载任务`, "开始下载");
      void res;
      navigate("downloads");
    } catch (e) {
      toast("error", errorMessage(e, "创建下载任务失败"));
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
      setBackupError("请设置备份加密密码（导入时需要输入同一个密码）");
      return;
    }
    setBackupBusy(true);
    setBackupError("");
    try {
      const res = await api.backupExport(passphrase);
      const data = res?.data || "";
      if (!data) throw new Error("后端未返回备份数据");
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
      toast("success", `加密备份已导出并下载为 .json 文件${okCopy ? "，同时已复制到剪贴板" : ""}`);
      setBackupMode(null);
    } catch (e) {
      setBackupError(errorMessage(e, "导出备份失败"));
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
      setBackupError("读取备份文件失败，请确认是 UTF-8 文本的 .json 文件");
    }
  };

  const doImport = async () => {
    if (!importData.trim()) {
      setBackupError("请粘贴备份数据或选择一个备份 .json 文件");
      return;
    }
    if (!passphrase.trim()) {
      setBackupError("请输入导出时设置的备份密码");
      return;
    }
    setBackupBusy(true);
    setBackupError("");
    try {
      const res = await api.backupImport(importData.trim(), passphrase);
      await refreshAccounts();
      toast("success", `已从加密备份导入 ${res.imported} 个账号`);
      setBackupMode(null);
    } catch (e) {
      setBackupError(errorMessage(e, "导入失败：密码错误或备份数据已损坏"));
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
            账号中心
          </div>
          <h1 className="page-title">我的网盘账号</h1>
          <p className="page-sub">
            已登录 {accounts.length} 个账号，其中 {totalActive} 个状态正常 · 凭证全部以 AES-256-GCM 加密保存在本机，可随时导出加密备份带走。
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn" onClick={() => openBackup("export")} title="导出加密备份">
            <Download size={15} />
            导出加密备份
          </button>
          <button type="button" className="btn" onClick={() => openBackup("import")} title="从加密备份导入">
            <Upload size={15} />
            导入备份
          </button>
          <motion.button
            type="button"
            className="btn btn-primary"
            whileTap={{ scale: 0.96 }}
            onClick={() => openAccountModal()}
          >
            <Plus size={16} />
            添加网盘账号
          </motion.button>
        </div>
      </div>

      {!backendOnline && (
        <div className="offline-bar" style={{ marginBottom: 12 }}>
          <RefreshCw size={14} />
          后端核心服务未连接，当前展示的是本地预览列表；真实账号将在连接恢复后自动显示。
        </div>
      )}

      {/* 跨账号搜索 */}
      <GlassCard style={{ padding: "12px 14px", marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, fontWeight: 650, color: "var(--text-2)", flex: "none" }}>
            <Search size={15} style={{ color: "var(--accent-1)" }} />
            全网盘搜索
          </div>
          <select
            className="select sm"
            style={{ width: 170, flex: "none" }}
            value={searchAccountId}
            onChange={(e) => setSearchAccountId(e.target.value)}
            title="选择要搜索的账号（留空使用第一个正常账号）"
          >
            <option value="">自动选择账号</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}（{providers.find((p) => p.id === a.provider)?.shortName || a.provider}）
              </option>
            ))}
          </select>
          <div className="input-icon-wrap" style={{ flex: 1, minWidth: 200 }}>
            <Search size={14} />
            <input
              className="input sm"
              placeholder="输入文件名关键词，在当前账号网盘中搜索…"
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
            {searching ? "搜索中…" : "搜索"}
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
                  找到 {searchResults.length} 个结果
                </div>
                {searchResults.map((f) => (
                  <div key={f.id} className="recent-item" style={{ cursor: "default" }}>
                    <FileKindIcon file={f} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="truncate" style={{ fontSize: 13, fontWeight: 560 }}>{f.name}</div>
                      <div className="text-xs text-3">{f.isDir ? "文件夹" : formatBytes(f.size)}</div>
                    </div>
                    {!f.isDir && (
                      <button type="button" className="btn btn-sm" onClick={() => void downloadSearchResult(f)}>
                        <Download size={13} />
                        下载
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
          已登录账号
          <span className="section-count">按登录时间倒序 · 双击备注可修改</span>
        </div>
      </div>
      {filteredAccounts.length === 0 ? (
        <GlassCard>
          <EmptyState
            icon={<UserRoundCheck size={28} />}
            title={accounts.length === 0 ? "还没有登录任何网盘账号" : "没有匹配的账号"}
            desc={accounts.length === 0 ? "从下方「支持的一整排网盘」中挑选一个，按界面指引跳转登录或粘贴 Cookie，几秒钟即可连接。" : "换个关键词试试。"}
            action={
              accounts.length === 0 ? (
                <motion.button type="button" className="btn btn-primary" whileTap={{ scale: 0.96 }} onClick={() => openAccountModal("quark")}>
                  <Plus size={15} />
                  先连接夸克网盘
                </motion.button>
              ) : undefined
            }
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
          支持的一整排网盘
          <span className="section-count">共 {providers.length} 个平台 · 点击「连接」按引导登录</span>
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
            修改账号备注
          </div>
          <ModalCloseButton onClick={() => !savingLabel && setEditing(null)} />
        </div>
        <div className="modal-body">
          <div className="field">
            <label className="field-label" htmlFor="edit-label">备注名称</label>
            <input
              id="edit-label"
              className="input"
              autoFocus
              value={editing?.value || ""}
              onChange={(e) => setEditing((ed) => (ed ? { ...ed, value: e.target.value } : ed))}
              onKeyDown={(e) => e.key === "Enter" && void saveLabel()}
              placeholder="例如：我的 SVIP 主号"
              maxLength={40}
            />
            <div className="field-hint">备注只影响界面显示，不会修改账号凭证。</div>
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" disabled={savingLabel} onClick={() => setEditing(null)}>取消</button>
          <motion.button type="button" className="btn btn-primary" whileTap={{ scale: 0.96 }} disabled={savingLabel} onClick={() => void saveLabel()}>
            {savingLabel ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}
            保存备注
          </motion.button>
        </div>
      </ModalShell>

      {/* 删除确认 */}
      <ModalShell open={Boolean(deleting)} onClose={() => !deletingBusy && setDeleting(null)} className="narrow">
        <div className="modal-head">
          <div style={{ fontSize: 16, fontWeight: 720, display: "flex", alignItems: "center", gap: 8 }}>
            <Trash2 size={16} style={{ color: "#f87171" }} />
            删除账号
          </div>
          <ModalCloseButton onClick={() => !deletingBusy && setDeleting(null)} />
        </div>
        <div className="modal-body">
          {deleting && (
            <div style={{ display: "flex", alignItems: "flex-start", gap: 11 }}>
              <ProviderIcon id={deleting.provider} size={40} />
              <div style={{ flex: 1, fontSize: 13.5, lineHeight: 1.65, color: "var(--text-2)" }}>
                确定要删除账号 <b style={{ color: "var(--text-1)" }}>「{deleting.label}」</b>
                {deleting.nickname ? `（${deleting.nickname}）` : ""} 吗？
                <div style={{ fontSize: 12.5, color: "var(--text-3)", marginTop: 4 }}>
                  删除后本机保存的加密凭证会一并清除，之后需要重新登录才能继续使用该网盘。网盘云端的文件不会受影响。
                </div>
              </div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" disabled={deletingBusy} onClick={() => setDeleting(null)}>取消</button>
          <motion.button type="button" className="btn btn-danger" whileTap={{ scale: 0.96 }} disabled={deletingBusy} onClick={() => void confirmDelete()}>
            {deletingBusy ? <LoaderCircle size={15} className="spin" /> : <Trash2 size={15} />}
            确认删除
          </motion.button>
        </div>
      </ModalShell>

      {/* 导出 / 导入加密备份 */}
      <ModalShell open={backupMode !== null} onClose={() => !backupBusy && setBackupMode(null)} className="narrow">
        <div className="modal-head">
          <div style={{ fontSize: 16, fontWeight: 720, display: "flex", alignItems: "center", gap: 8 }}>
            {backupMode === "export" ? <Download size={16} style={{ color: "var(--accent-1)" }} /> : <Upload size={16} style={{ color: "var(--accent-1)" }} />}
            {backupMode === "export" ? "导出加密备份" : "从加密备份导入"}
          </div>
          <ModalCloseButton onClick={() => !backupBusy && setBackupMode(null)} />
        </div>
        <div className="modal-body">
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="field">
              <label className="field-label" htmlFor="backup-pass">
                <KeyRound size={13} />
                备份加密密码
              </label>
              <input
                id="backup-pass"
                className="input"
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder={backupMode === "export" ? "设置一个只有你记得住的密码" : "输入导出时设置的密码"}
                autoComplete="off"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && backupMode === "export") void doExport();
                }}
              />
              <div className="field-hint">
                {backupMode === "export"
                  ? "所有账号 Cookie / Token 会与设置一起打包，并用该密码经 AES-256-GCM 加密。请妥善保管密码，忘记无法恢复。"
                  : "只需粘贴或选择之前导出的 .json 备份文件，输入当时的密码即可恢复全部账号。"}
              </div>
            </div>

            {backupMode === "import" && (
              <>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
                    <FileJson size={15} />
                    选择备份文件 .json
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
                  <label className="field-label" htmlFor="backup-data">或直接粘贴备份内容</label>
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
                <span>包含 {accounts.length} 个已登录账号。导出后会直接下载为 <span className="mono">plumedrive-backup-YYYY-MM-DD.json</span> 文件，并同步复制到剪贴板。</span>
              </div>
            )}

            {backupError && <InlineError message={backupError} />}
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" disabled={backupBusy} onClick={() => setBackupMode(null)}>取消</button>
          <motion.button
            type="button"
            className="btn btn-primary"
            whileTap={{ scale: 0.96 }}
            disabled={backupBusy}
            onClick={() => void (backupMode === "export" ? doExport() : doImport())}
          >
            {backupBusy ? <LoaderCircle size={15} className="spin" /> : backupMode === "export" ? <Download size={15} /> : <Upload size={15} />}
            {backupBusy ? (backupMode === "export" ? "正在加密导出…" : "正在解密导入…") : backupMode === "export" ? "加密并导出" : "解密并导入"}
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
      title="双击卡片可修改备注"
    >
      <div className="account-head">
        <ProviderIcon id={acc.provider} size={42} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="account-name-row">
            <span className="account-name">{acc.label}</span>
            <button type="button" className="icon-btn sm" title="修改备注" onClick={onEditLabel} style={{ width: 20, height: 20 }}>
              <Pencil size={11} />
            </button>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 2, flexWrap: "wrap" }}>
            <span style={{ fontSize: 11.5, color: "var(--text-3)" }}>{meta?.shortName || acc.provider}</span>
            {acc.nickname && <span style={{ fontSize: 11.5, color: "var(--text-2)" }}>· {acc.nickname}</span>}
            <span className="pill xs gray">{authLabel(acc.authMethod)}</span>
          </div>
        </div>
        <span className={cn("pill sm", st.cls)} title={acc.statusMessage || st.label}>
          <span className={cn("dot", st.dot)} style={{ width: 6, height: 6 }} />
          {st.label}
        </span>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span className="account-cred" style={{ flex: 1, minWidth: 0 }} title={acc.maskedCredential}>
          {acc.maskedCredential || "••••••••"}
        </span>
        <span className="text-xs text-3" style={{ flex: "none" }} title={formatTime(acc.lastVerifiedAt)}>
          校验 {timeAgo(acc.lastVerifiedAt)}
        </span>
      </div>

      {acc.statusMessage && acc.status !== "active" && (
        <div style={{ fontSize: 11.5, color: acc.status === "expired" ? "#f87171" : "var(--text-3)", lineHeight: 1.5, wordBreak: "break-word" }}>
          {acc.statusMessage}
        </div>
      )}

      <div className="account-actions">
        <button type="button" className="btn btn-sm" onClick={onFiles} title="浏览该账号的网盘文件">
          <FolderOpen size={13} />
          打开文件
        </button>
        <button type="button" className="btn btn-sm" onClick={onVerify} disabled={verifying} title="验证登录状态是否仍然有效">
          {verifying ? <LoaderCircle size={13} className="spin" /> : <ShieldCheck size={13} />}
          {verifying ? "验证中…" : "验证状态"}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onRelogin} title="重新登录（更新凭证）">
          <RefreshCw size={13} />
          重新登录
        </button>
        <div style={{ flex: 1 }} />
        <button type="button" className="icon-btn danger" onClick={onDelete} title="删除账号" aria-label="删除账号">
          <Trash2 size={15} />
        </button>
      </div>
    </motion.div>
  );
}

function ProviderDirectoryCard({ meta, count, index, onConnect }: { meta: ProviderMeta; count: number; index: number; onConnect: () => void }) {
  const ref = useMouseGlow<HTMLDivElement>();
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
          <div className="provider-domain truncate">{meta.domain || "自定义地址"}</div>
        </div>
        {count > 0 && (
          <span className="pill green xs" title={`已登录 ${count} 个账号`}>
            <span className="dot green" style={{ width: 5, height: 5 }} />
            {count}
          </span>
        )}
      </div>
      <div style={{ fontSize: 11.5, color: "var(--text-2)", lineHeight: 1.55, position: "relative", zIndex: 1, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
        {meta.description}
      </div>
      <div className="provider-caps">
        {meta.authMethods.slice(0, 3).map((m) => (
          <span key={m} className="cap-tag">
            {m === "cookie" ? "Cookie" : m === "qr" ? "扫码" : m === "token" ? "Token" : m === "password" ? "账密" : m === "oauth" ? "OAuth" : m}
          </span>
        ))}
        {meta.capabilities.directLocalDownload && <span className="cap-tag">直链下载</span>}
        {meta.capabilities.parseShare && <span className="cap-tag">解析分享</span>}
        {meta.capabilities.saveShare && <span className="cap-tag">转存</span>}
      </div>
      <div className="provider-foot" style={{ marginTop: "auto" }}>
        <span style={{ fontSize: 10.5, color: "var(--text-3)", lineHeight: 1.45, flex: 1, display: "-webkit-box", WebkitLineClamp: 1, WebkitBoxOrient: "vertical", overflow: "hidden" }} title={meta.tips[0]}>
          {meta.tips[0] || meta.description}
        </span>
        <motion.button
          type="button"
          className={cn("btn btn-sm", count === 0 && "btn-primary")}
          whileTap={{ scale: 0.94 }}
          onClick={onConnect}
          style={{ flex: "none" }}
        >
          {count === 0 ? <Plus size={13} /> : <Copy size={13} />}
          {count === 0 ? "连接" : "再添加一个"}
        </motion.button>
      </div>
    </motion.div>
  );
}

export type { ProviderId };
