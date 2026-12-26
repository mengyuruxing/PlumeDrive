# Changelog

本项目遵循语义化版本（Semantic Versioning）思路记录公开变更。本文件从 **v0.2.0** 开始记录；更早版本未在此文件回溯整理。

## [0.2.1] - 2026-12-26

### 变更

- 版本号统一升级到 **0.2.1**：根 / core / desktop / web `package.json`、`DEFAULT_VERSION`、MCP server version、Web 端回退版本与构建文档。
- 本版本无功能性变更，用于验证 v0.2.0 → v0.2.1 的公网在线更新链路。

### 已验证（Windows 11 x64 · 本机真实环境）

- 已安装的 v0.2.0 通过 GitHub 官方 Release 检查到 v0.2.1，应用内一键更新成功：下载 `PlumeDrive-0.2.1-Windows-x64-Portable.zip` → 校验 SHA-256 → 解压 → 备份旧版到 `%APPDATA%\PlumeDrive 云羽\update-backup-*` → 优雅退出 → 替换 `PlumeDrive.exe` 与 `resources/{app,core-dist,web-dist}` → 自动重启。
- 更新后 `/health` 与 `/api/overview` 为 `0.2.1`；6 个账号全部保持 `active`；`vault.json`、`.vault-key`、`Local State` 的 SHA-256 与更新前一致；设置（`threadCount=8`、`maxConcurrentTasks=2`、`downloadDir=E:\DOWNLOAD`）保持不变；更新日志含 `update complete`，临时更新目录已清理；再次检查更新显示已是最新。
- `pnpm --config.verify-deps-before-run=false typecheck` 通过（core / desktop / web）。
- `pnpm --filter @plumedrive/core test` 通过：19/19。

### 未覆盖 / 边界

- 未验证 Windows 10、Windows 11 的其他机器、安装版（非便携版）、macOS / Linux、ARM64。
- 本次真实更新使用的是维护者本机的账号库与设置；其他用户的磁盘布局、权限策略、代理 / 证书环境未逐一验证。
- v0.1.0 及更早版本没有内置更新器，不能从应用内升级到 0.2.x；需要一次手动下载安装。

## [0.2.0] - 2026-12-26

### 新增

- **在线检查更新 / Windows 便携版一键自更新**：
  - 只访问 GitHub 官方仓库 `mengyuruxing/PlumeDrive` 的 Release；挑选 `PlumeDrive-<版本>-Windows-x64-Portable.zip`。
  - 强制校验 Release 资产自带的 SHA-256 `digest`；缺失或不一致一律拒绝安装。
  - 纯 Node 解压 ZIP（STORE / deflate、CRC32 校验、防 zip-slip / 盘符绝对路径 / 冒号穿越）。
  - WMI `Win32_Process.Create` 拉起纯 ASCII PowerShell 更新脚本；路径与重启参数以 UTF-8 Base64 内嵌，兼容 Windows PowerShell 5.1。
  - 更新脚本：等旧进程优雅退出 → 备份 `PlumeDrive.exe` 与 `resources/{app,core-dist,web-dist}` 到 `<dataDir>/update-backup-*` → 替换程序文件 → 重启 `PlumeDrive.exe`（带回原命令行参数）→ 延迟清理临时解压目录；失败时尝试回滚并重新拉起旧程序。
  - 更新过程不读写 `vault.json`、`.vault-key`、设置或下载目录。
- **安全边界**：只有 Windows 便携版允许 apply；源码 / Web / 开发 / 安装版只提供检查更新与手动下载指引，返回 `UPDATE_NOT_SUPPORTED`，不会用便携包覆盖源码或 git 目录。`POST /api/update/apply` 强制 `confirmed: true`，并拒绝非回环 `Origin` 的跨站请求。
- **桌面端**：传入 `app.getVersion()`、安装 / 资源路径与优雅退出回调；更新就绪后关闭核心、销毁托盘 / 窗口并调用 `app.quit()`（确保 Chromium 把 safeStorage 密钥落盘到 `Local State`）；新增可选启动参数 `--plume-user-data-dir=<目录>`。
- **前端**：「扩展与设置」新增「版本与在线更新」卡片（当前版本、最新版本、更新日志、确认后一键更新并重启、账号与设置保留说明）。
- **打包**：`scripts/build-portable.mjs`、`tools/patch-exe-icon.mjs` 统一从根 `package.json` 读取版本；新增 `--out <目录>` / `PLUME_PORTABLE_OUT_DIR` 隔离输出，构建时只关闭输出目录内的旧进程，隔离构建不会碰到 `release\` 下正在运行的程序。

### 已验证（Windows 11 x64 · 本机）

- `pnpm --config.verify-deps-before-run=false typecheck` 通过（core / desktop / web）。
- `pnpm --filter @plumedrive/core test` 通过：19/19（原有 9 项 + 新增 updater 10 项）。
- `pnpm test:downloads` 通过：18/18。
- 隔离便携版自更新 E2E：v0.2.0 → 本地构造的 v0.2.1 包（SHA-256 与注入 Release digest 一致）；下载 / 校验 / 解压 / WMI 拉起 / 备份 / 覆盖 / 重启均走真实实现，测试数据目录与用户真实账号库隔离；更新后新版本健康、保险库与 `.vault-key` 哈希不变、设置保留、备份内含 0.2.0 文件、临时目录清理完成。
- 公开发布后，已安装的 v0.2.0 通过真实 GitHub Release 成功更新到 v0.2.1（详见 [0.2.1] 条目）。

### 未覆盖 / 边界

- 0.2.0 发布时的真实公网检查只验证到当时最新 Release 为 v0.1.0（0.2.0 显示已是最新），不是 v0.2.0 → v0.2.1 的最终实测；最终实测记录在 [0.2.1] 条目。
- 未验证 Windows 10、Windows 11 的其他机器、安装版（NSIS / asar）、macOS / Linux、ARM64。
- 未验证所有代理 / 企业证书拦截 / 无网络 / GitHub API 限流等异常网络场景。
