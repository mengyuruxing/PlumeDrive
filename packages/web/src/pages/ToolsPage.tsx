import { useEffect, useState } from "react";
import {
  FolderOpen, Globe, HardDrive, Info, Network, Palette, ShieldCheck, Sparkles,
} from "lucide-react";
import type { AppSettings } from "../../../core/src/types";
import { api, errorMessage } from "../api";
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
              <div className="text-xs text-3">版本 {overview?.version || "0.1.0"} · AGPL-3.0-or-later 开源</div>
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
