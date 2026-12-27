import { useEffect, useState } from "react";
import {
  AlertTriangle, CheckCircle2, Download, ExternalLink, FolderOpen, Globe, HardDrive, Info, Loader2, Network, Palette, RefreshCw, ShieldCheck, Sparkles,
} from "lucide-react";
import type { AppSettings } from "../../../core/src/types";
import { api, errorMessage, type UpdateInfo } from "../api";
import { useApp } from "../store";
import { cn, copyText, getDesktop } from "../utils";
import { useI18n } from "../i18n/context";
import type { MessageKey, TranslateParams } from "../i18n/core";
import {
  localizeAutoUpdateReason,
  localizeUpdateBackendError,
  localizeUpdateCaughtError,
  localizeUpdateSourceLabel,
  localizeUpdateSourceName,
  localizeUpdateStage,
} from "../i18n/updateCopy";
import { BrandLogo } from "../components/BrandLogo";
import { GlassCard, Segmented, Toggle } from "../components/ui";

const ACCENTS: Array<{ id: AppSettings["accent"]; labelKey: MessageKey; colors: string[] }> = [
  { id: "aurora", labelKey: "settings.accentAurora", colors: ["#38bdf8", "#6366f1", "#a855f7"] },
  { id: "sky", labelKey: "settings.accentSky", colors: ["#67e8f9", "#0ea5e9", "#2563eb"] },
  { id: "violet", labelKey: "settings.accentViolet", colors: ["#c084fc", "#8b5cf6", "#ec4899"] },
  { id: "peach", labelKey: "settings.accentPeach", colors: ["#fdba74", "#fb7185", "#f472b6"] },
  { id: "emerald", labelKey: "settings.accentEmerald", colors: ["#6ee7b7", "#10b981", "#0d9488"] },
];

export function ToolsPage() {
  const { settings, saveSettings, webdav, refreshWebdav, overview, motionEnabled, setMotionEnabled, toast } = useApp();
  const { t, locale, locales, localeLabels, setLocale } = useI18n();
  const [dlDir, setDlDir] = useState(settings.downloadDir);
  const [threads, setThreads] = useState(settings.threadCount);
  const [concurrency, setConcurrency] = useState(settings.maxConcurrentTasks);
  const [chunkMb, setChunkMb] = useState(settings.chunkSizeMb);
  const [timeoutSec, setTimeoutSec] = useState(settings.timeoutSeconds);
  const [proxy, setProxy] = useState(settings.proxy || "");
  const [allowPrivate, setAllowPrivate] = useState(settings.allowPrivateDirect === true);

  const [davHost, setDavHost] = useState(settings.webdav.host);
  const [davPort, setDavPort] = useState(settings.webdav.port);
  const [davUser, setDavUser] = useState(settings.webdav.username);
  const [davPass, setDavPass] = useState(settings.webdav.password);

  // 按字段同步服务器设置，避免仅切换界面语言/其它设置时覆盖本页尚未保存的编辑
  useEffect(() => { setDlDir(settings.downloadDir); }, [settings.downloadDir]);
  useEffect(() => { setThreads(settings.threadCount); }, [settings.threadCount]);
  useEffect(() => { setConcurrency(settings.maxConcurrentTasks); }, [settings.maxConcurrentTasks]);
  useEffect(() => { setChunkMb(settings.chunkSizeMb); }, [settings.chunkSizeMb]);
  useEffect(() => { setTimeoutSec(settings.timeoutSeconds); }, [settings.timeoutSeconds]);
  useEffect(() => { setProxy(settings.proxy || ""); }, [settings.proxy]);
  useEffect(() => { setAllowPrivate(settings.allowPrivateDirect === true); }, [settings.allowPrivateDirect]);
  useEffect(() => { setDavHost(settings.webdav.host); }, [settings.webdav.host]);
  useEffect(() => { setDavPort(settings.webdav.port); }, [settings.webdav.port]);
  useEffect(() => { setDavUser(settings.webdav.username); }, [settings.webdav.username]);
  useEffect(() => { setDavPass(settings.webdav.password); }, [settings.webdav.password]);

  const pickDir = async () => {
    const d = getDesktop();
    if (d) {
      const p = await d.pickDirectory(dlDir);
      if (p) { setDlDir(p); void saveSettings({ downloadDir: p }); }
    } else {
      toast("info", t("settings.browserPathHint"));
    }
  };

  const saveEngine = () => {
    void saveSettings({ downloadDir: dlDir.trim(), threadCount: threads, maxConcurrentTasks: concurrency, chunkSizeMb: chunkMb, timeoutSeconds: timeoutSec, proxy: proxy.trim(), allowPrivateDirect: allowPrivate });
  };

  const saveDavConfig = async () => {
    await saveSettings({ webdav: { ...settings.webdav, host: davHost.trim(), port: Number(davPort) || 19090, username: davUser, password: davPass } }, { toast: t("settings.davSaved") });
    await refreshWebdav();
  };

  return (
    <div className="page-wrap">
      <div className="page-head">
        <div className="eyebrow">SETTINGS & EXTENSIONS</div>
        <h1 className="page-title">{t("nav.tools")}</h1>
        <p className="page-sub">{t("settings.subtitle")}</p>
      </div>

      <div className="settings-grid">
        <GlassCard className="settings-card p-5">
          <div className="flex items-center gap-2 settings-title"><Globe size={17} /> {t("lang.title")}</div>
          <p className="settings-desc">{t("lang.desc")}</p>
          <div className="field mt-3">
            <label className="field-label">{t("lang.label")}</label>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 8 }}>
              {locales.map((l) => {
                const active = locale === l;
                return (
                  <button
                    key={l}
                    type="button"
                    data-language-option={l}
                    aria-pressed={active}
                    className={cn("btn btn-sm", active ? "btn-primary" : "btn-ghost")}
                    style={{ justifyContent: "flex-start", whiteSpace: "nowrap" }}
                    onClick={() => setLocale(l)}
                  >
                    {active && <span style={{ fontSize: 11 }}>✓</span>}
                    {localeLabels[l]}
                  </button>
                );
              })}
            </div>
            <div className="field-hint mt-2">{t("lang.syncHint")}</div>
          </div>
        </GlassCard>

        <UpdateCard />

        <GlassCard className="settings-card p-5">
          <div className="flex items-center gap-2 settings-title"><HardDrive size={17} /> {t("settings.engineTitle")}</div>
          <p className="settings-desc">{t("settings.engineDesc")}</p>
          <div className="field mt-3">
            <label className="field-label">{t("common.defaultDir")}</label>
            <div className="flex items-center gap-2">
              <input className="input grow" value={dlDir} onChange={(e) => setDlDir(e.target.value)} placeholder={t("settings.dirPlaceholder")} />
              <button className="btn btn-ghost btn-sm" onClick={() => void pickDir()}><FolderOpen size={14} /> {t("settings.pick")}</button>
            </div>
          </div>
          <div className="slider-row mt-3">
            <div className="field-label">{t("settings.threadsLabel")} <span className="slider-val num">{threads}</span></div>
            <input className="range" type="range" min={1} max={32} value={threads} onChange={(e) => setThreads(Number(e.target.value))} />
          </div>
          <div className="slider-row">
            <div className="field-label">{t("settings.concurrentLabel")} <span className="slider-val num">{concurrency}</span></div>
            <input className="range" type="range" min={1} max={8} value={concurrency} onChange={(e) => setConcurrency(Number(e.target.value))} />
          </div>
          <div className="grid grid-cols-2 gap-3 mt-2">
            <div className="field"><label className="field-label">{t("settings.chunkSize")}</label><input className="input" type="number" min={1} max={128} value={chunkMb} onChange={(e) => setChunkMb(Number(e.target.value))} /></div>
            <div className="field"><label className="field-label">{t("settings.timeout")}</label><input className="input" type="number" min={5} max={180} value={timeoutSec} onChange={(e) => setTimeoutSec(Number(e.target.value))} /></div>
          </div>
          <div className="field mt-2">
            <label className="field-label">{t("settings.proxyLabel")}</label>
            <input className="input" value={proxy} onChange={(e) => setProxy(e.target.value)} placeholder={t("settings.proxyPlaceholder")} />
          </div>
          <div className="flex items-center justify-between mt-3 gap-3">
            <div>
              <div className="field-label">{t("settings.privateTitle")}</div>
              <div className="text-xs text-3 mt-1">{t("settings.privateDesc")}</div>
            </div>
            <Toggle checked={allowPrivate} onChange={setAllowPrivate} />
          </div>
          <button className="btn btn-primary mt-4" onClick={saveEngine}>{t("settings.saveDownload")}</button>
        </GlassCard>

        <GlassCard className="settings-card p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 settings-title"><Network size={17} /> {t("settings.davTitle")}</div>
            <Toggle checked={webdav?.enabled ?? settings.webdav.enabled} onChange={(next) => void api.toggleWebdav(next).then(() => { refreshWebdav(); return refreshSettingsSafe(); }).catch((e) => toast("error", errorMessage(e)))} />
          </div>
          <p className="settings-desc">{t("settings.davDesc")}</p>
          {webdav?.url && (
            <div className="mcp-url-box mt-3 flex items-center justify-between">
              <code className="mono text-xs">{webdav.url}</code>
              <button className="btn btn-sm btn-ghost" onClick={() => void copyText(webdav.url!)}>{t("common.copy")}</button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 mt-3">
            <div className="field"><label className="field-label">{t("settings.listenHost")}</label><input className="input" value={davHost} onChange={(e) => setDavHost(e.target.value)} /></div>
            <div className="field"><label className="field-label">{t("settings.port")}</label><input className="input" type="number" value={davPort} onChange={(e) => setDavPort(Number(e.target.value))} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3 mt-2">
            <div className="field"><label className="field-label">{t("settings.username")}</label><input className="input" value={davUser} onChange={(e) => setDavUser(e.target.value)} /></div>
            <div className="field"><label className="field-label">{t("settings.password")}</label><input className="input" type="password" value={davPass} onChange={(e) => setDavPass(e.target.value)} /></div>
          </div>
          <button className="btn btn-primary mt-3" onClick={() => void saveDavConfig()}>{t("settings.saveDav")}</button>
          <div className="text-xs text-3 mt-3">
            {t("settings.davMountHint")}
          </div>
        </GlassCard>

        <GlassCard className="settings-card p-5">
          <div className="flex items-center gap-2 settings-title"><Palette size={17} /> {t("settings.appearanceTitle")}</div>
          <p className="settings-desc">{t("settings.appearanceDesc")}</p>
          <div className="field mt-3">
            <label className="field-label">{t("settings.themeLabel")}</label>
            <Segmented
              full
              layoutId="settings-theme"
              value={settings.theme}
              onChange={(theme) => void saveSettings({ theme })}
              options={[
                { value: "dark", label: t("settings.themeDark") },
                { value: "light", label: t("settings.themeLight") },
                { value: "system", label: t("settings.themeSystem") },
              ]}
            />
          </div>
          <div className="field mt-3">
            <label className="field-label">{t("settings.accentLabel")}</label>
            <div className="swatch-row">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  title={t(a.labelKey)}
                  className={"swatch" + (settings.accent === a.id ? " active" : "")}
                  style={{ background: `linear-gradient(135deg, ${a.colors.join(",")})` }}
                  onClick={() => void saveSettings({ accent: a.id })}
                />
              ))}
            </div>
          </div>
          <div className="slider-row mt-3">
            <div className="field-label">{t("settings.glassIntensity")} <span className="slider-val num">{settings.glassIntensity.toFixed(2)}</span></div>
            <input
              className="range" type="range" min={0.6} max={1.4} step={0.05} value={settings.glassIntensity}
              onChange={(e) => void saveSettings({ glassIntensity: Number(e.target.value) }, { toast: false })}
            />
          </div>
          <div className="flex items-center justify-between mt-3 glass-soft p-3" style={{ borderRadius: 14 }}>
            <div className="flex items-center gap-2 text-sm"><Sparkles size={15} /> {t("settings.motionToggle")}</div>
            <Toggle checked={motionEnabled} onChange={setMotionEnabled} />
          </div>
        </GlassCard>

        <GlassCard className="settings-card p-5">
          <div className="flex items-center gap-3 about-logo-row">
            <BrandLogo size={44} glow />
            <div>
              <div className="fw-700 text-base">{t("settings.appName")}</div>
              <div className="text-xs text-3">{t("settings.versionLine", { version: overview?.version || "0.3.2" })}</div>
            </div>
          </div>
          <div className="kv-grid mt-4 text-xs">
            <span className="text-3">{t("settings.runtime")}</span><span className="mono">{overview?.isElectron ? t("settings.runtimeDesktop") : t("settings.runtimeWeb")} · {overview?.platform || "win32"}</span>
            <span className="text-3">{t("settings.dataDir")}</span><span className="mono truncate">{overview?.dataDir || "~/.plumedrive"}</span>
            <span className="text-3">{t("settings.supportedStorage")}</span><span>{t("settings.supportedStorageVal", { count: overview?.providerCount || 12 })}</span>
          </div>
          <div className="divider my-3" />
          <div className="flex items-start gap-2 text-xs text-2">
            <Info size={14} className="shrink-0" style={{ marginTop: 2 }} />
            <div>
              {t("settings.aboutBody")}
            </div>
          </div>
          <div className="flex items-start gap-2 text-xs text-3 mt-2">
            <ShieldCheck size={14} className="shrink-0" style={{ marginTop: 2 }} />
            <div>{t("settings.securityBody")}</div>
          </div>
        </GlassCard>
      </div>
    </div>
  );
}

// 辅助：轻量刷新 settings
async function refreshSettingsSafe() {
  return true;
}

function updateModeText(mode: UpdateInfo["mode"], t: (key: MessageKey, params?: TranslateParams) => string): string {
  switch (mode) {
    case "portable": return t("settings.updateModePortable");
    case "installed": return t("settings.updateModeInstalled");
    case "source": return t("settings.updateModeSource");
    case "dev": return t("settings.updateModeDev");
    default: return t("settings.updateModeUnsupported");
  }
}

/** 版本与在线更新卡片：多源检查 Release，Windows 便携版自动测速选镜像 + 强校验 SHA-256 后一键更新并自动重启 */
function UpdateCard() {
  const { overview, toast, settings, saveSettings } = useApp();
  const { t, locale } = useI18n();
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [live, setLive] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState("");
  const [mirrorSel, setMirrorSel] = useState<"auto" | "official" | "custom">("auto");
  const [customMirror, setCustomMirror] = useState("");
  const [savingMirror, setSavingMirror] = useState(false);

  const currentVersion = info?.currentVersion || overview?.version || "0.3.2";
  const view = live || info;
  const savedMirror = settings.updateMirror || "auto";

  useEffect(() => {
    if (savedMirror === "auto" || savedMirror === "official") {
      setMirrorSel(savedMirror);
      setCustomMirror("");
    } else {
      setMirrorSel("custom");
      setCustomMirror(savedMirror);
    }
  }, [savedMirror]);

  const runCheck = async (force = false) => {
    setChecking(true);
    setError("");
    try {
      const res = await api.updateCheck(force);
      setInfo(res.updateInfo);
      if (res.updateInfo.error) setError(localizeUpdateBackendError(res.updateInfo.error, locale));
    } catch (e) {
      setError(localizeUpdateCaughtError(errorMessage(e), locale));
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void runCheck(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openReleases = () => {
    const url = info?.releaseUrl || "https://github.com/mengyuruxing/PlumeDrive/releases/latest";
    const desktop = getDesktop();
    if (desktop?.openExternal) {
      void desktop.openExternal(url).catch(() => window.open(url, "_blank", "noopener,noreferrer"));
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const saveMirrorPref = async () => {
    const value = mirrorSel === "custom" ? customMirror.trim() : mirrorSel;
    if (mirrorSel === "custom" && !value) {
      toast("error", t("settings.mirrorEmpty"));
      return;
    }
    setSavingMirror(true);
    try {
      const saved = await saveSettings({ updateMirror: value }, { toast: t("settings.mirrorSaved") });
      if (!saved) {
        // 保存失败（例如非 HTTPS 地址）时给出明确提示
        setError(t("settings.mirrorSaveFailed"));
      }
    } finally {
      setSavingMirror(false);
    }
  };

  const applyUpdate = async () => {
    if (!info || applying || restarting) return;
    const targetVersion = info.latestVersion;
    const ok = window.confirm(
      t("settings.confirmUpdateMessage", { version: targetVersion }),
    );
    if (!ok) return;
    setApplying(true);
    setError("");
    setLive(info);
    const poll = window.setInterval(async () => {
      try {
        const res = await api.updateStatus();
        setLive(res.updateInfo);
      } catch {
        /* 重启期间接口暂时不可用，继续等待 */
      }
    }, 900);
    try {
      const res = await api.updateApply();
      window.clearInterval(poll);
      setRestarting(true);
      toast("success", res.mirrorUsed ? t("settings.updateAppliedRestartingMirror", { version: res.version, mirror: localizeUpdateSourceName(res.mirrorUsed, locale) }) : t("settings.updateAppliedRestarting", { version: res.version }));
      const deadline = Date.now() + 180000;
      const target = res.version;
      while (Date.now() < deadline) {
        await new Promise((r) => window.setTimeout(r, 1500));
        try {
          const h = await api.health();
          if (h.version === target) {
            window.location.reload();
            return;
          }
        } catch {
          /* 重启期间后端暂时不可用，继续等待新窗口 / 新版本 */
        }
      }
      setRestarting(false);
      setApplying(false);
      setLive(null);
      setError(t("settings.updateRestartTimeout"));
    } catch (e) {
      window.clearInterval(poll);
      setApplying(false);
      setLive(null);
      setError(localizeUpdateCaughtError(errorMessage(e), locale));
      try {
        const s = await api.updateStatus();
        setInfo(s.updateInfo);
      } catch { /* ignore */ }
    }
  };

  const busy = checking || applying || restarting;
  const stageText = applying || restarting ? localizeUpdateStage(view?.stage || "", locale) : "";
  const pct = typeof view?.progress === "number" ? Math.max(0, Math.min(100, view.progress)) : null;
  const mb = (b?: number) => (Number(b || 0) / (1024 * 1024)).toFixed(1);
  const spd = view?.speedBps ? `${(view.speedBps / (1024 * 1024)).toFixed(1)} MB/s` : "";
  const lastResult = view?.lastResult || info?.lastResult;
  const lastFailedMessage = lastResult?.state === "failed"
    ? (lastResult.message ? localizeUpdateBackendError(lastResult.message, locale) : t("common.unknownError"))
    : "";
  const autoUpdateReasonText = info && !info.canAutoUpdate && info.updateAvailable
    ? (localizeAutoUpdateReason(info.mode, info.autoUpdateReason, locale) || t("settings.noAutoUpdateFallback"))
    : "";
  const digestUntrusted = Boolean(info?.updateAvailable && info.hasPackageAsset && info.assetDigestTrusted === false);

  return (
    <GlassCard className="settings-card p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 settings-title">
          <RefreshCw size={17} className={checking ? "animate-spin" : ""} /> {t("settings.updateTitle")}
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => void runCheck(true)} disabled={busy}>
          {checking ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} {checking ? t("settings.checking") : t("settings.checkUpdate")}
        </button>
      </div>
      <p className="settings-desc">{t("settings.updateDesc")}</p>

      <div className="kv-grid mt-3 text-xs">
        <span className="text-3">{t("settings.currentVersion")}</span>
        <span className="mono">v{currentVersion}{info ? ` · ${updateModeText(info.mode, t)}` : ""}</span>
        <span className="text-3">{t("settings.latestVersion")}</span>
        <span className="mono">
          {info?.latestVersion ? `v${info.latestVersion}` : checking ? t("settings.checking") : "—"}
          {info?.updateAvailable ? (
            <span style={{ marginLeft: 8, color: "#38bdf8" }}>{t("settings.newVersionFound")}</span>
          ) : info?.latestVersion && !info.error ? (
            <span className="text-3" style={{ marginLeft: 8 }}>{t("settings.upToDate")}</span>
          ) : null}
        </span>
        {info?.updateAvailable && info.assetName ? (
          <>
            <span className="text-3">{t("settings.packageAsset")}</span>
            <span className="mono truncate" title={info.assetName}>{info.assetName}</span>
          </>
        ) : null}
        {info?.sourceLabel ? (
          <>
            <span className="text-3">{t("settings.versionSource")}</span>
            <span className="text-3">{localizeUpdateSourceLabel(info.sourceLabel, locale)}</span>
          </>
        ) : null}
      </div>

      {info?.updateAvailable && info.releaseNotes ? (
        <div className="glass-soft mt-3 p-3 text-xs" style={{ borderRadius: 12, maxHeight: 130, overflow: "auto", whiteSpace: "pre-wrap" }}>
          {info.releaseNotes}
        </div>
      ) : null}

      {digestUntrusted ? (
        <div className="glass-soft mt-3 p-3 text-xs flex items-start gap-2" style={{ borderRadius: 12 }}>
          <AlertTriangle size={14} className="shrink-0" style={{ marginTop: 2 }} />
          <div>{t("settings.digestUntrusted")}</div>
        </div>
      ) : null}

      {error ? (
        <div className="mt-3 text-xs flex items-start gap-2" style={{ color: "#f87171" }}>
          <AlertTriangle size={14} className="shrink-0" style={{ marginTop: 2 }} />
          <div>{error}</div>
        </div>
      ) : null}

      {stageText ? (
        <div className="mt-3">
          <div className="text-xs flex items-center gap-2 text-2">
            <Loader2 size={14} className="animate-spin" />
            <span>{stageText}</span>
          </div>
          <div className="glass-soft mt-2" style={{ borderRadius: 999, height: 8, overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${pct !== null ? pct : 8}%`, background: "#38bdf8", transition: "width .25s" }} />
          </div>
          <div className="text-xs text-3 mt-1">
            {pct !== null ? `${pct}% · ` : ""}{mb(view?.downloadedBytes)}{view?.totalBytes ? `/${mb(view.totalBytes)}` : ""} MB{spd ? ` · ${spd}` : ""}{view?.mirrorUsed ? ` · ${t("settings.mirrorUsedLabel", { source: localizeUpdateSourceName(view.mirrorUsed, locale) })}` : ""}
          </div>
        </div>
      ) : null}

      {lastResult && lastResult.state !== "installing" ? (
        <div className="mt-3 text-xs" style={{ color: lastResult.state === "failed" ? "#f87171" : "var(--text-3, #94a3b8)" }}>
          {lastResult.state === "failed"
            ? t("settings.lastUpdateFailed", { message: lastFailedMessage })
            : lastResult.version ? t("settings.lastUpdateDoneVer", { version: lastResult.version }) : t("settings.lastUpdateDone")}
        </div>
      ) : null}

      {info && !info.canAutoUpdate && info.updateAvailable ? (
        <div className="glass-soft mt-3 p-3 text-xs flex items-start gap-2" style={{ borderRadius: 12 }}>
          <AlertTriangle size={14} className="shrink-0" style={{ marginTop: 2 }} />
          <div>{autoUpdateReasonText}</div>
        </div>
      ) : null}

      {info && info.canAutoUpdate && info.updateAvailable && !info.hasPackageAsset ? (
        <div className="glass-soft mt-3 p-3 text-xs flex items-start gap-2" style={{ borderRadius: 12 }}>
          <AlertTriangle size={14} className="shrink-0" style={{ marginTop: 2 }} />
          <div>{t("settings.noAssetFallback")}</div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 mt-4">
        {info?.updateAvailable && info.canAutoUpdate && info.hasPackageAsset && !digestUntrusted ? (
          <button className="btn btn-primary" onClick={() => void applyUpdate()} disabled={busy}>
            {applying || restarting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            {restarting ? t("settings.restartingNow") : applying ? t("settings.applyingNow") : t("settings.oneClickUpdate", { version: info.latestVersion })}
          </button>
        ) : null}
        <button className="btn btn-ghost btn-sm" onClick={openReleases}>
          <ExternalLink size={14} /> {t("settings.viewReleases")}
        </button>
      </div>

      <div className="glass-soft mt-4 p-3" style={{ borderRadius: 12 }}>
        <div className="text-xs text-2" style={{ marginBottom: 6 }}>{t("settings.mirrorPrefLabel")}</div>
        <div className="flex flex-wrap items-center gap-2">
          <select className="select" value={mirrorSel} onChange={(e) => setMirrorSel(e.target.value as "auto" | "official" | "custom")} disabled={busy || savingMirror} style={{ minWidth: 180 }}>
            <option value="auto">{t("settings.mirrorAuto")}</option>
            <option value="official">{t("settings.mirrorOfficial")}</option>
            <option value="custom">{t("settings.mirrorCustom")}</option>
          </select>
          {mirrorSel === "custom" ? (
            <input className="input grow" value={customMirror} onChange={(e) => setCustomMirror(e.target.value)} placeholder={t("settings.mirrorPlaceholder")} disabled={busy || savingMirror} />
          ) : null}
          <button className="btn btn-ghost btn-sm" onClick={() => void saveMirrorPref()} disabled={busy || savingMirror || mirrorSel === savedMirror && (mirrorSel !== "custom" || customMirror === savedMirror)}>
            {savingMirror ? <Loader2 size={14} className="animate-spin" /> : null} {t("settings.saveMirror")}
          </button>
        </div>
        <div className="text-xs text-3 mt-2">{t("settings.mirrorNote")}</div>
      </div>

      <div className="flex items-start gap-2 text-xs text-3 mt-3">
        <CheckCircle2 size={14} className="shrink-0" style={{ marginTop: 2 }} />
        <div>{t("settings.updateSafetyNote")}</div>
      </div>
    </GlassCard>
  );
}
