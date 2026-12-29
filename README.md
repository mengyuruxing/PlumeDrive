[简体中文](./README.md) · [繁體中文](./README.zh-TW.md) · [English](./README.en.md) · [日本語](./README.ja.md) · [한국어](./README.ko.md) · [Español](./README.es.md) · [Français](./README.fr.md) · [Deutsch](./README.de.md) · [Русский](./README.ru.md) · [Português (Brasil)](./README.pt-BR.md)

# PlumeDrive 云羽网盘 🪶

> **把网盘，交给一句话。** 开源的多网盘聚合登录、分享链接解析高速下载与原生 AI MCP 工作台。

PlumeDrive 是一款完全开源（**AGPL-3.0-or-later**）的本地优先桌面/服务应用：
- **复刻并升级 PanTools 的多网盘工作台流程**：一个界面统一管理多个网盘、多账号，批量转存、跨账号搜索、链接监控自动转存，内置标准 MCP 服务供 AI 一键调用。
- **移植复刻开源项目「云析 YunX」的解析与下载内核**：支持夸克、UC、迅雷、百度、阿里云盘、123、115、天翼云盘、139 和彩云、蓝奏云、蓝奏优享版、光鸭、Google Drive、OneDrive 等网盘的分享链接解析（算法移植自 [CYQawa/YunX](https://github.com/CYQawa/YunX) 与 [tidain/YunX-Desktop](https://github.com/tidain/YunX-Desktop)），配合自研多线程 Range 分片断点续传下载引擎，直接把文件下载到本机硬盘；任意 HTTP/HTTPS 文件直链也能自动识别文件名、大小与续传能力后直接下载。
- **「不用手动 F12」的登录体验**（Electron 桌面版）：点击「网页登录」弹出网盘**官方登录页**，你在里面扫码或账号登录后，程序自动捕获 Cookie 并通过后端校验加密保存；同时支持**界面内二维码扫码登录**、OAuth 跳转登录与手动 Cookie/Token 粘贴，以及桥接本地 [OpenList](https://github.com/OpenListTeam/OpenList)（把 OpenList 已挂载的 40+ 存储直接接入进来）。
- **苹果式毛玻璃动态设计**：多层半透明磨砂材质、环境流光、内高光折射边框、细腻颗粒噪点、Apple 风格 Spring 弹簧物理动效与 GSAP 波浪入场，支持深浅双主题与多组极光配色。
- **十语言界面与文档**：应用界面支持简体中文、繁體中文、English、日本語、한국어、Español、Français、Deutsch、Русский、Português (Brasil)，可在「扩展与设置」→「界面语言」一键切换并自动持久化（同时同步桌面托盘菜单、系统对话框与内嵌登录窗口）；GitHub README 提供上述 10 种语言版本。
- **在线检查更新与一键更新**：「扩展与设置」页内置版本与在线更新卡片，从 GitHub 官方 Release 检查新版本；Windows 便携版校验 SHA-256 后自动备份并一键替换程序文件、重启完成更新（账号、设置与下载文件保持不变），源码 / Web 模式只给出 `git pull` 指引，绝不覆盖源码目录。

## 宣传片

[![PlumeDrive 云羽宣传片封面](docs/assets/promo-cover.jpg)](https://www.bilibili.com/video/BV1xjSYz5EMm)

> 📺 B站竖屏宣传片（35s）：[我做了个开源小工具，让 AI 自己下载网盘文件，不用再手动搬运了](https://www.bilibili.com/video/BV1xjSYz5EMm)
> 画面中解析列表为示例数据、下载任务为本地实测、AI 对话为示意；音色基于开源「大肥鱼 MeloTTS」声线经 IndexTTS2 零样本克隆合成（尹紫鹭幻想社 / CC BY-NC 4.0，仅非商业用途）。

## 参与共创

欢迎一起来共创！这是一个**社区驱动**的开源项目，Issue / PR / 文档 / 测试 / 平台回归样例都同样重要：

- 🐞 **报告 Bug / 反馈解析失效 / 提功能建议**：用 [Issues](https://github.com/mengyuruxing/PlumeDrive/issues/new/choose) 里的模板（⚠️ 请脱敏，不要贴真实 Cookie / Token / 密码）；
- 💬 **问答、配置分享、投票与想法**：来 [Discussions](https://github.com/mengyuruxing/PlumeDrive/discussions)；
- 🗺️ **接下来做什么**：见 [ROADMAP.md](./ROADMAP.md)（标注 `good first issue` / `help wanted` 的任务最适合第一次贡献）；
- 🤝 **提交 PR 前**：请读 [CONTRIBUTING.md](./CONTRIBUTING.md)（开发环境、适配新网盘步骤、代码结构、许可说明）；
- 🔒 **协作模式与权限边界**：本项目为 **主管者负责制**——外部贡献以 Issue / Discussions / Fork + PR 参与；只有维护者拥有仓库写权限与合并决定权，`main` 已开启分支保护（必须 PR、需维护者批准、禁止强推/删除），详见 [GOVERNANCE.md](./GOVERNANCE.md)；
- 🛡️ **安全漏洞**：请按 [SECURITY.md](./SECURITY.md) 私下报告，不要公开提交 Issue；
- 📜 **社区行为准则**：[CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)。

## 给 AI 用（MCP 接入）

打开「AI · MCP 接入」页，开启 MCP 服务（默认 `http://127.0.0.1:18923/mcp`）后：
1. 点击 **「一键写入 OpenCode 全局配置」**（按 OpenCode V2 官方 `mcp.servers` 格式合并写入 `~/.config/opencode/opencode.json`、关闭 OAuth、直接暴露工具，并自动备份原文件）。**OpenCode 会自动热加载配置，无需重启**，在会话中输入 `/mcps` 或 `/reload` 即可查看连接状态；
2. 或者切换到 OpenCode（stdio）、Claude（`type: "http"`）或 Cursor 标签，手动复制对应格式的配置 JSON 写入各客户端配置文件。
3. **无需手写提示词**：MCP 服务在握手时通过标准 `instructions` 字段自动向 AI 下发精简后的路由与边界规则（区分“下载到本地电脑”与“转存到网盘”、先 `parse_share` 拿 `parseId`、`targetDir` 不传默认走软件默认下载目录、无需向用户索要 Cookie 等）；参数细节由各工具的 `description` 提供。

AI 可调用工具（**12 个**，自动带 `plumedrive_` 前缀，按使用场景分组）：
- **账号与解析**：`list_accounts`（`includeProviders=true` 时同时返回支持的网盘平台、能力与账号数）· `parse_share`（解析分享链接/整段文案，返回文件列表与 `parseId`；`mode="detect"` 时只识别文案里的网盘链接、磁铁与提取码，不解析）· `list_share_folder`；
- **下载到本地电脑**：`download_share_to_local`（把分享文件直接下载到本机硬盘，文件夹自动递归展开，返回本地完整路径）· `download_direct`（HTTP/HTTPS 直链下载到本机）· `download_drive_files`（把已登录网盘里的文件下载到本机）；
- **转存到网盘（不下载到本地）**：`save_share_to_cloud`（把分享文件保存到自己已登录的网盘账号目录）；
- **浏览与搜索自己的网盘**：`list_drive_files` · `search_drive_files`；
- **任务与登录**：`get_download_tasks` · `control_download_task` · `get_account_help`。

> 工具面已从 14 个收敛为 12 个：`detect_links` 并入 `parse_share(mode="detect")`，`list_providers` 并入 `list_accounts(includeProviders=true)`；`download_share` / `save_share` 更名为 `download_share_to_local` / `save_share_to_cloud` 以强化“下载到本地”与“转存网盘”的区分。旧工具名仍作为隐藏兼容别名可直接调用且保持旧返回形状（`detect_links` 仍返回含 `raw` 的数组、`list_providers` 仍返回 provider 数组），但不再出现在 `tools/list` 中。

## 下载与安装（Windows 免安装便携版）

不想配置开发环境？直接在 **[Releases 页面](https://github.com/mengyuruxing/PlumeDrive/releases/latest)** 下载最新版 `PlumeDrive-x.x.x-Windows-x64-Portable.zip`：

1. 完整解压到任意目录，双击 **`PlumeDrive\PlumeDrive.exe`** 即可运行（无需安装 Node.js 或任何运行时）；
2. 首次打开如提示 Windows SmartScreen「Windows 已保护你的电脑」，点击「更多信息」→「仍要运行」（纯本地离线打包、未购买商业代码签名证书的正常提示）；
3. 登录过的网盘账号默认加密保存在系统 `%APPDATA%\PlumeDrive 云羽` 目录中，左下角「默认下载位置 → 修改」可指定保存文件的目录；
4. **在线更新**：在「扩展与设置」→「版本与在线更新」点击「检查更新」，发现新版本后点击「一键更新到 vX.Y.Z」并确认即可。程序会自动下载官方便携包、强制校验 GitHub Release 提供的 SHA-256 摘要、备份旧版本到数据目录的 `update-backup-*` 子文件夹，然后退出、替换 `PlumeDrive.exe` 与 `resources` 并自动重启。账号库（`vault.json` / `.vault-key`）、设置与下载目录全程不会被改动；
5. 若使用源码 / `pnpm start` 运行，检查更新只会提示最新版本并引导 `git pull` 或前往 Releases 下载，不会用便携包覆盖源码；
6. 便携版支持可选启动参数 `--plume-user-data-dir=<目录>` 指定独立数据目录（便于多开隔离或测试）。

## 快速开始（源码开发）

环境要求：Node.js ≥ 22.19（推荐 24），pnpm ≥ 10.26（推荐 12，仓库已在 `engines.pnpm` 声明 `>=10.26.0` 并配置 `allowBuilds`）。

```bash
pnpm install
# 同时启动后端核心（127.0.0.1:8787）与 Vite 前端开发服务器（127.0.0.1:5173）
pnpm dev
# 浏览器打开 http://127.0.0.1:5173
```

### 桌面版（Electron）

最简单的方式——在仓库根目录**双击 `启动云羽桌面版.cmd`**，或者执行：

```bash
pnpm desktop
```

它会自动检测是否缺少构建产物（缺了会先执行 `pnpm build`），随后启动桌面窗口（关闭窗口会最小化到系统托盘，右键托盘图标可退出）。

**打包免安装便携版（纯本地离线构建，无需联网下载签名工具）**：

```bash
pnpm dist
# 产物：
#   release/PlumeDrive/PlumeDrive.exe                        — 解压即运行的便携目录
#   release/PlumeDrive-0.4.0-Windows-x64-Portable.zip        — 可直接分发给他人的压缩包

# 隔离输出目录构建（不会关闭或覆盖 release\ 下正在运行的 PlumeDrive）：
node scripts/build-portable.mjs --out D:\Temp\plume-portable-test
```

> 若所在网络访问 GitHub 下载 Electron 二进制或访问网盘接口遇到证书校验问题（企业代理/杀毒软件根证书），请设置系统环境变量 `NODE_USE_SYSTEM_CA=1` 后重试。

## 测试与下载引擎回归

```bash
pnpm check              # 一键检查：全仓类型检查 + 单元测试（提交 PR 前推荐）
pnpm typecheck          # 全仓 TypeScript 类型检查
pnpm test               # Vitest 单元测试：多线程 Range 下载哈希校验、提取码识别、Vault 加密、123 官方签名向量、游客拒绝、在线更新器与 API 边界、本机 API 的 Origin / Host / 静态路径校验、下载进度上报与总预算、版本胶囊与版本一致性守卫、MCP 工具面收敛与兼容别名、多语言字典/README 守卫与离线语言同步、更新卡片本地化与数量词、限流退避与过期换链、新增网盘适配器契约与安全回归等（155 项）
pnpm build              # 构建前端、后端单文件内核与桌面壳
pnpm test:downloads     # 自动先打包内核，再跑 33 项隔离下载全场景测试（不触碰你的真实账号库与默认目录）
```

`pnpm test:downloads` 覆盖：多线程 Range 分片字节级 SHA-256 校验、重名自动改名 `(1)`、不传 `targetDir` 走默认下载目录（中文路径）、服务端不支持 Range 时的单流回退、中文/特殊字符文件名、暂停生成 `.plume.json` 断点后续传至哈希一致、取消与失败后重试、并发任务数上限，本地 WebDAV / OpenList 服务的建号鉴权、目录浏览、文件夹递归下载保留层级，阿里云盘（分享解析 + 提取码 + 子目录 + 下载 + 转存 + 账号校验 + Cookie 粘贴登录 + 默认 targetDir=0 归一化）、天翼云盘（分享码/提取码 + 登录风控 + 分享下载明确提示）、Google Drive（文件夹解析 + 子目录 + 单文件 HEAD 元数据）、OneDrive（1drv.ms 短链 + 子目录 + 下载校验）与通用直链的离线合成 mock，并通过真实 MCP Streamable HTTP 调用 `parse_share(mode="detect")` / `list_accounts(includeProviders=true)` / `download_direct` / `download_drive_files` / `get_download_tasks` / `control_download_task` 验证返回 `localPath`。

> `pnpm test:downloads` 会自动先执行 `node scripts/bundle-core.mjs`（也可单独运行 `pnpm build:bundle`）；设置环境变量 `PLUME_SUITE_USE_PORTABLE=1` 才会改用 `release/` 里便携包的旧副本。
> 新增网盘的接口在测试中通过 `setHttpContext` 注入 fetch 映射到本机 mock，不会真正访问阿里云盘 / 天翼云盘 / Google Drive / OneDrive 的服务器，也不需要任何真实账号、Cookie 或 Token。
> 依赖安装使用 pnpm 12 的 `allowBuilds` 配置（见 `pnpm-workspace.yaml`），直接运行 `pnpm install` / `pnpm check` / `pnpm test:downloads` 即可，无需 `--config.verify-deps-before-run=false`。

## 安全与合规说明

- **凭证本地加密**：账号 Cookie / Token 使用 AES-256-GCM 加密存储在本地数据目录（桌面版优先使用系统 `safeStorage`），绝不上传第三方服务器；界面与日志只展示脱敏掩码。
- **仅监听本机回环地址**：默认服务绑定 `127.0.0.1`，REST API 与 MCP 端口都校验 Host 头防 DNS Rebinding；REST 只对本机回环页面的跨源请求回显 CORS（不透明源 `Origin: null` 一律拒绝），MCP 端口可选 Bearer Token 保护。
- **通用直链默认拒绝内网地址**：直链解析与下载（含 `/api/download/url`、MCP `download_direct`、直链分享下载与下载器逐跳重定向）默认拒绝 `127.0.0.1`、局域网、链路本地、云元数据地址以及 `[::ffff:7f00:1]` 这类 IPv4-mapped IPv6 形式；只有手动在「扩展与设置」开启「允许直链访问内网地址」后才放行 NAS / 本机地址。探测响应体最多读取 2KB 即取消，网页（HTML）一律不会被当作文件。主机名只做字面量校验、不做 DNS 解析，DNS 指向内网（如 `127.0.0.1.sslip.io` / rebinding）仍是已知残余风险，请保持本地服务只监听回环地址。
- **不破解限速与会员权益**：本项目不提供加速下载或突破转存/空间限制的能力。非会员网盘限速、分享下载配额等规则由网盘官方决定，工具仅在你自己账号的合法权限内代替手工操作。
- **账号风控风险**：非官方 Cookie/API 调用存在触发网盘风控的可能（尤其百度网盘，云析官方也明确提示不建议用于百度）。请优先使用官方 OAuth/Open API 驱动（如 115 Open、123 Open、OpenList 官方驱动），并仅下载你有权下载的内容。

## 许可证

本项目整体采用 **GNU AGPL-3.0-or-later** 开源（见 `LICENSE` 与 `NOTICE`）。
由于解析与下载策略部分移植自 AGPL-3.0 的 YunX-Desktop 项目，任何分发或通过网络提供服务的衍生修改版本同样须按 AGPL-3.0 开放完整源代码。
