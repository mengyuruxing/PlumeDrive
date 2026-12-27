# 网盘适配器兼容性清单

本文件说明 PlumeDrive 支持哪些网盘、各自能做到什么程度、协议来源以及已知限制。
所有适配器都实现同一套接口（`packages/core/src/adapters/base.ts` 的 `NetdiskAdapter`），
开关能力以 `ProviderMeta.capabilities` 为准，界面与 MCP 都读取这份声明。

## 一、总览

| 网盘 | provider id | 分享解析 | 转存 | 个人盘浏览 | 取直链下载 | 登录方式 |
| --- | --- | --- | --- | --- | --- | --- |
| 夸克网盘 | `quark` | ✅ | ✅ | ✅ | ✅ | Cookie |
| UC 网盘 | `uc` | ✅ | ✅ | ✅ | ✅ | Cookie |
| 百度网盘 | `baidu` | ✅ | ✅ | ✅ | ✅ | Cookie |
| **阿里云盘** | `aliyun` | ✅ | ✅ | ✅ | ✅ | refresh_token / access_token / Cookie |
| 123 云盘 | `pan123` | ✅ | ✅ | ✅ | ✅ | Token / Cookie |
| 115 网盘 | `pan115` | ✅ | ✅ | ✅ | ✅ | Cookie |
| 迅雷云盘 | `xunlei` | ✅ | ✅ | ✅ | ✅ | Cookie |
| **天翼云盘（189）** | `aligo` | ✅ | ❌ | ✅ | 仅个人盘 | Cookie |
| 中国移动云盘（139） | `c139` | ✅ | ✅ | ✅ | ✅ | Cookie |
| 蓝奏云 | `lanzou` | ✅ | ❌ | ❌ | ✅ | 免登录 |
| 蓝奏云优享版 | `ilanzou` | ✅ | ❌ | ❌ | ✅ | 免登录 |
| 光鸭云盘 | `guangya` | ✅ | ✅ | ✅ | ✅ | Token / Cookie |
| **Google Drive** | `gdrive` | ✅ | ❌ | ❌ | ✅ | 免登录（公开分享） |
| **OneDrive** | `onedrive` | ✅ | ❌ | ❌ | ✅ | 免登录（公开分享） |
| **任意 HTTP 直链** | `direct` | ✅ | ❌ | ❌ | ✅ | 免登录 |
| OpenList 桥 | `openlist` | ❌ | ❌ | ✅ | ✅ | 服务地址 + Token |
| WebDAV | `webdav` | ❌ | ❌ | ✅ | ✅ | 地址 + 账号密码 |

加粗的是最近两批新增：阿里云盘、天翼云盘、Google Drive、OneDrive 与通用直链。原有 12 个网盘的 ID、能力声明与行为保持不变；
`direct` 追加在列表末尾，`aliyun` 放在百度之后、`aligo` 放在 UC 之后、`gdrive` / `onedrive` 放在光鸭之后，仅影响展示顺序。

## 二、新增项说明

### 阿里云盘 `aliyun`

- 协议来源：阿里云盘开放平台分享接口（`/v2/share_link/get_by_anonymous`、`/v2/share_link/get_share_token`、`/v2/file/list`、`/v2/file/copy`）
  与网页端接口（`/adrive/v2/file/list_by_share`、`/v2/file/get_share_link_download_url`、`/adrive/v3/share_link/get_share_by_anonymous`）。
- 分享解析：`https://alipan.com/s/xxxx` 与 `https://www.aliyundrive.com/s/xxxx` 都可识别；提取码是 4 位字母数字，
  会从分享文案的「提取码: xxxx」或链接上的 `?code=xxxx` 自动读取。
- 下载：用分享令牌取 15 分钟有效的直链，下载请求带官方 Referer（阿里云盘 CDN 有防盗链）。
- 转存：读取账号默认 `drive_id` 后逐个 `copy`，失败项会在结果消息里点名。
- 登录：推荐粘贴浏览器 `Local Storage → token` 里的 `refresh_token`，程序自动换 `access_token` 并缓存到过期前 5 分钟。
- 已知限制：阿里云盘对分享直链有频控（单用户 10 秒内约 150 次），批量解析大分享时可能需要降低并发；
  分享者若关闭「在线下载」，直链接口会明确报错，需要先转存到自己网盘。

### 天翼云盘 `aligo`

- 协议来源：`cloud.189.cn` 的开放接口（`getShareInfoByCodeV2.action`、`listShareDir.action`、`listFiles.action`、`getFileInfo.action`）。
- 分享解析：`https://cloud.189.cn/web/share?code=xxxx` 与短链 `https://cloud.189.cn/t/xxxx` 都可识别。
  这里的 `code` 是分享主键，不是提取码；提取码走 `?pwd=` 或文案里的「提取码: xxxx」，提交时放在表单 `accessCode` 字段。
- 个人盘：登录后可浏览目录并通过 `getFileInfo.action` 的顶层 `downloadUrl` 取直链（兼容 `fileDownloadUrl`，`//` 开头自动补 `https:`）；分享解析与目录请求在账号已登录且账号确属天翼云盘时会携带 Cookie，支持需要登录的风控分享（跨网盘账号会被服务端拒绝，适配器也不会外发其它网盘 Cookie）。
- 下载链接：分享下载（`getShareDownloadLinks`）只有在目标 URL 的主机属于 `189.cn` / `*.189.cn` 时才附加登录 Cookie，第三方 CDN 主机不会收到 Cookie，且复用 `accountCookie()` 的 provider 校验；个人盘下载沿用 `getFileInfo.action` 返回的地址并附登录 Cookie（如真机确认 CDN 无需 Cookie，可再收紧）。
- 登录校验：先检查 HTTP 状态；有 `res_code` 时必须为 0；同时兼容真实成功响应不带 `res_code` 但带 `loginName` 等登录标识且无错误字段的情况（待真机确认）；HTTP 400 等错误响应里的业务错误（提取码错误/分享不存在）优先按业务错误码返回。
- 已知限制：
  - 天翼云盘分享文件直接下载需要网页端会话/风控参数，当前**不支持分享直接下载**（`directLocalDownload: false`）：会给出「请先转存到自己网盘」的明确提示，不会错误调用个人盘接口；
  - 个人盘取直链需要登录账号，未登录会提示先登录；
  - 一键转存需要额外的风控参数，暂未实现（`saveShare` 能力为 `false`，调用时会给出明确提示而不是静默失败）。

### 通用直链 `direct`

- 解析任意 http(s) 链接：先 HEAD，被拒则用 `Range: bytes=0-2047` 探测，拿到真实文件名、总大小、是否支持 Range；探测响应体采用流式读取，最多读取 2KB 后立即取消，不会把整个文件读进内存。
- 安全边界：只接受 http/https；拒绝链接里携带 `user:pass@`；HEAD/GET 返回 `text/html`（或响应体实际是 HTML）都判定为网页而不是文件并给出提示；**默认拒绝本机 / 内网 / 链路本地 / 云元数据地址与 IPv4-mapped IPv6 形式**，并逐跳校验重定向；解析接口、`/api/download/url`、直链分享下载与下载器都执行同一套限制。如确实需要下载 NAS 内网直链，可在「扩展与设置」开启「允许直链访问内网地址」（`AppSettings.allowPrivateDirect`）。
- 已知残余风险：主机名只做**字面量**校验，不做 DNS 解析后校验，因此通过 DNS 名称解析到 `127.0.0.1` / 内网（如 `127.0.0.1.sslip.io`、`localtest.me`、DNS rebinding）仍可能绕过；本地 API 仍应只监听回环地址并校验 Host，不要直接暴露到公网。
- 协议保留：`http://` 直链不会被强制升级为 `https://`；URL 路径/查询串内部的中文与中文标点（如 `文件（终版）.zip`、`报告，2026.pdf`、`下载?a=你好，世界`）都会保留，只清理 URL 外侧的说明性文字和标点（如 `a.zip，请下载`、`a.zip。谢谢`）。
- 兜底规则：`/api/share/parse` 遇到「识别不出是哪家网盘、但确实是 http(s) 地址」的情况会自动走它，
  因此以前识别为 `direct`/`video`/`unknown` 的链接现在能真正解析出真实文件名与大小。
- 下载阶段由原有下载引擎负责，直链能力（断点续传、多线程 Range）与之前一致。

### Google Drive `gdrive`

- 协议来源（公开分享页面与公开下载端点，无需 API Key）：
  - 文件夹页面 `GET https://drive.google.com/drive/folders/<folderId>`，解析页面内嵌的 `window['_DRIVE_ivd']` 转义 JSON；
  - 单文件元数据：`HEAD https://drive.usercontent.google.com/download?id=<fileId>&export=download&confirm=t`，
    HEAD 不可用时回退到 `/file/d/<fileId>/view` 页面标题；
  - 文件下载：`GET https://drive.usercontent.google.com/download?id=<fileId>&export=download&confirm=t`；
  - Google 原生文档：`docs.google.com/<document|spreadsheets|presentation>/d/<id>` 自动导出为 docx / xlsx / pptx。
- 链接识别：`drive.google.com/file/d/...`、`drive.google.com/drive/folders/...`、`drive.google.com/open?id=...`、`docs.google.com/...`。
- 错误边界：文件夹页面缺少 `_DRIVE_ivd`、JSON 损坏或条目格式完全不符时抛 `GDRIVE_PARSE_FAILED` 并提示可能改版/被反爬，只有合法的空数组才会返回空列表；`open?id=` 会先探测文件夹页面，若为空数组：非 zip 的文件强证据（HEAD 的 Content-Disposition/Length）改判为单文件；若下载端点返回 zip（Google 打包文件夹也会返回 zip），会再看 `/file/d/<id>/view` 页面，明确是文件页才改判单文件，否则保留空文件夹并给出 `warnings` 提示（真机下载端点行为待确认）。HEAD 不可用但查看页有标题且无文件夹标记时按单文件处理。
- 能力：`parseShare` / `getDownloadLink` / `directLocalDownload` 为真，`saveShare` / `listOwnFiles` 为假。
- 已知限制：只支持「知道链接的任何人」可查看的公开分享；私有或仅限组织内的链接会提示需要登录；
  大文件可能触发 Google 病毒扫描确认页；文件夹列表依赖页面内嵌数据，Google 改版时可能失效（会给出明确错误而不是假列表）。

### OneDrive `onedrive`

- 协议来源（Microsoft Graph 公开分享接口，匿名调用，无需登录账号）：
  - 短链 `1drv.ms` / `1drv.live.com` 先 GET 跟随重定向还原成完整分享地址；
  - 分享 ID 为 `u!` + base64url(分享 URL)；
  - 分享根条目：`GET https://graph.microsoft.com/v1.0/shares/<shareId>/driveItem`；
  - 子目录列表：`GET https://graph.microsoft.com/v1.0/drives/<driveId>/items/<itemId>/children`（支持 `@odata.nextLink` 分页）；
  - 下载地址优先取条目上的 `@microsoft.graph.downloadUrl`（兼容旧字段 `@content.downloadUrl`），
    缺失时回退到 `/drives/<driveId>/items/<itemId>/content` 或 `/shares/<shareId>/driveItem/content`。
- 链接识别：`1drv.ms/...`、`1drv.live.com/...`、`onedrive.live.com/...`、`onedrive.com/...`。
- 能力：`parseShare` / `getDownloadLink` / `directLocalDownload` 为真，`saveShare` / `listOwnFiles` 为假。
- 已知限制：只支持「知道链接的任何人」可查看的公开分享；仅限组织或特定人员的链接会提示需要登录；
  Graph 匿名接口有调用频率限制，短时间大量解析可能触发限流。

## 三、MCP 工具与网盘能力的对应

MCP 工具面共 **12 个**，能力判断以 `ProviderMeta.capabilities` 为准（可用 `list_accounts({ includeProviders: true })` 查看所有平台的 `capabilities` 与已登录账号数）：

- **解析分享**：`parse_share`（`mode="detect"` 只识别文案里的网盘链接、磁铁与提取码，不解析）；子目录用 `list_share_folder`。支持 `parseShare` 的网盘见上表；`direct` 也可解析任意 http(s) 直链。
- **下载到本地电脑**：`download_share_to_local`（分享文件，需要 `capabilities.getDownloadLink` 与 `capabilities.directLocalDownload`；天翼云盘 `directLocalDownload: false` 会明确提示先转存）、`download_drive_files`（个人盘文件，需要 `listOwnFiles` / `getDownloadLink`）、`download_direct`（任意 http(s) 直链）。
- **转存到网盘（不下载到本地）**：`save_share_to_cloud`，仅当 `capabilities.saveShare` 为真时可用；天翼云盘、Google Drive、OneDrive、通用直链、OpenList、WebDAV 等 `saveShare: false` 的网盘会给出明确提示而不是静默失败。目标账号与目录通过 `list_accounts` 查询。
- **浏览/搜索个人盘**：`list_drive_files`、`search_drive_files` 依据 `capabilities.listOwnFiles` / `capabilities.search`；OpenList、WebDAV 等桥接存储按各自适配器能力提供。
- **任务与登录**：`get_download_tasks`、`control_download_task` 管理本地下载任务；`get_account_help` 返回各网盘的登录方式、登录地址、分步指引与风险提示。
- **旧工具名兼容**：`detect_links`、`list_providers`、`download_share`、`save_share` 作为隐藏兼容别名保留（不出现在 `tools/list`，分别路由到 `parse_share(mode="detect")`、`list_accounts(includeProviders=true)`、`download_share_to_local`、`save_share_to_cloud`），并保持旧返回形状：`detect_links` 仍返回含 `raw` 的 `ParsedUrl[]` 数组，`list_providers` 仍返回旧的 provider 数组。

## 四、测试方式

- 单元测试：`packages/core/tests/adapters.test.ts`、`packages/core/tests/intl-adapters.test.ts`、`packages/core/tests/mcp-tools.test.ts` 与 `packages/core/tests/i18n.test.ts` 等共 151 条（含上游限流退避/过期换链、更新下载进度上报与慢网总预算、侧边栏版本胶囊与版本一致性守卫、MCP 工具面收敛/兼容别名/instructions 守卫、十语言字典/README 守卫与离线语言同步、审查、复查与最终复核修复回归），
  用 mock `HttpClient` 覆盖请求路径、请求头、分页、提取码、错误码映射、链接识别与注册表。
- 下载套件：`scripts/test-downloads-suite.cjs` 共 33 个隔离下载用例（含阿里云盘 / 天翼云盘 / Google Drive / OneDrive / 通用直链新增网盘用例与默认拒绝内网/跨账号/不存在账号保护用例），通过 `setHttpContext` 把阿里云盘 / 天翼云盘 /
  Google Drive / OneDrive 的公网 API 映射到本机 mock；其中 OneDrive 用例完整走通「短链解析 → 子目录 → 下载到本地 → SHA-256 校验」。
- 全部测试用例使用合成数据（假 share_id、假 token、随机生成的二进制文件），**不需要也不允许使用真实账号**。
- 依赖安装：`pnpm-workspace.yaml` 使用 pnpm 12 的 `allowBuilds` 映射显式放行 `electron` / `esbuild` / `electron-winstaller`
  的安装脚本，直接运行 `pnpm install`、`pnpm check`、`pnpm test:downloads` 即可，不需要额外 `--config.verify-deps-before-run=false`。
