[简体中文](./README.md) · [繁體中文](./README.zh-TW.md) · [English](./README.en.md) · [日本語](./README.ja.md) · [한국어](./README.ko.md) · [Español](./README.es.md) · [Français](./README.fr.md) · [Deutsch](./README.de.md) · [Русский](./README.ru.md) · [Português (Brasil)](./README.pt-BR.md)

# PlumeDrive 🪶

> **Your cloud drives, handled in one sentence.** Open-source multi-drive aggregated sign-in, share-link high-speed downloads, and a native AI MCP workspace.

PlumeDrive is a fully open-source (**AGPL-3.0-or-later**), local-first desktop and service application:
- **Recreates and upgrades the PanTools multi-drive workflow**: manage multiple drives and multiple accounts in one interface, batch save shares, cross-account search, and link monitoring with auto-save, plus a built-in standard MCP server for one-click AI integration.
- **Ports the open-source YunX parsing and download core**: parses share links from Quark, UC, Xunlei, Baidu, Alipan, 123Pan, 115, Tianyi Cloud (189), 139 Cloud, Lanzou, iLanzou, Guangya, Google Drive, OneDrive, and more (algorithms ported from [CYQawa/YunX](https://github.com/CYQawa/YunX) and [tidain/YunX-Desktop](https://github.com/tidain/YunX-Desktop)), paired with a custom multi-threaded Range chunked resume download engine that saves straight to your local disk. Arbitrary HTTP/HTTPS direct links are also detected automatically for filename, size, and resume support, then downloaded directly.
- **"No manual F12 needed" sign-in experience** (Electron desktop app): click **Web login** to pop up the drive's **official login page**. After you scan a QR code or sign in with your account, the app captures cookies automatically, verifies them with the backend, and stores them encrypted. Also supports **in-app QR code login**, OAuth redirect login, manual Cookie/Token paste, and bridging a local [OpenList](https://github.com/OpenListTeam/OpenList) instance (bringing in 40+ storage backends already mounted in OpenList).
- **Apple-inspired glassmorphism dynamic design**: multi-layer frosted translucency, ambient flowing light, inner highlight refraction borders, fine grain noise, Apple-style spring physics motion, and GSAP wave entrances, with dark/light themes and multiple aurora color accents.
- **Ten-language interface & docs**: the UI supports Simplified Chinese, Traditional Chinese, English, Japanese, Korean, Spanish, French, German, Russian, and Brazilian Portuguese. Switch instantly in **Extensions & Settings → Interface Language**, persisted automatically and synced to the desktop system tray menu, system dialogs, and embedded login windows.
- **Online update check & one-click update**: the **Extensions & Settings** page includes a version and online update card that checks GitHub official Releases. The Windows portable build verifies SHA-256, backs up the previous version, replaces program files in one click, and restarts to finish updating (accounts, settings, and downloaded files remain untouched). Source/Web mode only shows `git pull` guidance and never overwrites the source directory.

## Promo Video

[![PlumeDrive promo cover](docs/assets/promo-cover.jpg)](https://www.bilibili.com/video/BV1xjSYz5EMm)

> 📺 Bilibili vertical promo (35s, in Chinese): [I built an open-source little tool that lets AI download cloud files for me, so I don't have to move them by hand anymore](https://www.bilibili.com/video/BV1xjSYz5EMm).
> Shown share lists are sample data, downloads are real local tests, and the AI conversation is illustrative. Voice is synthesized via IndexTTS2 zero-shot voice cloning based on the open-source "Dafeiyu MeloTTS" voice (尹紫鹭幻想社 / CC BY-NC 4.0, non-commercial use only).

## Contribute

Contributions are very welcome! This is a **community-driven** open-source project — Issues, PRs, docs, tests, and platform regression samples all matter:

- 🐞 **Report bugs / broken share parsing / feature requests**: use templates in [Issues](https://github.com/mengyuruxing/PlumeDrive/issues/new/choose) (⚠️ please redact — never paste real cookies, tokens, or passwords);
- 💬 **Q&A, config sharing, polls, and ideas**: join [Discussions](https://github.com/mengyuruxing/PlumeDrive/discussions);
- 🗺️ **What's next**: see [ROADMAP.md](./ROADMAP.md) (tasks labeled `good first issue` / `help wanted` are great for a first contribution);
- 🤝 **Before opening a PR**: read [CONTRIBUTING.md](./CONTRIBUTING.md) (dev environment, how to add a drive adapter, code structure, licensing);
- 🔒 **Collaboration model & permission boundaries**: this project is **maintainer-led** — external contributions come via Issues, Discussions, and Fork + PR. Only maintainers have write access and merge authority. `main` has branch protection enabled (PR required, maintainer approval required, force-push/deletion forbidden). See [GOVERNANCE.md](./GOVERNANCE.md);
- 🛡️ **Security vulnerabilities**: please report privately per [SECURITY.md](./SECURITY.md) — do not file public Issues;
- 📜 **Code of conduct**: [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).

## For AI (MCP integration)

Open the **AI · MCP Integration** page and enable the MCP service (default `http://127.0.0.1:18923/mcp`):
1. Click **"Write OpenCode global config in one click"** (merges into `~/.config/opencode/opencode.json` using OpenCode V2's official `mcp.servers` format, disables OAuth, exposes tools directly, and backs up the original file automatically). **OpenCode hot-reloads the config automatically without restarting** — run `/mcps` or `/reload` in a session to see connection status;
2. Or switch to the OpenCode (stdio), Claude (`type: "http"`), or Cursor tab and copy the JSON config in the matching format into each client's config file.
3. **No need to write prompts by hand**: on handshake, the MCP server automatically sends concise routing and boundary rules to the AI via the standard `instructions` field (distinguishing "download to this computer" from "save to a cloud drive", calling `parse_share` first for a `parseId`, omitting `targetDir` to use the app's default download folder, no need to ask users for cookies, etc.). Parameter details are provided by each tool's `description`.

Tools the AI can call (**12**, prefixed with `plumedrive_` automatically, grouped by use):
- **Accounts & parsing**: `list_accounts` (with `includeProviders=true`, also returns supported drives, capabilities, and account counts) · `parse_share` (parses share links or full text and returns files plus `parseId`; `mode="detect"` only detects links, magnets, and access codes) · `list_share_folder`;
- **Download to this computer**: `download_share_to_local` (downloads share files to local disk, expands folders recursively, and returns local paths) · `download_direct` (downloads HTTP/HTTPS direct links locally) · `download_drive_files` (downloads files from a signed-in drive locally);
- **Save to a drive (no local download)**: `save_share_to_cloud` (saves share files into a signed-in drive account folder);
- **Browse & search your drive**: `list_drive_files` · `search_drive_files`;
- **Tasks & login**: `get_download_tasks` · `control_download_task` · `get_account_help`.

> The tool surface was consolidated from 14 to 12: `detect_links` is merged into `parse_share(mode="detect")`, `list_providers` into `list_accounts(includeProviders=true)`, and `download_share` / `save_share` are renamed to `download_share_to_local` / `save_share_to_cloud` to make "download locally" vs "save to a drive" explicit. Old names remain hidden compatibility aliases with their old return shapes, but no longer appear in `tools/list`.

## Download & Install (Windows Portable)

Don't want to set up a dev environment? Download the latest `PlumeDrive-x.x.x-Windows-x64-Portable.zip` directly from the **[Releases page](https://github.com/mengyuruxing/PlumeDrive/releases/latest)**:

1. Extract the whole archive to any folder and double-click **`PlumeDrive\PlumeDrive.exe`** to run (no Node.js or any runtime required);
2. On first launch, if Windows SmartScreen shows "Windows protected your PC", click **More info** → **Run anyway** (normal prompt for a purely local offline build without a commercial code-signing certificate);
3. Signed-in drive accounts are encrypted by default and stored in `%APPDATA%\PlumeDrive 云羽`. Use **Default download location → Edit** in the bottom-left corner to choose where files are saved;
4. **Online update**: in **Extensions & Settings → Version & Online Updates**, click **Check for updates**, then click **Update to vX.Y.Z in one click** and confirm when a new version is found. The app automatically downloads the official portable package, strictly verifies the SHA-256 digest provided by GitHub Releases, backs up the old version to an `update-backup-*` subfolder in the data directory, then quits, replaces `PlumeDrive.exe` and `resources`, and restarts automatically. Your account vault (`vault.json` / `.vault-key`), settings, and download folder are never modified throughout;
5. When running from source or via `pnpm start`, update checks only report the latest version and guide you to `git pull` or Releases — they never overwrite the source tree with the portable package;
6. The portable build supports an optional launch flag `--plume-user-data-dir=<dir>` to specify an isolated data directory (useful for running multiple instances or testing).

## Quick Start (Source Development)

Requirements: Node.js ≥ 22.19 (24 recommended), pnpm ≥ 10.26 (12 recommended; `>=10.26.0` is declared in `engines.pnpm` with `allowBuilds` configured).

```bash
pnpm install
# Start backend core (127.0.0.1:8787) and Vite dev server (127.0.0.1:5173) together
pnpm dev
# Open http://127.0.0.1:5173 in your browser
```

### Desktop App (Electron)

Easiest way — double-click **`启动云羽桌面版.cmd`** in the repo root, or run:

```bash
pnpm desktop
```

It automatically detects missing build artifacts (runs `pnpm build` first if needed) and launches the desktop window (closing the window minimizes to the system tray; right-click the tray icon to quit).

**Build a portable package (pure local offline build — no need to download code-signing tools):**

```bash
pnpm dist
# Artifacts:
#   release/PlumeDrive/PlumeDrive.exe                        — ready-to-run portable folder
#   release/PlumeDrive-0.3.2-Windows-x64-Portable.zip        — archive ready to share with others

# Build to an isolated output directory (never closes or overwrites PlumeDrive running from release\):
node scripts/build-portable.mjs --out D:\Temp\plume-portable-test
```

> If your network has certificate verification issues downloading Electron binaries from GitHub or reaching cloud APIs (corporate proxy / antivirus root CA), set the system environment variable `NODE_USE_SYSTEM_CA=1` and try again.

## Tests & Download Engine Regression

```bash
pnpm check              # All-in-one check: repo-wide typecheck + unit tests (recommended before PRs)
pnpm typecheck          # Repo-wide TypeScript typecheck
pnpm test               # Vitest unit tests (multithreaded Range hash checks, access-code detection, vault encryption, adapter signatures, online updater, progress reporting, version capsule guard, rate-limit backoff, i18n dictionaries & README guard, etc.)
pnpm build              # Build frontend, single-file backend core, and desktop shell
pnpm test:downloads     # Bundles core first, then runs isolated download full-scenario regression tests (never touches your real vault or default folders)
```

`pnpm test:downloads` covers: byte-level SHA-256 verification of multi-threaded Range chunks, automatic `(1)` renaming on filename conflicts, default download folder when `targetDir` is omitted (Chinese paths), single-stream fallback when server lacks Range support, Chinese/special-character filenames, resume from `.plume.json` sidecar after pause until hash matches, cancel & retry after failure, concurrent task limits, local WebDAV / OpenList service account creation auth, directory listing and recursive folder download preserving hierarchy, Alipan (share parse + access code + subfolders + download + save + account verify + cookie paste login + default targetDir=0 normalization), Tianyi Cloud (share code/access code + login risk control + clear share-download notice), Google Drive (folder parse + subfolders + single-file HEAD metadata), OneDrive (1drv.ms short links + subfolders + download verification), and generic direct-link offline synthetic mocks, plus real MCP Streamable HTTP calls to `download_direct` / `download_drive_files` / `get_download_tasks` / `control_download_task` verifying `localPath` is returned.

> `pnpm test:downloads` runs `node scripts/bundle-core.mjs` automatically first (you can also run `pnpm build:bundle` separately); set `PLUME_SUITE_USE_PORTABLE=1` only if you want to test against the old copy in `release/`.
> New drive endpoints are tested by injecting `setHttpContext` fetch mappings to local mocks — they never contact real Alipan / Tianyi Cloud / Google Drive / OneDrive servers and require no real accounts, cookies, or tokens.
> Dependency install uses pnpm 12 `allowBuilds` configuration (see `pnpm-workspace.yaml`) — just run `pnpm install` / `pnpm check` / `pnpm test:downloads` directly.

## Security & Compliance

- **Local credential encryption**: account cookies/tokens are encrypted with AES-256-GCM and stored in the local data directory (using system `safeStorage` when available on desktop), never uploaded to third-party servers. UI and logs only display masked credentials.
- **Loopback-only binding by default**: the service binds to `127.0.0.1` by default and validates the Host header against DNS rebinding; MCP port supports optional Bearer Token protection.
- **Direct links block private/internal addresses by default**: direct-link parsing and downloads (including `/api/download/url`, MCP `download_direct`, direct share downloads, and per-hop redirects) reject `127.0.0.1`, LAN, link-local, cloud metadata addresses, and IPv4-mapped IPv6 forms like `[::ffff:7f00:1]` by default. They are allowed only after explicitly enabling **Allow direct links to private IPs** in **Extensions & Settings** for NAS/local addresses. Probe response bodies are cancelled after at most 2 KB read and web pages (HTML) are never treated as files. Hostnames are only checked literally without DNS resolution, so DNS pointing to internal IPs (e.g. `127.0.0.1.sslip.io` / rebinding) remains a known residual risk — keep local services bound to loopback only.
- **No rate-limit bypass or membership cracking**: this project does not provide speed-up downloads or bypass saving/storage quota limits. Non-member speed caps and share quotas are decided by each drive's official rules; the tool only performs manual-equivalent actions within your own account's lawful permissions.
- **Account risk-control risk**: unofficial cookie/API calls can trigger provider risk controls (especially Baidu, which YunX itself explicitly warns against using for Baidu). Prefer official OAuth/Open API drivers (such as 115 Open, 123 Open, OpenList official drivers) and only download content you have the right to download.

## License

This project is released under **GNU AGPL-3.0-or-later** overall (see `LICENSE` and `NOTICE`).
Because parts of the parsing and download strategies are ported from the AGPL-3.0 YunX-Desktop project, any modified versions distributed or offered over a network must likewise make their complete source code available under AGPL-3.0.
