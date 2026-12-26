import { useEffect, useState } from "react";
import {
  AlertTriangle, CheckCircle2, Download, ExternalLink, FolderOpen, Globe, HardDrive, Info, Loader2, Network, Palette, RefreshCw, ShieldCheck, Sparkles,
} from "lucide-react";
import type { AppSettings } from "../../../core/src/types";
import { api, errorMessage, type UpdateInfo } from "../api";
import { useApp } from "../store";
import { copyText, getDesktop } from "../utils";
import { BrandLogo } from "../components/BrandLogo";
import { GlassCard, Segmented, Toggle } from "../components/ui";

const ACCENTS: Array<{ id: AppSettings["accent"]; label: string; colors: string[] }> = [
  { id: "aurora", label: "极光", colors: ["#38bdf8", "#6366f1", "#a855f7"] },
  { id: "sky", label: "天青", colors: ["#67e8f9", "#0ea5e9", "#2563eb"] },
  { id: "violet", label: "紫罗兰", colors: ["#c084fc", "#8b5cf6", "#ec4899"] },
  { id: "peach", label: "蜜桃", colors: ["#fdba74", "#fb7185", "#f472b6"] },
  { id: "emerald", label: "翡翠", colors: ["#6ee7b7", "#10b981", "#0d9488"] },
];

export function ToolsPage() {
  const { settings, saveSettings, webdav, refreshWebdav, overview, motionEnabled, setMotionEnabled, toast } = useApp();
  const [dlDir, setDlDir] = useState(settings.downloadDir);
  const [threads, setThreads] = useState(settings.threadCount);
  const [concurrency, setConcurrency] = useState(settings.maxConcurrentTasks);
  const [chunkMb, setChunkMb] = useState(settings.chunkSizeMb);
  const [timeoutSec, setTimeoutSec] = useState(settings.timeoutSeconds);
  const [proxy, setProxy] = useState(settings.proxy || "");

  const [davHost, setDavHost] = useState(settings.webdav.host);
  const [davPort, setDavPort] = useState(settings.webdav.port);
  const [davUser, setDavUser] = useState(settings.webdav.username);
  const [davPass, setDavPass] = useState(settings.webdav.password);

  useEffect(() => {
    setDlDir(settings.downloadDir);
    setThreads(settings.threadCount);
    setConcurrency(settings.maxConcurrentTasks);
    setChunkMb(settings.chunkSizeMb);
    setTimeoutSec(settings.timeoutSeconds);
    setProxy(settings.proxy || "");
    setDavHost(settings.webdav.host);
    setDavPort(settings.webdav.port);
    setDavUser(settings.webdav.username);
    setDavPass(settings.webdav.password);
  }, [settings]);

  const pickDir = async () => {
    const d = getDesktop();
    if (d) {
      const p = await d.pickDirectory(dlDir);
      if (p) { setDlDir(p); void saveSettings({ downloadDir: p }); }
    } else {
      toast("info", "浏览器模式下请直接在输入框填写本机绝对路径后点击保存");
    }
  };

  const saveEngine = () => {
    void saveSettings({ downloadDir: dlDir.trim(), threadCount: threads, maxConcurrentTasks: concurrency, chunkSizeMb: chunkMb, timeoutSeconds: timeoutSec, proxy: proxy.trim() });
  };

  const saveDavConfig = async () => {
    await saveSettings({ webdav: { ...settings.webdav, host: davHost.trim(), port: Number(davPort) || 19090, username: davUser, password: davPass } }, { toast: "WebDAV 配置已保存" });
    await refreshWebdav();
  };

  return (
    <div className="page-wrap">
      <div className="page-head">
        <div className="eyebrow">SETTINGS & EXTENSIONS</div>
        <h1 className="page-title">扩展与设置</h1>
        <p className="page-sub">所有配置保存在你本机的加密配置库中，修改即时生效</p>
      </div>

      <div className="settings-grid">
        <UpdateCard />

        <GlassCard className="settings-card p-5">
          <div className="flex items-center gap-2 settings-title"><HardDrive size={17} /> 下载引擎设置</div>
          <p className="settings-desc">调整下载保存位置、分片并发与代理网络</p>
          <div className="field mt-3">
            <label className="field-label">默认下载目录</label>
            <div className="flex items-center gap-2">
              <input className="input grow" value={dlDir} onChange={(e) => setDlDir(e.target.value)} placeholder="例如 D:\\Downloads\\PlumeDrive" />
              <button className="btn btn-ghost btn-sm" onClick={() => void pickDir()}><FolderOpen size={14} /> 选择</button>
            </div>
          </div>
          <div className="slider-row mt-3">
            <div className="field-label">单文件下载线程 <span className="slider-val num">{threads}</span></div>
            <input className="range" type="range" min={1} max={32} value={threads} onChange={(e) => setThreads(Number(e.target.value))} />
          </div>
          <div className="slider-row">
            <div className="field-label">同时下载任务数 <span className="slider-val num">{concurrency}</span></div>
            <input className="range" type="range" min={1} max={8} value={concurrency} onChange={(e) => setConcurrency(Number(e.target.value))} />
          </div>
          <div className="grid grid-cols-2 gap-3 mt-2">
            <div className="field"><label className="field-label">分片大小 (MB)</label><input className="input" type="number" min={1} max={128} value={chunkMb} onChange={(e) => setChunkMb(Number(e.target.value))} /></div>
            <div className="field"><label className="field-label">超时时间 (秒)</label><input className="input" type="number" min={5} max={180} value={timeoutSec} onChange={(e) => setTimeoutSec(Number(e.target.value))} /></div>
          </div>
          <div className="field mt-2">
            <label className="field-label">HTTP / HTTPS 代理（可选）</label>
            <input className="input" value={proxy} onChange={(e) => setProxy(e.target.value)} placeholder="http://127.0.0.1:7890（留空为直连）" />
          </div>
          <button className="btn btn-primary mt-4" onClick={saveEngine}>保存下载设置</button>
        </GlassCard>

        <GlassCard className="settings-card p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 settings-title"><Network size={17} /> WebDAV 本地共享</div>
            <Toggle checked={webdav?.enabled ?? settings.webdav.enabled} onChange={(next) => void api.toggleWebdav(next).then(() => { refreshWebdav(); return refreshSettingsSafe(); }).catch((e) => toast("error", errorMessage(e)))} />
          </div>
          <p className="settings-desc">把本地下载目录以标准 WebDAV 共享出来，可直接映射为 Windows 盘符</p>
          {webdav?.url && (
            <div className="mcp-url-box mt-3 flex items-center justify-between">
              <code className="mono text-xs">{webdav.url}</code>
              <button className="btn btn-sm btn-ghost" onClick={() => void copyText(webdav.url!)}>复制</button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 mt-3">
            <div className="field"><label className="field-label">监听地址</label><input className="input" value={davHost} onChange={(e) => setDavHost(e.target.value)} /></div>
            <div className="field"><label className="field-label">端口</label><input className="input" type="number" value={davPort} onChange={(e) => setDavPort(Number(e.target.value))} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3 mt-2">
            <div className="field"><label className="field-label">用户名</label><input className="input" value={davUser} onChange={(e) => setDavUser(e.target.value)} /></div>
            <div className="field"><label className="field-label">密码</label><input className="input" type="password" value={davPass} onChange={(e) => setDavPass(e.target.value)} /></div>
          </div>
          <button className="btn btn-primary mt-3" onClick={() => void saveDavConfig()}>保存 WebDAV 配置</button>
          <div className="text-xs text-3 mt-3">
            Windows 挂载：此电脑右键 → 映射网络驱动器 → 输入上方地址，凭据填上面设置的用户名和密码。
          </div>
        </GlassCard>

        <GlassCard className="settings-card p-5">
          <div className="flex items-center gap-2 settings-title"><Palette size={17} /> 外观与苹果质感</div>
          <p className="settings-desc">毛玻璃模糊度、强调色与弹簧动效开关</p>
          <div className="field mt-3">
            <label className="field-label">主题外观</label>
            <Segmented
              full
              layoutId="settings-theme"
              value={settings.theme}
              onChange={(theme) => void saveSettings({ theme })}
              options={[{ value: "dark", label: "深色毛玻璃" }, { value: "light", label: "浅色磨砂" }, { value: "system", label: "跟随系统" }]}
            />
          </div>
          <div className="field mt-3">
            <label className="field-label">极光强调色</label>
            <div className="swatch-row">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  title={a.label}
                  className={"swatch" + (settings.accent === a.id ? " active" : "")}
                  style={{ background: `linear-gradient(135deg, ${a.colors.join(",")})` }}
                  onClick={() => void saveSettings({ accent: a.id })}
                />
              ))}
            </div>
          </div>
          <div className="slider-row mt-3">
            <div className="field-label">毛玻璃通透浓度 <span className="slider-val num">{settings.glassIntensity.toFixed(2)}</span></div>
            <input
              className="range" type="range" min={0.6} max={1.4} step={0.05} value={settings.glassIntensity}
              onChange={(e) => void saveSettings({ glassIntensity: Number(e.target.value) }, { toast: false })}
            />
          </div>
          <div className="flex items-center justify-between mt-3 glass-soft p-3" style={{ borderRadius: 14 }}>
            <div className="flex items-center gap-2 text-sm"><Sparkles size={15} /> 背景流体光球与弹簧动效</div>
            <Toggle checked={motionEnabled} onChange={setMotionEnabled} />
          </div>
        </GlassCard>

        <GlassCard className="settings-card p-5">
          <div className="flex items-center gap-3 about-logo-row">
            <BrandLogo size={44} glow />
            <div>
              <div className="fw-700 text-base">PlumeDrive 云羽网盘</div>
              <div className="text-xs text-3">版本 {overview?.version || "0.2.0"} · AGPL-3.0-or-later 开源</div>
            </div>
          </div>
          <div className="kv-grid mt-4 text-xs">
            <span className="text-3">运行环境</span><span className="mono">{overview?.isElectron ? "Electron 桌面版" : "本地 Web 服务模式"} · {overview?.platform || "win32"}</span>
            <span className="text-3">数据目录</span><span className="mono truncate">{overview?.dataDir || "~/.plumedrive"}</span>
            <span className="text-3">支持存储</span><span>{overview?.providerCount || 12} 种网盘 / 桥接驱动</span>
          </div>
          <div className="divider my-3" />
          <div className="flex items-start gap-2 text-xs text-2">
            <Info size={14} className="shrink-0" style={{ marginTop: 2 }} />
            <div>
              本工具复刻 PanTools 的多网盘协作流程，解析与分片下载算法参考开源项目云析 YunX（CYQawa/YunX、tidain/YunX-Desktop，AGPL-3.0），遵循 AGPL-3.0 完全开源。
            </div>
          </div>
          <div className="flex items-start gap-2 text-xs text-3 mt-2">
            <ShieldCheck size={14} className="shrink-0" style={{ marginTop: 2 }} />
            <div>账号 Cookie 经 AES-256-GCM 加密保存在本机。本工具不提供破解会员限速功能，请仅下载你有权下载的文件。</div>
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

function updateModeText(mode: UpdateInfo["mode"]): string {
  switch (mode) {
    case "portable": return "Windows 便携版 · 支持一键更新";
    case "installed": return "安装版";
    case "source": return "源码 / Web 服务模式";
    case "dev": return "开发模式";
    default: return "当前环境不支持一键更新";
  }
}

/** 版本与在线更新卡片：检查 GitHub 官方 Release，并在 Windows 便携版中一键下载、校验、重启完成更新 */
function UpdateCard() {
  const { overview, toast } = useApp();
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [stage, setStage] = useState("");
  const [error, setError] = useState("");

  const currentVersion = info?.currentVersion || overview?.version || "0.2.0";

  const runCheck = async (force = false) => {
    setChecking(true);
    setError("");
    try {
      const res = await api.updateCheck(force);
      setInfo(res.updateInfo);
      if (res.updateInfo.error) setError(res.updateInfo.error);
    } catch (e) {
      setError(errorMessage(e));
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

  const applyUpdate = async () => {
    if (!info || applying || restarting) return;
    const targetVersion = info.latestVersion;
    const ok = window.confirm(
      `确认更新到 v${targetVersion}？\n\n` +
      `PlumeDrive 将下载并校验官方更新包，随后自动退出、替换程序文件并重新启动。\n` +
      `你的网盘账号、设置与已下载文件均保存在数据目录中，不会被改动。`,
    );
    if (!ok) return;
    setApplying(true);
    setError("");
    setStage("正在下载并校验更新包…");
    try {
      const res = await api.updateApply();
      setStage(res.message || "更新包已就绪，正在重启 PlumeDrive 完成更新…");
      setRestarting(true);
      toast("success", `v${res.version} 更新包已校验通过，正在重启完成更新…`);
      const deadline = Date.now() + 120000;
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
      setStage("");
      setError("等待 PlumeDrive 重启超时：若新窗口已打开请直接使用；否则请手动重新启动，或查看数据目录下的 update.log。");
    } catch (e) {
      setApplying(false);
      setStage("");
      setError(errorMessage(e));
    }
  };

  const busy = checking || applying || restarting;

  return (
    <GlassCard className="settings-card p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 settings-title">
          <RefreshCw size={17} className={checking ? "animate-spin" : ""} /> 版本与在线更新
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => void runCheck(true)} disabled={busy}>
          {checking ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} {checking ? "检查中…" : "检查更新"}
        </button>
      </div>
      <p className="settings-desc">从 GitHub 官方 Release 检查新版本；Windows 便携版支持校验 SHA-256 后一键更新并自动重启</p>

      <div className="kv-grid mt-3 text-xs">
        <span className="text-3">当前版本</span>
        <span className="mono">v{currentVersion}{info ? ` · ${updateModeText(info.mode)}` : ""}</span>
        <span className="text-3">最新版本</span>
        <span className="mono">
          {info?.latestVersion ? `v${info.latestVersion}` : checking ? "检查中…" : "—"}
          {info?.updateAvailable ? (
            <span style={{ marginLeft: 8, color: "#38bdf8" }}>发现新版本</span>
          ) : info?.latestVersion && !info.error ? (
            <span className="text-3" style={{ marginLeft: 8 }}>已是最新</span>
          ) : null}
        </span>
        {info?.updateAvailable && info.assetName ? (
          <>
            <span className="text-3">更新包</span>
            <span className="mono truncate" title={info.assetName}>{info.assetName}</span>
          </>
        ) : null}
      </div>

      {info?.updateAvailable && info.releaseNotes ? (
        <div className="glass-soft mt-3 p-3 text-xs" style={{ borderRadius: 12, maxHeight: 130, overflow: "auto", whiteSpace: "pre-wrap" }}>
          {info.releaseNotes}
        </div>
      ) : null}

      {error ? (
        <div className="mt-3 text-xs flex items-start gap-2" style={{ color: "#f87171" }}>
          <AlertTriangle size={14} className="shrink-0" style={{ marginTop: 2 }} />
          <div>{error}</div>
        </div>
      ) : null}

      {stage ? (
        <div className="mt-3 text-xs flex items-center gap-2 text-2">
          <Loader2 size={14} className="animate-spin" />
          <span>{stage}</span>
        </div>
      ) : null}

      {info && !info.canAutoUpdate && info.updateAvailable ? (
        <div className="glass-soft mt-3 p-3 text-xs flex items-start gap-2" style={{ borderRadius: 12 }}>
          <AlertTriangle size={14} className="shrink-0" style={{ marginTop: 2 }} />
          <div>{info.autoUpdateReason || "当前运行方式不支持一键更新，请手动下载新版。"}</div>
        </div>
      ) : null}

      {info && info.canAutoUpdate && info.updateAvailable && !info.hasPackageAsset ? (
        <div className="glass-soft mt-3 p-3 text-xs flex items-start gap-2" style={{ borderRadius: 12 }}>
          <AlertTriangle size={14} className="shrink-0" style={{ marginTop: 2 }} />
          <div>该版本暂未上传 Windows 便携更新包，请先前往 Releases 手动下载。</div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 mt-4">
        {info?.updateAvailable && info.canAutoUpdate && info.hasPackageAsset ? (
          <button className="btn btn-primary" onClick={() => void applyUpdate()} disabled={busy}>
            {applying || restarting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            {restarting ? "正在重启并完成更新…" : applying ? "正在下载并校验…" : `一键更新到 v${info.latestVersion}`}
          </button>
        ) : null}
        <button className="btn btn-ghost btn-sm" onClick={openReleases}>
          <ExternalLink size={14} /> 查看 Releases / 更新日志
        </button>
      </div>

      <div className="flex items-start gap-2 text-xs text-3 mt-3">
        <CheckCircle2 size={14} className="shrink-0" style={{ marginTop: 2 }} />
        <div>一键更新仅替换程序文件（resources 与 PlumeDrive.exe），更新前自动备份到数据目录的 update-backup-* 子文件夹，不会改动 vault.json、.vault-key、设置或下载目录。</div>
      </div>
    </GlassCard>
  );
}
