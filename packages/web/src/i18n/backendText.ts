/**
 * 后端动态错误/提示原文的非中文界面标识。
 * 后端接口与 MCP 协议文本仍为中文；无法安全机器翻译的动态正文保留原文，但在非简体中文界面前加本地化的“服务器消息”标识，
 * 避免用户误以为是当前语言的应用文案。已是目标语言/英文技术文本或已加标识的文本保持原样。
 * License: AGPL-3.0-or-later
 */
import { getActiveLocale, type Locale } from "./core";

const PREFIXES: Record<Locale, string> = {
  "zh-CN": "",
  "zh-TW": "伺服器訊息：",
  en: "Server message: ",
  ja: "サーバーからのメッセージ：",
  ko: "서버 메시지: ",
  es: "Mensaje del servidor: ",
  fr: "Message du serveur : ",
  de: "Servermeldung: ",
  ru: "Сообщение сервера: ",
  "pt-BR": "Mensagem do servidor: ",
};

const CJK_RE = /[\u4e00-\u9fff]/;

export function localizedBackendText(message: string | null | undefined, locale: Locale = getActiveLocale()): string {
  const text = typeof message === "string" ? message : "";
  if (!text || locale === "zh-CN" || !CJK_RE.test(text)) return text;
  for (const prefix of Object.values(PREFIXES)) {
    if (prefix && text.startsWith(prefix)) return text;
  }
  return `${PREFIXES[locale] || PREFIXES.en}${text}`;
}

export const BACKEND_TEXT_PREFIXES = PREFIXES;
