# Changelog

本项目遵循语义化版本（Semantic Versioning）思路记录公开变更。本文件从 **v0.2.0** 开始记录；更早版本未在此文件回溯整理。

## [Unreleased]

### 安全：本机 API 边界收紧

- **REST CORS 不再放行不透明源**：移除对 `Origin: null` 的放行。此前任意网页都能用 `sandbox` iframe（不透明源）读写 `127.0.0.1` 的本机 API——本机 API 没有额外令牌，Origin 是唯一边界；现在只回显本机回环页面的 Origin。
- **MCP 端点补 Host 校验**：`/mcp` 新增 Host 头校验（只接受本机回环名或配置主机 + 实际监听端口），与 REST API 保持一致，堵住 DNS 重绑定直达无鉴权 MCP 工具面的路径；令牌比较改为常量时间；不再返回 `Access-Control-Allow-Origin`（浏览器不可跨源读取，MCP 只服务本机客户端）。
- **静态资源解析加固**：越界判断改用 `path.sep`，避免 `dist-old` 这类同前缀兄弟目录被误当目录内部；非法 `%` 编码不再 500，与其他未知路径一样回退 `index.html`。
- **测试与 CI**：新增 `packages/core/tests/security-boundaries.test.ts`（CORS 不透明源拒绝、MCP Host/令牌校验、静态路径越界与非法编码回退）；新增 `.github/workflows/ci.yml`（Windows + Node 24：`pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm test`），`pnpm test` 现为 155 项。

## [0.4.0] - 2026-12-27

### 版本号

- 版本号统一升级到 **0.4.0**：根 / core / desktop / web `package.json`、`DEFAULT_VERSION`、MCP server version、Web 端回退版本（`ToolsPage` / `preview` / `store`）、10 份 README 的 ZIP 产物示例与 ROADMAP 当前状态同步更新；`sidebar-version.test.ts` 与 `i18n.test.ts` 的版本一致性守卫改为动态读取根 `package.json` 版本，防止今后升级漏改任一语言 README。

### 新增：十种界面语言、桌面壳同步与十份多语言 README

- **10 种界面语言**：应用界面支持简体中文、繁體中文、English、日本語、한국어、Español、Français、Deutsch、Русский、Português (Brasil)；在「扩展与设置」→「界面语言」卡片一键切换，无需重启。后端 `APP_LANGUAGES`、Web `SUPPORTED_LOCALES`、桌面壳 `DESKTOP_LOCALES` 三处语言列表由单元测试校验严格一致，语言代码别名（如 `zh-Hant-TW`、`pt_BR`、`en-US`）统一归一化。
- **轻量字典 + Context（零新增依赖）**：未引入第三方 i18n 库，`pnpm-lock.yaml` 无变动；`packages/web/src/i18n/` 提供基准字典 `zh-CN`（718 个键、`as const`）与 9 份完整覆盖字典（`Record<MessageKey, string>` 强制键完整、非空、占位符一致），并新增 `mcpCopy.ts`、`providerCopy.ts`、`updateCopy.ts`、`backendText.ts` 纯数据本地化模块。
- **三层持久化与离线同步**：界面语言同时写入浏览器 `localStorage`（含 `plumedrive.locale.pending` 待同步标记，离线选择跨刷新保留）、后端加密配置库 `settings.language`（`PUT /api/settings` + SSE 推送其他窗口）与桌面壳 `userData/ui-locale.json`；点击切换时单飞保存、失败/离线保留本地选择并在后端恢复或退避 3 秒后自动重试，旧请求/旧 SSE 值不得覆盖更新的本地选择，且切换语言不会清空设置页未保存的编辑。
- **桌面壳同步**：主进程托盘菜单、系统对话框、内嵌登录窗口标题/提示与悬浮条随语言实时切换（`window.plumeDesktop.setLanguage` → IPC `app:set-language`），登录窗口网盘名与后端报错标识同步本地化。
- **界面本地化范围**：主要页面、侧边栏、标题栏、命令面板、弹窗与 Toast 全部接入 `useI18n`/`dt`；12 个 MCP 工具描述与接入规范提供 10 语言版本（`zh-CN` 保留后端原文，工具数量兜底统一为 `MCP_FALLBACK_TOOL_COUNT = 12`，旧工具名兜底已清理）；在线更新卡片的阶段、版本来源、不可自动更新原因、检查/更新失败原因与来源名称均已本地化；网盘显示名、描述、专属登录提示与风控提示按语言本地化（`zh-CN` 保留后端原文与详细 tips）；动态后端中文消息在非中文界面加“服务器消息 / Server message”标识且不重复加标。
- **文案质量修复**：修正韩文 35 处坏字/错字与 `README.ko.md` 5 处、俄文 4 处误译；es/fr/pt-BR 等“已处理/任务/条目”数量词改为无屈折标签写法，避免 `1 tasks` / `1 procesados` / `1 traités` / `1 processados` 等错误；`ParsePage` 历史回填显式传提取码、复制分享链接改用本地化模板、排序按当前语言。
- **十份多语言 README**：`README.md` 保持简体中文并新增顶部 10 语言互跳链接，新增 `README.zh-TW.md`、`README.en.md`、`README.ja.md`、`README.ko.md`、`README.es.md`、`README.fr.md`、`README.de.md`、`README.ru.md`、`README.pt-BR.md`；10 份 README 的 MCP 工具清单统一为 12 工具事实（含隐藏兼容别名说明），修正 5 份 README 的 `Lanzou VIP (iLanzou)` 品牌错误，ZIP 产物示例统一更新为 `PlumeDrive-0.4.0-Windows-x64-Portable.zip`；新增 `docs/i18n.md` 记录多语言方案、验证与已知边界。

### 变更：MCP 工具面收敛（14 → 12）与“下载到本地 / 转存网盘”区分

- **合并重复工具（对外工具 14 → 12）**：`detect_links` 并入 `parse_share`（新增 `mode: "detect"`，只识别整段文案里的网盘分享链接、磁铁与提取码，不做解析）；`list_providers` 并入 `list_accounts`（新增 `includeProviders?: boolean`，默认 false 维持原账号数组返回，true 时返回 `{ accounts, providers }`，包含各平台 `capabilities` / `authMethods` / `accountCount`）。
- **强化下载到本地与转存网盘的命名/描述区分**：`download_share` 更名为 `download_share_to_local`，`save_share` 更名为 `save_share_to_cloud`；`download_share_to_local` / `download_direct` / `download_drive_files` 的标题与描述统一标注“【下载到本地电脑，不是转存】”，`save_share_to_cloud` 标注“【转存到网盘，不下载到本地电脑】”并与前者互相指引，降低模型选错概率。
- **隐藏兼容别名**：`detect_links` / `list_providers` / `download_share` / `save_share` 不再出现在 `tools/list`（不占对外工具数量），但直接 `tools/call` 旧名字仍会路由到新工具并转换参数，且**保持旧返回形状**：`detect_links` 仍返回旧的 `ParsedUrl[]` 数组（保留 `raw` 字段），`list_providers` 仍返回旧的 provider 数组，`download_share` / `save_share` 与更名后的规范工具返回一致；规范工具 `parse_share(mode="detect")` 返回 `{ mode, count, links, nextStep }` 新对象、`list_accounts(includeProviders=true)` 返回 `{ accounts, providers }`，旧脚本按数组读取不受影响。
- **精简 initialize instructions**：从约 1316 字符精简到约 785 字符（约减少 40%），去掉与工具 `description` 重复的入参签名与返回值细节，只保留安全边界、下载/转存路由、解析流程、后台任务与登录指引，并注明旧工具名到新用法的对应关系。
- **MCP 服务实现保持协议兼容**：`createMcpServer` 改用 SDK 低层 `Server` 显式声明 `tools/list` 与 `tools/call`（工具入参继续由 zod 校验、调用日志继续写入 `McpLogEntry`）；新增纯数据 `packages/core/src/mcp/catalog.ts` 作为规范工具清单单一来源，`/api/mcp/status`、`listPlumeMcpTools()`、Web 预览与兜底文案均引用它，避免工具清单、数量与旧文案漂移。

### 测试与文档

- 新增 `packages/core/tests/mcp-tools.test.ts`（7 条，核心单元测试由 120 项增至 **127 项**）：覆盖 12 个规范工具与摘要清单及 Web 预览/兜底一致性、4 个旧工具名不再出现在 `tools/list`、instructions 精简与新旧用法提示、`parse_share(mode="detect")`、`list_accounts(includeProviders=true)`、下载/转存命名与描述区分、4 个兼容别名的实际调用且旧脚本按数组读取仍有效（`detect_links` 返回含 `raw` 的数组、`list_providers` 返回 provider 数组）、参数校验失败/未知工具/运行时错误与调用日志。
- `scripts/smoke-api.mjs` 改为调用 `parse_share(mode="detect")` 并断言 `tools/list` 恰好 12 个且不含旧名；`scripts/test-downloads-suite.cjs` 的 MCP 辅助工具用例改为验证 `parse_share(mode="detect")`、`list_accounts(includeProviders=true)` 与 `get_account_help`。
- 同步更新 `README.md` 的 MCP 部分与测试计数、`docs/providers.md`（新增“MCP 工具与网盘能力的对应”一节并更新测试计数）、`CONTRIBUTING.md` 与 `ROADMAP.md` 的工具数/测试计数；新增 `packages/web/src/mcp-fallback.ts` 直接引用 `catalog.ts`，`preview.ts` 的离线工具清单（12 个）与 `DashboardPage` / `McpCenterPage` 的数量兜底（12）和失败兜底文案（改用 `download_share_to_local` 等新工具名）均不再硬编码旧值与旧名；`API_CONTRACT.md` 的 MCP 工具说明同步更新为新工具数、下载/转存命名、隐藏兼容别名及其旧返回形状。
- 新增 `packages/core/tests/i18n.test.ts`（24 条，核心单元测试由 127 项增至 **151 项**）：覆盖三方语言列表一致与代码归一化、10 语言字典键/占位符/非空完整性、桌面壳字典与切换、pending 持久化与离线恢复决策、非中文界面后端原文标识、provider 名称/专属 tips/zh-CN 原文保留、12 工具 MCP 本地化与 fallback 清理、数量词无屈折检查、更新卡片阶段/来源/不可更新原因/错误本地化、`ParsePage` 硬编码清理、10 份 README 的 12 工具清单/品牌/版本守卫、韩俄坏字守卫与 `ToolsPage` 不被整表重置的静态守卫。
- 文档测试计数同步更新为 **151 项**：`README.md`、`ROADMAP.md`、`CONTRIBUTING.md`、`docs/providers.md`；`README.md` 与 9 份多语言 README 的 ZIP 示例、`ROADMAP.md` 当前状态升级为 v0.4.0。

### 验证记录

- 环境：Windows 11 x64（10.0.26100）、Node.js v24.22.3、pnpm 12.8.1；`pnpm install --frozen-lockfile`（锁文件零改动）、`pnpm check`（全仓 typecheck + 核心单测 **151/151**）、`pnpm test:downloads`（**33/33**）与 `pnpm build`（web 构建 + `dist-bundle` 打包 + desktop `tsc`）均退出码 0 通过。
- MCP 收敛实测：`/api/mcp/status` 的 `toolCount = 12` 且工具名与 `catalog.ts` 清单一致；MCP `initialize` 返回 instructions 长度 785 字符；`tools/list` 返回 12 个规范工具（不含旧名）；`parse_share(mode="detect")` 正确识别文案链接；旧工具名 `list_providers` 直接调用成功并返回 17 个平台的旧 provider 数组（隐藏兼容别名与旧返回形状生效）。
- 多语言实测：3 包 typecheck 全过，Vitest 7 个测试文件 **151/151** 通过（`i18n.test.ts` 24 项、`mcp-tools.test.ts` 7 项及原有测试）；真实 Electron（临时脚本与独立数据目录，测完已清理）验证在线切 `en`、断网切 `fr`/`de` 后本地选择保留与恢复联网自动重同步、`ui-locale.json` 最终落盘、切语言不清空未保存设置、德语界面 MCP 12 工具描述与网盘品牌名无中文残留。
- 便携包与包内验证：干净未注入进程执行 `node scripts/build-portable.mjs --out release/v0.4.0`（不覆盖 `release\PlumeDrive` 现有安装）产出 `PlumeDrive-0.4.0-Windows-x64-Portable.zip`（159,768,186 字节，约 152.37 MiB），同目录 `SHA256SUMS.txt` 记录 SHA-256 `b02dd53629af1fdded8471e7123440dc315db50902836ed9453b1bef82fd6d87`，与 `Get-FileHash` / `certutil -hashfile` 核对一致。包内验证（解压到临时目录，测后已清理）：`resources/app/package.json` version 与 `PlumeDrive.exe` PE `FileVersion` / `ProductVersion` 均为 `0.4.0`（原始 `0.4.0.0`）；ZIP / staging / `dist-bundle` 的 `core-dist/index.js` SHA-256 完全一致（`d099bfcd…`）；前端产物含 4 处 `0.4.0`、0 处 `0.3.2`，10 种语言标签与字典齐全；包内 `DEFAULT_VERSION = "0.4.0"`、`APP_LANGUAGES` 为上述 10 种语言；不传 `appVersion` 直启包内 bundle 与从 ZIP 解压并以独立 `--plume-user-data-dir` 启动真实 `PlumeDrive.exe` 两种方式下，`/health`、`/api/overview`、MCP `serverInfo.version` 均为 `0.4.0`，`/api/mcp/status` 与 `tools/list` 均为 12 个规范工具且不含旧别名，`smoke-api.mjs` 通过；真实 exe 隔离启动健康检查通过，更新器 `mode = "portable"`、`currentVersion = "0.4.0"`，CDP 读取真实 DOM 确认侧边栏 `.version-pill` 为 `v0.4.0`、设置页显示 10 个语言选项，切换到 `de` 后 `html lang`、`localStorage`、后端 `settings.language` 与桌面 `ui-locale.json` 一致（截图存于 `release/v0.4.0/logs/sidebar-v040.png`）；用包内 bundle（不重新打包）运行下载套件 **33/33 通过**。

## [0.3.2] - 2026-12-27

### 版本号

- 版本号统一升级到 **0.3.2**：根 / core / desktop / web `package.json`、`DEFAULT_VERSION`、MCP server version、Web 端回退版本（`ToolsPage` / `preview` / `store`）、侧边栏品牌版本胶囊（改绑真实 `version`）与 README / ROADMAP 构建产物示例、当前状态说明。

### 修复

- **侧边栏版本胶囊不再硬编码 `v0.1`**（v0.3.1 升级实测截图发现）：`packages/web/src/components/Sidebar.tsx` 改为从 `useApp()` 解构 store 的真实 `version`，通过新增的纯函数 `formatVersionPill`（`packages/web/src/version-label.ts`，去除已有 `v` 前缀后统一加单个 `v`，空值回退 `0.0.0`）渲染为 `<span className="version-pill">{formatVersionPill(version)}</span>`，此后随真实版本自动更新，无需手动改字符串。
- **便携打包暂存目录重命名遇瞬时占用自动重试与清理 `.stage`**（v0.3.1 打包时偶发 `EPERM`）：`scripts/build-portable.mjs` 末尾将 `stagingDir`（`.stage-*`）改名为 `PlumeDrive` 时，对 Windows Defender / 搜索索引短暂占用句柄导致的 `EPERM` / `EACCES` / `EBUSY` 做最多 **10 次尝试（9 次重试）**，采用 `500ms` 起线性递增退避（封顶 `3000ms`，累计退避最长约 `19.5` 秒，纯 Node `Atomics.wait` 同步等待不额外拉起 PowerShell）；重试期间保留本次 `stagingDir` 内容以便重试真正成功；若全部重试仍失败，自动清理输出目录下的 `.stage-*` 暂存目录后再抛出带原始原因的明确错误。每次开始暂存构建前也会自动清理当前输出目录下此前遗留的 `.stage-*` 目录。非占用类错误（如路径非法）不重试立即失败并清理 `.stage`。

### 测试

- 新增 `packages/core/tests/sidebar-version.test.ts`（3 条离线单测，纳入 `pnpm test` / `pnpm check`）：① `formatVersionPill` 的 `v` 前缀规范化与空值回退；② `Sidebar` 从 `useApp()` 解构 `version` 并渲染 `formatVersionPill(version)`、store 提供 `version` 字段、源码不含硬编码 `v0.1` 胶囊；③ **版本一致性守卫**：动态读取根 `package.json` 的 `version`，断言 `DEFAULT_VERSION`、MCP server `version`、`preview.ts` / `store.tsx` / `ToolsPage.tsx` 回退版本以及 `README.md` ZIP 示例全部与根版本一致（防止今后升级漏改某一处）。
- 核心单元测试总数由 117 项增至 **120 项**，README / CONTRIBUTING / ROADMAP / `docs/providers.md` 测试计数同步更新。

### 验证记录

- 环境：Windows 11 x64（10.0.26100）、Node.js v24.22.3、pnpm 12.8.1；`pnpm install --frozen-lockfile`（锁文件零改动）、`pnpm check`（全仓 typecheck + 核心单测 **120/120**）、`pnpm test:downloads`（**33/33**）与 `pnpm build`（web + `dist-bundle` + desktop `tsc`）均退出码 0 通过。
- `build-portable.mjs` 重命名重试/清理故障注入实测（用 `--import` 预加载仅在测试子进程内 monkey-patch `fs.renameSync` 的指定暂存目录改名调用，不改仓库源码）：
  - 瞬时故障场景（注入连续 3 次 `EPERM`，并预置一个遗留 `.stage-orphan-leftover` 目录）：构建退出码 **0**，重命名共调用 **4 次**（`EPERM ×3` 后 `OK`），前两次重试间隔实测 **511ms / 1012ms**（符合 500ms→1000ms 退避），预置的旧 `.stage` 在启动时被自动清扫，构建成功后 `.stage` 目录剩余 **0**，产出 `package.json` 版本 `0.3.2`。
  - 持续故障场景（一直返回 `EPERM`）：构建按预期失败（退出码 **1**），重命名恰好尝试 **10 次**（9 次重试），首/第三次间隔实测 **515ms / 1506ms**，总退避跨度实测 **19,577ms**（约 19.6s，与理论 19.5s 一致），失败后 `.stage-*` 目录剩余 **0**、未残留半成品 `PlumeDrive` 目录，报错包含「已重试 10 次并清理 .stage 目录」。测试临时目录已全部清理。
- 正式便携包（干净未注入进程执行 `node scripts/build-portable.mjs --out release/v0.3.2`）产出 `PlumeDrive-0.3.2-Windows-x64-Portable.zip`（159,600,757 字节，约 152.21 MiB），同目录 `SHA256SUMS.txt` 记录 SHA-256 `bd80ca3d8a645dcaee43d2e02bfc3c380379154bbc53b69ce73fd9ffe31bb0b1`，`sha256sum -c`、`certutil -hashfile` 与 `Get-FileHash` 核对一致。
- 包内验证（对 ZIP 用 `extractZip` 解压到临时目录实测，测后已全部清理）：`resources/app/package.json` `version` 为 `0.3.2`，`PlumeDrive.exe` PE 版本 `0.3.2`（原始 `0.3.2.0`）；ZIP / staging / `dist-bundle` 三者 `core-dist/index.js` 的 SHA-256 完全一致（`62831315…`）；前端产物含 4 处 `0.3.2`、0 处 `0.3.1`、`version-pill` 附近无 `v0.1`。
- 包内 bundle 与真实程序运行验证：不传 `appVersion` 启动包内 bundle（走 `DEFAULT_VERSION`）时 `/health` 与 `/api/overview` 均为 `0.3.2`、17 个 provider 全加载、MCP `serverInfo.version = "0.3.2"`（14 个工具）、`smoke-api.mjs` 通过；从解压后的 ZIP 以独立 `--plume-user-data-dir` 启动真实 `PlumeDrive.exe`，`/health`、`/api/overview`、MCP `serverInfo.version` 均为 `0.3.2`（14 个工具、`smoke-api` 通过、更新器 `mode = "portable"`），并通过 CDP 读取真实 DOM 确认侧边栏 `.version-pill` 文本为 **`v0.3.2`**（截图存于 `release/v0.3.2/logs/sidebar-v032.png`）；用包内 bundle（不重新打包）运行下载套件 **33/33 通过**。

## [0.3.1] - 2026-12-27

### 版本号

- 版本号统一升级到 **0.3.1**：根 / core / desktop / web `package.json`、`DEFAULT_VERSION`、MCP server version、Web 端回退版本（`ToolsPage` / `preview` / `store`）与 README / ROADMAP 构建产物示例、当前状态及测试数量说明。

### 修复：一键更新下载进度与慢网超时对齐

- **修复下载全程进度卡在「正在连接…」0% 的问题**（v0.3.0 发布后真实 v0.2.2 → v0.3.0 公网一键更新 E2E 发现并已定位根因）：`downloadStreamFromUrl` 内部负责节流（300ms）并调用 `onProgress` 上报已下载字节、百分比、速度与 `stage` 文案的 `flushProgress()` 此前只在读取循环结束后调用了一次，导致整个流式下载期间 `progress` / `downloadedBytes` / `speedBps` / `stage` / `mirrorUsed` 都不更新，界面像卡在连接阶段。现已在 `while (true)` 读取循环内每收到数据块调用 `flushProgress()`（保留原 300ms 节流不变，循环结束后仍强制 `flushProgress(true)` 收尾到最终字节数与 100%）。
- **慢网 `apply` 前后端超时对齐（保持现有同步 API 契约不变）**：
  - 新增跨所有候选下载源共享的总下载预算 `APPLY_DOWNLOAD_TOTAL_BUDGET_MS`（默认 **45 分钟**）：流式下载单源总时长取「原有单源上限」与「剩余总预算」的较小值，PowerShell `Invoke-WebRequest` 兜底的外部进程超时与 `-TimeoutSec` 也同步按剩余预算收敛；预算耗尽后不再开启后续下载源，按原有错误格式返回失败，`Updater.apply` 的同步返回/抛错语义、`POST /api/update/apply` 的请求与响应结构完全不变。
  - 新增导出的后端最坏时长参考常量 `APPLY_MAX_BACKEND_DURATION_MS`（**55 分钟** = 45 分钟总下载预算 + 元数据解析/解压/拉起替换脚本余量）。
  - 前端 `api.ts` 新增 `UPDATE_APPLY_TIMEOUT_MS`（**60 分钟** = 后端 55 分钟上限 + 5 分钟余量）替代原先固定的 20 分钟 `updateApply` 超时，消除「极端慢网前端先报超时把按钮恢复可点、而后端仍在后台继续下载并最终重启」的错位。
- **回归测试**：新增 2 条离线合成流单元测试（`updater.test.ts` 现共 24 条）：① 10 块 × 64KB、每块间隔 120ms 的慢速分块流，断言进度回调在下载未收完时已多次触发（修复前只有结束时的 1 次回调，去掉循环内 `flushProgress()` 已实测可稳定复现该测试失败）、字节数与百分比单调递增、最终到 100% 且 SHA-256 一致；② 跨源总下载预算超时中止当前流、不再调用后续候选源并清理 `.part` 临时文件，同时断言前后端预算常量数值对齐。

### 验证记录

- 环境：Windows 11 x64（10.0.26100）、Node.js v24.22.3、pnpm 12.8.1；`pnpm install --frozen-lockfile`（锁文件无改动）、`pnpm check`（core / web / desktop typecheck + 核心单测 **117/117**）、`pnpm test:downloads`（**33/33**）与 `pnpm build`（web 构建 + `dist-bundle` 打包 + desktop `tsc`）均退出码 0 通过，无需 `--config.verify-deps-before-run=false`。
- 便携包（隔离输出 `node scripts/build-portable.mjs --out release/v0.3.1`，不覆盖 `release/PlumeDrive` 现有安装）产出 `PlumeDrive-0.3.1-Windows-x64-Portable.zip`（159,600,734 字节，约 152.21 MiB），同目录 `SHA256SUMS.txt` 记录 SHA-256 `404121040ce7d4d96d11a05c1819c6d082d7e6faa026880dc4a26b56d4288323`，`sha256sum -c`、`certutil -hashfile` 与 `Get-FileHash` 核对一致。
- 包内验证（对 ZIP 用更新器自带 `extractZip` 解压后的副本实测）：`resources/app/package.json` `version` 为 `0.3.1`；`PlumeDrive.exe` PE `FileVersion` / `ProductVersion` 均为 `0.3.1`（原始 `0.3.1.0`）；ZIP 内、staging 与源码 `dist-bundle` 的 `core-dist/index.js` 三者 SHA-256 完全一致（`9c2d0fa1…`）；包内 bundle 导出 `DEFAULT_VERSION = "0.3.1"`、`APPLY_DOWNLOAD_TOTAL_BUDGET_MS = 2700000`、`APPLY_MAX_BACKEND_DURATION_MS = 3300000`；前端产物含 4 处 `0.3.1`、0 处 `0.3.0`。
- 包内 bundle 运行验证：不传 `appVersion` 启动 `startPlumeServer` 时 `/health` 与 `/api/overview` 均为 `0.3.1`、17 个 provider 全部加载、MCP `serverInfo.version = "0.3.1"`（14 个工具）、`scripts/smoke-api.mjs` 通过；从解压后的 ZIP 以隔离 `--plume-user-data-dir` 启动真实 `PlumeDrive.exe`，`/health` 与 `/api/overview` 均为 `0.3.1`、更新器 `mode = "portable"` / `currentVersion = "0.3.1"`、`smoke-api` 通过；用该包内 bundle（不重新打包）运行下载套件 **33/33 通过**。测试结束后临时进程与临时解压目录已全部清理。
- 未覆盖 / 边界：45 分钟真实时长预算边界通过缩短预算（350ms）的离线单测验证，未在真实公网做 45 分钟慢速挂起实测；v0.3.0 → v0.3.1 公网一键更新与真实界面进度条渲染需在 v0.3.1 发布到 GitHub Release 后实测（本次按任务要求不 push、不打 tag、不建 Release）。

## [0.3.0] - 2026-12-27

### 版本号

- 版本号统一升级到 **0.3.0**：根 / core / desktop / web `package.json`、`DEFAULT_VERSION`、MCP server version、Web 端回退版本（`ToolsPage` / `preview` / `store`）与 README / ROADMAP 构建产物示例和当前状态说明。

### 新增：共享 HTTP 限流退避（Pacer）与过期直链自动换链

- **共享 HTTP Pacer（`HttpClient`）**：按 scope（网盘 + 账号）共享最小请求间隔与惩罚冷却窗口，遇到 429/502/503/504 或网络抖动自动指数退避 + 抖动重试并尊重 `Retry-After`（设计参考 rclone `lib/pacer`，MIT，已记入 `NOTICE`）。
- **下载直链过期自动换链**：下载探测或分片传输遇到 401/403 时，通过适配器回调单飞重新解析获取新链接（2 秒内并发分片共享结果，带重试次数上限），更新 URL 与防盗链头后从断点继续下载。

### 新增：国际网盘 Google Drive 与 OneDrive（公开分享，免登录）

- **Google Drive（`gdrive`）**：识别 `drive.google.com/file/d/*`、`drive.google.com/drive/folders/*`、`drive.google.com/open?id=*` 与 `docs.google.com` 文档链接；解析文件夹页面内嵌 `_DRIVE_ivd` 数据列出文件/子目录/Google 文档；单文件用下载端点 HEAD 取真实文件名与大小（失败回退查看页面标题）；Google 文档/表格/幻灯片自动导出为 docx/xlsx/pptx；分享直链带官方 Referer。
- **OneDrive（`onedrive`）**：识别 `1drv.ms` / `1drv.live.com` 短链与 `onedrive.live.com` / `onedrive.com` 链接；短链先跟随重定向还原完整分享地址，再按 Microsoft Graph 匿名 shares 接口读取根条目与子目录（支持 `@odata.nextLink` 分页）；下载优先使用条目上的 `@microsoft.graph.downloadUrl`，缺失时回退 Graph content 端点。
- 两个国际网盘均为 `authMethods: ["none"]`（免登录公开分享），`ProviderMeta.capabilities` 明确声明只支持分享解析与下载，不支持转存/个人盘；界面新增品牌图标与预览元数据，账号弹窗对免登录网盘不再展示 Cookie 输入表单。
- 国际网盘离线单元测试集中在 `packages/core/tests/intl-adapters.test.ts`（含审查与复核回归用例，现共 27 条），下载套件含 Google Drive（文件夹/子目录/单文件 HEAD）与 OneDrive（短链/子目录/下载哈希校验）端到端用例，全部使用本机合成 mock。

### 新增：阿里云盘、天翼云盘（189）与通用直链适配器

- **阿里云盘（`aliyun`）**：`alipan.com/s/*`、`aliyundrive.com/s/*` 分享链接识别（含 `?code=` 与「提取码:」文案）；匿名接口读分享信息、提取码换分享令牌、分页列分享目录、取分享直链（带官方 Referer 防盗链）、登录后转存到自己网盘并浏览个人盘、`refresh_token` 自动换 `access_token`。
- **天翼云盘（`aligo`）**：`cloud.189.cn/web/share?code=*` 与 `/t/*` 短链识别；`code` 当分享主键、提取码走表单 `accessCode`；分享目录与子目录浏览；个人盘目录与取直链（需要登录态）。
- **通用直链（`direct`）**：任意 http(s) 链接 HEAD/Range 探测真实文件名、大小与续传能力；拒绝 `user:pass@`、拒绝把 HTML 页面当文件；`/api/share/parse` 对识别不出网盘的普通链接自动兜底到它，以前只能识别不能解析的直链现在可用。
- 界面与桌面壳同步：新增 3 个品牌图标、预览元数据、Cookie 提示与桌面 `ProviderId` 联合类型；登录窗口兜底信息补上阿里云盘与天翼云盘。
- 适配器列表不再「漏项就静默隐藏」：注册表里出现但未列进排序表的 provider 也会展示。

### 修复

- **审查修复：阿里云盘账号接入与个人盘/转存**：`credentials()` 按 Cookie 键名区分 `refresh_token` / `access_token`，支持 Cookie 粘贴 `refresh_token=...`、裸 `refresh_token`、整段 token JSON 与结构化字段；桌面网页登录窗口为阿里云盘读取 `localStorage/sessionStorage.token` 整段 JSON 并作为 token 提交。`/v2/user/get` 的真实 `resource_drive_id` / `default_drive_id` 会被缓存，个人盘列表与取直链不再使用非法字符串 `"resource"`；转存默认目标 `0` / `/` / 空统一归一化为 `root`；`apiErrorCode` 不再把 HTTP 4xx/5xx 且无错误码的 JSON 当作成功，登录失效与限流/5xx 区分处理；token 缓存重试只清理当前账号；分享目录分页达上限时返回 `warnings`。
- **审查修复：天翼云盘登录态与取直链**：`validateAccount` / `shareInfo` / `listShareDir` / `listAccountFiles` 先检查 HTTP 状态，业务成功必须显式 `res_code === 0`（校验还要求存在 `loginName` 等登录标识）；分享接口在账号已登录时携带 Cookie，支持需要登录的风控分享。个人盘下载读取顶层 `downloadUrl`（兼容 `fileDownloadUrl`、`fileInfo`），`//` 协议相对地址补全为 `https://` 并校验 http(s)；分享文件直接下载降级为不支持（`directLocalDownload: false`），给出「请先转存到自己网盘」的明确提示，不再错误调用个人盘接口。补充分享信息缓存 TTL 与容量上限。
- **审查修复：通用直链安全与探测**：HEAD 返回 200 `text/html` 与 GET 返回 HTML（含未声明 Content-Type 时的响应体识别）都会判为网页而不是文件；GET Range 探测改为流式读取最多 2KB 后取消响应体（新增 `HttpClient` 的 `maxBytes` 与 `redirect: "manual"` 支持），不再把整个文件读进内存；默认拒绝本机/内网/链路本地/云元数据地址并逐跳校验重定向，需在「扩展与设置」显式开启「允许直链访问内网地址」（`AppSettings.allowPrivateDirect`）才放行 NAS 内网直链；修复 Host 头校验把 `localhost.evil.com` 误判为本地的问题。
- **审查修复：链接识别与 Google Drive 边界**：所有网盘规则增加严格主机边界校验，默认只用 host + pathname 匹配（仅依赖 query/hash 的规则显式开启），普通链接查询串/路径中的网盘域名不再被误判；纯 URL 的中文路径不再被截断，http-only 直链保留原始协议；Google Drive 文件夹页面缺少 `_DRIVE_ivd`、JSON 损坏或条目格式全不符时抛 `GDRIVE_PARSE_FAILED` 而不是静默返回空目录（合法空数组仍正常返回空列表）；`open?id=` 链接先探测文件夹页面，避免 HEAD 返回 200 的 HTML/zip 把公开文件夹误判为单文件；OneDrive/天翼/阿里云盘分页达上限时返回 `warnings`。
- **审查修复：错误处理与安全边界**：通用直链对未知主机/接口的测试 mock 一律拦截（不再回退真实公网请求）；跨网盘转存校验目标账号与分享 provider 一致；混合文本（magnet + http 直链）兜底按与 `cleanUrl` 对应的识别结果判断；前端离线识别补齐阿里云盘 / 天翼云盘 / Google Drive / OneDrive；预览列表顺序与后端一致；`saveShareToDrive` 返回适配器归一化后的 `targetDir`。
- **复查修复：SSRF / 内网限制覆盖下载链路与 IPv4-mapped IPv6**：`/api/download/url`、MCP `download_direct`、直链分享下载与 `DownloadManager` 都接入内网地址校验（直链任务按 `allowPrivateDirect` 开关放行，本地 WebDAV/OpenList 保持既有行为），下载重定向逐跳校验；`isPrivateHostname` 支持 WHATWG URL 规范化后的 IPv4-mapped IPv6（如 `[::ffff:7f00:1]`、`[::ffff:a9fe:a9fe]`）；默认关闭时下载接口直接返回 `DIRECT_BLOCKED_HOST` 且不创建任务。
- **复查修复：阿里云盘转存中途 token 过期**：批量转存在某项遇到 401 时只刷新一次 token 并重试当前项，不再重跑整批导致已成功文件被重复 copy 与 `savedCount` 多计；普通 Cookie 串不再被误当成裸 refresh_token 请求刷新；传入其它网盘账号时不使用其凭证。
- **复查修复：跨网盘 `parseShare` 账号隔离**：服务端校验 `accountId` 对应账号的 provider 必须与分享 provider 一致，否则返回 `ACCOUNT_PROVIDER_MISMATCH`；天翼云盘适配器只会携带属于天翼云盘自己的 Cookie。
- **复查修复：天翼与 Google Drive 兼容边界**：天翼 `validateAccount` 在 HTTP 200 且无错误字段时兼容「成功响应不带 `res_code` 但带 `loginName`」的响应（待真机确认），HTTP 400 等响应里的提取码错误/分享失效优先按业务错误返回；Google Drive `open?id=` 在文件夹页面返回空数组时，若下载端点给出强文件证据则改判为单文件，否则保留空文件夹；`stripToShareUrl` 对纯 URL 后紧跟中文标点/说明（如 `a.zip，请下载`）也能正确清理。
- **最终复核修复：链接识别中文标点回归**：不再一遇到中文标点就截断 URL，`报告，2026.pdf`、`文件（终版）.zip`、`下载?a=你好，世界` 等 URL 路径/查询串内部的合法中文字符与中文标点完整保留；只在 URL 外侧的说明文本（如 `，请下载`、`。谢谢`、直接紧跟的 `提取码:1234`）出现且不属于文件名/路径段时清理；中文标点连接的多条 URL 仍能拆成两条。
- **最终复核修复：Google Drive `open?id=` 空文件夹边界**：文件夹页面返回合法空数组时，下载端点返回 `application/zip`（Google 打包文件夹也会返回 zip）不再直接判成单文件；会再看 `/file/d/<id>/view`，明确是文件页才改判，否则保留空文件夹并给出 `warnings` 提示（真机行为待确认）。HEAD 不可用但查看页有标题且无文件夹标记时按单文件处理，避免文件静默变空文件夹。
- **最终复核修复：下载 Cookie 与账号校验加固**：天翼云盘分享下载链接只在目标主机属于 `189.cn` / `*.189.cn` 时附加 Cookie（`getShareDownloadLinks` 复用 `accountCookie()` 的 provider 校验）；`parseShare` 传入不存在的 `accountId` 不再静默按匿名解析，返回 `ACCOUNT_NOT_FOUND`。
- **构建与测试流程**：新增 `pnpm build:bundle`；`pnpm test:downloads` 自动先打包内核再运行，干净检出可直接跑；`package.json` 增加 `engines.pnpm >= 10.26`；README / CONTRIBUTING 的 pnpm 版本与测试数量同步更新。
- **pnpm 12 构建脚本审批配置失效**：`pnpm-workspace.yaml` 里的旧 `onlyBuiltDependencies` 列表在 pnpm 12 不再生效，`pnpm install` / `pnpm check` 的依赖校验会报 `ERR_PNPM_IGNORED_BUILDS`（electron-winstaller、esbuild）。已改为 pnpm 12 的 `allowBuilds` 映射显式放行 `electron` / `esbuild` / `electron-winstaller`，现在 `pnpm install --frozen-lockfile`、`pnpm check`、`pnpm test:downloads` 都可直接运行，无需 `--config.verify-deps-before-run=false`。
- **单文件内核与下载套件测到旧内核**：实测 esbuild 0.28.2 默认构建已会把 `import("./quark.js")` 等适配器内联进单文件，`packages: "bundle"` 仅作为显式保险保留（避免后续 esbuild 配置改动导致适配器丢失）；此前源码修复「测不出来」的真正原因是 `scripts/test-downloads-suite.cjs` 优先使用了 `release/` 里的旧便携包快照。现在默认使用 `packages/core/dist-bundle`，只有显式设置 `PLUME_SUITE_USE_PORTABLE=1` 才使用便携包副本；bundle 缺失时直接报错退出。
- **便携打包 tar 命令解析与 ZIP 魔数校验**：Windows 下 `scripts/build-portable.mjs` 优先使用系统自带 `System32/tar.exe`（bsdtar），避免 PATH 中 Git `usr/bin/tar.exe`（GNU tar）把 `D:` 盘符当远程主机报错（`Cannot connect to D: resolve failed`）或把未压缩 tar 冒充 `.zip`；压缩步骤改用输出目录内的相对文件名并设置 `cwd`，打包完成后校验 ZIP `PK\x03\x04` 文件头。

### 可测试性

- 新增 `setHttpContext` / `probeWithHttpContext`（`packages/core/src/http.ts`）：测试可以注入 fetch 实现，把公网网盘 API 映射到本机 mock，使「解析分享」这类需要请求网盘的流程可以离线、可断言地跑通。生产环境未注入时行为与原先完全一致。

### 依赖升级

- **运行时依赖**：`zod` `^3.25.76` → `^4.6.6`（含 zod 4 兼容适配）；`undici` `^7.16.0` → `^8.14.1`（最低 Node 版本要求相应提升至 `>=22.19.0`）。
- **构建与开发依赖**：`typescript` `^5.9.0` → `^7.1.2`（desktop `tsconfig` 模块解析迁移到 `Node16`）；`@types/node` `^24.0.0` → `^26.6.12`；`pe-library` `0.4.1` → `2.0.3`、`resedit` `1.7.2` → `3.1.1`（`tools/patch-exe-icon.mjs` 改为 ESM 导入适配新版接口）。
- **传递依赖安全覆盖**：`pnpm-workspace.yaml` 增加 `overrides`：`tar`（`<8.0.2`）→ `8.2.1`、`semver`（`>=7.0.0 <7.8.6`）→ `7.8.6`、`minimatch`（`>=7.0.0 <11.0.8`）→ `11.0.27`，并配置 `minimumReleaseAgeExclude`。
- **Dependabot 与引擎声明**：新增 `.github/dependabot.yml`（npm 生态每周检查，只从根目录 `/` 更新唯一 pnpm 锁文件，避免 `packages/*` 子目录重复开 PR）；根 `package.json` `engines` 声明 `node >=22.19.0`、`pnpm >=10.26.0`。

### 验证记录

- 环境：Windows 11 x64（10.0.26100）、Node.js v24.22.3、pnpm 12.8.1；`pnpm install --frozen-lockfile`、`pnpm check`（core / web / desktop typecheck + 核心单测 **115/115**）、`pnpm test:downloads`（**33/33**）均无需额外参数直接通过（单测覆盖限流退避/过期换链、URL 内部中文标点保留与外侧说明清理、GDrive 空文件夹 zip 边界、天翼下载 Cookie 域名限制、跨网盘账号隔离等）。
- 便携包构建与哈希：使用隔离输出 `node scripts/build-portable.mjs --out release/v0.3.0`（不覆盖 `release/PlumeDrive` 现有安装）生成 `PlumeDrive-0.3.0-Windows-x64-Portable.zip`（159,600,293 字节，约 152.21 MiB），同目录 `SHA256SUMS.txt` 记录 SHA-256 `e8030bc88d4c305c3892fe87e1cdaaa3199c71d5cec1433788ef270d788576b9`，经 `sha256sum -c`、`certutil -hashfile` 与 PowerShell `Get-FileHash` 三方核对一致。
- 包内版本号与核心 bundle（对 ZIP 用更新器自带 `extractZip` 纯 Node 解压后的副本实测，验证更新器可正常解包）：
  - `resources/app/package.json` `version` 为 `0.3.0`；`PlumeDrive.exe` PE `FileVersion` / `ProductVersion` 均为 `0.3.0`（原始版本 `0.3.0.0`）；`resources/core-dist/index.js`（3,775,036 字节）与本次源码 `dist-bundle/index.js` 的 SHA-256 完全一致；`core-dist` 与 `web-dist` 中均无残留 `0.2.2` 版本字符串。
  - 包内 bundle 不传 `appVersion` 直接启动 `startPlumeServer`（验证 `DEFAULT_VERSION` 回退）：`/health` 与 `/api/overview` 均为 `0.3.0`，17 个 provider 全部加载（含 `aliyun` / `aligo` / `gdrive` / `onedrive` / `direct`），4 类新网盘链接离线识别正确；MCP `initialize` 返回 `serverInfo.version = "0.3.0"`、`tools/list` 返回 14 个工具；`scripts/smoke-api.mjs` 通过。
  - 从解压后的 ZIP 直接启动 `PlumeDrive.exe --plume-user-data-dir=<临时目录>`（不触碰真实账号库）：`/health` 与 `/api/overview` 均为 `0.3.0`，更新器 `mode = "portable"`、`currentVersion = "0.3.0"`，MCP `serverInfo.version = "0.3.0"`，`smoke-api.mjs` 通过。
  - 设置 `PLUME_CORE_BUNDLE` 指向解压包内的 `resources/core-dist/index.js`（不重新打包内核）运行下载套件：**33/33 通过**。
- 未覆盖 / 边界：新网盘测试全部使用本机合成 mock，未使用任何真实账号、Cookie、Token 或公网分享链接做真机联调；天翼「成功响应不带 `res_code`」与 GDrive 个别空文件夹边界真机行为仍标注「待真机确认」；未验证 Windows 10、其他机器、macOS/Linux、ARM64；公网 v0.2.2 → v0.3.0 真实一键更新需待 v0.3.0 发布到 GitHub Release 后再实测。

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
