import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  APP_LANGUAGES,
  isAppLanguage,
  normalizeAppLanguage,
  resolveLanguageSetting,
} from "../src/language.js";
import {
  DICTIONARIES,
  LOCALE_LABELS,
  LOCALE_PENDING_KEY,
  LOCALE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  clearPendingLocale,
  getActiveLocale,
  interpolate,
  isLocale,
  normalizeLocale,
  readPendingLocale,
  readStoredLocale,
  resolveLanguageSaveResult,
  resolveInitialLocale,
  resolveServerLanguageSync,
  setActiveLocale,
  tGlobal,
  translate,
  writePendingLocale,
  writeStoredLocale,
  type LocaleStorageLike,
  type Locale,
} from "../../web/src/i18n/core";
import {
  localizeProviderMeta,
  localizedProviderName,
  localizedProviderDescription,
  localizedProviderRisk,
  localizedProviderShortName,
  localizedProviderTips,
} from "../../web/src/i18n/providerCopy";
import { localizedBackendText } from "../../web/src/i18n/backendText";
import { LOCALIZED_MCP_TOOL_NAMES, localizedMcpInstructions, localizedMcpToolDescription } from "../../web/src/i18n/mcpCopy";
import {
  localizeAutoUpdateReason,
  localizeUpdateBackendError,
  localizeUpdateCaughtError,
  localizeUpdateSourceLabel,
  localizeUpdateSourceName,
  localizeUpdateStage,
} from "../../web/src/i18n/updateCopy";
import { PLUME_MCP_TOOL_NAMES } from "../src/mcp/catalog.js";
import { timeAgo, formatDuration } from "../../web/src/utils";
import {
  DESKTOP_LOCALES,
  DESKTOP_STRINGS,
  dtBackend,
  getDesktopLocale,
  localizedDesktopProviderName,
  normalizeDesktopLocale,
  setDesktopLocale,
  translateDesktop,
  dt,
  type DesktopLocale,
} from "../../desktop/src/desktopI18n";

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const readRepo = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), "utf8");

const PLACEHOLDER_RE = /(?<!\{)\{([a-zA-Z_][a-zA-Z0-9_]*)\}(?!\})/g;
function placeholdersOf(template: string): string[] {
  return [...new Set([...template.matchAll(PLACEHOLDER_RE)].map((m) => m[1]))].sort();
}

const README_FILES = [
  "README.md",
  "README.zh-TW.md",
  "README.en.md",
  "README.ja.md",
  "README.ko.md",
  "README.es.md",
  "README.fr.md",
  "README.de.md",
  "README.ru.md",
  "README.pt-BR.md",
];

const PROVIDER_IDS = [
  "quark", "baidu", "aliyun", "pan123", "pan115", "xunlei", "uc", "aligo",
  "c139", "lanzou", "ilanzou", "guangya", "gdrive", "onedrive", "openlist", "webdav", "direct",
];

afterEach(() => {
  setActiveLocale("zh-CN");
  setDesktopLocale("zh-CN");
});

describe("多语言基础：支持语言列表一致与语言代码归一化", () => {
  it("后端设置、Web 前端、桌面壳三方语言列表完全一致（共 10 种）", () => {
    expect([...APP_LANGUAGES]).toHaveLength(10);
    expect([...SUPPORTED_LOCALES]).toEqual([...APP_LANGUAGES]);
    expect([...DESKTOP_LOCALES]).toEqual([...APP_LANGUAGES]);
    expect(SUPPORTED_LOCALES).toEqual([
      "zh-CN", "zh-TW", "en", "ja", "ko", "es", "fr", "de", "ru", "pt-BR",
    ]);
  });

  it("原生语言名称完整非空", () => {
    expect(Object.keys(LOCALE_LABELS).sort()).toEqual([...SUPPORTED_LOCALES].sort());
    for (const loc of SUPPORTED_LOCALES) expect(LOCALE_LABELS[loc].trim().length).toBeGreaterThan(0);
    expect(LOCALE_LABELS["pt-BR"]).toBe("Português (Brasil)");
    expect(LOCALE_STORAGE_KEY).toBe("plumedrive.locale");
  });

  it("normalizeAppLanguage / normalizeLocale / normalizeDesktopLocale 处理地区变体与非法输入", () => {
    const cases: Array<[string, string]> = [
      ["zh-CN", "zh-CN"], ["zh_SG", "zh-CN"], ["zh", "zh-CN"],
      ["zh-TW", "zh-TW"], ["zh-HK", "zh-TW"], ["zh-Hant", "zh-TW"], ["zh-Hant-TW", "zh-TW"],
      ["en-US", "en"], ["en-GB", "en"], ["ja-JP", "ja"], ["ko-KR", "ko"],
      ["es-ES", "es"], ["es-MX", "es"], ["fr-CA", "fr"], ["de-AT", "de"], ["ru-RU", "ru"],
      ["pt-BR", "pt-BR"], ["pt-PT", "pt-BR"], ["pt_BR", "pt-BR"],
    ];
    for (const [input, expected] of cases) {
      expect(normalizeAppLanguage(input)).toBe(expected);
      expect(normalizeLocale(input)).toBe(expected);
      expect(normalizeDesktopLocale(input)).toBe(expected);
    }
    for (const bad of [undefined, null, "", "   ", "klingon", 123, {}]) {
      expect(normalizeAppLanguage(bad)).toBeUndefined();
      expect(normalizeLocale(bad)).toBeUndefined();
      expect(normalizeDesktopLocale(bad)).toBeUndefined();
    }
    expect(isAppLanguage("zh-TW")).toBe(true);
    expect(isAppLanguage("zh-Hant")).toBe(false);
    expect(isLocale("en")).toBe(true);
    expect(isLocale("en-US")).toBe(false);
  });

  it("resolveLanguageSetting 合并设置语言：合法补丁归一化、非法补丁保留旧值、未传补丁沿用旧值", () => {
    expect(resolveLanguageSetting("en", "zh-Hant-TW")).toBe("zh-TW");
    expect(resolveLanguageSetting("en", "pt_BR")).toBe("pt-BR");
    expect(resolveLanguageSetting("en", "xx-bogus")).toBe("en");
    expect(resolveLanguageSetting("ja", undefined)).toBe("ja");
    expect(resolveLanguageSetting(undefined, "fr-CA")).toBe("fr");
    expect(resolveLanguageSetting(undefined, "xx-bogus")).toBeUndefined();
    expect(resolveLanguageSetting(undefined, undefined)).toBeUndefined();
  });

  it("resolveInitialLocale 优先本机持久化选择，其次系统/浏览器语言，最后回退简体中文", () => {
    expect(resolveInitialLocale("ja", "en-US")).toBe("ja");
    expect(resolveInitialLocale("invalid", "fr-FR")).toBe("fr");
    expect(resolveInitialLocale(null, "zh-HK")).toBe("zh-TW");
    expect(resolveInitialLocale(null, "unknown-lang")).toBe("zh-CN");
    expect(resolveInitialLocale(null, null)).toBe("zh-CN");
  });
});

describe("Web 10 语言字典：键完整性、非空、占位符一致与质量抽查", () => {
  const baseKeys = Object.keys(DICTIONARIES["zh-CN"]).sort();

  it("每个语言都覆盖全部键（与 zh-CN 完全一致，无缺失无多余），值非空且占位符集合一致", () => {
    expect(baseKeys.length).toBeGreaterThan(600);
    for (const loc of SUPPORTED_LOCALES) {
      const dict = DICTIONARIES[loc] as Record<string, string>;
      expect(Object.keys(dict).sort(), `keys mismatch for ${loc}`).toEqual(baseKeys);
      for (const key of baseKeys) {
        const val = dict[key];
        expect(typeof val === "string" && val.trim().length > 0, `${loc}:${key} empty`).toBe(true);
        expect(placeholdersOf(val), `${loc}:${key} placeholders mismatch`).toEqual(
          placeholdersOf((DICTIONARIES["zh-CN"] as Record<string, string>)[key]),
        );
      }
    }
  });

  it("非中文语言的核心按钮/导航与简体中文基准不同（日语允许正常汉字但译文不同）", () => {
    const nonChineseLocales: Locale[] = ["en", "ja", "ko", "es", "fr", "de", "ru", "pt-BR"];
    const zh = DICTIONARIES["zh-CN"] as Record<string, string>;
    for (const loc of nonChineseLocales) {
      const dict = DICTIONARIES[loc] as Record<string, string>;
      for (const key of ["nav.dashboard", "nav.parse", "common.save", "common.cancel", "common.download", "settings.engineTitle"]) {
        // 日语本身正常使用「保存」等汉字词，因此仅要求日语导航词不同，其余语言要求不等于简体基准
        if (loc === "ja" && (key === "common.save" || key === "settings.engineTitle")) continue;
        expect(dict[key], `${loc}:${key} identical to Simplified Chinese`).not.toBe(zh[key]);
      }
    }
    // 非汉字语言不应包含汉字
    for (const loc of ["en", "ko", "es", "fr", "de", "ru", "pt-BR"] as Locale[]) {
      expect(DICTIONARIES[loc]["nav.dashboard"]).not.toMatch(/[一-鿿]/);
    }
    expect(DICTIONARIES["zh-TW"]["common.save"]).toBe("儲存");
    expect(DICTIONARIES["zh-CN"]["common.save"]).toBe("保存");
  });

  it("translate 与插值替换：支持参数、保留未知占位符与双花括号字面量、未知键回退", () => {
    expect(translate("en", "common.save")).toBe("Save");
    expect(translate("ja", "nav.dashboard")).toBe("概要");
    expect(translate("zh-CN", "nav.dashboard")).toBe("概览");
    expect(translate("de", "app.copiedDownloadPath", { dir: "D:\\dl" })).toBe("Standard-Downloadpfad kopiert: D:\\dl");
    expect(interpolate("A {x} B {y} C {missing} D {{keep}}", { x: 1, y: "two" })).toBe("A 1 B two C {missing} D {{keep}}");
    for (const loc of SUPPORTED_LOCALES) {
      const s = translate(loc, "settings.oneClickUpdate", { version: "9.9.9" });
      expect(s).toContain("9.9.9");
      expect(s).not.toContain("{version}");
      expect(s).not.toContain("{");
    }
  });

  it("非 React 全局 tGlobal 与 timeAgo / formatDuration 跟随当前激活语言", () => {
    setActiveLocale("en");
    expect(getActiveLocale()).toBe("en");
    expect(tGlobal("common.cancel")).toBe("Cancel");
    const twoMinAgo = Date.now() - 2 * 60 * 1000;
    expect(timeAgo(twoMinAgo)).toBe("2m ago");
    expect(formatDuration(75)).toBe("1m 15s");

    setActiveLocale("zh-CN");
    expect(tGlobal("common.cancel")).toBe("取消");
    expect(timeAgo(twoMinAgo)).toBe("2 分钟前");
    expect(formatDuration(75)).toBe("1 分 15 秒");
    expect(timeAgo(null)).toBe("从未");

    setActiveLocale("ja");
    expect(timeAgo(Date.now() - 5 * 1000)).toBe("たった今");
  });

  it("网盘描述、风控与登录指引在对应语言下本地化，简体 zh-CN 保留原有详细 tips", () => {
    const originalTips = ["原始提示 1", "原始提示 2"];
    for (const id of PROVIDER_IDS) {
      const zhDesc = localizedProviderDescription(id, "中文兜底描述", "zh-CN");
      for (const loc of ["en", "fr", "ja", "ko", "ru"] as Locale[]) {
        const desc = localizedProviderDescription(id, "中文兜底描述", loc);
        expect(desc.length, `${loc} ${id} desc`).toBeGreaterThan(8);
        expect(desc).not.toContain("中文兜底描述");
        expect(desc, `${loc} ${id} desc unchanged from zh-CN`).not.toBe(zhDesc);
        const tips = localizedProviderTips({ id, tips: originalTips, authMethods: ["cookie"], loginUrl: "https://example.com" }, loc);
        expect(tips.length).toBeGreaterThanOrEqual(2);
        for (const tip of tips) {
          expect(tip).not.toMatch(/原始提示/);
          if (loc !== "ja") expect(/[一-鿿]/.test(tip), `${loc} ${id} tip CJK: ${tip}`).toBe(false);
        }
        if (loc !== "ja") expect(/[一-鿿]/.test(desc), `${loc} ${id} desc has Han`).toBe(false);
      }
      const zhTips = localizedProviderTips({ id, tips: originalTips, authMethods: ["cookie"] }, "zh-CN");
      expect(zhTips).toEqual(originalTips);
    }
    const riskEn = localizedProviderRisk("baidu", "中文风控", "en");
    expect(riskEn).not.toContain("中文风控");
    expect(/[一-鿿]/.test(riskEn)).toBe(false);
  });
});

describe("桌面壳 10 语言字典与全局切换", () => {
  it("桌面壳所有语言键与 zh-CN 完全一致，非空且占位符一致", () => {
    const zhKeys = Object.keys(DESKTOP_STRINGS["zh-CN"]).sort();
    for (const loc of DESKTOP_LOCALES) {
      const d = DESKTOP_STRINGS[loc] as Record<string, string>;
      expect(Object.keys(d).sort()).toEqual(zhKeys);
      for (const k of zhKeys) {
        expect(d[k].trim().length, `${loc}:${k} empty`).toBeGreaterThan(0);
        expect(placeholdersOf(d[k]), `${loc}:${k} placeholders`).toEqual(placeholdersOf(DESKTOP_STRINGS["zh-CN"][k]));
      }
    }
  });

  it("dt 与 setDesktopLocale 同步托盘、对话框和登录窗口文案", () => {
    setDesktopLocale("fr-FR");
    expect(getDesktopLocale()).toBe("fr");
    expect(dt("tray.quit")).toBe("Quitter");
    expect(dt("login.finishImport")).toBe("Terminer et importer");
    expect(dt("login.importFailed", { message: "boom" })).toBe("Échec de l'import : boom");

    setDesktopLocale("en-US");
    expect(dt("tray.show")).toContain("PlumeDrive");
    expect(translateDesktop("ru" as DesktopLocale, "login.reading")).toBe("Чтение…");

    setDesktopLocale("not-a-locale");
    expect(getDesktopLocale()).toBe("en");
    expect(localizedDesktopProviderName("quark", "夸克网盘", "en")).toBe("Quark");
    expect(localizedDesktopProviderName("quark", "夸克网盘", "zh-TW")).toBe("夸克");
    expect(localizedDesktopProviderName("quark", "夸克网盘", "zh-CN")).toBe("夸克网盘");
    expect(localizedDesktopProviderName("unknown", "中文名", "fr")).toBe("unknown");
    expect(dtBackend("保存失败")).toBe("Server message: 保存失败");
    expect(dtBackend("Server message: 保存失败")).toBe("Server message: 保存失败");
    setDesktopLocale("zh-CN");
    expect(dtBackend("保存失败")).toBe("保存失败");
  });
});

describe("持久化与设置接入、README 多语言、静态集成守卫", () => {
  it("后端 mergeSettings 校验 language 并写入加密配置库；前端同时持久化 localStorage、后端设置和桌面壳", () => {
    const serverSrc = readRepo("packages/core/src/server.ts");
    expect(serverSrc).toContain("resolveLanguageSetting(base.language, patch.language)");
    expect(serverSrc).toContain('vault.setSetting("settings", settings)');
    const typesSrc = readRepo("packages/core/src/types.ts");
    expect(typesSrc).toContain("language?: string");

    const ctxSrc = readRepo("packages/web/src/i18n/context.tsx");
    expect(ctxSrc).toContain("writeStoredLocale(next)");
    expect(ctxSrc).toContain("writePendingLocale(next)");
    expect(ctxSrc).toContain("saveSettings({ language: target }");
    expect(ctxSrc).toContain("resolveServerLanguageSync");
    expect(ctxSrc).toContain("resolveLanguageSaveResult");
    expect(ctxSrc).toContain("setActiveLocale(decision.locale)");
    expect(ctxSrc).toContain("window.plumeDesktop?.setLanguage?.(locale)");
    const storeSrc = readRepo("packages/web/src/store.tsx");
    expect(storeSrc).toContain("languageRevRef");
    expect(storeSrc).toContain("readPendingLocale()");

    const toolsSrc = readRepo("packages/web/src/pages/ToolsPage.tsx");
    expect(toolsSrc).toContain("data-language-option={l}");
    expect(toolsSrc).toContain("locales.map");
    expect(toolsSrc).toContain("setLocale(l)");
    // 语言切换不得触发整表重置未保存编辑
    expect(toolsSrc).not.toMatch(/\},\s*\[settings\]\);/);
    expect(toolsSrc).toContain("[settings.downloadDir]");
  });

  it("主要界面与桌面壳组件均通过 useI18n / dt 翻译，无残留硬编码界面中文标签", () => {
    const uiFiles = [
      "packages/web/src/components/Sidebar.tsx",
      "packages/web/src/components/Titlebar.tsx",
      "packages/web/src/components/CommandPalette.tsx",
      "packages/web/src/components/AddAccountModal.tsx",
      "packages/web/src/pages/DashboardPage.tsx",
      "packages/web/src/pages/DownloadsPage.tsx",
      "packages/web/src/pages/TransfersPage.tsx",
      "packages/web/src/pages/FilesPage.tsx",
      "packages/web/src/pages/AccountsPage.tsx",
      "packages/web/src/pages/ToolsPage.tsx",
      "packages/web/src/pages/McpCenterPage.tsx",
      "packages/web/src/pages/ParsePage.tsx",
    ];
    for (const f of uiFiles) {
      const src = readRepo(f);
      expect(src, `${f} should use useI18n`).toContain("useI18n(");
      // 不包含硬编码中文 placeholder / title 属性（示例或代码外）
      expect(src, `${f} hardcoded Chinese placeholder`).not.toMatch(/placeholder="[^"]*[一-鿿]/);
      expect(src, `${f} hardcoded Chinese title attr`).not.toMatch(/\stitle="[^"]*[一-鿿]/);
    }

    expect(readRepo("packages/desktop/src/main.ts")).toContain("ui-locale.json");
    expect(readRepo("packages/desktop/src/main.ts")).toContain('ipcMain.on("app:set-language"');
    expect(readRepo("packages/desktop/src/loginWindow.ts")).toContain("export function setActiveLoginLocale");
    const preloadLogin = readRepo("packages/desktop/src/loginPreload.ts");
    expect(preloadLogin).toContain('translateDesktop(currentLocale, "login.finishImport")');
    expect(preloadLogin).not.toContain('btn.textContent = "完成并导入"');
  });

  it("README 保持简体中文，顶部提供 10 种语言切换链接，且其余 9 种语言版本全部存在且完整", () => {
    const base = readRepo("README.md");
    expect(base).toContain("开源的多网盘聚合登录");
    expect(base).toContain("界面语言");

    const rootVersion = String(JSON.parse(readRepo("package.json")).version || "").trim();
    for (const file of README_FILES) {
      const p = path.join(repoRoot, file);
      expect(fs.existsSync(p), `${file} missing`).toBe(true);
      const content = fs.readFileSync(p, "utf8");
      const firstLine = content.split(/\r?\n/)[0];
      for (const target of README_FILES) {
        expect(firstLine, `${file} missing top link to ${target}`).toContain(`(./${target})`);
      }
      expect(content).toContain(`PlumeDrive-${rootVersion}-Windows-x64-Portable.zip`);
      if (file !== "README.md") {
        expect(content).not.toBe(base);
        expect(content).toContain("pnpm check");
        expect(content).toContain("pnpm test:downloads");
        expect(content).toContain("AGPL-3.0-or-later");
      }
    }
  });

  it("韩文/俄文坏字与明显误译已清理（字典与 README 守卫）", () => {
    const ko = readRepo("packages/web/src/i18n/locales/ko.ts");
    const koBad = /볼내|볼낸|남려|누륾|클우드|클이언트|남부망|남부 IP|남의 모든 파일|폴더 남부는/;
    expect(ko, "Korean dictionary still contains corrupted words").not.toMatch(koBad);
    expect(readRepo("README.ko.md"), "Korean README still contains corrupted words").not.toMatch(koBad);

    const ru = readRepo("packages/web/src/i18n/locales/ru.ts");
    expect(ru).not.toMatch(/\bв клик\b/);
    expect(ru).not.toContain("зашифрованно сохраняются");
    expect(ru).not.toContain("Неторопливая по лимитам");
  });

  it("离线语言切换与失败重试：pending 持久化，旧服务端值不能覆盖本地选择", () => {
    const map = new Map<string, string>();
    const storage: LocaleStorageLike = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => { map.set(k, v); },
      removeItem: (k) => { map.delete(k); },
    };
    writeStoredLocale("fr", storage);
    writePendingLocale("fr", storage);
    expect(readStoredLocale(storage)).toBe("fr");
    expect(readPendingLocale(storage)).toBe("fr");
    expect(map.has(LOCALE_PENDING_KEY)).toBe(true);

    // 本地有待同步选择时，服务端旧值必须忽略
    expect(resolveServerLanguageSync("en", { pending: "fr", applied: undefined, current: "fr" })).toEqual({ type: "ignore" });
    // 已应用过的值重复到达不得回滚
    expect(resolveServerLanguageSync("en", { pending: null, applied: "en", current: "fr" })).toEqual({ type: "ignore" });
    // 当前语言即服务端值：仅确认，不重复渲染
    expect(resolveServerLanguageSync("fr", { pending: null, applied: "en", current: "fr" })).toEqual({ type: "ack" });
    // 真正的新远端值（SSE 跨窗口）才应用
    expect(resolveServerLanguageSync("de", { pending: null, applied: "en", current: "fr" })).toEqual({ type: "apply", locale: "de" });
    expect(resolveServerLanguageSync("xx", { pending: null, applied: "en", current: "fr" })).toEqual({ type: "ignore" });

    expect(resolveLanguageSaveResult("fr", "fr", "fr")).toEqual({ pending: null, confirmed: true });
    expect(resolveLanguageSaveResult("fr", "fr", null)).toEqual({ pending: "fr", confirmed: false });
    expect(resolveLanguageSaveResult("fr", "de", "fr")).toEqual({ pending: "de", confirmed: false });

    clearPendingLocale(storage);
    expect(readPendingLocale(storage)).toBeNull();
    expect(map.has(LOCALE_PENDING_KEY)).toBe(false);
    expect(readPendingLocale(null)).toBeNull();
  });

  it("非中文界面 provider 名称与专属登录提示本地化，zh-CN 保留原文细节", () => {
    for (const id of PROVIDER_IDS) {
      for (const loc of SUPPORTED_LOCALES) {
        const name = localizedProviderName(id, "中文兜底名", loc);
        const short = localizedProviderShortName(id, "中文兜底名", loc);
        expect(name.trim(), `${loc}:${id} name empty`).not.toBe("");
        expect(short.trim(), `${loc}:${id} short empty`).not.toBe("");
        if (loc !== "zh-CN" && loc !== "zh-TW") {
          expect(name, `${loc}:${id} name leaked Chinese`).not.toMatch(/[一-鿿]/);
          expect(short, `${loc}:${id} short leaked Chinese`).not.toMatch(/[一-鿿]/);
        }
      }
    }
    // zh-CN 保留后端/预览原文
    const zhMeta = { id: "aligo", name: "天翼云盘", shortName: "天翼", description: "原文细节" };
    expect(localizeProviderMeta(zhMeta, "zh-CN").name).toBe("天翼云盘");
    expect(localizedProviderDescription("aligo", "原文细节", "zh-CN")).toBe("原文细节");
    expect(localizedProviderRisk("baidu", "风控原文", "zh-CN")).toBe("风控原文");

    // 各网盘专属关键字段不得退化为完全相同的通用提示
    expect(localizedProviderTips({ id: "baidu", tips: ["原始"], authMethods: ["cookie"] }, "en").join(" ")).toContain("BDUSS");
    expect(localizedProviderTips({ id: "aliyun", tips: ["原始"], authMethods: ["cookie"] }, "en").join(" ")).toContain("refresh_token");
    expect(localizedProviderTips({ id: "pan123", tips: ["原始"], authMethods: ["cookie"] }, "en").join(" ")).toContain("authorToken");
    expect(localizedProviderTips({ id: "webdav", tips: ["原始"], authMethods: ["cookie"] }, "en").join(" ")).toContain("WebDAV");
    expect(localizedProviderTips({ id: "gdrive", tips: ["原始"], authMethods: ["none"] }, "en").join(" ")).toContain("No login");
    expect(localizedProviderTips({ id: "baidu", tips: ["原始中文提示"], authMethods: ["cookie"] }, "zh-CN")).toEqual(["原始中文提示"]);
  });

  it("MCP 界面文案覆盖 12 个规范工具与接入规范；旧工具名兜底已清理", () => {
    expect([...LOCALIZED_MCP_TOOL_NAMES].sort()).toEqual([...PLUME_MCP_TOOL_NAMES].sort());
    expect(PLUME_MCP_TOOL_NAMES).toHaveLength(12);
    for (const loc of SUPPORTED_LOCALES) {
      const instr = localizedMcpInstructions(loc);
      expect(instr.trim(), `${loc} instructions empty`).not.toBe("");
      for (const name of ["parse_share", "download_share_to_local", "save_share_to_cloud", "list_accounts"]) {
        expect(instr, `${loc} instructions missing ${name}`).toContain(name);
      }
      const fallback = DICTIONARIES[loc]["mcp.aiPromptFallbackInstructions"];
      expect(fallback).toContain("download_share_to_local");
      expect(fallback).toContain("save_share_to_cloud");
      expect(fallback).not.toMatch(/\bdownload_share\b/);
      expect(fallback).not.toMatch(/\bsave_share\b/);
      expect(fallback).not.toMatch(/\blist_providers\b/);
      expect(fallback).not.toMatch(/\bdetect_links\b/);
      for (const name of PLUME_MCP_TOOL_NAMES) {
        const desc = localizedMcpToolDescription(name, "后端中文描述", loc);
        expect(desc.trim(), `${loc}:${name} desc empty`).not.toBe("");
        if (loc !== "zh-CN" && loc !== "zh-TW" && loc !== "ja") {
          expect(desc, `${loc}:${name} desc leaked Chinese`).not.toMatch(/[一-鿿]/);
        }
      }
    }
    // zh-CN 使用后端原文
    expect(localizedMcpToolDescription("parse_share", "后端中文描述", "zh-CN")).toBe("后端中文描述");
  });

  it("后端中文动态文案在非中文界面加清晰标识，不重复加标、不改英文/简体原文", () => {
    expect(localizedBackendText("保存失败", "zh-CN")).toBe("保存失败");
    expect(localizedBackendText("保存失败", "en")).toBe("Server message: 保存失败");
    expect(localizedBackendText("保存失败", "ko")).toBe("서버 메시지: 保存失败");
    expect(localizedBackendText("Server message: 保存失败", "en")).toBe("Server message: 保存失败");
    expect(localizedBackendText("Save failed", "en")).toBe("Save failed");
    expect(localizedBackendText("", "en")).toBe("");
  });

  it("数量词采用标签化/无屈折写法，不出现 1 tasks / 1 items 等错误", () => {
    const countKeys = [
      "titlebar.taskCount", "dash.loggedInAccounts", "dash.needReloginCount", "dash.completedSummary",
      "dash.completedSummaryHistory", "dash.viewRemainingAccounts", "dl.totalRecords", "accounts.summary",
      "accounts.resultsFound", "accounts.supportedSummary", "accounts.importedToast", "accounts.loggedInCountTitle",
      "files.selectedItems", "files.selectedCreatedToast", "parse.detectedCount", "parse.selectedSummary",
      "parse.saveSelectedNote", "parse.totalItems", "parse.downloadCreatedToast", "parse.pwdCountSuffix",
      "tr.batchDoneToast", "tr.processedCount", "settings.supportedStorageVal",
    ];
    const params = { count: 1, total: 1, active: 1, ok: 1, tasks: 1, size: "1 MB" } as const;
    const badByLocale: Partial<Record<Locale, RegExp>> = {
      en: /\b1 (tasks|items|accounts|results|platforms|records|links|download tasks|selected items|access codes)\b/i,
      es: /\b1 (tareas|cuentas|resultados|plataformas|registros|enlaces|elementos|códigos|descargas|ítems|procesados)\b/i,
      fr: /\b1 (tâches|comptes|résultats|plateformes|enregistrements|liens|éléments|codes|traités)\b/i,
      de: /\b1 (Aufgaben|Konten|Ergebnisse|Plattformen|Einträge|Links|Elemente|Zugriffscodes|Downloads)\b/i,
      "pt-BR": /\b1 (tarefas|contas|resultados|plataformas|registros|links|itens|códigos|downloads|processados)\b/i,
    };
    for (const [loc, bad] of Object.entries(badByLocale) as Array<[Locale, RegExp]>) {
      for (const key of countKeys) {
        const text = translate(loc, key as never, params as never);
        expect(text, `${loc}:${key} => ${text}`).not.toMatch(bad);
      }
    }
    // 桌面壳 cookie 数量同样避免 1 fields
    expect(translateDesktop("en", "login.cookiePreview", { count: 1, keyNote: "" })).not.toMatch(/1 cookie fields/i);
    expect(translateDesktop("es", "login.cookiePreview", { count: 1, keyNote: "" })).not.toMatch(/1 campos/i);
  });

  it("ParsePage 不再硬编码拼接提取码，且 README 统一为 12 工具事实并修正品牌/测试数", () => {
    const parseSrc = readRepo("packages/web/src/pages/ParsePage.tsx");
    expect(parseSrc).not.toContain("提取码：");
    expect(parseSrc).toContain("parse.shareCopyWithPwd");
    expect(parseSrc).toContain("handleDetectAndParse(url, pwd)");
    expect(parseSrc).toContain("localeCompare");
    expect(parseSrc).toContain("getActiveLocale()");

    const base = readRepo("README.md");
    expect(base).not.toContain("120 项");
    for (const file of README_FILES) {
      const content = readRepo(file);
      for (const tool of PLUME_MCP_TOOL_NAMES) {
        expect(content, `${file} missing MCP tool ${tool}`).toContain(`\`${tool}\``);
      }
      expect(content, `${file} should state 12 tools`).toContain("12");
      expect(content, `${file} still has old 14-tool list`).not.toContain("`list_providers` · `list_accounts` · `detect_links`");
      expect(content, `${file} still labels Lanzou VIP`).not.toContain("Lanzou VIP");
    }
  });

  it("在线更新卡片：已知阶段/来源/不可更新原因/错误本地化，未知动态后端文本加标识", () => {
    // 阶段
    const fetching = "正在获取最新版本信息（自动切换官方/镜像源）…";
    expect(localizeUpdateStage(fetching, "en")).toBe("Fetching latest version info (auto-switching official/mirror sources)…");
    expect(localizeUpdateStage("正在下载 test.zip…", "ko")).toBe("test.zip 다운로드 중…");
    expect(localizeUpdateStage("正在校验更新包完整性（SHA-256）…", "ja")).toContain("SHA-256");
    expect(localizeUpdateStage("正在解压并核对版本…", "ru")).toContain("Распаковка");
    expect(localizeUpdateStage("更新包已就绪，即将重启 App 完成更新…", "fr")).toContain("redémarrage");
    expect(localizeUpdateStage("源 1/3 · GitHub 官方直连：正在连接…", "en")).toBe("Source 1/3 · GitHub official direct: Connecting…");
    expect(localizeUpdateStage("源 2/3 · gh-proxy.com：已下载 1.2/3.4 MB（35%，1.2 MB/s）", "es")).toBe("Fuente 2/3 · gh-proxy.com: Descargando el paquete de actualización…");
    expect(localizeUpdateStage("源 2/3 · GitHub 官方直连（PowerShell 系统代理）：正在校验 SHA-256…", "de")).toContain("PowerShell-Systemproxy");
    expect(localizeUpdateStage("SHA-256 校验通过（下载源：GitHub 官方直连）", "pt-BR")).toContain("GitHub oficial direto");
    expect(localizeUpdateStage("未知后端阶段", "en")).toBe("Server message: 未知后端阶段");
    expect(localizeUpdateStage("Server message: 未知后端阶段", "en")).toBe("Server message: 未知后端阶段");
    expect(localizeUpdateStage(fetching, "zh-CN")).toBe(fetching);

    // 版本来源
    expect(localizeUpdateSourceLabel("GitHub 官方接口", "en")).toBe("GitHub official API");
    expect(localizeUpdateSourceLabel("GitHub 官方网页（API 限流/直连自动切换）", "fr")).toContain("GitHub");
    expect(localizeUpdateSourceLabel("镜像元数据交叉核对（gh-proxy.com + ghproxy.net）", "de")).toContain("gh-proxy.com + ghproxy.net");
    expect(localizeUpdateSourceLabel("未知来源字节", "en")).toBe("Server message: 未知来源字节");
    expect(localizeUpdateSourceLabel("GitHub 官方接口", "zh-CN")).toBe("GitHub 官方接口");
    expect(localizeUpdateSourceName("GitHub 官方直连", "ko")).toBe("GitHub 공식 직접 연결");
    expect(localizeUpdateSourceName("镜像源", "ru")).toBe("Зеркальный источник");
    expect(localizeUpdateSourceName("gh-proxy.com", "en")).toBe("gh-proxy.com");

    // 不可自动更新原因（按 mode 枚举本地化；zh-CN 保留后端原文）
    expect(localizeAutoUpdateReason("installed", "后端原文", "en")).toContain("Installed layout");
    expect(localizeAutoUpdateReason("source", "后端原文", "ja")).toContain("ソース / Web サービスモード");
    expect(localizeAutoUpdateReason("dev", "后端原文", "ko")).toContain("개발 실행 모드");
    expect(localizeAutoUpdateReason("unsupported", "后端原文", "es")).toContain("Este entorno");
    expect(localizeAutoUpdateReason("source", "后端原文", "zh-CN")).toBe("后端原文");

    // 检查失败与上次更新失败原因
    const composite = "无法获取最新版本信息（官方接口/网页与镜像均不可达：官方 API 返回空版本号；fetch failed）";
    const enComposite = localizeUpdateBackendError(composite, "en");
    expect(enComposite).toContain("Could not get the latest version info");
    expect(enComposite).toContain("The official API returned an empty version number");
    expect(enComposite).not.toContain("官方 API");
    expect(localizeUpdateBackendError("GitHub 返回的版本号为空", "ja")).toContain("バージョン番号");
    expect(localizeUpdateBackendError("无法连接 GitHub 检查更新：fetch failed", "ru")).toContain("Не удалось подключиться к GitHub");
    expect(localizeUpdateBackendError("未知检查失败原因", "en")).toBe("Server message: 未知检查失败原因");
    expect(localizeUpdateBackendError("Server message: 未知检查失败原因", "en")).toBe("Server message: 未知检查失败原因");
    expect(localizeUpdateBackendError("未知检查失败原因", "zh-CN")).toBe("未知检查失败原因");
    expect(localizeUpdateBackendError("更新辅助脚本超时未完成，请检查网络/权限或查看 update.log", "fr")).toContain("update.log");
    expect(localizeUpdateBackendError("当前已是最新版本（1.2.3）", "es")).toBe("Ya está actualizado (1.2.3)");
    expect(localizeUpdateBackendError("更新包 SHA-256 校验不一致（期望 abc123，实际 def456），已拒绝安装", "de")).toContain("abc123");
    expect(localizeUpdateBackendError("该 Release 尚未上传 Windows 便携更新包（x.zip），请稍后再试或前往 Releases 页面查看。", "pt-BR")).toContain("Releases");
    expect(localizeUpdateBackendError("未能获得可信的 SHA-256 摘要（不足），已拒绝安装", "ko")).toContain("SHA-256");
    expect(localizeUpdateCaughtError("Server message: 当前已是最新版本（1.2.3）", "es")).toBe("Ya está actualizado (1.2.3)");
    expect(localizeUpdateCaughtError("La red falló", "es")).toBe("La red falló");

    const toolsSrc = readRepo("packages/web/src/pages/ToolsPage.tsx");
    expect(toolsSrc).toContain("localizeUpdateBackendError(res.updateInfo.error");
    expect(toolsSrc).toContain("localizeUpdateCaughtError(errorMessage(e)");
    expect(toolsSrc).toContain("localizeUpdateStage(view?.stage");
    expect(toolsSrc).toContain("localizeUpdateSourceLabel(info.sourceLabel");
    expect(toolsSrc).toContain("localizeAutoUpdateReason(info.mode, info.autoUpdateReason");
    expect(toolsSrc).toContain("localizeUpdateBackendError(lastResult.message");
  });

  it("es/fr/pt-BR 的“已处理”计数在 1 时为标签写法，不出现 1 procesados/traités/processados", () => {
    expect(translate("es", "tr.processedCount", { count: 1 })).toBe("Procesados: 1");
    expect(translate("fr", "tr.processedCount", { count: 1 })).toBe("Traités : 1");
    expect(translate("pt-BR", "tr.processedCount", { count: 1 })).toBe("Processados: 1");
    for (const loc of ["es", "fr", "pt-BR"] as Locale[]) {
      const text = translate(loc, "tr.processedCount", { count: 1 });
      expect(text).not.toMatch(/\b1\s+(procesados|traités|processados)\b/i);
    }
    // 多数量仍正确显示数值
    expect(translate("es", "tr.processedCount", { count: 5 })).toBe("Procesados: 5");
    expect(translate("fr", "tr.processedCount", { count: 5 })).toBe("Traités : 5");
    expect(translate("pt-BR", "tr.processedCount", { count: 5 })).toBe("Processados: 5");
  });
});
