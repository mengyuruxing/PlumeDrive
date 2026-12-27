/**
 * 侧边栏版本胶囊文案：绑定 store 的真实版本号并规范为单个 v 前缀。
 * 例如 "0.3.2" 或 "v0.3.2" -> "v0.3.2"；空值回退 "v0.0.0"。
 */
export function formatVersionPill(version: string | null | undefined): string {
  const v = String(version ?? "").trim().replace(/^v/i, "");
  return `v${v || "0.0.0"}`;
}
