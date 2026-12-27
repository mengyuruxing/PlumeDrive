# Changelog

本项目遵循语义化版本（Semantic Versioning）思路记录公开变更。本文件从 **v0.2.0** 开始记录；更早版本未在此文件回溯整理。

## [Unreleased]

### 新增：国际网盘 Google Drive 与 OneDrive（公开分享，免登录）

- **Google Drive（`gdrive`）**：识别 `drive.google.com/file/d/*`、`drive.google.com/drive/folders/*`、`drive.google.com/open?id=*` 与 `docs.google.com` 文档链接；解析文件夹页面内嵌 `_DRIVE_ivd` 数据列出文件/子目录/Google 文档；单文件用下载端点 HEAD 取真实文件名与大小（失败回退查看页面标题）；Google 文档/表格/幻灯片自动导出为 docx/xlsx/pptx；分享直链带官方 Referer。
- **OneDrive（`onedrive`）**：识别 `1drv.ms` / `1drv.live.com` 短链与 `onedrive.live.com` / `onedrive.com` 链接；短链先跟随重定向还原完整分享地址，再按 Microsoft Graph 匿名 shares 接口读取根条目与子目录（支持 `@odata.nextLink` 分页）；下载优先使用条目上的 `@microsoft.graph.downloadUrl`，缺失时回退 Graph content 端点。
- 两个国际网盘均为 `authMethods: ["none"]`（免登录公开分享），`ProviderMeta.capabilities` 明确声明只支持分享解析与下载，不支持转存/个人盘；界面新增品牌图标与预览元数据，账号弹窗对免登录网盘不再展示 Cookie 输入表单。
- 新增 19 条单元测试（`packages/core/tests/intl-adapters.test.ts`）与 2 条下载套件端到端用例（Google Drive 文件夹/子目录/单文件 HEAD、OneDrive 短链/子目录/下载哈希校验），全部使用本机合成 mock。

### 新增：阿里云盘、天翼云盘（189）与通用直链适配器

- **阿里云盘（`aliyun`）**：`alipan.com/s/*`、`aliyundrive.com/s/*` 分享链接识别（含 `?code=` 与「提取码:」文案）；匿名接口读分享信息、提取码换分享令牌、分页列分享目录、取分享直链（带官方 Referer 防盗链）、登录后转存到自己网盘并浏览个人盘、`refresh_token` 自动换 `access_token`。
- **天翼云盘（`aligo`）**：`cloud.189.cn/web/share?code=*` 与 `/t/*` 短链识别；`code` 当分享主键、提取码走表单 `accessCode`；分享目录与子目录浏览；个人盘目录与取直链（需要登录态）。
- **通用直链（`direct`）**：任意 http(s) 链接 HEAD/Range 探测真实文件名、大小与续传能力；拒绝 `user:pass@`、拒绝把 HTML 页面当文件；`/api/share/parse` 对识别不出网盘的普通链接自动兜底到它，以前只能识别不能解析的直链现在可用。
- 界面与桌面壳同步：新增 3 个品牌图标、预览元数据、Cookie 提示与桌面 `ProviderId` 联合类型；登录窗口兜底信息补上阿里云盘与天翼云盘。
- 适配器列表不再「漏项就静默隐藏」：注册表里出现但未列进排序表的 provider 也会展示。

### 修复

- **pnpm 12 构建脚本审批配置失效**：`pnpm-workspace.yaml` 里的旧 `onlyBuiltDependencies` 列表在 pnpm 12 不再生效，`pnpm install` / `pnpm check` 的依赖校验会报 `ERR_PNPM_IGNORED_BUILDS`（electron-winstaller、esbuild）。已改为 pnpm 12 的 `allowBuilds` 映射显式放行 `electron` / `esbuild` / `electron-winstaller`，现在 `pnpm install --frozen-lockfile`、`pnpm check`、`pnpm test:downloads` 都可直接运行，无需 `--config.verify-deps-before-run=false`。
- **单文件内核丢失所有动态加载的网盘适配器**（严重）：`scripts/bundle-core.mjs` 只用 esbuild 打包了入口，`import("./quark.js")` 这类适配器模块没被打进 `index.js`，从 bundle 启动时 `tryLoad` 全部静默失败，任何网盘都会提示「暂不支持的网盘类型」。现在用 `packages: "bundle"` 把适配器 chunk 一起打进单文件（`node:*` 内置模块仍保持 external），并补了端到端用例。
- **下载套件测的是旧内核**：`scripts/test-downloads-suite.cjs` 只要发现 `release/` 里便携包的 `core-dist` 就优先用它（那是发布快照，源码改动后不会刷新），导致源码修复被「测不出来」。现在默认使用 `packages/core/dist-bundle`，只有显式设置 `PLUME_SUITE_USE_PORTABLE=1` 才使用便携包副本；bundle 缺失时直接报错退出。

### 可测试性

- 新增 `setHttpContext` / `probeWithHttpContext`（`packages/core/src/http.ts`）：测试可以注入 fetch 实现，把公网网盘 API 映射到本机 mock，使「解析分享」这类需要请求网盘的流程可以离线、可断言地跑通。生产环境未注入时行为与原先完全一致。

### 验证记录

- `pnpm --filter @plumedrive/core typecheck`、`pnpm --filter @plumedrive/web typecheck`、`pnpm --filter @plumedrive/desktop typecheck` 通过。
- `pnpm --filter @plumedrive/core test` 70/70（`tests/adapters.test.ts` 20 条 + `tests/intl-adapters.test.ts` 19 条 + 原有 31 条）。
- `node scripts/bundle-core.mjs && node scripts/test-downloads-suite.cjs` 27/27（新增 7 条阿里云盘 / 天翼云盘 / 直链用例 + 2 条 Google Drive / OneDrive 用例）。
- `pnpm install --frozen-lockfile`、`pnpm check`、`pnpm test:downloads` 无需额外参数直接通过。
- 全部测试数据为合成 mock，未使用任何真实账号、Cookie、Token 或用户数据。

## [0.2.2] - 2026-12-26

### 核心升级：一键更新内置「多源元数据 + 自动测速选镜像 + 失败自动换源 + 强校验 SHA-256」

- **多源版本检查**：并发请求 GitHub 官方 API、官方 Release 网页（302 拿 tag + `expanded_assets` 解析每资产 `sha256:` 摘要，不占 API 配额）与内置镜像 API/网页；官方源任一成功立即采用，官方全挂时才用镜像元数据，并要求同一 tag 被 ≥2 个不同镜像主机确认。
- **可信 SHA-256（绝不盲装）**：官方一致优先；官方摘要不全时并发补拉官方与镜像 `SHA256SUMS.txt`；纯镜像场景要求 ≥2 个不同镜像主机给出相同 SHA-256，单镜像或冲突拒绝（`PACKAGE_DIGEST_MISSING`，前端禁用一键更新并说明原因）。
- **测速选源 + 自动换源**：并发 `Range: bytes=0-1023` 探测官方与各镜像（校验 ZIP 魔数，拦截把 HTML 错误页当 200 返回的失效镜像）按延迟排序；逐源流式下载，连接 12 秒 / 20 秒无新数据停滞 / 有备选源时首字节 20 秒后平均低于 64KB/s 持续低速 都立即换下一个源；每个源下载后强校验 SHA-256，不一致立即删包换源。Windows 上最后追加一次 PowerShell `Invoke-WebRequest`（系统证书/代理）下载官方直链兜底，同样必须通过 SHA-256。
- **下载进度与后台结果可见**：新增 `GET /api/update/status`；前端显示当前源、百分比、MB、速度与上次后台更新结果（`dataDir/update-status.txt`，中文错误用 UTF-8 Base64 保存）。
- **下载源偏好设置**：`AppSettings.updateMirror` = `'auto'`（默认）/ `'official'` / 自定义 HTTPS 前缀（仅回环地址允许 HTTP）；`PUT /api/settings` 对非法值返回 `BAD_SETTING` 400；界面「版本与在线更新」卡片新增下拉选择、自定义输入与保存按钮。
- **保留的旧能力**：官方接口在 Windows 上仍保留 PowerShell `Invoke-RestMethod` 回退；便携版布局校验、`.git` 目录拒绝、`UPDATE_NOT_SUPPORTED` / `CONFIRM_REQUIRED` / `FORBIDDEN_ORIGIN` 等边界不变。
- 内置镜像 `gh-proxy.com`、`ghproxy.net` 为 2026-12-26 实测可用，属于第三方传输通道，可能随时失效；失效时会自动回退官方与其他源，绝不跳过哈希校验。

### 修复的真实 bug

- `check()` 在返回 `snapshot()` 之前没有把 `checking` 复位（`finally` 在返回后执行），前端拿到的 `checking` 永远是 `true`；现在成功/失败都会先复位再返回。
- 上次检查失败后 10 分钟内的缓存会掩盖错误、不重试；现在失败结果不缓存。
- `runPowerShell` 使用 `-Command` 且未设置输出编码，中文 Windows 下输出易乱码；改为 `-EncodedCommand`（UTF-16LE Base64）并前置 `[Console]::OutputEncoding = UTF8`。
- 更新脚本在旧主进程退出后可能仍有本安装目录 `PlumeDrive.exe` 残留子进程占用文件；现在按 `ExecutablePath` 精确匹配本安装目录并清理（不碰其他目录的进程）。
- 替换完成后核对 `resources/app/package.json` 版本号，防止错误暂存目录被静默装入。
- 下载写入流异步 `error`（磁盘满/权限）未接管会崩掉后端进程；现接管并中止换源。
- 更新进行中调用 `check()` 现在只返回进度快照，不发起新的检查请求。
- 更新脚本的 `Write-UpdStatus` 在 PowerShell 中因逗号优先级高于 `+`，把 4 个 `key=value` 拼成一行空格分隔字符串，`update-status.txt` 无法按行解析（改为逐行数组，并新增真实 PowerShell 执行回归单测）。

### 验证记录（v0.2.2）

- 本机 Windows 11 x64：`pnpm --config.verify-deps-before-run=false typecheck` 通过（core / desktop / web）；`pnpm --filter @plumedrive/core test` 31/31（新增 12 条离线单测：镜像偏好与 URL 白名单、`SHA256SUMS`/`expanded_assets` 解析、可信 SHA-256 判定、官方 API 403 → 官方网页、官方全挂 → 双镜像交叉核对/单镜像拒绝、坏包换源与缺摘要拒绝、持续低速换源、`checking` 复位/失败不缓存、`update-status.txt` 中文解码/超时、更新中 `check` 只回快照、脚本状态写入与残留子进程清理、真实 PowerShell 执行 `Write-UpdStatus` 回归、`/api/update/status` 与 `PUT /api/settings` 校验）；`node scripts/test-downloads-suite.cjs` 18/18。
- 真实公网一键更新 E2E（隔离临时便携目录，用发布的 v0.2.2 发布包解压内容运行新更新器并把 appVersion 临时标为 0.2.1 模拟旧版 → 公网最新 v0.2.2）：**通过**——`/api/update/check?force=1` 命中 v0.2.2（GitHub 官方接口，`assetDigestTrusted=true`）；`PUT /api/settings` 非法非 HTTPS 镜像返回 400 `BAD_SETTING`；`POST /api/update/apply` 耗时 154.5 秒返回 HTTP 200，`mirrorUsed=gh-proxy.com`（源 1/4 `ghproxy.net` 失败/被换 → 源 2/4 `gh-proxy.com` 下载约 159MB 并 SHA-256 校验通过）；WMI 辅助脚本备份到 `update-backup-*`、替换 `resources/{app,core-dist,web-dist}` 与 `PlumeDrive.exe`、拉起真实 `PlumeDrive.exe --plume-user-data-dir=<临时目录>`；新 `/health` 与 `/api/overview` 均为 0.2.2，`update-status.txt` 为 4 行（`state=success` / `version=0.2.2` / `time=…` / `messageB64=…`），新实例读回调后的 `lastResult.state=success`；设置（`threadCount=5`）保留、账户列表不变、`.vault-key` 按设计由明文升级为 safeStorage 保护。
- 本机正式安装（`release\PlumeDrive`）：旧 v0.2.1 进程停止并备份到 `release\PlumeDrive-v0.2.1-backup`，解压发布包安装 v0.2.2 并以默认真实数据目录启动：`/health` 与 `/api/overview` 为 0.2.2，6 个账号全部 `active`（夸克/123/迅雷/蓝奏/蓝奏优享/百度），设置 `threadCount=8`、`maxConcurrentTasks=2`、`downloadDir=E:\DOWNLOAD`、`updateMirror=auto` 不变；`vault.json`（12739 字节 `9cf7ab8b5bd7…`）、`.vault-key`（147 字节 `9fb13e81880e…`）、`Local State`（`82ce633f7b85…`）SHA-256 与安装前一致；再次检查更新显示已是最新（`updateAvailable=false`，`assetDigestTrusted=true`，来源 GitHub 官方接口）。
- 未覆盖：Windows 10、其他机器/账户、安装版（非便携版）、macOS / Linux、ARM64、企业代理 / 自签证书环境、杀毒软件拦截文件替换、所有镜像同时失效的场景；内置镜像可用性仅验证 2026-12-26 当时状态。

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
