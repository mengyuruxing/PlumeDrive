/**
 * 未连接后端时的本地预览数据（保证界面完整可浏览；后端恢复后立即被真实数据替换）
 * License: AGPL-3.0-or-later
 */
import type {
  AccountInfo,
  AppSettings,
  DownloadTaskInfo,
  McpLogEntry,
  McpToolInfo,
  ProviderCapabilities,
  ProviderId,
  ProviderMeta,
  SystemOverview,
} from "../../core/src/types";
import type { McpStatusInfo } from "./api";

const caps = (patch: Partial<ProviderCapabilities>): ProviderCapabilities => ({
  parseShare: false,
  saveShare: false,
  listOwnFiles: true,
  getDownloadLink: true,
  directLocalDownload: false,
  offlineDownload: false,
  search: false,
  ...patch,
});

export const PREVIEW_PROVIDERS: ProviderMeta[] = [
  {
    id: "quark",
    name: "夸克网盘",
    shortName: "夸克",
    color: "#3b82f6",
    gradient: ["#4f8cff", "#2f5fe8"],
    domain: "pan.quark.cn",
    loginUrl: "https://pan.quark.cn/",
    cookieDomains: [".quark.cn", ".quark.com"],
    cookieSuccessKeys: ["__puus", "__pus", "kps"],
    authMethods: ["cookie", "qr"],
    supportsQr: true,
    capabilities: caps({ parseShare: true, saveShare: true, directLocalDownload: true, search: true, offlineDownload: true, mkdir: true }),
    description: "支持分享免登录解析、直链高速下载、一键转存与容量查询，是目前体验最完整的网盘之一。",
    tips: [
      "点击「打开夸克登录窗口」，在内嵌窗口中使用夸克 App 扫码或手机号登录。",
      "登录完成后保持窗口停留几秒，PlumeDrive 会自动识别登录态并加密保存凭证。",
      "若使用 Cookie 方式：在浏览器登录 pan.quark.cn 后按 F12 → Network → 复制请求头里的整段 Cookie（包含 __puus、__pus、kps）。",
    ],
  },
  {
    id: "baidu",
    name: "百度网盘",
    shortName: "百度",
    color: "#2563eb",
    gradient: ["#3b82f6", "#1d4ed8"],
    domain: "pan.baidu.com",
    loginUrl: "https://pan.baidu.com/",
    cookieDomains: [".baidu.com"],
    cookieSuccessKeys: ["BDUSS", "STOKEN", "BDUSS_BFESS"],
    authMethods: ["cookie", "qr"],
    supportsQr: true,
    capabilities: caps({ parseShare: true, saveShare: true, search: true, mkdir: true }),
    description: "国内用户量最大的网盘，支持分享解析、转存到自己账号与目录浏览；大文件直链下载受官方策略限制。",
    tips: [
      "推荐使用「网页登录」方式：在登录窗口用百度 App 扫码或账号密码登录。",
      "若使用 Cookie：登录 pan.baidu.com 后从请求头复制 Cookie，关键是 BDUSS 与 STOKEN 字段。",
      "遇到验证码或安全验证时，请先在浏览器中手动完成一次验证再重试。",
    ],
    riskNote: "百度风控较严格：频繁切换 IP 或短时间大量解析可能触发验证码，请尽量使用常用网络环境并避免高频请求。",
  },
  {
    id: "aliyun",
    name: "阿里云盘",
    shortName: "阿里云盘",
    color: "#7c3aed",
    gradient: ["#8b5cf6", "#5b21b6"],
    domain: "aliyundrive.com",
    loginUrl: "https://www.alipan.com/",
    cookieDomains: [".aliyundrive.com", ".alipan.com"],
    cookieSuccessKeys: ["token", "refresh_token"],
    authMethods: ["token", "cookie"],
    supportsQr: false,
    capabilities: caps({ parseShare: true, saveShare: true, directLocalDownload: true }),
    description: "阿里云盘分享解析（支持 4 位提取码）、免登录浏览目录，登录后可转存与取直链下载。",
    tips: [
      "解析公开分享无需登录：直接粘贴 https://www.alipan.com/s/xxxx 链接。",
      "带提取码的分享把 4 位提取码一起粘贴，文案里的「提取码: xxxx」会自动识别。",
      "要下载或转存，请填写阿里云盘 refresh_token（浏览器 F12 → Application → Local Storage → token）。",
    ],
    riskNote: "阿里云盘对分享直链有防盗链与频控策略，短时间大量解析可能触发限流。",
  },
  {
    id: "pan123",
    name: "123 云盘",
    shortName: "123云盘",
    color: "#0ea5e9",
    gradient: ["#38bdf8", "#0284c7"],
    domain: "www.123pan.com",
    loginUrl: "https://www.123pan.com/",
    cookieDomains: [".123pan.com", ".123865.com", ".123912.com"],
    cookieSuccessKeys: ["authorToken", "token", "passport"],
    authMethods: ["cookie", "qr"],
    supportsQr: true,
    capabilities: caps({ parseShare: true, saveShare: true, search: true, mkdir: true }),
    description: "不限速、大空间的新锐网盘，支持多域名分享链接自动识别与免登录解析。",
    tips: [
      "点击「打开 123 云盘登录窗口」，使用手机号验证码或 123 云盘 App 扫码登录。",
      "登录后随便点开一次「我的文件」，确保请求头带上 authorToken。",
      "Cookie 方式：F12 → Network → 任意 123pan 请求 → 复制 Cookie 中的 authorToken。",
    ],
  },
  {
    id: "pan115",
    name: "115 网盘",
    shortName: "115",
    color: "#1d4ed8",
    gradient: ["#2563eb", "#312e81"],
    domain: "115.com",
    loginUrl: "https://115.com/",
    cookieDomains: [".115.com"],
    cookieSuccessKeys: ["UID", "CID", "SEID", "KID"],
    authMethods: ["cookie", "qr"],
    supportsQr: true,
    capabilities: caps({ parseShare: true, saveShare: true, search: true, mkdir: true }),
    description: "老牌大容量网盘，支持分享解析、目录浏览与转存，适合珍藏型大文件库。",
    tips: [
      "推荐在登录窗口中扫码登录 115，登录后打开一次文件列表页面。",
      "Cookie 方式：需要 115 请求头中的 UID、CID、SEID、KID 等字段。",
      "若提示登录失效，请重新在登录窗口中扫码。",
    ],
  },
  {
    id: "xunlei",
    name: "迅雷云盘",
    shortName: "迅雷",
    color: "#1e90ff",
    gradient: ["#3b82f6", "#1e40af"],
    domain: "pan.xunlei.com",
    loginUrl: "https://pan.xunlei.com/",
    cookieDomains: [".xunlei.com"],
    cookieSuccessKeys: ["sub", "sessionid", "uid"],
    authMethods: ["cookie", "qr"],
    supportsQr: true,
    capabilities: caps({ parseShare: true, saveShare: true, search: true }),
    description: "迅雷云盘支持分享链接解析与转存，配合离线下载与会员加速体验更佳。",
    tips: [
      "点击「打开迅雷云盘登录窗口」，使用迅雷 App 扫码或账号登录。",
      "登录后在窗口内打开「我的云盘」页面以便抓取完整凭证。",
      "Cookie 方式：F12 → Network → 复制 Cookie 里的 sub 与 sessionid。",
    ],
  },
  {
    id: "uc",
    name: "UC 网盘",
    shortName: "UC",
    color: "#f97316",
    gradient: ["#fb923c", "#ea580c"],
    domain: "drive.uc.cn",
    loginUrl: "https://drive.uc.cn/",
    cookieDomains: [".uc.cn"],
    cookieSuccessKeys: ["__puus", "__pus", "kps"],
    authMethods: ["cookie", "qr"],
    supportsQr: true,
    capabilities: caps({ parseShare: true, saveShare: true, directLocalDownload: true, search: true, mkdir: true }),
    description: "与夸克同源的网盘服务，支持分享解析、不限速直链下载与转存。",
    tips: [
      "点击「打开 UC 网盘登录窗口」，使用 UC 浏览器或 UC 网盘 App 扫码登录。",
      "登录完成后打开「我的文件」页面等待自动抓取凭证。",
      "Cookie 方式：需要 __puus、__pus、kps 等关键字段。",
    ],
  },
  {
    id: "aligo",
    name: "天翼云盘",
    shortName: "天翼云盘",
    color: "#e11d48",
    gradient: ["#fb7185", "#be123c"],
    domain: "cloud.189.cn",
    loginUrl: "https://cloud.189.cn/web/login.html",
    cookieDomains: [".189.cn"],
    cookieSuccessKeys: ["COOKIE_LOGIN_USER", "JSESSIONID"],
    authMethods: ["cookie"],
    supportsQr: false,
    capabilities: caps({ parseShare: true }),
    description: "中国电信天翼云盘（189）：分享码即链接里的 code= 参数，支持免登录浏览分享目录与 4 位提取码；登录后可浏览个人盘并取直链下载。",
    tips: [
      "解析分享无需登录：粘贴 https://cloud.189.cn/web/share?code=xxxx 形式的链接。",
      "带提取码的分享把 4 位提取码一起粘贴即可。",
      "分享文件目前仅支持浏览目录，不直接下载；请先在网页端转存到自己的网盘。",
      "浏览自己的网盘或下载个人盘文件时，填写登录后的整段 Cookie。",
    ],
    riskNote: "天翼云盘对分享下载有较强的会话/风控校验：当前支持分享目录浏览与个人盘登录下载，分享文件直接下载与一键转存暂未支持。",
  },
  {
    id: "c139",
    name: "中国移动云盘",
    shortName: "139云盘",
    color: "#06b6d4",
    gradient: ["#22d3ee", "#0891b2"],
    domain: "yun.139.com",
    loginUrl: "https://yun.139.com/",
    cookieDomains: [".139.com"],
    cookieSuccessKeys: ["MMCASESSID", "Osessionid", "RMKEY"],
    authMethods: ["cookie", "qr"],
    supportsQr: true,
    capabilities: caps({ parseShare: true, saveShare: true, search: true }),
    description: "中国移动旗下云盘（原和彩云），移动用户常自带大空间与免流权益。",
    tips: [
      "打开登录窗口，使用中国移动云盘 App 扫码或手机号登录。",
      "登录后进入「我的云盘」等待自动抓取 MMCASESSID。",
      "Cookie 方式：复制请求头 Cookie 中的 MMCASESSID 等字段。",
    ],
  },
  {
    id: "lanzou",
    name: "蓝奏云",
    shortName: "蓝奏云",
    color: "#2563eb",
    gradient: ["#3b82f6", "#0ea5e9"],
    domain: "lanzou.com",
    loginUrl: "https://www.lanzou.com/",
    cookieDomains: [".lanzou.com", ".lanzoui.com", ".lanzoux.com", ".lanzouw.com"],
    cookieSuccessKeys: ["phpdisk_info", "yhAPPSESSID", "ylogin"],
    authMethods: ["cookie"],
    supportsQr: false,
    capabilities: caps({ parseShare: true, directLocalDownload: true, saveShare: false }),
    description: "小文件分享王者，免登录即可解析直链并直接下载到本地。",
    tips: [
      "蓝奏云分享解析通常无需登录，直接把链接粘贴到「极速解析」即可下载。",
      "如需访问加密/会员分享或保存到自己网盘，可填写 Cookie：phpdisk_info 等。",
      "蓝奏云二级域名众多（lanzoui / lanzoux / lanzouw 等），本工具会自动识别。",
    ],
  },
  {
    id: "ilanzou",
    name: "iLanzou 蓝奏优享",
    shortName: "iLanzou",
    color: "#6366f1",
    gradient: ["#818cf8", "#4f46e5"],
    domain: "ilanzou.com",
    loginUrl: "https://www.ilanzou.com/",
    cookieDomains: [".ilanzou.com"],
    cookieSuccessKeys: ["sso_token", "token", "PHPSESSID"],
    authMethods: ["cookie"],
    supportsQr: false,
    capabilities: caps({ parseShare: true, directLocalDownload: true }),
    description: "蓝奏云旗下不限速分享平台，支持免登录直链解析。",
    tips: [
      "直接粘贴 iLanzou 分享链接即可解析，大多数分享无需登录。",
      "如需登录态，在浏览器登录 ilanzou.com 后复制 Cookie。",
      "解析后选择需要的文件，点击「下载到本地」即可。",
    ],
  },
  {
    id: "guangya",
    name: "光鸭云盘",
    shortName: "光鸭",
    color: "#f59e0b",
    gradient: ["#fbbf24", "#f97316"],
    domain: "guangyapan.com",
    loginUrl: "https://www.guangyapan.com/",
    cookieDomains: [".guangyapan.com"],
    cookieSuccessKeys: ["token", "session", "uid"],
    authMethods: ["cookie", "qr"],
    supportsQr: true,
    capabilities: caps({ parseShare: true, saveShare: true, directLocalDownload: true, search: true }),
    description: "新兴的夸克系分享网盘，支持分享解析、直链下载与转存。",
    tips: [
      "点击「打开光鸭云盘登录窗口」，使用手机号或扫码登录。",
      "登录后打开网盘首页等待自动抓取登录凭证。",
      "也可以手动粘贴 Cookie（F12 → Network → 请求头 Cookie）。",
    ],
  },
  {
    id: "gdrive",
    name: "Google Drive",
    shortName: "Google Drive",
    color: "#1a73e8",
    gradient: ["#4285f4", "#0b57d0"],
    domain: "drive.google.com",
    loginUrl: "",
    cookieDomains: [],
    cookieSuccessKeys: [],
    authMethods: ["none"],
    supportsQr: false,
    capabilities: caps({ parseShare: true, directLocalDownload: true, listOwnFiles: false }),
    description: "Google Drive 公开分享解析（单文件、文件夹、Google 文档/表格/幻灯片）与直链下载，无需登录账号。",
    tips: [
      "只支持「知道链接的任何人」可查看的公开分享。",
      "粘贴 drive.google.com/file/d/...、/drive/folders/... 或 docs.google.com/... 链接即可解析。",
      "Google 文档/表格/幻灯片会自动导出为 docx/xlsx/pptx 下载。",
    ],
    riskNote: "仅支持公开分享；大文件可能触发 Google 病毒扫描确认页，且受 Google 配额与所在地区网络限制。",
  },
  {
    id: "onedrive",
    name: "OneDrive",
    shortName: "OneDrive",
    color: "#0078d4",
    gradient: ["#2b88d8", "#005a9e"],
    domain: "onedrive.live.com",
    loginUrl: "",
    cookieDomains: [],
    cookieSuccessKeys: [],
    authMethods: ["none"],
    supportsQr: false,
    capabilities: caps({ parseShare: true, directLocalDownload: true, listOwnFiles: false }),
    description: "OneDrive 公开分享解析（1drv.ms 短链 / onedrive.live.com，支持文件与文件夹）与直链下载，无需登录账号。",
    tips: [
      "只支持「知道链接的任何人」可查看的公开分享。",
      "粘贴 1drv.ms 短链或 onedrive.live.com 分享链接即可解析，短链会自动还原成真实地址。",
      "解析文件夹会列出其中的文件与子目录，选中后即可多线程下载。",
    ],
    riskNote: "仅支持公开分享；Microsoft Graph 匿名接口有调用频率限制，短时间大量解析可能触发限流。",
  },
  {
    id: "openlist",
    name: "OpenList 聚合桥",
    shortName: "OpenList",
    color: "#38bdf8",
    gradient: ["#38bdf8", "#0ea5e9"],
    domain: "oplist.org",
    loginUrl: "http://127.0.0.1:5244",
    cookieDomains: [],
    cookieSuccessKeys: [],
    authMethods: ["token"],
    supportsQr: false,
    capabilities: caps({ listOwnFiles: true, directLocalDownload: true }),
    description: "连接你本地或 NAS 上的 OpenList 服务，一键导入其全部已挂载网盘与分享挂载目录。",
    tips: [
      "在本机或 NAS 启动 OpenList（默认地址 http://127.0.0.1:5244）。",
      "在 OpenList 后台「存储」中添加你需要的网盘（支持 OAuth 授权、扫码或各类 *_share 分享驱动）。",
      "回到 OpenList「个人资料 / 设置」复制令牌（Token），在左侧表单填入服务地址和 Token 即可连接。",
    ],
  },
  {
    id: "webdav",
    name: "WebDAV / 自定义存储",
    shortName: "WebDAV",
    color: "#a78bfa",
    gradient: ["#a78bfa", "#7c3aed"],
    domain: "webdav.org",
    loginUrl: "",
    cookieDomains: [],
    cookieSuccessKeys: [],
    authMethods: ["password"],
    supportsQr: false,
    capabilities: caps({ listOwnFiles: true, directLocalDownload: true }),
    description: "连接任意标准 WebDAV 服务器（NAS、Alist/OpenList WebDAV、Nextcloud 等），直接浏览与下载。",
    tips: [
      "填写 WebDAV 服务根地址，例如 http://192.168.1.100:5244/dav 或 https://nas.example.com/dav。",
      "填入用户名和密码（若服务器允许匿名访问可留空）。",
      "连接成功后即可在「网盘文件」中直接浏览目录并多线程下载文件到本地。",
    ],
  },
  {
    id: "direct",
    name: "直链下载",
    shortName: "直链",
    color: "#0ea5e9",
    gradient: ["#38bdf8", "#0369a1"],
    domain: "http",
    loginUrl: "",
    cookieDomains: [],
    cookieSuccessKeys: [],
    authMethods: ["none"],
    supportsQr: false,
    capabilities: caps({ parseShare: true, directLocalDownload: true, listOwnFiles: false }),
    description: "任意 HTTP/HTTPS 直链（GitHub、对象存储、自建 CDN、静态文件等）直接探测文件名与大小后下载，支持断点续传。",
    tips: [
      "把任意文件直链粘进解析框即可，无需登录。",
      "若链接打开是网页（需要登录或提取码），请改用对应网盘的解析。",
      "支持 GitHub raw / Release 附件、对象存储预签名链接等。",
    ],
  },
];

export function previewProvider(id: string): ProviderMeta {
  return (
    PREVIEW_PROVIDERS.find((p) => p.id === id) || {
      id: id as ProviderId,
      name: id,
      shortName: id,
      color: "#64748b",
      gradient: ["#64748b", "#334155"],
      domain: "",
      loginUrl: "",
      cookieDomains: [],
      cookieSuccessKeys: [],
      authMethods: ["cookie"],
      supportsQr: false,
      capabilities: caps({}),
      description: "",
      tips: [],
    }
  );
}

export function defaultSettings(): AppSettings {
  return {
    downloadDir: "D:\\Downloads\\PlumeDrive",
    threadCount: 8,
    maxConcurrentTasks: 2,
    chunkSizeMb: 16,
    timeoutSeconds: 30,
    proxy: "",
    webdav: { enabled: false, host: "127.0.0.1", port: 19090, username: "plume", password: "" },
    mcp: { enabled: true, host: "127.0.0.1", port: 18923, token: "" },
    theme: "dark",
    accent: "aurora",
    glassIntensity: 1,
    autoParseClipboard: false,
    allowPrivateDirect: false,
  };
}

export function previewOverview(settings: AppSettings): SystemOverview {
  return {
    version: "0.2.2",
    platform: "win32",
    arch: "x64",
    nodeVersion: "v24",
    isElectron: Boolean(typeof window !== "undefined" && window.plumeDesktop?.isElectron),
    dataDir: "",
    downloadDir: settings.downloadDir,
    accountCount: 0,
    activeAccounts: 0,
    providerCount: PREVIEW_PROVIDERS.length,
    activeDownloads: 0,
    completedDownloads: 0,
    mcpEnabled: settings.mcp.enabled,
    mcpUrl: `http://${settings.mcp.host}:${settings.mcp.port}/mcp`,
    uptimeSec: 0,
  };
}

export const PREVIEW_TOOLS: McpToolInfo[] = [
  { name: "list_providers", description: "列出支持的网盘平台、能力与已登录账号数" },
  { name: "list_accounts", description: "列出已登录的网盘账号（可按 provider 过滤）" },
  { name: "detect_links", description: "识别整段文本里的网盘分享链接与提取码" },
  { name: "parse_share", description: "解析分享链接/文案，返回文件列表与 parseId" },
  { name: "list_share_folder", description: "列出分享中某个子文件夹的内容" },
  { name: "download_share", description: "把分享中的文件下载到本机硬盘并返回本地路径" },
  { name: "download_direct", description: "下载任意 HTTP 直链到本机" },
  { name: "save_share", description: "把分享内容转存到自己的网盘目录" },
  { name: "list_drive_files", description: "浏览自己网盘的目录文件" },
  { name: "download_drive_files", description: "把自己网盘中的文件下载到本机" },
  { name: "search_drive_files", description: "在自己网盘中按关键词搜索文件" },
  { name: "get_download_tasks", description: "查询下载任务进度、速度与保存路径" },
  { name: "control_download_task", description: "暂停、继续、取消或重试下载任务" },
  { name: "get_account_help", description: "获取各网盘登录方式与分步指引" },
];

export function previewMcpStatus(settings: AppSettings): McpStatusInfo {
  const logs: McpLogEntry[] = [];
  return {
    enabled: settings.mcp.enabled,
    url: `http://${settings.mcp.host}:${settings.mcp.port}/mcp`,
    tokenConfigured: Boolean(settings.mcp.token),
    toolCount: PREVIEW_TOOLS.length,
    tools: PREVIEW_TOOLS,
    logs,
    sessions: 0,
  };
}

/** 预览态的示例账号（仅在未连接后端且用户尚未有真实账号时展示，带「预览」标识） */
export const PREVIEW_ACCOUNTS: AccountInfo[] = [];

/** 预览态下的示例下载任务，用于展示 DownloadsPage 的动态效果（明确标记为「预览」） */
export function previewTasks(): DownloadTaskInfo[] {
  const now = Date.now();
  const hist = (base: number) =>
    Array.from({ length: 32 }, (_, i) => Math.max(0, base * (0.55 + 0.45 * Math.sin(i / 3.1) * Math.sin(i / 7.3) + 0.15 * Math.sin(i / 1.7))));
  return [
    {
      id: "preview-1",
      fileName: "示例 · 星际穿越.4K.HDR.国英双语.mkv",
      urlHost: "preview.plumedrive.local",
      provider: "quark",
      savePath: "D:\\Downloads\\PlumeDrive\\示例 · 星际穿越.4K.HDR.国英双语.mkv",
      totalBytes: 8.7 * 1024 ** 3,
      receivedBytes: 5.1 * 1024 ** 3,
      speedBps: 14.6 * 1024 ** 2,
      status: "downloading",
      createdAt: now - 300_000,
      updatedAt: now,
      startedAt: now - 290_000,
      chunkCount: 16,
      activeChunks: 8,
      speedHistory: hist(15 * 1024 ** 2),
    },
    {
      id: "preview-2",
      fileName: "示例 · 项目资料归档.zip",
      urlHost: "preview.plumedrive.local",
      provider: "pan123",
      savePath: "D:\\Downloads\\PlumeDrive\\示例 · 项目资料归档.zip",
      totalBytes: 620 * 1024 ** 2,
      receivedBytes: 620 * 1024 ** 2,
      speedBps: 0,
      status: "completed",
      createdAt: now - 900_000,
      updatedAt: now - 820_000,
      startedAt: now - 890_000,
      finishedAt: now - 820_000,
      chunkCount: 8,
      activeChunks: 0,
      speedHistory: [],
    },
  ];
}

export function previewTransfers(): Array<import("../../core/src/types").TransferTaskInfo> {
  return [];
}

// ── 解析历史 / 收藏（localStorage 持久化） ─────────────────────────
export interface ParseHistoryItem {
  id: string;
  title: string;
  url: string;
  pwd?: string;
  provider: string;
  at: number;
  fav?: boolean;
}

const HISTORY_KEY = "plumedrive.parseHistory.v1";

export function loadParseHistory(): ParseHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.slice(0, 40).filter((x) => x && typeof x.url === "string");
  } catch {
    return [];
  }
}

export function saveParseHistory(list: ParseHistoryItem[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 40)));
  } catch {
    /* ignore quota errors */
  }
}
