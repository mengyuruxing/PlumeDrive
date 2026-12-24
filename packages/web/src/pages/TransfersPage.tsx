import { useEffect, useState } from "react";
import { motion } from "motion/react";
import {
  CheckCircle2, Clock, Layers, Link2, Play, Plus, RefreshCw, Trash2, XCircle, Zap,
} from "lucide-react";
import type { MonitorRule } from "../../../core/src/types";
import { api, errorMessage } from "../api";
import { useApp } from "../store";
import { cn, formatTime, timeAgo } from "../utils";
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
    if (!text.trim()) { toast("warning", "请先粘贴分享链接"); return; }
    if (!targetAccountId) { toast("warning", "请选择接收转存的网盘账号（需已登录且支持转存）"); return; }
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
      setLines((prev) => prev.map((l, idx) => idx === i ? { ...l, status: "running", message: "解析分享…" } : l));
      try {
        const parsed = await api.parseShare({ text: initial[i].url });
        setLines((prev) => prev.map((l, idx) => idx === i ? { ...l, message: "正在转存…" } : l));
        const res = await api.shareSave({
          parseId: parsed.id,
          fileIds: ["*"],
          targetAccountId,
          targetDir: targetDir.trim() || "0",
        });
        if (!res.ok) throw new Error(res.message || "转存未成功");
        okCount++;
        setLines((prev) => prev.map((l, idx) => idx === i ? { ...l, status: "ok", message: res.message || "转存成功" } : l));
      } catch (e) {
        setLines((prev) => prev.map((l, idx) => idx === i ? { ...l, status: "fail", message: errorMessage(e) } : l));
      }
      setDoneCount(i + 1);
      setLines((prev) => [...prev]);
    }
    setRunning(false);
    void refreshTransfers();
    toast(okCount === initial.length ? "success" : "warning", `批量转存完成：成功 ${okCount} / ${initial.length} 条`);
  };

  // 监控弹窗
  const [monitorOpen, setMonitorOpen] = useState(false);
  const [mForm, setMForm] = useState({ name: "", url: "", pwd: "", targetAccountId: "", targetDir: "0", intervalMinutes: 60 });
  const [mBusyId, setMBusyId] = useState("");

  const createMonitor = async () => {
    if (!mForm.name.trim() || !mForm.url.trim() || !mForm.targetAccountId) {
      toast("warning", "请填写监控名称、分享链接和目标网盘账号");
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
      toast("success", "链接监控规则已创建");
    } catch (e) {
      toast("error", errorMessage(e));
    }
  };

  return (
    <div className="page-wrap">
      <div className="page-head flex items-center justify-between wrap gap-3">
        <div>
          <div className="eyebrow">TRANSFER AUTOMATION</div>
          <h1 className="page-title">批量转存与自动化任务</h1>
          <p className="page-sub">一次粘贴几百条分享链接批量转存到你的网盘，或定时监控分享更新自动入库</p>
        </div>
        <Segmented
          value={tab}
          onChange={setTab}
          layoutId="tr-tab"
          options={[
            { value: "batch", label: "批量转存", icon: <Zap size={14} /> },
            { value: "records", label: `转存记录 (${transfers.length})` },
            { value: "monitors", label: `链接监控 (${monitors.length})` },
          ]}
        />
      </div>

      {tab === "batch" && (
        <div className="grid gap-4" style={{ gridTemplateColumns: "minmax(0, 1.25fr) minmax(0, 1fr)" }}>
          <GlassCard className="p-5" sheen>
            <div className="settings-title">粘贴分享链接（支持混排文案）</div>
            <p className="settings-desc">每行一条链接，或直接粘贴带「提取码」的多段分享文案，系统会自动识别其中的 URL。</p>
            <textarea
              className="textarea mt-3"
              rows={9}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={"https://pan.quark.cn/s/xxxx\nhttps://www.123pan.com/s/yyyy 提取码：abcd\n..."}
            />
            <div className="grid grid-cols-2 gap-3 mt-3">
              <div className="field">
                <label className="field-label">转存目标账号</label>
                <select className="select" value={targetAccountId} onChange={(e) => setTargetAccountId(e.target.value)}>
                  {saveAccounts.length === 0 && <option value="">暂无支持转存的已登录账号</option>}
                  {saveAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{providerMeta(a.provider).shortName} · {a.label}</option>
                  ))}
                </select>
                {saveAccounts.length === 0 && <div className="field-hint">需先在「账号中心」登录夸克、123、115 或百度账号</div>}
              </div>
              <div className="field">
                <label className="field-label">目标目录（目录 ID 或路径）</label>
                <input className="input" value={targetDir} onChange={(e) => setTargetDir(e.target.value)} placeholder="0 或 /" />
                <div className="field-hint">夸克/123 根目录为 0；百度填路径如 /</div>
              </div>
            </div>
            <div className="flex items-center justify-between mt-4">
              <div className="text-xs text-3">{running ? `正在执行 ${doneCount} / ${lines.length}` : `共 ${doneCount} 条已处理`}</div>
              <button className="btn btn-primary" onClick={() => void runBatch()} disabled={running}>
                {running ? <RefreshCw size={15} className="spin" /> : <Layers size={15} />}
                {running ? "批量转存执行中…" : "开始批量转存"}
              </button>
            </div>
          </GlassCard>

          <GlassCard className="p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="settings-title">执行明细</div>
              {lines.length > 0 && <span className="section-count">{doneCount}/{lines.length}</span>}
            </div>
            {lines.length > 0 && <ProgressBar value={lines.length ? (doneCount / lines.length) * 100 : 0} className="mb-3" />}
            <div style={{ maxHeight: 380, overflowY: "auto" }} className="flex" >
              {lines.length === 0 ? (
                <EmptyState compact icon={<Link2 size={24} />} title="等待开始" desc="开始后将逐条显示解析与转存进度" />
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
            <div className="section-title">最近转存任务</div>
            <button className="icon-btn" onClick={() => void refreshTransfers()} title="刷新"><RefreshCw size={15} /></button>
          </div>
          {transfers.length === 0 ? (
            <EmptyState icon={<Layers size={26} />} title="暂无转存记录" desc="从极速解析里点击「转存到我的网盘」或运行批量转存后会出现在这里" />
          ) : (
            <div className="flex" style={{ flexDirection: "column", gap: 10 }}>
              {transfers.map((t) => (
                <div key={t.id} className="glass-soft p-3" style={{ borderRadius: 14 }}>
                  <div className="flex items-center justify-between">
                    <div className="fw-600 text-sm">{t.title}</div>
                    <span className={cn("pill sm", t.status === "completed" ? "green" : t.status === "failed" ? "red" : "blue")}>{t.status}</span>
                  </div>
                  <ProgressBar value={t.progress} className="mt-2" tone={t.status === "failed" ? "red" : t.status === "completed" ? "green" : "accent"} />
                  <div className="text-xs text-2 mt-2 flex justify-between"><span>{t.detail || t.error}</span><span>{timeAgo(t.createdAt)}</span></div>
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
              <div className="section-title">分享链接监控</div>
              <div className="text-xs text-3 mt-1">按设定间隔自动检测分享目录是否有新文件，发现更新自动转存到指定目录</div>
            </div>
            <button className="btn btn-primary btn-sm" onClick={() => { if (!mForm.targetAccountId && saveAccounts[0]) setMForm((f) => ({ ...f, targetAccountId: saveAccounts[0].id })); setMonitorOpen(true); }}>
              <Plus size={14} /> 新建监控
            </button>
          </div>
          {monitors.length === 0 ? (
            <EmptyState compact icon={<Clock size={26} />} title="还没有监控规则" desc="适合追更博主分享、字幕组更新目录" />
          ) : (
            <table className="data-table">
              <thead><tr><th>名称</th><th>间隔</th><th>上次状态</th><th>启用</th><th>操作</th></tr></thead>
              <tbody>
                {monitors.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div className="fw-600">{m.name}</div>
                      <div className="text-xs text-3 truncate mono" style={{ maxWidth: 280 }}>{m.url}</div>
                    </td>
                    <td className="num">每 {m.intervalMinutes} 分钟</td>
                    <td className="text-xs text-2" style={{ maxWidth: 240 }}>{m.lastStatus || "尚未运行"}</td>
                    <td>
                      <button className={cn("btn btn-sm", m.enabled ? "btn-primary" : "btn-ghost")} onClick={() => void api.saveMonitor({ ...m, enabled: !m.enabled }).then(() => refreshMonitors())}>
                        {m.enabled ? "已启用" : "已停用"}
                      </button>
                    </td>
                    <td>
                      <div className="flex items-center gap-1">
                        <button className="icon-btn" title="立即运行一次" onClick={async () => {
                          setMBusyId(m.id);
                          try { await api.runMonitor(m.id); await refreshMonitors(); void refreshTransfers(); } catch (e) { toast("error", errorMessage(e)); } finally { setMBusyId(""); }
                        }}><Play size={14} className={mBusyId === m.id ? "spin" : ""} /></button>
                        <button className="icon-btn" title="删除" onClick={() => void api.deleteMonitor(m.id).then(() => refreshMonitors())}><Trash2 size={14} /></button>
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
          <div className="fw-700">新建链接监控规则</div>
          <ModalCloseButton onClick={() => setMonitorOpen(false)} />
        </div>
        <div className="modal-body flex" style={{ flexDirection: "column", gap: 12, width: 460, maxWidth: "88vw" }}>
          <div className="field"><label className="field-label">规则名称</label><input className="input" value={mForm.name} onChange={(e) => setMForm({ ...mForm, name: e.target.value })} placeholder="例如：每日剧集更新" /></div>
          <div className="field"><label className="field-label">分享链接 URL</label><input className="input" value={mForm.url} onChange={(e) => setMForm({ ...mForm, url: e.target.value })} placeholder="https://..." /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="field"><label className="field-label">提取码（可选）</label><input className="input" value={mForm.pwd} onChange={(e) => setMForm({ ...mForm, pwd: e.target.value })} /></div>
            <div className="field"><label className="field-label">检查间隔（分钟）</label><input type="number" min={5} className="input" value={mForm.intervalMinutes} onChange={(e) => setMForm({ ...mForm, intervalMinutes: Number(e.target.value) })} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="field">
              <label className="field-label">转存到账号</label>
              <select className="select" value={mForm.targetAccountId} onChange={(e) => setMForm({ ...mForm, targetAccountId: e.target.value })}>
                <option value="">请选择</option>
                {saveAccounts.map((a) => <option key={a.id} value={a.id}>{providerMeta(a.provider).shortName} · {a.label}</option>)}
              </select>
            </div>
            <div className="field"><label className="field-label">目标目录</label><input className="input" value={mForm.targetDir} onChange={(e) => setMForm({ ...mForm, targetDir: e.target.value })} /></div>
          </div>
        </div>
        <div className="modal-foot flex justify-between" style={{ justifyContent: "flex-end", gap: 8 }}>
          <button className="btn btn-ghost" onClick={() => setMonitorOpen(false)}>取消</button>
          <button className="btn btn-primary" onClick={() => void createMonitor()}>创建监控</button>
        </div>
      </ModalShell>
    </div>
  );
}
