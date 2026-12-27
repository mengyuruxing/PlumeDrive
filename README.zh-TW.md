[简体中文](./README.md) · [繁體中文](./README.zh-TW.md) · [English](./README.en.md) · [日本語](./README.ja.md) · [한국어](./README.ko.md) · [Español](./README.es.md) · [Français](./README.fr.md) · [Deutsch](./README.de.md) · [Русский](./README.ru.md) · [Português (Brasil)](./README.pt-BR.md)

# PlumeDrive 雲羽網盤 🪶

> **把網盤，交給一句話。** 開源的多網盤聚合登入、分享連結解析高速下載與原生 AI MCP 工作台。

PlumeDrive 是一款完全開源（**AGPL-3.0-or-later**）的本機優先桌面/服務應用：
- **復刻並升級 PanTools 的多網盤工作台流程**：一個介面統一管理多個網盤、多帳號，批次轉存、跨帳號搜尋、連結監控自動轉存，內建標準 MCP 服務供 AI 一鍵呼叫。
- **移植復刻開源專案「雲析 YunX」的解析與下載核心**：支援夸克、UC、迅雷、百度、阿里雲盤、123、115、天翼雲盤、139 和彩雲、藍奏雲、藍奏優享版、光鴨、Google Drive、OneDrive 等網盤的分享連結解析（演算法移植自 [CYQawa/YunX](https://github.com/CYQawa/YunX) 與 [tidain/YunX-Desktop](https://github.com/tidain/YunX-Desktop)），配合自研多執行緒 Range 分片斷點續傳下載引擎，直接把檔案下載到本機硬碟；任意 HTTP/HTTPS 檔案直鏈也能自動識別檔名、大小與續傳能力後直接下載。
- **「不用手動 F12」的登入體驗**（Electron 桌面版）：點擊「網頁登入」彈出網盤**官方登入頁**，你在裡面掃碼或帳號登入後，程式自動擷取 Cookie 並透過後端驗證加密儲存；同時支援**介面內二維碼掃碼登入**、OAuth 跳轉登入與手動 Cookie/Token 貼上，以及橋接本機 [OpenList](https://github.com/OpenListTeam/OpenList)（把 OpenList 已掛載的 40+ 儲存直接接入進來）。
- **蘋果式毛玻璃動態設計**：多層半透明磨砂材質、環境流光、內高光折射邊框、細膩顆粒噪點、Apple 風格 Spring 彈簧物理動效與 GSAP 波浪入場，支援深淺雙主題與多組極光配色。
- **十語言介面與文件**：介面內建簡體中文、繁體中文、English、日本語、한국어、Español、Français、Deutsch、Русский、Português (Brasil)，可在「擴充與設定」→「介面語言」一鍵切換並自動持久化（同步桌面系統匣選單、系統對話框與內嵌登入視窗）。
- **線上檢查更新與一鍵更新**：「擴充與設定」頁內建版本與線上更新卡片，從 GitHub 官方 Release 檢查新版本；Windows 可攜版驗證 SHA-256 後自動備份並一鍵替換程式檔案、重啟完成更新（帳號、設定與下載檔案保持不變），原始碼 / Web 模式只給出 `git pull` 指引，絕不覆蓋原始碼目錄。

## 宣傳片

[![PlumeDrive 雲羽宣傳片封面](docs/assets/promo-cover.jpg)](https://www.bilibili.com/video/BV1xjSYz5EMm)

> 📺 B站豎屏宣傳片（35s）：[我做了個開源小工具，讓 AI 自己下載網盤檔案，不用再手動搬運了](https://www.bilibili.com/video/BV1xjSYz5EMm)
> 畫面中解析清單為示例資料、下載任務為本機實測、AI 對話為示意；音色基於開源「大肥魚 MeloTTS」聲線經 IndexTTS2 零樣本克隆合成（尹紫鷺幻想社 / CC BY-NC 4.0，僅非商業用途）。

## 參與共創

歡迎一起來共創！這是一個**社群驅動**的開源專案，Issue / PR / 文件 / 測試 / 平台回歸樣例都同樣重要：

- 🐞 **回報 Bug / 回饋解析失效 / 提功能建議**：用 [Issues](https://github.com/mengyuruxing/PlumeDrive/issues/new/choose) 裡的範本（⚠️ 請脫敏，不要貼真實 Cookie / Token / 密碼）；
- 💬 **問答、設定分享、投票與想法**：來 [Discussions](https://github.com/mengyuruxing/PlumeDrive/discussions)；
- 🗺️ **接下來做什麼**：見 [ROADMAP.md](./ROADMAP.md)（標註 `good first issue` / `help wanted` 的任務最適合第一次貢獻）；
- 🤝 **提交 PR 前**：請讀 [CONTRIBUTING.md](./CONTRIBUTING.md)（開發環境、適配新網盤步驟、程式結構、許可說明）；
- 🔒 **協作模式與權限邊界**：本專案為**主管者負責制**——外部貢獻以 Issue / Discussions / Fork + PR 參與；只有維護者擁有倉庫寫入權限與合併決定權，`main` 已開啟分支保護（必須 PR、需維護者批准、禁止強推/刪除），詳見 [GOVERNANCE.md](./GOVERNANCE.md)；
- 🛡️ **安全漏洞**：請按 [SECURITY.md](./SECURITY.md) 私下回報，不要公開提交 Issue；
- 📜 **社群行為準則**：[CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)。

## 給 AI 用（MCP 接入）

打開「AI · MCP 接入」頁，開啟 MCP 服務（預設 `http://127.0.0.1:18923/mcp`）後：
1. 點擊 **「一鍵寫入 OpenCode 全域設定」**（按 OpenCode V2 官方 `mcp.servers` 格式合併寫入 `~/.config/opencode/opencode.json`、關閉 OAuth、直接暴露工具，並自動備份原檔案）。**OpenCode 會自動熱載入設定，無需重啟**，在工作階段中輸入 `/mcps` 或 `/reload` 即可查看連線狀態；
2. 或者切換到 OpenCode（stdio）、Claude（`type: "http"`）或 Cursor 標籤，手動複製對應格式的設定 JSON 寫入各用戶端設定檔。
3. **無需手寫提示詞**：MCP 服務在握手時透過標準 `instructions` 欄位自動向 AI 下發精簡後的路由與邊界規則（區分「下載到本機電腦」與「轉存到網盤」、先 `parse_share` 拿 `parseId`、`targetDir` 不傳預設走軟體預設下載目錄、無需向使用者索要 Cookie 等）；參數細節由各工具的 `description` 提供。

AI 可呼叫工具（**12 個**，自動帶 `plumedrive_` 前綴，按使用場景分組）：
- **帳號與解析**：`list_accounts`（`includeProviders=true` 時同時回傳支援的網盤平台、能力與帳號數）· `parse_share`（解析分享連結/整段文案，回傳檔案列表與 `parseId`；`mode="detect"` 時只識別文案裡的網盤連結、磁鐵與提取碼，不解析）· `list_share_folder`；
- **下載到本機電腦**：`download_share_to_local`（把分享檔案直接下載到本機硬碟，資料夾自動遞迴展開，回傳本機完整路徑）· `download_direct`（HTTP/HTTPS 直鏈下載到本機）· `download_drive_files`（把已登入網盤裡的檔案下載到本機）；
- **轉存到網盤（不下載到本機）**：`save_share_to_cloud`（把分享檔案儲存到自己已登入的網盤帳號目錄）；
- **瀏覽與搜尋自己的網盤**：`list_drive_files` · `search_drive_files`；
- **任務與登入**：`get_download_tasks` · `control_download_task` · `get_account_help`。

> 工具面已從 14 個收斂為 12 個：`detect_links` 併入 `parse_share(mode="detect")`，`list_providers` 併入 `list_accounts(includeProviders=true)`；`download_share` / `save_share` 更名為 `download_share_to_local` / `save_share_to_cloud` 以強化「下載到本機」與「轉存網盤」的區分。舊工具名仍作為隱藏相容別名可直接呼叫並保持舊回傳形狀（`detect_links` 仍回傳含 `raw` 的陣列、`list_providers` 仍回傳 provider 陣列），但不再出現在 `tools/list` 中。

## 下載與安裝（Windows 免安裝可攜版）

不想配置開發環境？直接在 **[Releases 頁面](https://github.com/mengyuruxing/PlumeDrive/releases/latest)** 下載最新版 `PlumeDrive-x.x.x-Windows-x64-Portable.zip`：

1. 完整解壓到任意目錄，雙擊 **`PlumeDrive\PlumeDrive.exe`** 即可執行（無需安裝 Node.js 或任何執行環境）；
2. 首次開啟如提示 Windows SmartScreen「Windows 已保護你的電腦」，點擊「更多資訊」→「仍要執行」（純本機離線打包、未購買商業程式碼簽署憑證的正常提示）；
3. 登入過的網盤帳號預設加密儲存在系統 `%APPDATA%\PlumeDrive 云羽` 目錄中，左下角「預設下載位置 → 修改」可指定儲存檔案的目錄；
4. **線上更新**：在「擴充與設定」→「版本與線上更新」點擊「檢查更新」，發現新版本後點擊「一鍵更新到 vX.Y.Z」並確認即可。程式會自動下載官方可攜包、強制驗證 GitHub Release 提供的 SHA-256 摘要、備份舊版本到資料目錄的 `update-backup-*` 子資料夾，然後結束、替換 `PlumeDrive.exe` 與 `resources` 並自動重啟。帳號庫（`vault.json` / `.vault-key`）、設定與下載目錄全程不會被改動；
5. 若使用原始碼 / `pnpm start` 執行，檢查更新只會提示最新版本並引導 `git pull` 或前往 Releases 下載，不會用可攜包覆蓋原始碼；
6. 可攜版支援可選啟動參數 `--plume-user-data-dir=<目錄>` 指定獨立資料目錄（便於多開隔離或測試）。

## 快速開始（原始碼開發）

環境要求：Node.js ≥ 22.19（推薦 24），pnpm ≥ 10.26（推薦 12，倉庫已在 `engines.pnpm` 宣告 `>=10.26.0` 並配置 `allowBuilds`）。

```bash
pnpm install
# 同時啟動後端核心（127.0.0.1:8787）與 Vite 前端開發伺服器（127.0.0.1:5173）
pnpm dev
# 瀏覽器打開 http://127.0.0.1:5173
```

### 桌面版（Electron）

最簡單的方式——在倉庫根目錄**雙擊 `启动云羽桌面版.cmd`**，或者執行：

```bash
pnpm desktop
```

它會自動檢測是否缺少建置產物（缺了會先執行 `pnpm build`），隨後啟動桌面視窗（關閉視窗會最小化到系統匣，右鍵系統匣圖示可結束）。

**打包免安裝可攜版（純本機離線建置，無需連網下載簽署工具）**：

```bash
pnpm dist
# 產物：
#   release/PlumeDrive/PlumeDrive.exe                        — 解壓即執行的可攜目錄
#   release/PlumeDrive-0.4.0-Windows-x64-Portable.zip        — 可直接分發給他人的壓縮包

# 隔離輸出目錄建置（不會關閉或覆蓋 release\ 下正在執行的 PlumeDrive）：
node scripts/build-portable.mjs --out D:\Temp\plume-portable-test
```

> 若所在網路存取 GitHub 下載 Electron 二進位檔或存取網盤介面遇到憑證驗證問題（企業代理/防毒軟體根憑證），請設定系統環境變數 `NODE_USE_SYSTEM_CA=1` 後重試。

## 測試與下載引擎回歸

```bash
pnpm check              # 一鍵檢查：全倉型別檢查 + 單元測試（提交 PR 前推薦）
pnpm typecheck          # 全倉 TypeScript 型別檢查
pnpm test               # Vitest 單元測試：多執行緒 Range 下載雜湊校驗、提取碼識別、Vault 加密、123 官方簽章向量、版本膠囊守衛、介面多語言字典與 README 一致性守衛等
pnpm build              # 建置前端、後端單檔核心與桌面殼
pnpm test:downloads     # 自動先打包核心，再跑隔離下載全場景測試（不觸碰你的真實帳號庫與預設目錄）
```

`pnpm test:downloads` 覆蓋：多執行緒 Range 分片位元組級 SHA-256 校驗、重名自動改名 `(1)`、不傳 `targetDir` 走預設下載目錄（中文路徑）、伺服器不支援 Range 時的單流回退、中文/特殊字元檔名、暫停產生 `.plume.json` 斷點後續傳至雜湊一致、取消與失敗後重試、並發任務數上限，本機 WebDAV / OpenList 服務的建號驗證、目錄瀏覽、資料夾遞迴下載保留層級，阿里雲盤（分享解析 + 提取碼 + 子目錄 + 下載 + 轉存 + 帳號校驗 + Cookie 貼上登入 + 預設 targetDir=0 正規化）、天翼雲盤（分享碼/提取碼 + 登入風控 + 分享下載明確提示）、Google Drive（資料夾解析 + 子目錄 + 單檔案 HEAD 中繼資料）、OneDrive（1drv.ms 短鏈 + 子目錄 + 下載校驗）與通用直鏈的離線合成 mock，並透過真實 MCP Streamable HTTP 呼叫 `download_direct` / `download_drive_files` / `get_download_tasks` / `control_download_task` 驗證回傳 `localPath`。

> `pnpm test:downloads` 會自動先執行 `node scripts/bundle-core.mjs`（也可單獨執行 `pnpm build:bundle`）；設定環境變數 `PLUME_SUITE_USE_PORTABLE=1` 才會改用 `release/` 裡可攜包的舊副本。
> 新增網盤的介面在測試中透過 `setHttpContext` 注入 fetch 映射到本機 mock，不會真正存取阿里雲盤 / 天翼雲盤 / Google Drive / OneDrive 的伺服器，也不需要任何真實帳號、Cookie 或 Token。
> 相依安裝使用 pnpm 12 的 `allowBuilds` 配置（見 `pnpm-workspace.yaml`），直接執行 `pnpm install` / `pnpm check` / `pnpm test:downloads` 即可，無需 `--config.verify-deps-before-run=false`。

## 安全與合規說明

- **憑證本機加密**：帳號 Cookie / Token 使用 AES-256-GCM 加密儲存在本機資料目錄（桌面版優先使用系統 `safeStorage`），絕不上傳第三方伺服器；介面與日誌只展示脫敏遮罩。
- **僅監聽本機迴環位址**：預設服務綁定 `127.0.0.1` 並驗證 Host 標頭防 DNS Rebinding；MCP 連接埠可選 Bearer Token 保護。
- **通用直鏈預設拒絕內網位址**：直鏈解析與下載（含 `/api/download/url`、MCP `download_direct`、直鏈分享下載與下載器逐跳重定向）預設拒絕 `127.0.0.1`、區域網路、鏈路本地、雲端中繼資料位址以及 `[::ffff:7f00:1]` 這類 IPv4-mapped IPv6 形式；只有手動在「擴充與設定」開啟「允許直鏈存取內網位址」後才放行 NAS / 本機位址。探測回應主體最多讀取 2KB 即取消，網頁（HTML）一律不會被當作檔案。主機名稱只做字面量驗證、不做 DNS 解析，DNS 指向內網（如 `127.0.0.1.sslip.io` / rebinding）仍是已知殘餘風險，請保持本機服務只監聽迴環位址。
- **不破解限速與會員權益**：本專案不提供加速下載或突破轉存/空間限制的能力。非會員網盤限速、分享下載配額等規則由網盤官方決定，工具僅在你自己帳號的合法權限內代替手工操作。
- **帳號風控風險**：非官方 Cookie/API 呼叫存在觸發網盤風控的可能（尤其百度網盤，雲析官方也明確提示不建議用於百度）。請優先使用官方 OAuth/Open API 驅動（如 115 Open、123 Open、OpenList 官方驅動），並僅下載你有權下載的內容。

## 授權條款

本專案整體採用 **GNU AGPL-3.0-or-later** 開源（見 `LICENSE` 與 `NOTICE`）。
由於解析與下載策略部分移植自 AGPL-3.0 的 YunX-Desktop 專案，任何分發或透過網路提供服務的衍生修改版本同樣須按 AGPL-3.0 開放完整原始碼。
