# PlumeDrive 工程与接口契约（所有子代理必读）

> 项目根目录：`D:\AI\开发\PlumeDrive`
> 开源协议：**AGPL-3.0-or-later**（移植/改写自 YunX-Desktop 的逻辑须保留来源注释）。
> 运行环境：Windows 11，Node `v24.22.3`，pnpm `12.8.1`，**没有 python / go / cargo**。
> 若 Node 直接 `fetch` GitHub 出现 `UNABLE_TO_VERIFY_LEAF_SIGNATURE`，设置环境变量 `NODE_USE_SYSTEM_CA=1` 或启动参数 `--use-system-ca`（本机代理根证书原因）。

## 严格纪律
1. **不要运行 `pnpm install` 或修改任何 `package.json`**（主代理已统一安装）。
2. **只写你被分配的目录/文件**，绝不修改 `types.ts`、`http.ts`、`adapters/base.ts`、`API_CONTRACT.md` 或其他代理的文件。
3. TypeScript 严格模式可编译；ESM 内部相对导入**带 `.js` 后缀**（如 `import type { ... } from "../types.js"`）。
4. 每个从 YunX-Desktop 移植接口算法的文件顶部写注释：
   `// 算法参考/移植自 YunX-Desktop (https://github.com/tidain/YunX-Desktop, AGPL-3.0) <原文件相对路径>`
5. 参考源码位置（只读，不要改）：
   - `C:\Users\29846\AppData\Local\Temp\opencode\plume-refs\YunX-Desktop\desktop\src\main\kotlin\com\yunx\app\data\network\`（各网盘 Api/Constants/Crypto）
   - `...\app\data\repository\`（`*ResolveRepository.kt`、`*AccountRepository.kt` 含登录、解析、下载、转存流程与 Cookie 成功判断）
   - `...\app\data\download\ChunkDownloader.kt`、`HttpRangePolicy.kt`（下载策略）
   - `C:\Users\29846\AppData\Local\Temp\opencode\plume-refs\quark-mcp`（MIT 许可，夸克转存/下载实现）
   - `C:\Users\29846\AppData\Local\Temp\opencode\plume-refs\OpenList\drivers\`（115/123/baidu/thunder 驱动）
6. 网络请求统一用 `HttpClient`（`../http.js`，带 `request/getJson/postJson` 和可选 proxy）。不要裸用 node:http 去请求外部网盘 API（下载引擎写本地流除外，可用 `undici.request` / `fetch` 的原始流 `body`）。
7. 接口报错使用 `AdapterError(code, message)`，message 用清晰中文说明（例如 Cookie 过期、需要会员、提取码错误、触发风控），不要把原始 Cookie 放进报错字符串。

## 后端适配器接口约定（`NetdiskAdapter`）
- `meta`：完整 `ProviderMeta`（包含 `cookieDomains`、`cookieSuccessKeys`、`tips`、capabilities、loginUrl 等）。
- **主代理会自动先递归展开文件夹**：调用 `getShareDownloadLinks` 和 `getAccountFileDownloadLinks` 时传入的 `items` **保证都是 `isDir === false` 的普通文件**。你只需为每个传入文件返回对应的 `DownloadLinkInfo`（顺序与传入一致或按 fileName 对应；若某文件无法解析可跳过并在 headers 里不要放垃圾）。`DownloadLinkInfo.headers` 必须包含该网盘要求的 `User-Agent` / `Referer` / 必要 `Cookie`（下载器会原样带上这些头请求直链！）。
- `parseShare` 的 `context.raw` 放后续列子目录、解析直链、转存所需的全部会话状态（如夸克的 `stoken`、`shareToken`、根目录 `fid`；123 的登录态/DeviceId；115 的 share_code/receive_code 等）。`ShareContext` 对象在主代理后端会话缓存中原样保存复用（同一个对象引用跨多次方法调用复用，允许在 `context.raw` 内做可变缓存，如缓存文件列表减少请求）。
- 由 `parseShare` 返回的每个 `RemoteFile.id` 必须与 `listShareChildren` / 后续传入 `getShareDownloadLinks` 的 id 一致；`meta` 放适配器自己需要的非敏感句柄（如 `fid`、`share_fid_token`、`fsId` 等）。
- `saveShareItems` 的 `targetDir` 对多数网盘是**目标目录 ID**（根目录通常为 `"0"`；WebDAV/OpenList 是路径）。适配器处理传空字符串时默认存根目录。
- `listAccountFiles(ctx, pathOrFolderId)`：`pathOrFolderId` 为空或 `"/"` 时列根目录；返回的 `RemoteFile.id` 用于下次列子目录（文件夹用目录 ID，WebDAV/OpenList 用路径），并返回 `folderId`（当前目录 ID/路径）。若适配器支持目录 ID 导航即可，不必强求面包屑。
- 二维码登录：`createQrSession` 返回 `{ sessionId, qrContent }`（`qrContent` 为二维码链接文本，前端/后端用 `qrcode` 生成图片）；内部 session map 保存在 adapter 实例内（`private sessions = new Map(...)`，注意 adapter 在注册表中**全局单例**复用！因此同一个 provider 的 adapter 不要存“当前单个会话”这种互相覆盖的字段，必须以 sessionId 为 key 存 Map）。`pollQrSession` 成功时返回 `{ status: "confirmed", secret: { cookie: "..." } }`。

## 主代理实现的 HTTP REST API（前端和 Electron 只调这些）
基础地址：开发时前端 Vite 代理 `/api` 到 `http://127.0.0.1:8787`；生产/ Electron 直接同源访问后端端口。
所有错误返回 HTTP 4xx/5xx + `{ "error": { "code": "...", "message": "中文可读原因" } }`。

- `GET /health` → `{ ok, name, version }`
- `GET /api/overview` → `SystemOverview`
- `GET /api/providers` → `ProviderMeta[]`
- `GET /api/accounts` → `AccountInfo[]`
- `POST /api/accounts/cookie` body `{ provider, label?, cookie, extra? }` → `AccountInfo`（后端自动验证并填 nickname/avatar/status）
- `POST /api/accounts/secret` body `{ provider, label?, secret, authMethod?, extra? }` → `AccountInfo`
- `POST /api/accounts/from-login-cookies` body `{ provider, label?, cookies: Record<string,string> | Array<{name:string,value:string}> }` → `AccountInfo`（Electron 内嵌登录抓到 cookie 后调用）
- `DELETE /api/accounts/:id` → `{ ok: true }`
- `POST /api/accounts/:id/verify` → `AccountInfo`
- `POST /api/accounts/:id/relabel` body `{ label }` → `AccountInfo`
- `POST /api/auth/qr/start` body `{ provider }` → `QrSession`
- `POST /api/auth/qr/poll` body `{ provider, sessionId, label? }` → `QrPollResult & { account?: AccountInfo }`（confirmed 时后端自动建账号并返回 account）
- `POST /api/links/detect` body `{ text }` → `ParsedUrl[]`（支持多链接/整段分享文案）
- `POST /api/share/parse` body `{ text, pwd?, accountId? }` → `ShareParseResult`（`text` 可为整段文案或纯 URL）
- `GET /api/share/:parseId` → `ShareParseResult`
- `POST /api/share/children` body `{ parseId, folderId? }` → `RemoteFile[]`（folderId 省略时返回根目录列表）
- `POST /api/share/download` body `{ parseId, fileIds: string[], targetDir? }` → `{ tasks: DownloadTaskInfo[], message? }`（`fileIds` 传 `["*"]` 表示全部；后端自动递归展开文件夹）
- `POST /api/share/save` body `{ parseId, fileIds: string[], targetAccountId, targetDir }` → `SaveShareResult`（同时生成一条 `TransferTaskInfo`）
- `POST /api/drive/files` body `{ accountId, folderId? }` → `{ files: RemoteFile[], folderId?: string }`
- `POST /api/drive/search` body `{ accountId, keyword }` → `RemoteFile[]`
- `POST /api/drive/download` body `{ accountId, fileIds: string[], targetDir? }` → `{ tasks: DownloadTaskInfo[] }`（fileIds 中若是文件夹后端递归展开）
- `POST /api/download/url` body `{ url, fileName?, targetDir?, headers? }` → `DownloadTaskInfo`
- `GET /api/downloads` → `DownloadTaskInfo[]`
- `POST /api/downloads/:id/control` body `{ action: "pause"|"resume"|"cancel"|"retry"|"remove", deleteFile? }` → `DownloadTaskInfo | { ok: true }`
- `POST /api/downloads/clear-completed` → `{ ok: true }`
- `GET /api/transfers` → `TransferTaskInfo[]`
- `GET /api/settings` → `AppSettings`
- `PUT /api/settings` body `Partial<AppSettings>` → `AppSettings`（支持嵌套浅合并 webdav/mcp 子对象）
- `GET /api/webdav` → `WebDavStatus`
- `POST /api/webdav/toggle` body `{ enabled }` → `WebDavStatus`
- `GET /api/monitors` → `MonitorRule[]`
- `POST /api/monitors` body `MonitorRule`（无 id 新建，有 id 更新）→ `MonitorRule`
- `DELETE /api/monitors/:id` → `{ ok: true }`
- `POST /api/monitors/:id/run` → `TransferTaskInfo`
- `GET /api/mcp/status` → `{ enabled, url, tokenConfigured, toolCount, tools: McpToolInfo[], logs: McpLogEntry[], sessions: number }`
- `POST /api/mcp/toggle` body `{ enabled }` → 同上 status
- `GET /api/mcp/config` → `{ url, token, openCode: {...}, claudeDesktop: {...}, cursor: {...} }`
- `POST /api/mcp/apply-opencode` body `{ scope?: "global"|"project", apiBase?: string }` → `{ ok, path, message }`（自动合并写入 OpenCode 的 `opencode.json`，保留原有配置）
- `GET /api/update/check?force=1` → `{ ok: true, updateInfo: UpdateInfo }`（从 GitHub 官方 `releases/latest` 检查新版本；10 分钟缓存，`force=1` 强制刷新；`UpdateInfo` 含 `currentVersion / latestVersion / updateAvailable / assetName / hasPackageAsset / releaseUrl / releaseNotes / mode / canAutoUpdate / autoUpdateReason / error / applying` 等）
- `POST /api/update/apply` body `{ confirmed: true }` → `{ ok: true, restarting: true, version, message }`（仅 Windows 便携版可用；校验回环 Origin、确认标记、GitHub 资产 SHA-256 digest 后下载解压，WMI 拉起纯 ASCII PowerShell 更新脚本：备份到 `<dataDir>/update-backup-*` → 等旧进程优雅退出 → 替换 `PlumeDrive.exe` 与 `resources/{app,core-dist,web-dist}` → 重启并清理临时目录；绝不触碰 `vault.json` / `.vault-key`；源码 / Web / 开发模式返回 `UPDATE_NOT_SUPPORTED`；接口为同步完成后返回，跨所有下载源共享总下载预算 `APPLY_DOWNLOAD_TOTAL_BUDGET_MS`（45 分钟），预算内完成下载校验或超预算报错返回，后端最坏约 55 分钟内结束，前端 `UPDATE_APPLY_TIMEOUT_MS` 60 分钟与之对齐）
- `POST /api/backup/export` body `{ passphrase }` → `{ data: string }`
- `POST /api/backup/import` body `{ data, passphrase }` → `{ imported: number }`
- `GET /api/events` → SSE `text/event-stream`，每帧 `data: ${JSON.stringify(ServerEvent)}\n\n`；任务下载中每 600ms 推 `{ type: "tasks", tasks }`，并定期发送注释心跳 `: ping\n\n`。

## CoreFacade（主代理在 server.ts 实现，供 MCP 调用）
类型定义在 `packages/core/src/facade.ts`（主代理已写好）。MCP 工具只通过 `CoreFacade` 操作核心逻辑，不直接碰账号文件。

## 子代理 C 必须严格导出的类与方法签名（主代理 `server.ts` 直接 import）
ESM 导入路径均相对 `packages/core/src/`：
1. `vault.ts` → `export class Vault { constructor(dataDir: string, safeStorage?: { encryptString(s: string): string; decryptString(s: string): string } | null); listAccounts(): StoredAccount[]; saveAccount(acc: StoredAccount): void; deleteAccount(id: string): void; getSetting<T>(key: string, fallback: T): T; setSetting(key: string, value: unknown): void; exportEncryptedBackup(passphrase: string): string; importEncryptedBackup(blob: string, passphrase: string): number }`
   - 落盘到 `<dataDir>/vault.json`；secret 用 AES-256-GCM 加密（密钥文件 `<dataDir>/.vault-key`，权限尽量设 `0o600`；若传入 safeStorage 则优先用 safeStorage 加密密钥）。同步或异步实现均可，但以上公开方法用同步返回签名（内部可用 `fs` 同步写并做原子 rename）。
2. `accounts.ts` → `export class AccountStore { constructor(vault: Vault); list(provider?: string): AccountInfo[]; get(id: string | undefined): StoredAccount | undefined; findDefault(provider: string, preferAccountId?: string): StoredAccount | undefined; create(input: { provider: ProviderId; label: string; secret: Record<string, string>; authMethod: AuthKind; extra?: Record<string, unknown> }): StoredAccount; update(id: string, patch: Partial<StoredAccount>): StoredAccount | undefined; remove(id: string): void }`
   - `list()` 和 `create` 等返回 `AccountInfo` 给外层前，`AccountStore.list` 必须剥离 `secret`。`create` 的 `maskedCredential` 用 `maskSecret`（`http.ts` 已提供）或中文描述（如 `Cookie (••••xxxx)`），`id` 用 `crypto.randomUUID()`。
3. `detector.ts` → `export function detectLinks(text: string): ParsedUrl[]; export function extractPwd(text: string): string | undefined; export function stripToShareUrl(input: string): string`
   - 先读 YunX 的 `ShareLinkParser.kt` 与各 `*Constants.kt` 获取准确的域名/短链规则（夸克、UC、123 多域名 123pan/123865/123912/912 等、115、百度 pan.baidu/yun.baidu/短链、迅雷 pan.xunlei、139 和彩云、蓝奏云海量二级域名与 lanzou 分享短链、iLanzou、光鸭、GitHub 直链、磁力 magnet:?xt=、ed2k://）。
   - `extractPwd` 能识别 `提取码：abcd`、`提取码: abcd`、`密码：abcd`、`访问密码`、`pwd=xxxx`、`password=xxxx`、链接末尾 ` 密码:xxxx` 等，2-8 位字母数字，避免把普通数字（年份、大小）误判成密码。
4. `downloader/manager.ts` → `export interface DownloadManagerOptions { getThreadCount(): number; getMaxConcurrent(): number; getChunkSizeMb(): number; getTimeoutMs(): number; getProxy?(): string | undefined; onChange?(tasks: DownloadTaskInfo[]): void }` 和 `export class DownloadManager { constructor(opts: DownloadManagerOptions); enqueue(link: DownloadLinkInfo, saveDir: string, opts?: { provider?: string; accountId?: string; threads?: number }): DownloadTaskInfo; pause(id: string): void; resume(id: string): Promise<void>; cancel(id: string): void; retry(id: string): Promise<void>; remove(id: string, deleteFile?: boolean): Promise<void>; clearCompleted(): void; list(): DownloadTaskInfo[]; activeCount(): number }`
   - 技术要点：纯 Node/undici 实现 Range 分片并发；先用 HEAD（或带 `Range: bytes=0-0` 的 GET 探测）拿文件大小与 `Accept-Ranges`；服务端支持 206 时分块并发写预分配文件（`FileHandle.write` 按偏移写），不支持 206 时退回单流顺序下载；每个分块独立超时重试（3 次）与慢速换线；暂停/取消用 `AbortController`；断点续传记录分块完成区间到 `<savePath>.plume-part.json`（或 `<target>.part` 文件 + sidecar json，完成后改名）；文件名清洗非法字符 `<>:"/\\|?*` 和 `..`，同名已完成文件自动加 ` (1)`；`speedHistory` 维护最近 40 个速度采样（B/s），每 500ms 触发一次 `onChange`（注意节流，别每收到一个 chunk 就刷 UI）；**错误消息和 `DownloadTaskInfo` 绝不泄露 Cookie 或带 token 的完整 URL**，`urlHost` 只填 `new URL(url).host`。下载重定向后若最终 URL 变了要注意 Range 请求仍用原始 URL（undici 自动跟随）。
5. `services/webdav.ts` → `export class WebDavServer { constructor(); start(opts: { host: string; port: number; rootDir: string; username: string; password: string }): Promise<string>; stop(): Promise<void>; isRunning(): boolean; url(): string | undefined }`
   - 用 `node:http` 实现 Basic Auth + OPTIONS/PROPFIND(GET/HEAD/PUT/MKCOL/MOVE/DELETE)，路径规范化并校验不逃出 `rootDir`。支持 Windows 映射网络驱动器的基本 XML 响应格式（含 `DAV: multistatus`、`resourcetype`、`collection`、`getcontentlength`、`getlastmodified`）。
6. `mcp/tools.ts` + `mcp/server.ts` + `mcp/stdio.ts`：
   - `mcp/tools.ts`：`export function listPlumeMcpTools(): McpToolInfo[]` 和 `export function createMcpServer(getFacade: () => CoreFacade, onLog?: (e: McpLogEntry) => void): Server`（使用 `@modelcontextprotocol/sdk/server/index.js` 的低层 `Server` 显式注册 `tools/list` / `tools/call`；工具入参用 zod 校验，规范工具元数据与 `TOOL_SUMMARIES` 统一来自纯数据模块 `mcp/catalog.ts`，Web 预览/兜底也引用同一份清单；兼容别名见 `LEGACY_TOOL_ALIASES`）。
   - 对外规范工具共 **12 个**（简洁，无厂商前缀，OpenCode 会自动加 `plumedrive_` 前缀）：
     - `list_accounts`：列出已登录账号（参数 `provider?: string`，默认返回账号数组）；传 `includeProviders: true` 时同时返回 `{ accounts, providers }`，`providers` 含所有支持的网盘平台、各自能力（`capabilities`）、登录方式与账号数（原 `list_providers` 已并入）
     - `parse_share`：解析分享链接/文案（参数 `text: string`（链接或整段文案）、`pwd?: string`、`accountId?: string`、`mode?: "parse" | "detect"`（默认 `parse`））；`parse` 模式返回精简文件列表（含 `id,name,isDir,size`）和 `parseId`，并提示下一步用 `download_share_to_local` / `save_share_to_cloud`；`mode="detect"` 时只识别整段文案里的网盘链接、磁铁与提取码，不做解析（原 `detect_links` 已并入），返回 `{ mode, count, links, nextStep }` 新对象，`links` 项含 `provider/url/pwd/valid/hint`
     - `list_share_folder`：列分享子目录（`parseId`, `folderId?`）
     - `download_share_to_local`：**下载到本地电脑（不是转存网盘）**，下载分享文件到本机硬盘（`parseId: string`、`fileIds: string[]`（传 `["*"]` 下载全部，文件夹自动展开）、`targetDir?: string`、`wait?: boolean`（默认 true，最多等 `timeoutSeconds` 默认 600 秒）、`timeoutSeconds?: number`）。返回每个文件的本地完整路径 `savePath`、大小、状态（已完成的明确写「文件已下载到本地」；未完成的给 `taskId` 供后续查询）。旧名 `download_share` 保留为隐藏兼容别名。
     - `download_direct`：**下载到本地电脑**，下载 HTTP 直链（`url`、`fileName?`、`targetDir?`、`wait?`、`timeoutSeconds?`）
     - `save_share_to_cloud`：**转存到网盘（不下载到本地电脑）**，把分享内容保存到自己已登录的网盘账号目录（`parseId`、`fileIds`（支持 `["*"]`）、`targetAccountId`、`targetDir`）。旧名 `save_share` 保留为隐藏兼容别名。
     - `list_drive_files`：列自己网盘文件（`accountId`、`folderId?`）
     - `download_drive_files`：**下载到本地电脑**，下载自己网盘文件到本机（`accountId`、`fileIds`、`targetDir?`、`wait?`、`timeoutSeconds?`）
     - `search_drive_files`：搜索网盘文件（`accountId`、`keyword`）
     - `get_download_tasks`：查询本机下载任务进度（`taskId?: string`；返回进度百分比、速度 MB/s、本地路径、错误原因）
     - `control_download_task`：控制本地下载（`taskId`、`action`: `pause|resume|cancel|retry`）
     - `get_account_help`：返回各网盘支持的登录方式与分步指引（让 AI 能引导用户去登录）
   - **隐藏兼容别名**：`detect_links`（映射到 `parse_share(mode="detect")`）、`list_providers`（映射到 `list_accounts(includeProviders=true)`）、`download_share`（映射到 `download_share_to_local`）、`save_share`（映射到 `save_share_to_cloud`）不出现在 `tools/list`，但直接 `tools/call` 旧名字仍可调用并保持旧返回形状：`detect_links` 返回旧的 `ParsedUrl[]` 数组（保留 `raw` 字段，不是 `parse_share` 的新对象）、`list_providers` 返回旧的 provider 数组（含 `id/name/capabilities/authMethods/accountCount`，不是 `{ accounts, providers }` 新对象）、`download_share` / `save_share` 与更名后的规范工具返回一致；`initialize` 的 `instructions` 已精简为路由与边界规则（不重复工具参数细节），并注明旧名到新用法的对应关系。
   - 每次工具调用记录一条 `McpLogEntry`（id, time, tool, summary（参数摘要，不含 cookie/token）, ok, durationMs）并调用 `onLog`；出错时工具返回 `{ content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true }`，不要直接抛崩 transport。
   - `mcp/server.ts`：`export class PlumeMcpServer { constructor(deps: { getFacade: () => CoreFacade; onLog?: (entry: McpLogEntry) => void }); start(opts: { host: string; port: number; token?: string }): Promise<string>; stop(): Promise<void>; isRunning(): boolean; url(): string | undefined; sessionCount(): number }` —— 用 `node:http.createServer` 提供 `POST/GET/DELETE /mcp`（Streamable HTTP，支持无状态模式 `sessionIdGenerator: undefined` 以兼容 OpenCode，若用会话模式则正确维护 transport 映射并处理 DELETE/会话头）、`GET /health` 返回 JSON；非 `/mcp` 路径 404；设好 CORS 头；若 `token` 非空校验 `Authorization: Bearer <token>` 或 query `access_token`；端口被占用抛清晰中文错误。
   - `mcp/stdio.ts`：可独立 `tsx packages/core/src/mcp/stdio.ts` 运行，通过 `StdioServerTransport` 启动，内部用一个轻量 `HttpFacade`（只实现 MCP 工具调用的方法，请求 `process.env.PLUME_API_URL || "http://127.0.0.1:8787"` 的 REST 接口）桥接同一个 `createMcpServer`。

## Electron Preload 桥（`window.plumeDesktop`）
严格实现 `types.ts` 中的 `DesktopBridge` 接口（见 `types.ts` 底部），额外在 preload 里挂载 `apiBase` 或在 `window.plumeDesktopEnv = { apiBase, token }` 暴露后端端口供前端优先使用（浏览器环境 undefined，自动走同源或 Vite proxy）。
