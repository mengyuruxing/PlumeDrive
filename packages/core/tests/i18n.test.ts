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
  LOCALE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  getActiveLocale,
  interpolate,
  isLocale,
  normalizeLocale,
  resolveInitialLocale,
  setActiveLocale,
  tGlobal,
  translate,
  type Locale,
} from "../../web/src/i18n/core";
import {
  localizedProviderDescription,
  localizedProviderRisk,
  localizedProviderTips,
} from "../../web/src/i18n/providerCopy";
import { timeAgo, formatDuration } from "../../web/src/utils";
import {
  DESKTOP_LOCALES,
  DESKTOP_STRINGS,
  getDesktopLocale,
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
    expect(ctxSrc).toContain("saveSettings({ language: next }");
    expect(ctxSrc).toContain("window.plumeDesktop?.setLanguage?.(locale)");

    const toolsSrc = readRepo("packages/web/src/pages/ToolsPage.tsx");
    expect(toolsSrc).toContain("data-language-option={l}");
    expect(toolsSrc).toContain("locales.map");
    expect(toolsSrc).toContain("setLocale(l)");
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

    for (const file of README_FILES) {
      const p = path.join(repoRoot, file);
      expect(fs.existsSync(p), `${file} missing`).toBe(true);
      const content = fs.readFileSync(p, "utf8");
      const firstLine = content.split(/\r?\n/)[0];
      for (const target of README_FILES) {
        expect(firstLine, `${file} missing top link to ${target}`).toContain(`(./${target})`);
      }
      expect(content).toContain(`PlumeDrive-0.3.2-Windows-x64-Portable.zip`);
      if (file !== "README.md") {
        expect(content).not.toBe(base);
        expect(content).toContain("pnpm check");
        expect(content).toContain("pnpm test:downloads");
        expect(content).toContain("AGPL-3.0-or-later");
      }
    }
  });
});
