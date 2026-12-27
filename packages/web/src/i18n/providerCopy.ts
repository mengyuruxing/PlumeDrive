/**
 * 网盘平台描述 / 风控说明 / 登录指引的本地化展示辅助
 * 后端返回的品牌名、接口提示仍保留原值；面向界面的长段介绍与新手步骤在非简体中文界面下使用对应语言。
 * License: AGPL-3.0-or-later
 */
import { translate, type Locale, type MessageKey, type TranslateParams } from "./core";

export type TranslateFn = (key: MessageKey, params?: TranslateParams) => string;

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

export function localizedProviderDescription(id: string, fallback: string | undefined, locale: Locale): string {
  const key = DESC_KEYS[id];
  if (key) return translate(locale, key);
  return fallback || "";
}

export function localizedProviderRisk(id: string, fallback: string | undefined, locale: Locale): string {
  if (!fallback) return "";
  const key = RISK_KEYS[id];
  if (key) return translate(locale, key);
  return fallback;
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
  const t = (key: MessageKey) => translate(locale, key);
  if (meta.id === "openlist") return [t("guideTip.openlist1"), t("guideTip.openlist2"), t("guideTip.security")];
  if (meta.id === "webdav") return [t("guideTip.webdav1"), t("guideTip.webdav2"), t("guideTip.security")];
  const noAuth = (meta.authMethods || []).length === 1 && meta.authMethods?.[0] === "none";
  if (noAuth || meta.id === "direct") return [t("guideTip.public1"), t("guideTip.public2"), t("guideTip.security")];
  const first = t("guideTip.webLogin");
  return [first, t("guideTip.cookieManual"), t("guideTip.security")];
}
