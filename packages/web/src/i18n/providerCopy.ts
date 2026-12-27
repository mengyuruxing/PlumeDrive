/**
 * 网盘平台描述 / 品牌名 / 风控说明 / 登录指引的本地化展示辅助。
 * 后端返回的协议字段仍保留原值；面向界面的名称、长段介绍与分步指引在非简体中文界面下使用对应语言，
 * 简体中文优先保留后端/预览返回的原文细节。
 * License: AGPL-3.0-or-later
 */
import { translate, type Locale, type MessageKey, type TranslateParams } from "./core";
import { localizedBackendText } from "./backendText";

export type TranslateFn = (key: MessageKey, params?: TranslateParams) => string;

interface ProviderDisplayName {
  name: string;
  shortName: string;
}

const ZH_CN_NAMES: Record<string, ProviderDisplayName> = {
  quark: { name: "夸克网盘", shortName: "夸克" },
  baidu: { name: "百度网盘", shortName: "百度" },
  aliyun: { name: "阿里云盘", shortName: "阿里云盘" },
  pan123: { name: "123 云盘", shortName: "123云盘" },
  pan115: { name: "115 网盘", shortName: "115" },
  xunlei: { name: "迅雷云盘", shortName: "迅雷" },
  uc: { name: "UC 网盘", shortName: "UC" },
  aligo: { name: "天翼云盘", shortName: "天翼云盘" },
  c139: { name: "中国移动云盘", shortName: "139云盘" },
  lanzou: { name: "蓝奏云", shortName: "蓝奏云" },
  ilanzou: { name: "iLanzou 蓝奏优享", shortName: "iLanzou" },
  guangya: { name: "光鸭云盘", shortName: "光鸭" },
  gdrive: { name: "Google Drive", shortName: "Google Drive" },
  onedrive: { name: "OneDrive", shortName: "OneDrive" },
  openlist: { name: "OpenList 聚合桥", shortName: "OpenList" },
  webdav: { name: "WebDAV / 自定义存储", shortName: "WebDAV" },
  direct: { name: "直链下载", shortName: "直链" },
};

const ZH_TW_NAMES: Record<string, ProviderDisplayName> = {
  quark: { name: "夸克網盤", shortName: "夸克" },
  baidu: { name: "百度網盤", shortName: "百度" },
  aliyun: { name: "阿里雲盤", shortName: "阿里雲盤" },
  pan123: { name: "123 雲盤", shortName: "123雲盤" },
  pan115: { name: "115 網盤", shortName: "115" },
  xunlei: { name: "迅雷雲盤", shortName: "迅雷" },
  uc: { name: "UC 網盤", shortName: "UC" },
  aligo: { name: "天翼雲盤", shortName: "天翼雲盤" },
  c139: { name: "中國移動雲盤", shortName: "139雲盤" },
  lanzou: { name: "藍奏雲", shortName: "藍奏雲" },
  ilanzou: { name: "iLanzou 藍奏優享", shortName: "iLanzou" },
  guangya: { name: "光鴨雲盤", shortName: "光鴨" },
  gdrive: { name: "Google Drive", shortName: "Google Drive" },
  onedrive: { name: "OneDrive", shortName: "OneDrive" },
  openlist: { name: "OpenList 聚合橋", shortName: "OpenList" },
  webdav: { name: "WebDAV / 自訂儲存", shortName: "WebDAV" },
  direct: { name: "直鏈下載", shortName: "直鏈" },
};

/** 非中文界面使用国际通用品牌名，避免在英/日/韩/俄等界面直接显示中文品牌名。 */
const INTL_NAMES: Record<string, ProviderDisplayName> = {
  quark: { name: "Quark Drive", shortName: "Quark" },
  baidu: { name: "Baidu Netdisk", shortName: "Baidu" },
  aliyun: { name: "Alipan", shortName: "Alipan" },
  pan123: { name: "123Pan", shortName: "123Pan" },
  pan115: { name: "115 Drive", shortName: "115" },
  xunlei: { name: "Xunlei Cloud", shortName: "Xunlei" },
  uc: { name: "UC Drive", shortName: "UC" },
  aligo: { name: "Tianyi Cloud", shortName: "Tianyi" },
  c139: { name: "China Mobile Cloud 139", shortName: "139 Cloud" },
  lanzou: { name: "Lanzou Cloud", shortName: "Lanzou" },
  ilanzou: { name: "iLanzou", shortName: "iLanzou" },
  guangya: { name: "Guangya Cloud", shortName: "Guangya" },
  gdrive: { name: "Google Drive", shortName: "Google Drive" },
  onedrive: { name: "OneDrive", shortName: "OneDrive" },
  openlist: { name: "OpenList Bridge", shortName: "OpenList" },
  webdav: { name: "WebDAV / Custom Storage", shortName: "WebDAV" },
  direct: { name: "Direct Download", shortName: "Direct" },
};

const HAN_RE = /[\u4e00-\u9fff]/;

function displayNamesFor(locale: Locale): Record<string, ProviderDisplayName> {
  if (locale === "zh-CN") return ZH_CN_NAMES;
  if (locale === "zh-TW") return ZH_TW_NAMES;
  return INTL_NAMES;
}

export function localizedProviderName(id: string | null | undefined, fallback: string | undefined, locale: Locale): string {
  const key = id || "";
  if (locale === "zh-CN" && fallback?.trim()) return fallback;
  const mapped = displayNamesFor(locale)[key]?.name;
  if (mapped) return mapped;
  if (fallback?.trim() && (locale === "zh-CN" || !HAN_RE.test(fallback))) return fallback;
  return key;
}

export function localizedProviderShortName(id: string | null | undefined, fallback: string | undefined, locale: Locale): string {
  const key = id || "";
  if (locale === "zh-CN" && fallback?.trim()) return fallback;
  const mapped = displayNamesFor(locale)[key]?.shortName;
  if (mapped) return mapped;
  if (fallback?.trim() && (locale === "zh-CN" || !HAN_RE.test(fallback))) return fallback;
  return key;
}

export function localizeProviderMeta<T extends { id: string; name: string; shortName: string }>(meta: T, locale: Locale): T {
  return {
    ...meta,
    name: localizedProviderName(meta.id, meta.name, locale),
    shortName: localizedProviderShortName(meta.id, meta.shortName, locale),
  };
}

const DESC_KEYS: Record<string, MessageKey> = {
  quark: "provDesc.quark",
  baidu: "provDesc.baidu",
  aliyun: "provDesc.aliyun",
  pan123: "provDesc.pan123",
  pan115: "provDesc.pan115",
  xunlei: "provDesc.xunlei",
  uc: "provDesc.uc",
  aligo: "provDesc.aligo",
  c139: "provDesc.c139",
  lanzou: "provDesc.lanzou",
  ilanzou: "provDesc.ilanzou",
  guangya: "provDesc.guangya",
  gdrive: "provDesc.gdrive",
  onedrive: "provDesc.onedrive",
  openlist: "provDesc.openlist",
  webdav: "provDesc.webdav",
  direct: "provDesc.direct",
};

const RISK_KEYS: Record<string, MessageKey> = {
  baidu: "risk.baidu",
  aliyun: "risk.aliyun",
  aligo: "risk.aligo",
  gdrive: "risk.gdrive",
  onedrive: "risk.onedrive",
};

/** 各网盘专属 Cookie 关键字段与登录域名（技术字段保持原样，不翻译）。 */
const PROVIDER_TIPS_INFO: Record<string, { domain: string; keys: string }> = {
  quark: { domain: "pan.quark.cn", keys: "__puus / __pus / kps" },
  baidu: { domain: "pan.baidu.com", keys: "BDUSS / STOKEN" },
  aliyun: { domain: "alipan.com", keys: "refresh_token / access_token" },
  pan123: { domain: "www.123pan.com", keys: "authorToken (localStorage)" },
  pan115: { domain: "115.com", keys: "UID / CID / SEID / KID" },
  xunlei: { domain: "pan.xunlei.com", keys: "sub / sessionid / uid" },
  uc: { domain: "drive.uc.cn", keys: "__puus / __pus / kps" },
  aligo: { domain: "cloud.189.cn", keys: "COOKIE_LOGIN_USER / JSESSIONID" },
  c139: { domain: "yun.139.com", keys: "MMCASESSID / Osessionid / RMKEY" },
  lanzou: { domain: "lanzou.com (lanzoui / lanzoux / lanzouw)", keys: "phpdisk_info" },
  ilanzou: { domain: "ilanzou.com", keys: "sso_token" },
  guangya: { domain: "guangyapan.com", keys: "token / session / uid" },
};

export function localizedProviderDescription(id: string, fallback: string | undefined, locale: Locale): string {
  // 简体中文保留后端/内置元数据的原文细节，避免字典概括性文案造成信息丢失
  if (locale === "zh-CN" && fallback?.trim()) return fallback;
  const key = DESC_KEYS[id];
  if (key) return translate(locale, key);
  return fallback || "";
}

export function localizedProviderRisk(id: string, fallback: string | undefined, locale: Locale): string {
  if (!fallback) return "";
  if (locale === "zh-CN") return fallback;
  const key = RISK_KEYS[id];
  if (key) return translate(locale, key);
  return HAN_RE.test(fallback) ? localizedBackendText(fallback, locale) : fallback;
}

export interface ProviderTipsSource {
  id: string;
  tips?: string[];
  loginUrl?: string;
  authMethods?: string[];
}

export function localizedProviderTips(meta: ProviderTipsSource, locale: Locale): string[] {
  const original = Array.isArray(meta.tips) ? meta.tips : [];
  if (locale === "zh-CN" && original.length > 0) return original;
  const t = (key: MessageKey, params?: TranslateParams) => translate(locale, key, params);
  if (meta.id === "openlist") return [t("guideTip.openlist1"), t("guideTip.openlist2"), t("guideTip.security")];
  if (meta.id === "webdav") return [t("guideTip.webdav1"), t("guideTip.webdav2"), t("guideTip.security")];
  const noAuth = (meta.authMethods || []).length === 1 && meta.authMethods?.[0] === "none";
  if (noAuth || meta.id === "direct") return [t("guideTip.public1"), t("guideTip.public2"), t("guideTip.security")];

  const info = PROVIDER_TIPS_INFO[meta.id];
  if (info) {
    const name = localizedProviderName(meta.id, "", locale);
    return [
      t("guideTip.webLogin"),
      t("guideTip.cookieFields", { name, domain: info.domain, keys: info.keys }),
      t("guideTip.security"),
    ];
  }
  const first = t("guideTip.webLogin");
  return [first, t("guideTip.cookieManual"), t("guideTip.security")];
}
