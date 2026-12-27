import { useEffect, useState } from "react";
import { motion } from "motion/react";
import {
  CheckCircle2, Clock, Layers, Link2, Play, Plus, RefreshCw, Trash2, XCircle, Zap,
} from "lucide-react";
import type { MonitorRule } from "../../../core/src/types";
import { api, errorMessage } from "../api";
import { useApp } from "../store";
import { cn, formatTime, timeAgo } from "../utils";
import { useI18n } from "../i18n/context";
import { localizedBackendText } from "../i18n/backendText";
import { ProviderIcon } from "../components/ProviderIcon";
import { EmptyState, GlassCard, ModalCloseButton, ModalShell, ProgressBar, Segmented, SPRING_SOFT } from "../components/ui";

interface BatchLine {
  url: string;
  status: "pending" | "running" | "ok" | "fail";
  message?: string;
}

export function TransfersPage() {
  const {
    accounts, transfers, providers, monitors, navParams, refreshTransfers, refreshMonitors, toast, providerMeta,
  } = useApp();
  const { t } = useI18n();
  const [tab, setTab] = useState<"batch" | "records" | "monitors">("batch");
  useEffect(() => {
    if (navParams.tab === "monitors" || navParams.tab === "records" || navParams.tab === "batch") {
      setTab(navParams.tab);
    }
  }, [navParams.tab, navParams.nonce]);

  const [text, setText] = useState("");
  const [targetAccountId, setTargetAccountId] = useState("");
  const [targetDir, setTargetDir] = useState("0");
  const [running, setRunning] = useState(false);
  const [lines, setLines] = useState<BatchLine[]>([]);
  const [doneCount, setDoneCount] = useState(0);

  const saveAccounts = accounts.filter((a) => providerMeta(a.provider).capabilities.saveShare);
  useEffect(() => {
    if (!targetAccountId && saveAccounts.length) setTargetAccountId(saveAccounts[0].id);
  }, [saveAccounts, targetAccountId]);

  useEffect(() => {
    if (tab === "monitors") void refreshMonitors();
    if (tab === "records") void refreshTransfers();
  }, [tab, refreshMonitors, refreshTransfers]);

  const runBatch = async () => {
    if (!text.trim()) { toast("warning", t("tr.pasteLinksFirst")); return; }
    if (!targetAccountId) { toast("warning", t("tr.selectTargetFirst")); return; }
    setRunning(true);
    setDoneCount(0);
    let detected: Array<{ url: string }> = [];
    try {
      const d = await api.detectLinks(text);
      detected = d.filter((x) => x.valid).map((x) => ({ url: x.url }));
      if (!detected.length) detected = text.split(/\n+/).map((s) => s.trim()).filter(Boolean).map((url) => ({ url }));
    } catch {
      detected = text.split(/\n+/).map((s) => s.trim()).filter(Boolean).map((url) => ({ url }));
    }
    const initial: BatchLine[] = detected.map((d) => ({ url: d.url, status: "pending" }));
    setLines(initial);

    let okCount = 0;
    for (let i = 0; i < initial.length; i++) {
      setLines((prev) => prev.map((l, idx) => idx === i ? { ...l, status: "running", message: t("tr.parsingShare") } : l));
      try {
        const parsed = await api.parseShare({ text: initial[i].url });
        setLines((prev) => prev.map((l, idx) => idx === i ? { ...l, message: t("tr.savingNow") } : l));
        const res = await api.shareSave({
          parseId: parsed.id,
          fileIds: ["*"],
          targetAccountId,
          targetDir: targetDir.trim() || "0",
        });
        if (!res.ok) throw new Error((res.message ? localizedBackendText(res.message) : "") || t("tr.saveNotSuccess"));
        okCount++;
        setLines((prev) => prev.map((l, idx) => idx === i ? { ...l, status: "ok", message: (res.message ? localizedBackendText(res.message) : "") || t("tr.saveSuccess") } : l));
      } catch (e) {
        setLines((prev) => prev.map((l, idx) => idx === i ? { ...l, status: "fail", message: errorMessage(e) } : l));
      }
      setDoneCount(i + 1);
      setLines((prev) => [...prev]);
    }
    setRunning(false);
    void refreshTransfers();
    toast(okCount === initial.length ? "success" : "warning", t("tr.batchDoneToast", { ok: okCount, total: initial.length }));
  };

  // 监控弹窗
  const [monitorOpen, setMonitorOpen] = useState(false);
  const [mForm, setMForm] = useState({ name: "", url: "", pwd: "", targetAccountId: "", targetDir: "0", intervalMinutes: 60 });
  const [mBusyId, setMBusyId] = useState("");

  const createMonitor = async () => {
    if (!mForm.name.trim() || !mForm.url.trim() || !mForm.targetAccountId) {
      toast("warning", t("tr.fillMonitorFields"));
      return;
    }
    const rule: MonitorRule = {
      id: "",
      name: mForm.name.trim(),
      url: mForm.url.trim(),
      pwd: mForm.pwd.trim() || undefined,
      provider: "unknown",
      targetAccountId: mForm.targetAccountId,
      targetDir: mForm.targetDir || "0",
      intervalMinutes: Math.max(5, mForm.intervalMinutes || 60),
      enabled: true,
      knownFileIds: [],
    };
    try {
      await api.saveMonitor(rule);
      setMonitorOpen(false);
      setMForm({ name: "", url: "", pwd: "", targetAccountId: "", targetDir: "0", intervalMinutes: 60 });
      await refreshMonitors();
      toast("success", t("tr.monitorCreated"));
    } catch (e) {
      toast("error", errorMessage(e));
    }
  };

  return (
    <div className="page-wrap">
      <div className="page-head flex items-center justify-between wrap gap-3">
        <div>
          <div className="eyebrow">TRANSFER AUTOMATION</div>
          <h1 className="page-title">{t("tr.title")}</h1>
          <p className="page-sub">{t("tr.subtitle")}</p>
        </div>
        <Segmented
          value={tab}
          onChange={setTab}
          layoutId="tr-tab"
          options={[
            { value: "batch", label: t("tr.batchSave"), icon: <Zap size={14} /> },
            { value: "records", label: t("tr.recordsCount", { count: transfers.length }) },
            { value: "monitors", label: t("tr.monitorsCount", { count: monitors.length }) },
          ]}
        />
      </div>

      {tab === "batch" && (
        <div className="grid gap-4" style={{ gridTemplateColumns: "minmax(0, 1.25fr) minmax(0, 1fr)" }}>
          <GlassCard className="p-5" sheen>
            <div className="settings-title">{t("tr.pasteTitle")}</div>
            <p className="settings-desc">{t("tr.pasteDesc")}</p>
            <textarea
              className="textarea mt-3"
              rows={9}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={"https://pan.quark.cn/s/xxxx\nhttps://www.123pan.com/s/yyyy\nhttps://www.alipan.com/s/zzzz"}
            />
            <div className="grid grid-cols-2 gap-3 mt-3">
              <div className="field">
                <label className="field-label">{t("tr.targetAccount")}</label>
                <select className="select" value={targetAccountId} onChange={(e) => setTargetAccountId(e.target.value)}>
                  {saveAccounts.length === 0 && <option value="">{t("tr.noSaveAccounts")}</option>}
                  {saveAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{providerMeta(a.provider).shortName} · {a.label}</option>
                  ))}
                </select>
                {saveAccounts.length === 0 && <div className="field-hint">{t("tr.saveAccountHint")}</div>}
              </div>
              <div className="field">
                <label className="field-label">{t("tr.targetDirLabel")}</label>
                <input className="input" value={targetDir} onChange={(e) => setTargetDir(e.target.value)} placeholder="0" />
                <div className="field-hint">{t("tr.targetDirHint")}</div>
              </div>
            </div>
            <div className="flex items-center justify-between mt-4">
              <div className="text-xs text-3">{running ? t("tr.runningProgress", { done: doneCount, total: lines.length }) : t("tr.processedCount", { count: doneCount })}</div>
              <button className="btn btn-primary" onClick={() => void runBatch()} disabled={running}>
                {running ? <RefreshCw size={15} className="spin" /> : <Layers size={15} />}
                {running ? t("tr.batchRunning") : t("tr.startBatch")}
              </button>
            </div>
          </GlassCard>

          <GlassCard className="p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="settings-title">{t("tr.details")}</div>
              {lines.length > 0 && <span className="section-count">{doneCount}/{lines.length}</span>}
            </div>
            {lines.length > 0 && <ProgressBar value={lines.length ? (doneCount / lines.length) * 100 : 0} className="mb-3" />}
            <div style={{ maxHeight: 380, overflowY: "auto" }} className="flex" >
              {lines.length === 0 ? (
                <EmptyState compact icon={<Link2 size={24} />} title={t("tr.waitingStart")} desc={t("tr.waitingStartDesc")} />
              ) : (
                <div className="flex grow" style={{ flexDirection: "column", gap: 8 }}>
                  {lines.map((l, i) => (
                    <div key={i} className="flex items-start gap-2 text-xs glass-soft" style={{ padding: "8px 10px", borderRadius: 12 }}>
                      {l.status === "ok" && <CheckCircle2 size={14} style={{ color: "#34d399", marginTop: 1 }} />}
                      {l.status === "fail" && <XCircle size={14} style={{ color: "#fb7185", marginTop: 1 }} />}
                      {(l.status === "pending" || l.status === "running") && <RefreshCw size={13} className={l.status === "running" ? "spin" : ""} style={{ color: "var(--text-3)", marginTop: 2 }} />}
                      <div style={{ minWidth: 0 }}>
                        <div className="truncate mono">{l.url}</div>
                        {l.message && <div className="text-3 mt-1">{l.message}</div>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {tab === "records" && (
        <GlassCard className="p-5">
          <div className="section-head mb-3">
            <div className="section-title">{t("tr.recentTransferTasks")}</div>
            <button className="icon-btn" onClick={() => void refreshTransfers()} title={t("common.refresh")}><RefreshCw size={15} /></button>
          </div>
          {transfers.length === 0 ? (
            <EmptyState icon={<Layers size={26} />} title={t("tr.noTransferRecords")} desc={t("tr.noTransferRecordsDesc")} />
          ) : (
            <div className="flex" style={{ flexDirection: "column", gap: 10 }}>
              {transfers.map((task) => (
                <div key={task.id} className="glass-soft p-3" style={{ borderRadius: 14 }}>
                  <div className="flex items-center justify-between">
                    <div className="fw-600 text-sm">{task.title}</div>
                    <span className={cn("pill sm", task.status === "completed" ? "green" : task.status === "failed" ? "red" : "blue")}>{task.status === "completed" ? t("status.completed") : task.status === "failed" ? t("status.failed") : t("status.running")}</span>
                  </div>
                  <ProgressBar value={task.progress} className="mt-2" tone={task.status === "failed" ? "red" : task.status === "completed" ? "green" : "accent"} />
                  <div className="text-xs text-2 mt-2 flex justify-between"><span>{localizedBackendText(task.detail || task.error)}</span><span>{timeAgo(task.createdAt)}</span></div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {tab === "monitors" && (
        <GlassCard className="p-5">
          <div className="section-head mb-3">
            <div>
              <div className="section-title">{t("tr.monitorTitle")}</div>
              <div className="text-xs text-3 mt-1">{t("tr.monitorDesc")}</div>
            </div>
            <button className="btn btn-primary btn-sm" onClick={() => { if (!mForm.targetAccountId && saveAccounts[0]) setMForm((f) => ({ ...f, targetAccountId: saveAccounts[0].id })); setMonitorOpen(true); }}>
              <Plus size={14} /> {t("tr.newMonitor")}
            </button>
          </div>
          {monitors.length === 0 ? (
            <EmptyState compact icon={<Clock size={26} />} title={t("tr.noMonitors")} desc={t("tr.noMonitorsDesc")} />
          ) : (
            <table className="data-table">
              <thead><tr><th>{t("common.name")}</th><th>{t("tr.interval")}</th><th>{t("tr.lastStatus")}</th><th>{t("common.status")}</th><th>{t("common.actions")}</th></tr></thead>
              <tbody>
                {monitors.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div className="fw-600">{m.name}</div>
                      <div className="text-xs text-3 truncate mono" style={{ maxWidth: 280 }}>{m.url}</div>
                    </td>
                    <td className="num">{t("tr.everyMinutes", { count: m.intervalMinutes })}</td>
                    <td className="text-xs text-2" style={{ maxWidth: 240 }}>{localizedBackendText(m.lastStatus) || t("tr.notRunYet")}</td>
                    <td>
                      <button className={cn("btn btn-sm", m.enabled ? "btn-primary" : "btn-ghost")} onClick={() => void api.saveMonitor({ ...m, enabled: !m.enabled }).then(() => refreshMonitors())}>
                        {m.enabled ? t("common.enabled") : t("common.disabled")}
                      </button>
                    </td>
                    <td>
                      <div className="flex items-center gap-1">
                        <button className="icon-btn" title={t("tr.runNowOnce")} onClick={async () => {
                          setMBusyId(m.id);
                          try { await api.runMonitor(m.id); await refreshMonitors(); void refreshTransfers(); } catch (e) { toast("error", errorMessage(e)); } finally { setMBusyId(""); }
                        }}><Play size={14} className={mBusyId === m.id ? "spin" : ""} /></button>
                        <button className="icon-btn" title={t("common.delete")} onClick={() => void api.deleteMonitor(m.id).then(() => refreshMonitors())}><Trash2 size={14} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </GlassCard>
      )}

      <ModalShell open={monitorOpen} onClose={() => setMonitorOpen(false)}>
        <div className="modal-head flex items-center justify-between">
          <div className="fw-700">{t("tr.newMonitorRule")}</div>
          <ModalCloseButton onClick={() => setMonitorOpen(false)} />
        </div>
        <div className="modal-body flex" style={{ flexDirection: "column", gap: 12, width: 460, maxWidth: "88vw" }}>
          <div className="field"><label className="field-label">{t("tr.ruleName")}</label><input className="input" value={mForm.name} onChange={(e) => setMForm({ ...mForm, name: e.target.value })} placeholder={t("tr.ruleNamePlaceholder")} /></div>
          <div className="field"><label className="field-label">{t("tr.shareUrl")}</label><input className="input" value={mForm.url} onChange={(e) => setMForm({ ...mForm, url: e.target.value })} placeholder="https://..." /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="field"><label className="field-label">{t("tr.pwdOptional")}</label><input className="input" value={mForm.pwd} onChange={(e) => setMForm({ ...mForm, pwd: e.target.value })} /></div>
            <div className="field"><label className="field-label">{t("tr.intervalMinutes")}</label><input type="number" min={5} className="input" value={mForm.intervalMinutes} onChange={(e) => setMForm({ ...mForm, intervalMinutes: Number(e.target.value) })} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="field">
              <label className="field-label">{t("tr.saveToAccount")}</label>
              <select className="select" value={mForm.targetAccountId} onChange={(e) => setMForm({ ...mForm, targetAccountId: e.target.value })}>
                <option value="">{t("tr.pleaseSelect")}</option>
                {saveAccounts.map((a) => <option key={a.id} value={a.id}>{providerMeta(a.provider).shortName} · {a.label}</option>)}
              </select>
            </div>
            <div className="field"><label className="field-label">{t("tr.targetDir")}</label><input className="input" value={mForm.targetDir} onChange={(e) => setMForm({ ...mForm, targetDir: e.target.value })} /></div>
          </div>
        </div>
        <div className="modal-foot flex justify-between" style={{ justifyContent: "flex-end", gap: 8 }}>
          <button className="btn btn-ghost" onClick={() => setMonitorOpen(false)}>{t("common.cancel")}</button>
          <button className="btn btn-primary" onClick={() => void createMonitor()}>{t("tr.createMonitor")}</button>
        </div>
      </ModalShell>
    </div>
  );
}
