[简体中文](./README.md) · [繁體中文](./README.zh-TW.md) · [English](./README.en.md) · [日本語](./README.ja.md) · [한국어](./README.ko.md) · [Español](./README.es.md) · [Français](./README.fr.md) · [Deutsch](./README.de.md) · [Русский](./README.ru.md) · [Português (Brasil)](./README.pt-BR.md)

# PlumeDrive 🪶

> **クラウドストレージを、一言で動かす。** オープンソースのマルチクラウド一括ログイン・共有リンク解析高速ダウンロード・ネイティブ AI MCP ワークベンチ。

PlumeDrive は完全オープンソース（**AGPL-3.0-or-later**）のローカルファーストなデスクトップ／サービスアプリです：
- **PanTools のマルチストレージワークフローを再現・進化させたもの**：1つの画面で複数のクラウドと複数アカウントをまとめて管理し、一括保存（転送）、アカウント横断検索、リンク監視からの自動保存まで対応。標準 MCP サービスを内蔵し、AI からワンクリックで呼び出せます。
- **オープンソース「雲析 YunX」の解析・ダウンロードエンジンを移植**：Quark、UC、Xunlei、Baidu、Aliyun Drive（Alipan）、123Pan、115、Tianyi Cloud（189）、139 Cloud（HeCaiYun）、Lanzou、iLanzou、Guangya、Google Drive、OneDrive などの共有リンク解析に対応（アルゴリズムは [CYQawa/YunX](https://github.com/CYQawa/YunX) と [tidain/YunX-Desktop](https://github.com/tidain/YunX-Desktop) から移植）。独自のマルチスレッド Range 分割レジューム対応ダウンロードエンジンと組み合わせ、ファイルを直接ローカルディスクへ保存します。一般的な HTTP/HTTPS 直リンクもファイル名・サイズ・再開対応を自動判定してそのままダウンロードできます。
- **「手動で F12 を開かなくていい」ログイン体験**（Electron デスクトップ版）：「Webログイン」をクリックすると、ストレージの**公式ログインページ**がポップアップします。QR スキャンまたはアカウントでログインすると、Cookie を自動取得し、バックエンドで検証して暗号化保存します。さらに**画面内 QR コードログイン**、OAuth リダイレクトログイン、Cookie / Token の手動貼り付け、ローカルの [OpenList](https://github.com/OpenListTeam/OpenList) とのブリッジ接続（OpenList にマウント済みの 40 以上のストレージをそのまま取り込み）にも対応しています。
- **Apple 風のマットガラス動的デザイン**：多層の半透明フロスト素材、環境の流光、内側のハイライト屈折ボーダー、繊細な粒子ノイズ、Apple スタイルの Spring 物理アニメーションと GSAP の波打つ入場エフェクト。ダーク／ライトテーマと複数のオーロラ配色をサポートします。
- **10 か国語の UI と README**：簡体字中国語・繁体字中国語・英語・日本語・韓国語・スペイン語・フランス語・ドイツ語・ロシア語・ブラジルポルトガル語を標準搭載。「拡張機能と設定」→「表示言語」でワンクリック切り替えでき、自動で永続化されます（システムトレイのメニュー、システムダイアログ、内蔵ログインウィンドウとも同期）。
- **オンライン更新チェックとワンクリック更新**：「拡張機能と設定」ページにバージョン・オンライン更新カードがあり、GitHub 公式 Release から新しいバージョンを確認します。Windows ポータブル版は SHA-256 を検証後、自動バックアップしてプログラムファイルをワンクリックで置き換えて再起動し、更新を完了します（アカウント・設定・ダウンロード済みファイルはそのまま）。ソース／Web モードでは `git pull` の案内のみを表示し、ソースフォルダーを上書きすることは絶対にありません。

## プロモーション動画

[![PlumeDrive プロモ動画カバー](docs/assets/promo-cover.jpg)](https://www.bilibili.com/video/BV1xjSYz5EMm)

> 📺 Bilibili 縦型プロモ動画（35 秒、中国語音声）：[オープンソースの小さなツールを作って、AI にクラウドファイルを自分でダウンロードさせたら、手で運ぶ必要がなくなった話](https://www.bilibili.com/video/BV1xjSYz5EMm)
> 画面内の解析リストはサンプルデータ、ダウンロードはローカルでの実測、AI の会話はイメージです。音声はオープンソース「大肥魚 MeloTTS」の声質を元に IndexTTS2 のゼロショット音声クローンで合成しています（尹紫鹭幻想社 / CC BY-NC 4.0、非営利利用のみ）。

## 共創に参加する

ぜひ一緒に作り上げてください！これは**コミュニティ主導**のオープンソースプロジェクトで、Issue・PR・ドキュメント・テスト・プラットフォーム別の回帰サンプルのどれも同じくらい大切です。

- 🐞 **バグ報告・解析が効かない報告・機能提案**： [Issues](https://github.com/mengyuruxing/PlumeDrive/issues/new/choose) のテンプレートをご利用ください（⚠️ 必ずマスクしてください。実際の Cookie・Token・パスワードを貼らないでください）；
- 💬 **質問・設定共有・アンケート・アイデア**：[Discussions](https://github.com/mengyuruxing/PlumeDrive/discussions) へどうぞ；
- 🗺️ **今後の予定**： [ROADMAP.md](./ROADMAP.md) をご覧ください（`good first issue` / `help wanted` のラベルが付いたタスクが初めての貢献に最適です）；
- 🤝 **PR 提出前に**： [CONTRIBUTING.md](./CONTRIBUTING.md)（開発環境、新しいストレージ対応の手順、コード構成、ライセンス説明）をお読みください；
- 🔒 **コラボレーション方針と権限の境界**：本プロジェクトは**メンテナー負責制**です。外部からの貢献は Issue・Discussions・Fork + PR で行い、リポジトリの書き込み権限とマージ決定権はメンテナーのみが持ちます。`main` ブランチには保護がかかっています（PR 必須、メンテナーの承認必須、強制 push・削除禁止）。詳しくは [GOVERNANCE.md](./GOVERNANCE.md) を参照してください；
- 🛡️ **セキュリティ上の脆弱性**：公開 Issue にはせず、 [SECURITY.md](./SECURITY.md) の手順で非公開に報告してください；
- 📜 **行動規範（コード・オブ・コンダクト）**： [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)。

## AI で使う（MCP 連携）

「AI · MCP 連携」ページを開き、MCP サービスをオンにします（既定 `http://127.0.0.1:18923/mcp`）：
1. **「OpenCode グローバル設定に一括書き込み」**をクリックします（OpenCode V2 公式の `mcp.servers` 形式で `~/.config/opencode/opencode.json` にマージ書き込みし、OAuth を無効化してツールを直接公開し、元のファイルを自動バックアップします）。**OpenCode は設定を自動でホットリロードするため再起動は不要です**。セッションで `/mcps` または `/reload` を入力すると接続状態を確認できます；
2. または OpenCode（stdio）、Claude（`type: "http"`）、Cursor のタブに切り替え、対応形式の設定 JSON をそれぞれのクライアント設定ファイルに手動でコピーします。
3. **プロンプトの手書きは不要**：MCP サーバーはハンドシェイク時に、標準の `instructions` フィールドを通じてルーティングと境界の簡潔なルールを AI に自動で渡します（「この PC にダウンロード」と「ドライブへ転存」の区別、まず `parse_share` で `parseId` を取得、`targetDir` を省略するとアプリ既定のダウンロードフォルダーを使用、ユーザーに Cookie を聞かなくてよい、など）。パラメータの詳細は各ツールの `description` に記載しています。

AI が呼び出せるツール（**12 個**、自動で `plumedrive_` プレフィックスが付きます。用途別）：
- **アカウントと解析**：`list_accounts`（`includeProviders=true` で対応ストレージ、機能、アカウント数も返す）· `parse_share`（共有リンク/共有テキストを解析してファイル一覧と `parseId` を返す。`mode="detect"` ではリンク・マグネット・抽出コードのみ検出）· `list_share_folder`；
- **この PC へダウンロード**：`download_share_to_local`（共有ファイルをローカルディスクへ直接保存。フォルダーは再帰展開し、ローカルパスを返す）· `download_direct`（HTTP/HTTPS 直リンクをローカルへ）· `download_drive_files`（ログイン済みドライブのファイルをローカルへ）；
- **ドライブへ転存（ローカルにはダウンロードしない）**：`save_share_to_cloud`（共有ファイルを自分がログイン済みのドライブアカウントのフォルダーへ保存）；
- **自分のドライブの閲覧と検索**：`list_drive_files` · `search_drive_files`；
- **タスクとログイン**：`get_download_tasks` · `control_download_task` · `get_account_help`。

> ツール面は 14 個から 12 個に集約しました：`detect_links` は `parse_share(mode="detect")` に、`list_providers` は `list_accounts(includeProviders=true)` に統合し、`download_share` / `save_share` は「ローカルへダウンロード」と「ドライブへ保存」を明確にするため `download_share_to_local` / `save_share_to_cloud` に改名しました。旧ツール名は非表示の互換エイリアスとして引き続き呼び出せます（旧い戻り値の形も維持）が、`tools/list` には表示されません。

## ダウンロードとインストール（Windows ポータブル版）

開発環境を整えたくない方は、**[Releases ページ](https://github.com/mengyuruxing/PlumeDrive/releases/latest)** から最新の `PlumeDrive-x.x.x-Windows-x64-Portable.zip` をそのままダウンロードできます：

1. すべて展開して任意のフォルダーに置き、**`PlumeDrive\PlumeDrive.exe`** をダブルクリックするだけで起動できます（Node.js などのランタイムは不要です）；
2. 初回起動時に Windows SmartScreen の「Windows によって PC が保護されました」という警告が出た場合は、「詳細情報」→「実行」をクリックしてください（外部に公開していないローカルオフラインビルドで、有料のコード署名証明書を購入していない通常の表示です）；
3. ログインしたストレージアカウントは既定でシステムの `%APPDATA%\PlumeDrive 云羽` フォルダーに暗号化保存されます。左下の「既定のダウンロード先 → 変更」から保存先を変更できます；
4. **オンライン更新**：「拡張機能と設定」→「バージョンとオンライン更新」で「更新を確認」を押し、新しいバージョンがあれば「ワンクリックで vX.Y.Z に更新」を押して確認します。公式ポータブルパッケージの自動ダウンロード、GitHub Release が提供する SHA-256 ダイジェストの強制検証、データフォルダー内の `update-backup-*` サブフォルダーへの旧版バックアップを行い、終了して `PlumeDrive.exe` と `resources` を置き換えて自動再起動します。アカウントデータベース（`vault.json` / `.vault-key`）、設定、ダウンロード先は一切変更されません；
5. ソースコードや `pnpm start` で実行している場合、更新チェックは最新バージョンを知らせて `git pull` や Releases を案内するだけで、ソースディレクトリをポータブル版で上書きすることはありません；
6. ポータブル版は起動引数 `--plume-user-data-dir=<フォルダー>` で独立したデータフォルダーを指定できます（多重起動の分離やテストに便利です）。

## クイックスタート（ソース開発）

必要環境：Node.js ≥ 22.19（24 推奨）、pnpm ≥ 10.26（12 推奨。リポジトリでは `engines.pnpm` に `>=10.26.0` を指定し、`allowBuilds` を設定済み）。

```bash
pnpm install
# バックエンドコア（127.0.0.1:8787）と Vite フロント開発サーバー（127.0.0.1:5173）を同時起動
pnpm dev
# ブラウザで http://127.0.0.1:5173 を開く
```

### デスクトップ版（Electron）

いちばん簡単な方法は、リポジトリのルートにある **`启动云羽桌面版.cmd`** をダブルクリックする方法です。または次を実行します：

```bash
pnpm desktop
```

ビルド成果物の不足を自動で検出し（なければ先に `pnpm build` を実行）、デスクトップウィンドウを起動します（ウィンドウを閉じるとシステムトレイに最小化され、トレイアイコンの右クリックで終了できます）。

**ポータブル版のパッケージ作成（完全なローカルオフラインビルド。署名ツールのダウンロード不要）**：

```bash
pnpm dist
# 成果物：
#   release/PlumeDrive/PlumeDrive.exe                        — 展開してそのまま起動できるフォルダー
#   release/PlumeDrive-0.3.2-Windows-x64-Portable.zip        — そのまま他人に配布できる圧縮ファイル

# 出力先を分離してビルド（release\ 下で起動中の PlumeDrive を終了・上書きしない）：
node scripts/build-portable.mjs --out D:\Temp\plume-portable-test
```

> お使いのネットワークで GitHub からの Electron バイナリ取得やストレージ API 通信に証明書検証の問題がある場合（企業プロキシやセキュリティソフトのルート証明書）、システム環境変数 `NODE_USE_SYSTEM_CA=1` を設定してから再試行してください。

## テストとダウンロードエンジンの回帰テスト

```bash
pnpm check              # まとめて確認：全パッケージの型チェック + ユニットテスト（PR 提出前に推奨）
pnpm typecheck          # 全体の TypeScript 型チェック
pnpm test               # Vitest ユニットテスト：マルチスレッド Range のハッシュ検証、抽出コード認識、Vault 暗号化、123 公式署名ベクトル、オンライン更新、バージョン表示ガード、多言語辞書・README 整合性ガードなど
pnpm build              # フロントエンド、単一ファイルのバックエンドコア、デスクトップシェルをビルド
pnpm test:downloads     # 先にコアをバンドルし、隔離環境でダウンロード全シナリオのテストを実行（実際のアカウントライブラリや既定フォルダーには触れません）
```

`pnpm test:downloads` がカバーする内容：マルチスレッド Range 分割のバイト単位 SHA-256 一致、同名ファイルの自動 `(1)` リネーム、`targetDir` 省略時の既定ダウンロード先（中国語パス）、サーバーが Range 非対応のときの単一ストリームへのフォールバック、中国語・特殊文字ファイル名、一時停止で作られる `.plume.json` レジューム情報からの再開とハッシュ一致、キャンセルと失敗後の再試行、同時実行数の上限、ローカル WebDAV / OpenList サービスの作成認証・フォルダー階層を保つ再帰ダウンロード、Alipan（共有解析・抽出コード・サブフォルダー・DL・保存・アカウント検証・Cookie 貼り付けログイン・targetDir=0 の正規化）、Tianyi Cloud（共有コード／抽出コード・ログインリスク制御・共有DL時の明確な案内）、Google Drive（フォルダー解析・サブフォルダー・単一ファイル HEAD メタデータ）、OneDrive（1drv.ms 短縮URL・サブフォルダー・DL検証）と一般直リンクのオフライン合成 mock。さらに実際の MCP Streamable HTTP 呼び出しで `download_direct` / `download_drive_files` / `get_download_tasks` / `control_download_task` を実行し、`localPath` が返ることを確認します。

> `pnpm test:downloads` は自動で先に `node scripts/bundle-core.mjs` を実行します（`pnpm build:bundle` 単独実行も可能）。環境変数 `PLUME_SUITE_USE_PORTABLE=1` を設定したときだけ、`release/` 内の古いコピーを使います。
> 追加されたストレージの API は、テスト中に `setHttpContext` で fetch をローカルの mock に向けるため、実際の Aliyun Drive・Tianyi Cloud・Google Drive・OneDrive のサーバーへアクセスせず、実アカウントや Cookie・Token も必要ありません。
> 依存パッケージのインストールは pnpm 12 の `allowBuilds` 設定を使うため（`pnpm-workspace.yaml` 参照）、`pnpm install` / `pnpm check` / `pnpm test:downloads` をそのまま実行すれば十分で、`--config.verify-deps-before-run=false` は不要です。

## セキュリティとコンプライアンス

- **認証情報のローカル暗号化**：アカウントの Cookie / Token は AES-256-GCM で暗号化してローカルのデータフォルダーに保存します（デスクトップ版ではシステムの `safeStorage` を優先使用）。外部サーバーへは一切送信せず、画面やログにはマスク済みの文字列だけを表示します。
- **ローカルループバックのみ監視**：既定で `127.0.0.1` にバインドし、Host ヘッダーを検証して DNS リバインディングを防ぎます。MCP ポートには Bearer Token 保護を任意で設定できます。
- **一般直リンクは内部アドレスを既定で拒否**：直リンクの解析とダウンロード（`/api/download/url`、MCP `download_direct`、直リンク共有ダウンロード、ダウンローダーのリダイレクトごとの検査を含む）は、`127.0.0.1`・LAN・リンクローカル・クラウドメタデータのアドレスや `[::ffff:7f00:1]` のような IPv4 マップド IPv6 形式を既定で拒否します。NAS やローカルアドレスへのアクセスは、「拡張機能と設定」で「内部 IP への直リンクアクセスを許可」を手動でオンにしたときだけ許可されます。プローブ応答は最大 2KB 読んだ時点で中断し、Web ページ（HTML）をファイルとして扱うことはありません。ホスト名は文字列としてのみ検査し DNS 解決を行わないため、DNS が内部 IP を指す場合（例：`127.0.0.1.sslip.io` やリバインディング）は既知の残存リスクです。ローカルサービスはループバックだけに公開してください。
- **速度制限や有料会員特権の破解をしない**：本プロジェクトはダウンロードを加速する仕組みや、保存容量・転送上限の制約を突破する機能は提供しません。非会員の速度制限や共有ダウンロードの割り当てなどのルールは各ストレージ公式の判断であり、本ツールはあなた自身のアカウントの正当な権限の範囲内で手作業に代わって操作するだけです。
- **アカウントのリスク管理について**：非公式の Cookie / API 呼び出しは、ストレージ側のリスク管理に引っかかる可能性があります（特に百度網盤。YunX 公式も百度での使用は非推奨と明記しています）。公式の OAuth / Open API ドライバー（115 Open、123 Open、OpenList 公式ドライバーなど）を優先し、ダウンロードする権利のあるコンテンツだけをダウンロードしてください。

## ライセンス

本プロジェクトは全体として **GNU AGPL-3.0-or-later** でオープンソース公開されています（`LICENSE` と `NOTICE` を参照）。
解析およびダウンロード方針の一部を AGPL-3.0 の YunX-Desktop プロジェクトから移植しているため、再配布される、またはネットワーク越しにサービスとして提供される派生改変版についても、同じく AGPL-3.0 に基づいて完全なソースコードを公開する必要があります。
