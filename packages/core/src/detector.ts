/**
 * 网盘分享链接识别与提取码解析
 * 算法参考/移植自 YunX-Desktop (https://github.com/tidain/YunX-Desktop, AGPL-3.0)
 *   desktop/src/main/kotlin/com/yunx/app/data/network/ShareLinkParser.kt
 *   desktop/src/main/kotlin/com/yunx/app/data/network/*Constants.kt
 * License: AGPL-3.0-or-later
 */
import type { ParsedUrl } from "./types.js";

type DetectedProvider = ParsedUrl["provider"];

interface ProviderRule {
  provider: DetectedProvider;
  regex: RegExp;
  hint?: string;
  /** 提取码参数名（默认 pwd / password 均尝试） */
  pwdInUrl?: RegExp;
}

// 顺序即优先级：先匹配具体平台，最后才落到 direct / video / unknown
const RULES: ProviderRule[] = [
  // 夸克：pan.quark.cn/s/<id>
  { provider: "quark", regex: /pan\.quark\.cn\/s\/([A-Za-z0-9]+)/i, hint: "夸克网盘" },
  // UC：drive.uc.cn/s/<id>
  { provider: "uc", regex: /drive\.uc\.cn\/s\/([A-Za-z0-9]+)/i, hint: "UC 网盘" },
  // 迅雷：pan.xunlei.com/s/<id>
  { provider: "xunlei", regex: /pan\.xunlei\.com\/s\/([A-Za-z0-9_-]+)/i, hint: "迅雷网盘" },
  // 百度：pan.baidu.com/s/1xxxx / yun.baidu.com/s/1xxxx / pan.baidu.com/share/init?surl=xxx
  { provider: "baidu", regex: /(?:pan|yun)\.baidu\.com\/(?:s\/(1[A-Za-z0-9_-]+)|share\/init\?surl=([A-Za-z0-9_-]+))/i, hint: "百度网盘" },
  // 阿里云盘：aliyundrive.com/s/xxx / alipan.com/s/xxx（老域名与 2023 后新域名共用 share_id）
  { provider: "aliyun", regex: /(?:^|[/.])(?:aliyundrive|alipan)\.(?:com|cn)\/s\/([A-Za-z0-9_-]+)/i, hint: "阿里云盘" },
  // 天翼云盘：cloud.189.cn/web/share?code=xxx / cloud.189.cn/t/xxxx（短链需额外请求解析）
  { provider: "aligo", regex: /cloud\.189\.cn\/web\/share\?(?:[^#\s]*&)?code=([A-Za-z0-9_-]+)/i, hint: "天翼云盘" },
  { provider: "aligo", regex: /cloud\.189\.cn\/t\/([A-Za-z0-9_-]+)/i, hint: "天翼云盘" },
  // 139 和彩云：yun.139.com/shareweb/#/w/i/<id> 或 /shareweb/.../w/i/<id>
  { provider: "c139", regex: /yun\.139\.com\/shareweb\/.*?\/w\/i\/([A-Za-z0-9_-]+)/i, hint: "中国移动云盘（和彩云）" },
  // 123 云盘：www.123pan.com / 123865 / 123912 / 123684 / 123pan.cn / share.123pan.cn/123pan/<key> / api/srr?sk=<key>
  { provider: "pan123", regex: /123(?:865|912|684|pan)\.(?:com|cn)\/s\/([A-Za-z0-9-]+)/i, hint: "123 云盘" },
  { provider: "pan123", regex: /share\.123pan\.cn\/123pan\/([A-Za-z0-9-]+)/i, hint: "123 云盘" },
  { provider: "pan123", regex: /123(?:865|912|684|pan)\.(?:com|cn)\/api\/srr\?sk=([A-Za-z0-9-]+)/i, hint: "123 云盘" },
  // 115：115.com/s/swxxx / 115cdn.com / 115rc.com，以及口令 115.com/swxxxx-n307
  { provider: "pan115", regex: /115(?:cdn|rc)?\.com\/s\/(sw[A-Za-z0-9]+)/i, hint: "115 网盘" },
  { provider: "pan115", regex: /115(?:cdn|rc)?\.com\/(sw[A-Za-z0-9]{8,})-([A-Za-z0-9]{4,8})/i, hint: "115 网盘口令" },
  // 光鸭云盘：guangyapan.com/s/<id>
  { provider: "guangya", regex: /guangyapan\.com\/s\/([A-Za-z0-9_-]+)/i, hint: "光鸭云盘" },
  // Google Drive：drive.google.com/file/d/<id>/view、/drive/folders/<id>、open?id=<id>，以及 docs.google.com 文档
  { provider: "gdrive", regex: /drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,})/i, hint: "Google Drive" },
  { provider: "gdrive", regex: /drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?)?folders\/([A-Za-z0-9_-]{10,})/i, hint: "Google Drive" },
  { provider: "gdrive", regex: /drive\.google\.com\/(?:open|uc)\?(?:[^#\s]*&)?id=([A-Za-z0-9_-]{10,})/i, hint: "Google Drive" },
  { provider: "gdrive", regex: /docs\.google\.com\/(?:document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]{10,})/i, hint: "Google 文档" },
  // OneDrive：1drv.ms 短链（/u/s!、/f/s! 等）与 onedrive.live.com / onedrive.com 分享链接
  { provider: "onedrive", regex: /(?:^|[/.])(?:1drv\.ms|1drv\.live\.com)\/([A-Za-z0-9_!\-./]+)/i, hint: "OneDrive" },
  { provider: "onedrive", regex: /(?:^|[/.])onedrive(?:\.live)?\.com\/([^\s"'<>?#]*)/i, hint: "OneDrive" },
  // 蓝奏云优享版（必须先于蓝奏云）
  { provider: "ilanzou", regex: /(?:^|[/.])ilanzou\.(?:com|net|org|cn)\/s\/([A-Za-z0-9_-]+)/i, hint: "蓝奏云优享版" },
  // 蓝奏云：lanzou* / lanzoux / lanzoui / lanzoub / lanzoue / lanzouw / lanzoum / lanzouq / lanzouy 等
  { provider: "lanzou", regex: /(?:^|[/.])(?:lanzou[a-z0-9-]*|lan[zs]o[ux])\.(?:com|net|org|cn)\/(?!s\/)([A-Za-z0-9]+)/i, hint: "蓝奏云" },
];

const PWD_NON_LANZOU = /[?&](?:pwd|password|passcode)=([A-Za-z0-9]{2,8})/i;
const PWD_LANZOU = /[?&](?:pwd|pass|passcode|password)=([A-Za-z0-9]{2,8})/i;
const PWD_PAN115 = /[?&]password=([A-Za-z0-9]{2,8})/i;

/**
 * 阿里云盘分享常带 code= 参数（https://alipan.com/s/xxx?code=abcd）。只用 aliyun 单独匹配，
 * 不把它并入通用参数表：天翼云盘 web/share?code=xxx 的 code 就是分享主键本身，混进来会被误当提取码。
 */
const PWD_ALIYUN = /[?&](?:code|pwd|password|passcode)=([A-Za-z0-9]{2,8})(?![A-Za-z0-9])/i;

const MAGNET_RE = /^magnet:\?xt=urn:/i;
const ED2K_RE = /^ed2k:\/\//i;
const VIDEO_EXT_RE = /\.(?:mp4|m3u8|flv|mkv|webm|mov|avi|ts)(?:$|[?#])/i;
const GENERIC_FILE_EXT_RE = /\.(?:zip|rar|7z|tar|gz|xz|bz2|iso|exe|msi|apk|ipa|dmg|pkg|deb|rpm|pdf|epub|mobi|txt|md|json|xml|csv|doc|docx|xls|xlsx|ppt|pptx|jpg|jpeg|png|gif|webp|bmp|svg|mp3|wav|flac|aac|ogg|m4a|mp4|mkv|avi|mov|wmv|flv|m3u8|ts|apk|xapk|bin|img|torrent|nfo|srt|ass)$/i;

// 常见直链托管域名（GitHub 等）
const DIRECT_HOST_RE = /(?:^|\.)(?:github\.com|githubusercontent\.com|objects\.githubusercontent\.com|raw\.githubusercontent\.com|gitee\.com|gitlab\.com|sourceforge\.net|cloudflare\.com|jsdelivr\.net|unpkg\.com)$/i;

const TRAILING_PUNCT_RE = /[。，,.;；:：!！?？)）\]】}》>」』"'”’…]+$/;
const LEADING_PUNCT_RE = /^[（(\[【{《<「『"'“”‘’]+/;

/** 从 URL 查询参数里取提取码 */
function pwdFromUrl(url: string, provider?: DetectedProvider): string | undefined {
  if (provider === "lanzou" || provider === "ilanzou") {
    const m = PWD_LANZOU.exec(url);
    if (m) return m[1];
  }
  if (provider === "pan115") {
    const m = PWD_PAN115.exec(url);
    if (m) return m[1];
  }
  if (provider === "aliyun") {
    const m = PWD_ALIYUN.exec(url);
    if (m) return m[1];
  }
  const m = PWD_NON_LANZOU.exec(url);
  return m ? m[1] : undefined;
}

/** 从链接 hash 中提取（支持 #pwd=xxxx / #xxxx 形式的 4 位提取码 / 139 的 #/w/i/ 不算） */
function pwdFromHash(url: string, provider?: DetectedProvider): string | undefined {
  const idx = url.indexOf("#");
  if (idx < 0) return undefined;
  const hash = url.slice(idx + 1);
  const m = /(?:^|[#&?])(?:pwd|password|passcode|pass)=([A-Za-z0-9]{2,8})/i.exec(hash);
  if (m) return m[1];
  // 115 旧式 #xxxx 提取码 / 蓝奏云有时以 #xxxx 结尾
  if ((provider === "pan115" || provider === "lanzou" || provider === "ilanzou") && /^[A-Za-z0-9]{4}$/.test(hash)) {
    return hash;
  }
  return undefined;
}

function isLikelyYearOrNumber(token: string): boolean {
  if (!/^\d+$/.test(token)) return false;
  if (/^(?:19|20)\d{2}$/.test(token)) return true; // 年份
  return token.length >= 5; // 普通长数字（文件大小、ID 等）
}

/**
 * 从整段文本中提取提取码。
 * 识别：提取码/提取碼/访问码/访问密码/密码/解压密码 + 冒号（全/半角）+ 2-8 位字母数字，或 pwd=/password=/passcode=
 * 避免把 4 位年份（19xx/20xx）或纯数字长串误判为提取码。
 */
export function extractPwd(text: string): string | undefined {
  const s = String(text || "");
  if (!s.trim()) return undefined;

  // 1) 显式参数：pwd= / password= / passcode= / pass=
  const urlParam = /[?&#](?:pwd|password|passcode|pass)=([A-Za-z0-9]{2,8})/i.exec(s);
  if (urlParam && !isLikelyYearOrNumber(urlParam[1])) return urlParam[1];

  // 2) 中文关键词 + 冒号（允许「提取码」「访问码」「密码」「访问密码」「提取碼」等）
  const cnRe = /(?:提取码|提取碼|访问码|訪問碼|访问密码|訪問密碼|提取密码|解压密码|密码|口令)\s*[:：]?\s*([A-Za-z0-9]{2,8})(?![A-Za-z0-9])/g;
  let m: RegExpExecArray | null;
  while ((m = cnRe.exec(s))) {
    const token = m[1];
    if (isLikelyYearOrNumber(token)) continue;
    // 纯数字 2-3 位容易是大小/序号；仅当关键词明确是提取码且 4 位纯数字时接受（如 115 提取码）
    if (/^\d+$/.test(token) && token.length < 4) continue;
    return token;
  }

  // 3) 英文 password: xxxx / passcode: xxxx
  const enRe = /(?:password|passcode)\s*[:：=]\s*([A-Za-z0-9]{2,8})(?![A-Za-z0-9])/i.exec(s);
  if (enRe && !isLikelyYearOrNumber(enRe[1])) return enRe[1];

  return undefined;
}

function cleanUrlToken(raw: string): string {
  let u = String(raw || "").trim();
  u = u.replace(LEADING_PUNCT_RE, "");
  // 反复剔除尾部标点与中文尾巴
  for (let i = 0; i < 4; i++) {
    const next = u.replace(TRAILING_PUNCT_RE, "");
    if (next === u) break;
    u = next;
  }
  // 截断网址后直接跟中文（例如 https://pan.quark.cn/s/abc提取码:1234）
  const cnIdx = u.search(/[\u4e00-\u9fff]/);
  if (cnIdx > 0) u = u.slice(0, cnIdx);
  return u.replace(TRAILING_PUNCT_RE, "");
}

function normalizeHttpUrl(url: string): string {
  let u = url.trim();
  u = u.replace(/^http:\/\//i, "https://");
  return u;
}

function parseSingleToken(rawToken: string, fullText: string, isFirstUrl: boolean): ParsedUrl | null {
  const cleaned = cleanUrlToken(rawToken);
  if (!cleaned) return null;

  // 磁力链接
  if (MAGNET_RE.test(cleaned)) {
    return { raw: rawToken, url: cleaned, provider: "magnet", valid: /xt=urn:btih:[A-Za-z0-9]{16,}/i.test(cleaned), hint: "磁力链接（可在 115 / 夸克等网盘使用离线下载）" };
  }
  // ed2k
  if (ED2K_RE.test(cleaned)) {
    return { raw: rawToken, url: cleaned, provider: "ed2k", valid: cleaned.length > 12, hint: "电驴（ed2k）链接（可在 115 等网盘使用离线下载）" };
  }

  let candidate = cleaned;
  if (!/^https?:\/\//i.test(candidate)) {
    if (
      /^(?:pan|yun|drive|docs|www|115|123|cloud|alipan|aliyundrive|onedrive)\.[a-z0-9-]+\.[a-z]{2,}/i.test(candidate) ||
      /^(?:1drv\.ms|1drv\.live\.com)\//i.test(candidate)
    ) {
      candidate = "https://" + candidate;
    } else {
      return null;
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(parsed.protocol)) return null;
  const host = parsed.hostname.toLowerCase();
  const normalizedUrl = normalizeHttpUrl(candidate);
  // 用于匹配的平台 URL 去掉 hash 后的部分仍按原 URL 匹配（139 的 id 就在 hash 里）
  const probe = normalizedUrl;
  // 平台规则 regex 匹配到 URL 全串（含 query），规则里的 .* 可能跨过 ? 吞掉参数；
  // 识别码与提取码一律只从路径部分取，保证「?code= / ?pwd=」始终被当作提取码而不是分享主键。
  const probePath = (() => {
    try {
      return new URL(normalizedUrl).pathname;
    } catch {
      return normalizedUrl;
    }
  })();

  // 文本中除 URL 外的提取码（仅当 URL 本身不带提取码时使用）
  const textPwd = extractPwd(fullText);

  for (const rule of RULES) {
    const m = rule.regex.exec(probe) || rule.regex.exec(probePath);
    if (!m) continue;
    // 避免 ilanzou 被 lanzou 规则或反之误判：如果 host 含 ilanzou 而规则是 lanzou，跳过
    if (rule.provider === "lanzou" && /(?:^|\.)ilanzou\./i.test(host)) continue;
    if (rule.provider === "ilanzou" && !/(?:^|\.)ilanzou\./i.test(host)) continue;
    // 123 规则只在 123 域名上生效
    if (rule.provider === "pan123" && !/(?:^|\.)(?:123pan|123865|123912|123684)\.(?:com|cn)$/i.test(host)) continue;
    // 规则匹配成功
    let pwd: string | undefined;
    if (rule.provider === "pan115" && /115(?:cdn|rc)?\.com\/(sw[A-Za-z0-9]{8,})-([A-Za-z0-9]{4,8})/i.test(probe) && !probe.includes("/s/")) {
      const pm = /115(?:cdn|rc)?\.com\/(sw[A-Za-z0-9]{8,})-([A-Za-z0-9]{4,8})/i.exec(probe);
      pwd = pm?.[2];
    }
    pwd = pwd || pwdFromUrl(normalizedUrl, rule.provider) || pwdFromHash(normalizedUrl, rule.provider) || textPwd;
    const valid = Boolean(m[1] || m[0]);
    return { raw: cleaned, url: normalizedUrl, provider: rule.provider, pwd: pwd || undefined, valid, hint: rule.hint };
  }

  // GitHub / 直链 / 视频
  const looksLikeFile = GENERIC_FILE_EXT_RE.test(parsed.pathname) || GENERIC_FILE_EXT_RE.test(parsed.pathname + parsed.search);
  if (DIRECT_HOST_RE.test(host)) {
    return {
      raw: cleaned, url: normalizedUrl, provider: "direct", valid: true,
      pwd: pwdFromUrl(normalizedUrl) || (isFirstUrl ? textPwd : undefined),
      hint: "直链（GitHub 等）",
    };
  }
  if (VIDEO_EXT_RE.test(parsed.pathname)) {
    return { raw: cleaned, url: normalizedUrl, provider: "video", valid: true, hint: "视频直链", pwd: pwdFromUrl(normalizedUrl) };
  }
  if (looksLikeFile) {
    return {
      raw: cleaned, url: normalizedUrl, provider: "direct", valid: true,
      pwd: pwdFromUrl(normalizedUrl) || (isFirstUrl ? textPwd : undefined),
      hint: "HTTP 直链",
    };
  }
  return {
    raw: cleaned, url: normalizedUrl, provider: "unknown", valid: false,
    pwd: pwdFromUrl(normalizedUrl) || (isFirstUrl ? textPwd : undefined),
    hint: "未识别的链接类型（若为直链仍可直接下载）",
  };
}

/**
 * 识别一整段文本里的全部链接（支持多链接、换行/空格/中文标点分隔、magnet、ed2k、http(s) 直链）。
 * 去重按 url。
 */
export function detectLinks(text: string): ParsedUrl[] {
  const s = String(text || "");
  if (!s.trim()) return [];

  // 先把文本切成候选 token：magnet / ed2k / http(s)，记录各自位置用于局部提取码归属
  const spans: Array<{ tok: string; start: number; end: number }> = [];
  const re = /magnet:\?[^\s"'<>，。；、）)】\]}]+|ed2k:\/\/[^\s"'<>，。；、）)】\]}]+|https?:\/\/[^\s"'<>，。；、）)】\]}]+/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    spans.push({ tok: m[0], start: m.index, end: m.index + m[0].length });
  }

  // 如果没有常规 URL，也尝试把「pan.quark.cn/s/xxx」这类无协议文本识别出来
  if (!spans.length) {
    const bareRe = /(?:pan\.quark\.cn|drive\.uc\.cn|pan\.xunlei\.com|(?:pan|yun)\.baidu\.com|(?:aliyundrive|alipan)\.(?:com|cn)|cloud\.189\.cn|drive\.google\.com|docs\.google\.com|1drv\.(?:ms|live\.com)|onedrive(?:\.live)?\.com|yun\.139\.com|123(?:865|912|684|pan)\.(?:com|cn)|share\.123pan\.cn|115(?:cdn|rc)?\.com|guangyapan\.com|(?:[a-z0-9-]+\.)?(?:ilanzou|lanzou[a-z0-9-]*|lan[zs]o[ux])\.(?:com|net|org|cn))\/[^\s"'<>，。；、）)】\]}]+/gi;
    while ((m = bareRe.exec(s))) spans.push({ tok: m[0], start: m.index, end: m.index + m[0].length });
  }

  const seen = new Set<string>();
  const out: ParsedUrl[] = [];
  for (let i = 0; i < spans.length; i++) {
    const cur = spans[i];
    // 提取码归属窗口：只取本条链接之后、下一条链接之前的文本（避免多链接混排时提取码串号）；
    // 第一条链接额外允许其前面 60 字内的「提取码：xxxx 链接：…」前置写法。
    const nextStart = i + 1 < spans.length ? spans[i + 1].start : s.length;
    const prevPart = i === 0 ? s.slice(0, cur.start).slice(-60) + " " : "";
    const afterPart = s.slice(cur.end, nextStart).slice(0, 120);
    const localWindow = prevPart + cur.tok + " " + afterPart;
    const parsed = parseSingleToken(cur.tok, localWindow, i === 0);
    if (!parsed) continue;
    if (seen.has(parsed.url)) continue;
    seen.add(parsed.url);
    out.push(parsed);
  }
  return out;
}

/**
 * 从整段分享文案里提取出第一个完整分享 URL（剔除中文括号、句号、空格等非 URL 尾巴字符）。
 * 若 input 本身已是纯 URL 则直接规范化返回。
 */
export function stripToShareUrl(input: string): string {
  const s = String(input || "").trim();
  if (!s) return "";

  // 纯 URL 快速路径
  if (/^https?:\/\/\S+$/i.test(s)) {
    const cleaned = cleanUrlToken(s);
    return cleaned.replace(/^http:\/\//i, "https://");
  }

  // 先找分享链接平台 URL（优先于文本里其他 URL）
  const detected = detectLinks(s);
  const share = detected.find((d) => {
    const p = d.provider;
    return p !== "direct" && p !== "video" && p !== "magnet" && p !== "ed2k" && p !== "unknown";
  });
  if (share) {
    // 清理尾部字符
    return share.url.replace(TRAILING_PUNCT_RE, "");
  }

  // 退回第一个任意 http(s) / 裸域名 URL
  const m = /(?:https?:\/\/)?(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}(?::\d+)?(?:\/[^\s"'<>，。；、）)】\]}]*)?/i.exec(s);
  if (m) {
    let u = cleanUrlToken(m[0]);
    if (u && !/^https?:\/\//i.test(u)) u = "https://" + u;
    return u;
  }
  return cleanUrlToken(s);
}
