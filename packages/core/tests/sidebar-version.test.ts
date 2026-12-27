import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatVersionPill } from "../../web/src/version-label";

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const readRepo = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), "utf8");

describe("侧边栏版本胶囊与版本号一致性守卫", () => {
  it("formatVersionPill 规范为单个 v 前缀并随真实版本变化，不写死 v0.1", () => {
    expect(formatVersionPill("0.4.0")).toBe("v0.4.0");
    expect(formatVersionPill("v0.4.0")).toBe("v0.4.0");
    expect(formatVersionPill(" 0.4.1-beta.1 ")).toBe("v0.4.1-beta.1");
    expect(formatVersionPill("1.0.0")).toBe("v1.0.0");
    expect(formatVersionPill("")).toBe("v0.0.0");
    expect(formatVersionPill("   ")).toBe("v0.0.0");
    expect(formatVersionPill(null)).toBe("v0.0.0");
    expect(formatVersionPill(undefined)).toBe("v0.0.0");
  });

  it("Sidebar 从 useApp() 读取 version 并渲染格式化结果，不含硬编码 v0.1 胶囊", () => {
    const sidebarSrc = readRepo("packages/web/src/components/Sidebar.tsx");
    const storeSrc = readRepo("packages/web/src/store.tsx");

    // store 上下文确实声明并提供 version 字段
    expect(storeSrc).toMatch(/interface AppContextValue\s*\{[\s\S]*?version:\s*string;/);
    expect(storeSrc).toContain('version: effectiveOverview?.version || "');

    // Sidebar 从 useApp() 解构出 version，并用 formatVersionPill 渲染到 version-pill 胶囊
    const destructureMatch = sidebarSrc.match(/const\s*\{([\s\S]*?)\}\s*=\s*useApp\(\)/);
    expect(destructureMatch).toBeTruthy();
    const destructuredKeys = destructureMatch![1].split(",").map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
    expect(destructuredKeys).toContain("version");
    expect(sidebarSrc).toMatch(/import\s*\{\s*formatVersionPill\s*\}\s*from\s*"\.\.\/version-label"/);
    expect(sidebarSrc).toMatch(/<span\s+className="version-pill">\{formatVersionPill\(version\)\}<\/span>/);
    expect(sidebarSrc).not.toContain('<span className="version-pill">v0.1</span>');
  });

  it("版本一致性守卫：所有运行时/Web 回退版本与 README 产物示例均等于根 package.json version", () => {
    const rootVersion = String(JSON.parse(readRepo("package.json")).version || "").trim();
    expect(rootVersion).toMatch(/^\d+\.\d+\.\d+/);

    expect(readRepo("packages/core/src/services/updater.ts")).toContain(`DEFAULT_VERSION = "${rootVersion}"`);
    expect(readRepo("packages/core/src/mcp/tools.ts")).toContain(`name: "plumedrive", version: "${rootVersion}"`);
    expect(readRepo("packages/web/src/preview.ts")).toContain(`version: "${rootVersion}"`);
    expect(readRepo("packages/web/src/store.tsx")).toContain(`|| "${rootVersion}"`);
    expect(readRepo("packages/web/src/pages/ToolsPage.tsx")).toContain(`|| "${rootVersion}"`);
    expect(readRepo("README.md")).toContain(`PlumeDrive-${rootVersion}-Windows-x64-Portable.zip`);
  });
});
