/**
 * MCP 界面文案本地化：12 个规范工具描述与接入规范（与 core/src/mcp/catalog.ts 的清单保持同步）。
 * 后端协议/模型侧仍返回原始中文；本模块只负责界面展示与复制给人的接入说明。
 * License: AGPL-3.0-or-later
 */
import type { Locale } from "./core";

type Localized = Record<Locale, string>;

const TOOL_DESCRIPTIONS: Record<string, Localized> = {
  list_accounts: {
    "zh-CN": "列出已登录的网盘账号；传 includeProviders=true 时同时返回支持的网盘平台、能力、登录方式与账号数量。",
    "zh-TW": "列出已登入的網盤帳號；傳 includeProviders=true 時同時回傳支援的網盤平台、能力、登入方式與帳號數量。",
    en: "List signed-in drive accounts. With includeProviders=true, also returns supported drives, capabilities, auth methods, and account counts.",
    ja: "ログイン済みのドライブアカウントを一覧表示します。includeProviders=true の場合は、対応ドライブ、機能、認証方式、アカウント数も返します。",
    ko: "로그인된 드라이브 계정을 나열합니다. includeProviders=true이면 지원 드라이브, 기능, 인증 방식, 계정 수도 함께 반환합니다.",
    es: "Lista las cuentas de nube conectadas. Con includeProviders=true también devuelve las nubes compatibles, capacidades, métodos de acceso y número de cuentas.",
    fr: "Liste les comptes cloud connectés. Avec includeProviders=true, renvoie aussi les clouds compatibles, capacités, méthodes de connexion et nombre de comptes.",
    de: "Listet angemeldete Cloud-Konten auf. Mit includeProviders=true werden zusätzlich unterstützte Clouds, Funktionen, Anmeldemethoden und Kontoanzahl zurückgegeben.",
    ru: "Показывает подключённые облачные аккаунты. При includeProviders=true также возвращает поддерживаемые облака, возможности, способы входа и число аккаунтов.",
    "pt-BR": "Lista as contas de nuvem conectadas. Com includeProviders=true, também retorna nuvens compatíveis, recursos, métodos de login e quantidade de contas.",
  },
  parse_share: {
    "zh-CN": "解析分享链接或整段分享文案，返回文件列表与 parseId；mode=\"detect\" 时只识别链接与提取码，不解析。",
    "zh-TW": "解析分享連結或整段分享文案，回傳檔案列表與 parseId；mode=\"detect\" 時只識別連結與提取碼，不解析。",
    en: "Parse a share link or full share text and return files plus parseId. With mode=\"detect\", only detects links and access codes without parsing.",
    ja: "共有リンクまたは共有テキストを解析し、ファイル一覧と parseId を返します。mode=\"detect\" ではリンクと抽出コードだけを検出し、解析は行いません。",
    ko: "공유 링크나 공유 문구를 분석해 파일 목록과 parseId를 반환합니다. mode=\"detect\"이면 링크와 추출 코드만 인식하고 분석하지 않습니다.",
    es: "Analiza un enlace o texto de compartir y devuelve archivos y parseId. Con mode=\"detect\" solo detecta enlaces y códigos sin analizar.",
    fr: "Analyse un lien ou un texte de partage et renvoie les fichiers et parseId. Avec mode=\"detect\", détecte seulement les liens et codes d'accès sans analyser.",
    de: "Analysiert einen Freigabelink oder Freigabetext und liefert Dateien sowie parseId. Mit mode=\"detect\" werden nur Links und Zugriffscodes erkannt, ohne zu analysieren.",
    ru: "Разбирает ссылку или текст раздачи и возвращает файлы и parseId. При mode=\"detect\" только находит ссылки и коды доступа без разбора.",
    "pt-BR": "Analisa um link ou texto de compartilhamento e retorna arquivos e parseId. Com mode=\"detect\", apenas detecta links e códigos sem analisar.",
  },
  list_share_folder: {
    "zh-CN": "使用 parse_share 返回的 parseId 与 folderId 列出分享子文件夹中的文件。",
    "zh-TW": "使用 parse_share 回傳的 parseId 與 folderId，列出分享子資料夾中的檔案。",
    en: "List files in a share subfolder using parseId and folderId from parse_share.",
    ja: "parse_share で取得した parseId と folderId を使い、共有サブフォルダーのファイルを一覧表示します。",
    ko: "parse_share에서 얻은 parseId와 folderId로 공유 하위 폴더의 파일을 나열합니다.",
    es: "Lista los archivos de una subcarpeta compartida usando parseId y folderId de parse_share.",
    fr: "Liste les fichiers d'un sous-dossier partagé avec parseId et folderId renvoyés par parse_share.",
    de: "Listet Dateien in einem freigegebenen Unterordner mit parseId und folderId aus parse_share auf.",
    ru: "Показывает файлы в подпапке раздачи, используя parseId и folderId из parse_share.",
    "pt-BR": "Lista os arquivos de uma subpasta compartilhada usando parseId e folderId do parse_share.",
  },
  download_share_to_local: {
    "zh-CN": "把分享文件下载到本机电脑（文件夹自动递归展开，返回本地路径）；要保存到网盘请用 save_share_to_cloud。",
    "zh-TW": "把分享檔案下載到本機電腦（資料夾自動遞迴展開，回傳本機路徑）；要儲存到網盤請用 save_share_to_cloud。",
    en: "Download share files to this computer (folders expanded recursively; returns the local path). Use save_share_to_cloud to save to a drive instead.",
    ja: "共有ファイルをこの PC にダウンロードします（フォルダーは再帰的に展開し、ローカルパスを返します）。ドライブへ保存する場合は save_share_to_cloud を使います。",
    ko: "공유 파일을 이 PC로 다운로드합니다(폴더는 자동으로 재귀 확장되고 로컬 경로를 반환합니다). 드라이브에 저장하려면 save_share_to_cloud를 사용하세요.",
    es: "Descarga archivos compartidos en este equipo (las carpetas se expanden recursivamente y devuelve la ruta local). Para guardar en una nube usa save_share_to_cloud.",
    fr: "Télécharge les fichiers partagés sur cet ordinateur (dossiers développés récursivement ; renvoie le chemin local). Pour enregistrer dans un cloud, utilisez save_share_to_cloud.",
    de: "Lädt freigegebene Dateien auf diesen PC herunter (Ordner werden rekursiv expandiert; lokaler Pfad wird zurückgegeben). Zum Speichern in einer Cloud save_share_to_cloud verwenden.",
    ru: "Скачивает файлы раздачи на этот компьютер (папки раскрываются рекурсивно; возвращается локальный путь). Для сохранения в облако используйте save_share_to_cloud.",
    "pt-BR": "Baixa arquivos compartilhados neste computador (pastas expandidas recursivamente; retorna o caminho local). Para salvar em uma nuvem, use save_share_to_cloud.",
  },
  save_share_to_cloud: {
    "zh-CN": "把分享文件保存到已登录的网盘账号（不下载到本地）；要下载到电脑请用 download_share_to_local。",
    "zh-TW": "把分享檔案儲存到已登入的網盤帳號（不下載到本機）；要下載到電腦請用 download_share_to_local。",
    en: "Save share files to a signed-in drive account (does not download locally). Use download_share_to_local to download to this computer.",
    ja: "共有ファイルをログイン済みドライブアカウントへ保存します（ローカルにはダウンロードしません）。PC へダウンロードする場合は download_share_to_local を使います。",
    ko: "공유 파일을 로그인된 드라이브 계정에 저장합니다(로컬로 다운로드하지 않음). PC로 다운로드하려면 download_share_to_local을 사용하세요.",
    es: "Guarda archivos compartidos en una cuenta de nube conectada (no descarga en local). Para descargar en este equipo usa download_share_to_local.",
    fr: "Enregistre les fichiers partagés dans un compte cloud connecté (sans téléchargement local). Pour télécharger sur cet ordinateur, utilisez download_share_to_local.",
    de: "Speichert freigegebene Dateien in einem angemeldeten Cloud-Konto (kein lokaler Download). Zum Herunterladen auf diesen PC download_share_to_local verwenden.",
    ru: "Сохраняет файлы раздачи в подключённый облачный аккаунт (без скачивания на компьютер). Для скачивания на компьютер используйте download_share_to_local.",
    "pt-BR": "Salva arquivos compartilhados em uma conta de nuvem conectada (não baixa localmente). Para baixar neste computador, use download_share_to_local.",
  },
  download_direct: {
    "zh-CN": "把 HTTP/HTTPS 直链下载到本地目录并返回本地路径。",
    "zh-TW": "把 HTTP/HTTPS 直鏈下載到本機目錄並回傳本機路徑。",
    en: "Download an HTTP/HTTPS direct link to a local folder and return the local path.",
    ja: "HTTP/HTTPS の直接リンクをローカルフォルダーへダウンロードし、ローカルパスを返します。",
    ko: "HTTP/HTTPS 직접 링크를 로컬 폴더로 다운로드하고 로컬 경로를 반환합니다.",
    es: "Descarga un enlace directo HTTP/HTTPS en una carpeta local y devuelve la ruta local.",
    fr: "Télécharge un lien direct HTTP/HTTPS dans un dossier local et renvoie le chemin local.",
    de: "Lädt einen HTTP/HTTPS-Direktlink in einen lokalen Ordner herunter und gibt den lokalen Pfad zurück.",
    ru: "Скачивает прямую HTTP/HTTPS-ссылку в локальную папку и возвращает локальный путь.",
    "pt-BR": "Baixa um link direto HTTP/HTTPS em uma pasta local e retorna o caminho local.",
  },
  list_drive_files: {
    "zh-CN": "列出一个已登录网盘账号中的目录与文件（accountId 来自 list_accounts；不传 folderId 表示根目录）。",
    "zh-TW": "列出已登入網盤帳號中的目錄與檔案（accountId 來自 list_accounts；不傳 folderId 表示根目錄）。",
    en: "List folders and files in a signed-in drive account (accountId from list_accounts; omit folderId for root).",
    ja: "ログイン済みドライブアカウントのフォルダーとファイルを一覧表示します（accountId は list_accounts で取得。folderId を省略するとルート）。",
    ko: "로그인된 드라이브 계정의 폴더와 파일을 나열합니다(accountId는 list_accounts에서 가져오며, folderId를 생략하면 루트).",
    es: "Lista carpetas y archivos de una cuenta conectada (accountId de list_accounts; omite folderId para la raíz).",
    fr: "Liste dossiers et fichiers d'un compte connecté (accountId depuis list_accounts ; omettez folderId pour la racine).",
    de: "Listet Ordner und Dateien eines angemeldeten Cloud-Kontos auf (accountId aus list_accounts; folderId weglassen für das Stammverzeichnis).",
    ru: "Показывает папки и файлы подключённого облачного аккаунта (accountId из list_accounts; folderId можно не указывать для корня).",
    "pt-BR": "Lista pastas e arquivos de uma conta conectada (accountId de list_accounts; omita folderId para a raiz).",
  },
  download_drive_files: {
    "zh-CN": "把已登录网盘账号中的文件下载到本机电脑（文件夹自动递归展开，返回本地路径）。",
    "zh-TW": "把已登入網盤帳號中的檔案下載到本機電腦（資料夾自動遞迴展開，回傳本機路徑）。",
    en: "Download files from a signed-in drive account to this computer (folders expanded recursively; returns the local path).",
    ja: "ログイン済みドライブアカウントのファイルをこの PC にダウンロードします（フォルダーは再帰的に展開し、ローカルパスを返します）。",
    ko: "로그인된 드라이브 계정의 파일을 이 PC로 다운로드합니다(폴더는 자동으로 재귀 확장되고 로컬 경로를 반환합니다).",
    es: "Descarga archivos de una cuenta conectada en este equipo (carpetas expandidas recursivamente; devuelve la ruta local).",
    fr: "Télécharge les fichiers d'un compte connecté sur cet ordinateur (dossiers développés récursivement ; renvoie le chemin local).",
    de: "Lädt Dateien aus einem angemeldeten Cloud-Konto auf diesen PC herunter (Ordner rekursiv expandiert; lokaler Pfad wird zurückgegeben).",
    ru: "Скачивает файлы подключённого облачного аккаунта на этот компьютер (папки раскрываются рекурсивно; возвращается локальный путь).",
    "pt-BR": "Baixa arquivos de uma conta conectada neste computador (pastas expandidas recursivamente; retorna o caminho local).",
  },
  search_drive_files: {
    "zh-CN": "在已登录网盘账号中按文件名搜索，返回文件 ID 供 download_drive_files 使用。",
    "zh-TW": "在已登入網盤帳號中依檔名搜尋，回傳檔案 ID 供 download_drive_files 使用。",
    en: "Search filenames in a signed-in drive account; returns file IDs for download_drive_files.",
    ja: "ログイン済みドライブアカウントでファイル名を検索し、download_drive_files 用のファイル ID を返します。",
    ko: "로그인된 드라이브 계정에서 파일 이름을 검색해 download_drive_files에 쓸 파일 ID를 반환합니다.",
    es: "Busca nombres de archivo en una cuenta conectada; devuelve IDs para download_drive_files.",
    fr: "Recherche des noms de fichiers dans un compte connecté ; renvoie les IDs pour download_drive_files.",
    de: "Sucht Dateinamen in einem angemeldeten Cloud-Konto; liefert Datei-IDs für download_drive_files.",
    ru: "Ищет имена файлов в подключённом облачном аккаунте; возвращает ID для download_drive_files.",
    "pt-BR": "Pesquisa nomes de arquivo em uma conta conectada; retorna IDs para download_drive_files.",
  },
  get_download_tasks: {
    "zh-CN": "查询下载任务的进度、速度、状态与本地保存路径。",
    "zh-TW": "查詢下載任務的進度、速度、狀態與本機儲存路徑。",
    en: "Check progress, speed, status, and local save path of download tasks.",
    ja: "ダウンロードタスクの進捗、速度、状態、ローカル保存先を確認します。",
    ko: "다운로드 작업의 진행률, 속도, 상태, 로컬 저장 경로를 확인합니다.",
    es: "Consulta progreso, velocidad, estado y ruta local de las tareas de descarga.",
    fr: "Consulte progression, vitesse, état et chemin local des tâches de téléchargement.",
    de: "Prüft Fortschritt, Geschwindigkeit, Status und lokalen Speicherpfad von Download-Aufgaben.",
    ru: "Проверяет прогресс, скорость, состояние и локальный путь задач загрузки.",
    "pt-BR": "Consulta progresso, velocidade, status e caminho local das tarefas de download.",
  },
  control_download_task: {
    "zh-CN": "暂停、继续、重试或取消本地下载任务。",
    "zh-TW": "暫停、繼續、重試或取消本機下載任務。",
    en: "Pause, resume, retry, or cancel a local download task.",
    ja: "ローカルのダウンロードタスクを一時停止、再開、再試行、キャンセルします。",
    ko: "로컬 다운로드 작업을 일시정지, 재개, 재시도 또는 취소합니다.",
    es: "Pausa, reanuda, reintenta o cancela una tarea de descarga local.",
    fr: "Met en pause, reprend, relance ou annule une tâche de téléchargement locale.",
    de: "Pausiert, setzt fort, wiederholt oder bricht eine lokale Download-Aufgabe ab.",
    ru: "Приостанавливает, возобновляет, повторяет или отменяет локальную задачу загрузки.",
    "pt-BR": "Pausa, retoma, tenta novamente ou cancela uma tarefa de download local.",
  },
  get_account_help: {
    "zh-CN": "获取网盘平台的登录方式、登录地址与分步操作指引，包括风险提示。",
    "zh-TW": "取得網盤平台的登入方式、登入網址與逐步操作指引，包括風險提示。",
    en: "Get login methods, URLs, and step-by-step guidance for a drive provider, including risk notes.",
    ja: "ドライブのログイン方式、ログイン URL、手順、リスク注意を取得します。",
    ko: "드라이브의 로그인 방식, 로그인 URL, 단계별 안내와 위험 안내를 가져옵니다.",
    es: "Obtén métodos de acceso, URLs y guía paso a paso de una nube, incluidas advertencias de riesgo.",
    fr: "Renvoie les méthodes de connexion, URL et guide pas à pas d'un cloud, avec avertissements de risque.",
    de: "Liefert Anmeldemethoden, URLs und Schritt-für-Schritt-Anleitung eines Clouds inklusive Risikohinweisen.",
    ru: "Возвращает способы входа, URL и пошаговую инструкцию для облака, включая предупреждения о рисках.",
    "pt-BR": "Obtém métodos de login, URLs e orientação passo a passo de uma nuvem, incluindo avisos de risco.",
  },
};

const INSTRUCTIONS: Localized = {
  "zh-CN": `你是用户的网盘助手。本应用已在本机保管用户登录好的网盘凭证并提供下载引擎，请直接调用工具。
1. 不要向用户索要 Cookie、密码或验证码，账号已在「账号中心」登录。
2. 分清目标：文件要落到电脑用 download_share_to_local（分享）、download_drive_files（个人盘）、download_direct（直链）；只有用户明确说“转存/保存到我的网盘”才用 save_share_to_cloud（不会下载到本地）。
3. 分享链接或整段文案先调 parse_share（提取码自动识别）；只识别链接用 parse_share(mode="detect")。后续工具使用返回的 parseId 与文件 ID。
4. 账号 ID、平台能力与账号数量用 list_accounts(includeProviders=true) 查询；targetAccountId 必须来自真实查询结果。
5. 后台下载传 wait=false，用 get_download_tasks 每 5~10 秒查询进度，用 control_download_task 控制任务。
6. 登录指引或凭证失效用 get_account_help(provider)，并提示用户在「账号中心」重新登录。`,
  "zh-TW": `你是使用者的網盤助手。本應用已在本機保管使用者登入好的網盤憑證並提供下載引擎，請直接呼叫工具。
1. 不要向使用者索要 Cookie、密碼或驗證碼，帳號已在「帳號中心」登入。
2. 分清目標：檔案要存到電腦用 download_share_to_local（分享）、download_drive_files（個人盤）、download_direct（直鏈）；只有使用者明確說「轉存/儲存到我的網盤」才用 save_share_to_cloud（不會下載到本機）。
3. 分享連結或整段文案先呼叫 parse_share（提取碼自動識別）；只識別連結用 parse_share(mode="detect")。後續工具使用回傳的 parseId 與檔案 ID。
4. 帳號 ID、平台能力與帳號數量用 list_accounts(includeProviders=true) 查詢；targetAccountId 必須來自真實查詢結果。
5. 背景下載傳 wait=false，用 get_download_tasks 每 5~10 秒查詢進度，用 control_download_task 控制任務。
6. 登入指引或憑證失效用 get_account_help(provider)，並提示使用者在「帳號中心」重新登入。`,
  en: `You are the user's cloud-drive assistant. This app keeps the user's signed-in credentials and download engine locally; call the MCP tools directly.
1. Never ask for cookies, passwords, or verification codes; accounts are signed in under Account Center.
2. Match the goal: files saved to this computer use download_share_to_local (shares), download_drive_files (your drive), or download_direct (direct links). Use save_share_to_cloud only when the user explicitly asks to save/transfer to their cloud drive; it does not download locally.
3. For share links or share text, call parse_share first (access codes are detected automatically); use parse_share(mode="detect") when only links are needed. Pass parseId and file IDs to follow-up tools.
4. Use list_accounts(includeProviders=true) for account IDs, platform capabilities, and account counts; targetAccountId must come from a real query.
5. For background downloads pass wait=false, poll get_download_tasks every 5–10 seconds, and use control_download_task to control tasks.
6. Use get_account_help(provider) for login guidance or expired credentials, and ask the user to sign in again in Account Center.`,
  ja: `あなたはユーザーのクラウドドライブアシスタントです。このアプリはログイン済みの認証情報とダウンロードエンジンをこの PC に保管しています。MCP ツールを直接呼び出してください。
1. Cookie、パスワード、認証コードをユーザーに尋ねないでください。アカウントは「アカウントセンター」でログイン済みです。
2. 目的を区別してください。この PC に保存する場合は download_share_to_local（共有）、download_drive_files（個人ドライブ）、download_direct（直接リンク）を使います。ユーザーが明示的に「ドライブへ保存/転存」と依頼した場合だけ save_share_to_cloud を使います（ローカルにはダウンロードしません）。
3. 共有リンクや共有テキストはまず parse_share を呼びます（抽出コードは自動認識）。リンクだけを検出する場合は parse_share(mode="detect") を使います。後続ツールには返された parseId とファイル ID を渡します。
4. アカウント ID、プラットフォーム機能、アカウント数は list_accounts(includeProviders=true) で取得します。targetAccountId は実際の検索結果から使ってください。
5. バックグラウンドダウンロードは wait=false を渡し、get_download_tasks を 5～10 秒ごとに呼んで進捗を確認し、control_download_task で制御します。
6. ログイン案内や認証情報の期限切れには get_account_help(provider) を使い、ユーザーに「アカウントセンター」での再ログインを案内してください。`,
  ko: `당신은 사용자의 클라우드 드라이브 도우미입니다. 이 앱은 로그인된 자격 증명과 다운로드 엔진을 이 PC에 보관하므로 MCP 도구를 바로 호출하세요.
1. 사용자에게 Cookie, 비밀번호, 인증 코드를 요구하지 마세요. 계정은 「계정 센터」에서 로그인되어 있습니다.
2. 목표를 구분하세요. 이 PC에 저장할 때는 download_share_to_local(공유), download_drive_files(개인 드라이브), download_direct(직접 링크)를 사용합니다. 사용자가 명시적으로 "드라이브에 저장/전송"을 요청한 경우에만 save_share_to_cloud를 사용하세요(로컬에는 다운로드하지 않습니다).
3. 공유 링크나 공유 문구는 먼저 parse_share를 호출하세요(추출 코드는 자동 인식됨). 링크만 인식하려면 parse_share(mode="detect")를 사용하세요. 이후 도구에는 반환된 parseId와 파일 ID를 전달하세요.
4. 계정 ID, 플랫폼 기능, 계정 수는 list_accounts(includeProviders=true)로 확인하세요. targetAccountId는 실제 조회 결과에서 가져와야 합니다.
5. 백그라운드 다운로드는 wait=false를 전달하고 get_download_tasks를 5~10초마다 호출해 진행률을 확인하며 control_download_task로 작업을 제어하세요.
6. 로그인 안내나 자격 증명 만료에는 get_account_help(provider)를 사용하고, 사용자에게 「계정 센터」에서 다시 로그인하도록 안내하세요.`,
  es: `Eres el asistente de nubes del usuario. Esta aplicación guarda localmente las credenciales conectadas y el motor de descargas; llama directamente a las herramientas MCP.
1. Nunca pidas cookies, contraseñas ni códigos de verificación; las cuentas ya están conectadas en Cuentas.
2. Distingue el objetivo: para guardar archivos en este equipo usa download_share_to_local (compartidos), download_drive_files (tu nube) o download_direct (enlaces directos). Usa save_share_to_cloud solo cuando el usuario pida explícitamente guardar/transferir a su nube; no descarga en local.
3. Para enlaces o textos compartidos llama primero a parse_share (los códigos se detectan automáticamente); usa parse_share(mode="detect") si solo necesitas detectar enlaces. Pasa parseId e IDs de archivo a las herramientas siguientes.
4. Usa list_accounts(includeProviders=true) para IDs de cuenta, capacidades de plataforma y número de cuentas; targetAccountId debe venir de una consulta real.
5. Para descargas en segundo plano pasa wait=false, consulta get_download_tasks cada 5–10 segundos y usa control_download_task para controlar las tareas.
6. Usa get_account_help(provider) para la guía de acceso o credenciales caducadas y pide al usuario que vuelva a iniciar sesión en Cuentas.`,
  fr: `Vous êtes l'assistant cloud de l'utilisateur. Cette application garde localement les identifiants connectés et le moteur de téléchargement ; appelez directement les outils MCP.
1. Ne demandez jamais de cookies, mots de passe ou codes de vérification ; les comptes sont connectés dans Comptes.
2. Distinguez l'objectif : pour enregistrer des fichiers sur cet ordinateur, utilisez download_share_to_local (partages), download_drive_files (votre cloud) ou download_direct (liens directs). Utilisez save_share_to_cloud uniquement si l'utilisateur demande explicitement d'enregistrer/transférer vers son cloud ; cela ne télécharge pas en local.
3. Pour un lien ou texte de partage, appelez d'abord parse_share (les codes d'accès sont détectés automatiquement) ; utilisez parse_share(mode="detect") pour détecter seulement les liens. Passez parseId et les IDs de fichiers aux outils suivants.
4. Utilisez list_accounts(includeProviders=true) pour les IDs de compte, capacités et nombre de comptes ; targetAccountId doit venir d'une requête réelle.
5. Pour un téléchargement en arrière-plan, passez wait=false, consultez get_download_tasks toutes les 5–10 secondes et utilisez control_download_task pour piloter les tâches.
6. Utilisez get_account_help(provider) pour l'aide à la connexion ou un identifiant expiré, et demandez à l'utilisateur de se reconnecter dans Comptes.`,
  de: `Sie sind der Cloud-Assistent des Benutzers. Diese App speichert die angemeldeten Zugangsdaten und die Download-Engine lokal; rufen Sie die MCP-Werkzeuge direkt auf.
1. Fragen Sie niemals nach Cookies, Passwörtern oder Bestätigungscodes; Konten sind im Konto-Center angemeldet.
2. Unterscheiden Sie das Ziel: Zum Speichern auf diesem PC nutzen Sie download_share_to_local (Freigaben), download_drive_files (eigene Cloud) oder download_direct (Direktlinks). Nutzen Sie save_share_to_cloud nur, wenn der Benutzer ausdrücklich Speichern/Übernehmen in seine Cloud verlangt; es lädt nicht lokal herunter.
3. Für Freigabelinks oder Freigabetext zuerst parse_share aufrufen (Zugriffscodes werden automatisch erkannt); nur zum Erkennen von Links parse_share(mode="detect") nutzen. Übergeben Sie parseId und Datei-IDs an die Folgewerkzeuge.
4. Nutzen Sie list_accounts(includeProviders=true) für Konto-IDs, Plattformfähigkeiten und Kontoanzahl; targetAccountId muss aus einer echten Abfrage stammen.
5. Für Hintergrunddownloads wait=false übergeben, get_download_tasks alle 5–10 Sekunden abfragen und Aufgaben mit control_download_task steuern.
6. Für Anmeldehinweise oder abgelaufene Zugangsdaten get_account_help(provider) nutzen und den Benutzer bitten, sich im Konto-Center erneut anzumelden.`,
  ru: `Вы облачный помощник пользователя. Приложение хранит данные входа и движок загрузок локально; вызывайте инструменты MCP напрямую.
1. Никогда не запрашивайте у пользователя Cookie, пароли или коды подтверждения; аккаунты уже подключены в «Центре аккаунтов».
2. Различайте цель: для сохранения файлов на этот компьютер используйте download_share_to_local (раздачи), download_drive_files (личное облако) или download_direct (прямые ссылки). Используйте save_share_to_cloud только если пользователь явно просит сохранить/перенести в своё облако; он не скачивает файлы на компьютер.
3. Для ссылок и текста раздач сначала вызывайте parse_share (коды доступа определяются автоматически); чтобы только найти ссылки, используйте parse_share(mode="detect"). Передавайте parseId и ID файлов в следующие инструменты.
4. Для ID аккаунтов, возможностей платформ и числа аккаунтов используйте list_accounts(includeProviders=true); targetAccountId должен быть получен реальным запросом.
5. Для фоновой загрузки передавайте wait=false, опрашивайте get_download_tasks каждые 5–10 секунд и управляйте задачами через control_download_task.
6. Для подсказок по входу или истёкших данных используйте get_account_help(provider) и попросите пользователя снова войти в «Центре аккаунтов».`,
  "pt-BR": `Você é o assistente de nuvens do usuário. Este aplicativo guarda localmente as credenciais conectadas e o motor de downloads; chame as ferramentas MCP diretamente.
1. Nunca peça cookies, senhas ou códigos de verificação; as contas já estão conectadas em Contas.
2. Diferencie o objetivo: para salvar arquivos neste computador use download_share_to_local (compartilhamentos), download_drive_files (sua nuvem) ou download_direct (links diretos). Use save_share_to_cloud apenas quando o usuário pedir explicitamente para salvar/transferir para a nuvem; ele não baixa localmente.
3. Para links ou textos de compartilhamento, chame parse_share primeiro (códigos de acesso são detectados automaticamente); use parse_share(mode="detect") quando precisar apenas detectar links. Passe parseId e IDs de arquivo para as ferramentas seguintes.
4. Use list_accounts(includeProviders=true) para IDs de conta, recursos da plataforma e quantidade de contas; targetAccountId deve vir de uma consulta real.
5. Para downloads em segundo plano, passe wait=false, consulte get_download_tasks a cada 5–10 segundos e use control_download_task para controlar as tarefas.
6. Use get_account_help(provider) para orientações de login ou credenciais expiradas e peça ao usuário para entrar novamente em Contas.`,
};

export const LOCALIZED_MCP_TOOL_NAMES = Object.keys(TOOL_DESCRIPTIONS);

/** 界面展示用的工具描述：zh-CN 优先保留后端规范原文，其它语言使用本地化文案，未知工具回退原文。 */
export function localizedMcpToolDescription(name: string, fallback: string, locale: Locale): string {
  if (locale === "zh-CN" && fallback.trim()) return fallback;
  return TOOL_DESCRIPTIONS[name]?.[locale] || fallback;
}

/** 界面展示/复制给用户的接入规范；协议侧 instructions 原文仍保留在后端。 */
export function localizedMcpInstructions(locale: Locale): string {
  return INSTRUCTIONS[locale] || INSTRUCTIONS["zh-CN"];
}
