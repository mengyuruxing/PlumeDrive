/**
 * 桌面壳轻量多语言（托盘菜单、系统对话框、内嵌登录窗口标题与悬浮状态条）
 * 纯 TS 无 Electron / fs 依赖：主进程、preload 与单元测试均可直接引用。
 * License: AGPL-3.0-or-later
 */

export const DESKTOP_LOCALES = [
  "zh-CN",
  "zh-TW",
  "en",
  "ja",
  "ko",
  "es",
  "fr",
  "de",
  "ru",
  "pt-BR",
] as const;

export type DesktopLocale = (typeof DESKTOP_LOCALES)[number];

export function isDesktopLocale(value: unknown): value is DesktopLocale {
  return typeof value === "string" && (DESKTOP_LOCALES as readonly string[]).includes(value);
}

export function normalizeDesktopLocale(value: unknown): DesktopLocale | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim().replace(/_/g, "-");
  if (!raw) return undefined;
  if (isDesktopLocale(raw)) return raw;
  const lower = raw.toLowerCase();
  const exact = DESKTOP_LOCALES.find((l) => l.toLowerCase() === lower);
  if (exact) return exact;
  if (lower.startsWith("zh")) {
    if (/^zh-(tw|hk|mo)\b/.test(lower) || lower.includes("hant")) return "zh-TW";
    return "zh-CN";
  }
  if (lower.startsWith("pt")) return "pt-BR";
  const map: Record<string, DesktopLocale> = {
    en: "en", ja: "ja", ko: "ko", es: "es", fr: "fr", de: "de", ru: "ru",
  };
  return map[lower.split("-")[0]];
}

const ZH = {
  "tray.show": "显示 PlumeDrive",
  "tray.parse": "极速解析（显示窗口）",
  "tray.quit": "退出",
  "dialog.pickDir": "选择文件夹",
  "dialog.startupFailedTitle": "PlumeDrive 云羽 - 启动失败",
  "dialog.startupFailedMessage": "无法启动 PlumeDrive 后端核心服务",
  "dialog.startupFailedDetail": "{detail}\n\n排查建议：\n1. 在项目根目录运行 pnpm --filter @plumedrive/core build 生成 packages/core/dist/index.js；\n2. 开发源码模式请确认已安装 tsx（pnpm install）；\n3. 或通过环境变量 PLUME_CORE_ENTRY 指定编译后的 core 入口。",
  "dialog.startupErrorTitle": "PlumeDrive 云羽 - 启动异常",
  "error.httpOnly": "出于安全考虑，仅允许打开 http/https 链接",

  "login.titleSave": "登录 {name} - 登录后凭证将自动保存",
  "login.titleCapture": "登录 {name} - 完成登录后自动读取 Cookie",
  "login.listening": "正在监听登录状态",
  "login.timeout": "登录超时，请重试",
  "login.capturedReading": "已检测到登录凭证，正在读取…",
  "login.verifyingSaving": "正在校验并保存登录凭证…",
  "login.loginSuccess": "登录成功，已安全保存凭证",
  "login.importFailed": "导入失败：{message}",
  "login.detectedConfirming": "已检测到登录态，正在确认…",
  "login.readingCreds": "正在读取登录凭证…",
  "login.readCookieFailed": "读取 Cookie 失败，请稍后重试",
  "login.notLoggedIn": "尚未登录：当前是游客状态或未读到完整登录凭证，请先扫码/账号登录成功后再点完成",
  "login.pageLoadFailed": "页面加载失败：{error}，可刷新或重新打开",
  "login.cancelled": "已取消登录",
  "login.createWindowFailed": "无法创建登录窗口：{error}",
  "login.missingProvider": "缺少网盘类型 provider",
  "login.invalidApiBase": "后端服务地址无效，无法保存登录凭证",
  "login.noLoginUrl": "未找到 {name} 的官方登录地址，请检查后端网盘配置或手动填写登录 URL",
  "login.loginFailedRetry": "登录失败，请重试",
  "login.onlyHttpUrl": "仅支持 http/https 登录页面",
  "login.customSite": "自定义站点",
  "login.noCookieCaptured": "未抓取到 Cookie",
  "login.unknownError": "未知错误",
  "login.saveIncomplete": "后端返回的账号信息不完整，请重试",
  "login.saveHttpFailed": "保存凭证失败（HTTP {status}）",
  "login.saveTimeout": "保存凭证超时，请检查网络后重试",
  "login.backendUnreachable": "无法连接后端服务：{error}",
  "login.cookiePreview": "已捕获 {count} 项 Cookie 字段{keyNote}，具体内容已脱敏",
  "login.cookieKeyNote": "（关键凭证：{keys}）",
  "login.finishImport": "完成并导入",
  "login.reading": "读取中…",
} as const;

export type DesktopKey = keyof typeof ZH;

export type DesktopParams = Record<string, string | number | null | undefined>;

function interpolate(template: string, params?: DesktopParams): string {
  if (!params) return template;
  return template.replace(/(?<!\{)\{([a-zA-Z_][a-zA-Z0-9_]*)\}(?!\})/g, (whole, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) return whole;
    const v = params[name];
    return v === null || v === undefined ? "" : String(v);
  });
}

const ZH_TW: Record<DesktopKey, string> = {
  "tray.show": "顯示 PlumeDrive",
  "tray.parse": "極速解析（顯示視窗）",
  "tray.quit": "結束",
  "dialog.pickDir": "選擇資料夾",
  "dialog.startupFailedTitle": "PlumeDrive 雲羽 - 啟動失敗",
  "dialog.startupFailedMessage": "無法啟動 PlumeDrive 後端核心服務",
  "dialog.startupFailedDetail": "{detail}\n\n排查建議：\n1. 在專案根目錄執行 pnpm --filter @plumedrive/core build 產生 packages/core/dist/index.js；\n2. 開發原始碼模式請確認已安裝 tsx（pnpm install）；\n3. 或透過環境變數 PLUME_CORE_ENTRY 指定編譯後的 core 入口。",
  "dialog.startupErrorTitle": "PlumeDrive 雲羽 - 啟動異常",
  "error.httpOnly": "基於安全考量，僅允許開啟 http/https 連結",
  "login.titleSave": "登入 {name} - 登入後憑證將自動儲存",
  "login.titleCapture": "登入 {name} - 完成登入後自動讀取 Cookie",
  "login.listening": "正在監聽登入狀態",
  "login.timeout": "登入逾時，請重試",
  "login.capturedReading": "已偵測到登入憑證，正在讀取…",
  "login.verifyingSaving": "正在驗證並儲存登入憑證…",
  "login.loginSuccess": "登入成功，已安全儲存憑證",
  "login.importFailed": "匯入失敗：{message}",
  "login.detectedConfirming": "已偵測到登入狀態，正在確認…",
  "login.readingCreds": "正在讀取登入憑證…",
  "login.readCookieFailed": "讀取 Cookie 失敗，請稍後重試",
  "login.notLoggedIn": "尚未登入：目前是訪客狀態或未讀到完整登入憑證，請先掃碼/帳號登入成功後再點完成",
  "login.pageLoadFailed": "頁面載入失敗：{error}，可重新整理或重新開啟",
  "login.cancelled": "已取消登入",
  "login.createWindowFailed": "無法建立登入視窗：{error}",
  "login.missingProvider": "缺少網盤類型 provider",
  "login.invalidApiBase": "後端服務位址無效，無法儲存登入憑證",
  "login.noLoginUrl": "找不到 {name} 的官方登入網址，請檢查後端網盤設定或手動填寫登入 URL",
  "login.loginFailedRetry": "登入失敗，請重試",
  "login.onlyHttpUrl": "僅支援 http/https 登入頁面",
  "login.customSite": "自訂網站",
  "login.noCookieCaptured": "未擷取到 Cookie",
  "login.unknownError": "未知錯誤",
  "login.saveIncomplete": "後端回傳的帳號資訊不完整，請重試",
  "login.saveHttpFailed": "儲存憑證失敗（HTTP {status}）",
  "login.saveTimeout": "儲存憑證逾時，請檢查網路後重試",
  "login.backendUnreachable": "無法連線後端服務：{error}",
  "login.cookiePreview": "已擷取 {count} 項 Cookie 欄位{keyNote}，具體內容已脫敏",
  "login.cookieKeyNote": "（關鍵憑證：{keys}）",
  "login.finishImport": "完成並匯入",
  "login.reading": "讀取中…",
};

const EN: Record<DesktopKey, string> = {
  "tray.show": "Show PlumeDrive",
  "tray.parse": "Quick Parse (Show Window)",
  "tray.quit": "Quit",
  "dialog.pickDir": "Choose Folder",
  "dialog.startupFailedTitle": "PlumeDrive - Startup Failed",
  "dialog.startupFailedMessage": "Unable to start the PlumeDrive backend core service",
  "dialog.startupFailedDetail": "{detail}\n\nTroubleshooting:\n1. Run pnpm --filter @plumedrive/core build in the repo root to generate packages/core/dist/index.js;\n2. For source dev mode, make sure tsx is installed (pnpm install);\n3. Or set the PLUME_CORE_ENTRY environment variable to a compiled core entry.",
  "dialog.startupErrorTitle": "PlumeDrive - Startup Error",
  "error.httpOnly": "For security reasons, only http/https links are allowed",
  "login.titleSave": "Sign in to {name} - Credentials saved automatically",
  "login.titleCapture": "Sign in to {name} - Cookie read automatically when done",
  "login.listening": "Listening for sign-in status",
  "login.timeout": "Sign-in timed out. Please try again.",
  "login.capturedReading": "Login credentials detected, reading…",
  "login.verifyingSaving": "Verifying and saving login credentials…",
  "login.loginSuccess": "Signed in. Credentials saved securely.",
  "login.importFailed": "Import failed: {message}",
  "login.detectedConfirming": "Sign-in detected, confirming…",
  "login.readingCreds": "Reading login credentials…",
  "login.readCookieFailed": "Failed to read cookies. Please try again.",
  "login.notLoggedIn": "Not signed in yet: you are in guest mode or credentials are incomplete. Sign in first, then click Done.",
  "login.pageLoadFailed": "Page failed to load: {error}. Reload or reopen.",
  "login.cancelled": "Sign-in cancelled",
  "login.createWindowFailed": "Could not create login window: {error}",
  "login.missingProvider": "Missing drive type provider",
  "login.invalidApiBase": "Invalid backend service URL; cannot save login credentials",
  "login.noLoginUrl": "Official login URL for {name} not found. Check backend drive settings or enter a login URL manually.",
  "login.loginFailedRetry": "Sign-in failed. Please try again.",
  "login.onlyHttpUrl": "Only http/https login pages are supported",
  "login.customSite": "Custom site",
  "login.noCookieCaptured": "No cookies captured",
  "login.unknownError": "Unknown error",
  "login.saveIncomplete": "Backend returned incomplete account info. Please try again.",
  "login.saveHttpFailed": "Failed to save credentials (HTTP {status})",
  "login.saveTimeout": "Timed out saving credentials. Check your network and retry.",
  "login.backendUnreachable": "Cannot reach backend service: {error}",
  "login.cookiePreview": "Cookie fields captured: {count}{keyNote}; values redacted",
  "login.cookieKeyNote": " (key credentials: {keys})",
  "login.finishImport": "Done & Import",
  "login.reading": "Reading…",
};

const JA: Record<DesktopKey, string> = {
  "tray.show": "PlumeDrive を表示",
  "tray.parse": "高速解析（ウィンドウを表示）",
  "tray.quit": "終了",
  "dialog.pickDir": "フォルダーを選択",
  "dialog.startupFailedTitle": "PlumeDrive - 起動失敗",
  "dialog.startupFailedMessage": "PlumeDrive のバックエンドコアサービスを起動できませんでした",
  "dialog.startupFailedDetail": "{detail}\n\n確認手順：\n1. リポジトリのルートで pnpm --filter @plumedrive/core build を実行して packages/core/dist/index.js を生成します。\n2. ソース開発モードでは tsx がインストールされているか確認します（pnpm install）。\n3. または環境変数 PLUME_CORE_ENTRY でビルド済みの core エントリを指定します。",
  "dialog.startupErrorTitle": "PlumeDrive - 起動エラー",
  "error.httpOnly": "セキュリティのため、http/https リンクのみ開けます",
  "login.titleSave": "{name} にログイン - 認証情報は自動で保存されます",
  "login.titleCapture": "{name} にログイン - 完了後に Cookie を自動取得します",
  "login.listening": "ログイン状態を監視しています",
  "login.timeout": "ログインがタイムアウトしました。もう一度お試しください。",
  "login.capturedReading": "ログイン情報を検出しました。読み込み中…",
  "login.verifyingSaving": "ログイン情報を検証して保存しています…",
  "login.loginSuccess": "ログインに成功し、認証情報を安全に保存しました",
  "login.importFailed": "読み込みに失敗しました：{message}",
  "login.detectedConfirming": "ログインを検出しました。確認中…",
  "login.readingCreds": "ログイン情報を読み込んでいます…",
  "login.readCookieFailed": "Cookie の読み取りに失敗しました。後でもう一度お試しください。",
  "login.notLoggedIn": "未ログインです：ゲスト状態か認証情報が不完全です。先にスキャンまたはアカウントでログインしてから完了を押してください。",
  "login.pageLoadFailed": "ページの読み込みに失敗しました：{error}。再読み込みまたは開き直してください。",
  "login.cancelled": "ログインがキャンセルされました",
  "login.createWindowFailed": "ログインウィンドウを作成できませんでした：{error}",
  "login.missingProvider": "ストレージの種類（provider）がありません",
  "login.invalidApiBase": "バックエンドのサービス URL が正しくないため、認証情報を保存できません",
  "login.noLoginUrl": "{name} の公式ログイン URL が見つかりません。バックエンド設定を確認するか、ログイン URL を手動で入力してください。",
  "login.loginFailedRetry": "ログインに失敗しました。もう一度お試しください。",
  "login.onlyHttpUrl": "http/https のログインページのみ対応しています",
  "login.customSite": "カスタムサイト",
  "login.noCookieCaptured": "Cookie が取得できませんでした",
  "login.unknownError": "不明なエラー",
  "login.saveIncomplete": "バックエンドから返されたアカウント情報が不完全です。もう一度お試しください。",
  "login.saveHttpFailed": "認証情報の保存に失敗しました（HTTP {status}）",
  "login.saveTimeout": "認証情報の保存がタイムアウトしました。ネットワークを確認して再試行してください。",
  "login.backendUnreachable": "バックエンドサービスに接続できません：{error}",
  "login.cookiePreview": "{count} 件の Cookie フィールドを取得しました{keyNote}（内容はマスク済み）",
  "login.cookieKeyNote": "（主要キー：{keys}）",
  "login.finishImport": "完了して取り込む",
  "login.reading": "読み込み中…",
};

const KO: Record<DesktopKey, string> = {
  "tray.show": "PlumeDrive 표시",
  "tray.parse": "빠른 분석 (창 표시)",
  "tray.quit": "종료",
  "dialog.pickDir": "폴더 선택",
  "dialog.startupFailedTitle": "PlumeDrive - 시작 실패",
  "dialog.startupFailedMessage": "PlumeDrive 백엔드 핵심 서비스를 시작할 수 없습니다",
  "dialog.startupFailedDetail": "{detail}\n\n확인 방법:\n1. 저장소 루트에서 pnpm --filter @plumedrive/core build를 실행해 packages/core/dist/index.js를 생성하세요.\n2. 소스 개발 모드라면 tsx가 설치되어 있는지 확인하세요(pnpm install).\n3. 또는 PLUME_CORE_ENTRY 환경 변수로 빌드된 core 진입점을 지정하세요.",
  "dialog.startupErrorTitle": "PlumeDrive - 시작 오류",
  "error.httpOnly": "보안상 http/https 링크만 열 수 있습니다",
  "login.titleSave": "{name} 로그인 - 자격 증명이 자동 저장됩니다",
  "login.titleCapture": "{name} 로그인 - 완료 후 Cookie를 자동으로 읽습니다",
  "login.listening": "로그인 상태를 감시하고 있습니다",
  "login.timeout": "로그인 시간이 초과되었습니다. 다시 시도해 주세요.",
  "login.capturedReading": "로그인 정보가 감지되었습니다. 읽는 중…",
  "login.verifyingSaving": "로그인 정보를 검증하고 저장하는 중…",
  "login.loginSuccess": "로그인에 성공했습니다. 자격 증명이 안전하게 저장되었습니다",
  "login.importFailed": "가져오기 실패: {message}",
  "login.detectedConfirming": "로그인이 감지되었습니다. 확인 중…",
  "login.readingCreds": "로그인 정보를 읽는 중…",
  "login.readCookieFailed": "Cookie를 읽지 못했습니다. 잠시 후 다시 시도해 주세요.",
  "login.notLoggedIn": "아직 로그인되지 않았습니다: 게스트 상태이거나 정보가 불완전합니다. 먼저 로그인한 뒤 완료를 눌러주세요.",
  "login.pageLoadFailed": "페이지를 불러오지 못했습니다: {error}. 새로 고치거나 다시 여세요.",
  "login.cancelled": "로그인이 취소되었습니다",
  "login.createWindowFailed": "로그인 창을 만들 수 없습니다: {error}",
  "login.missingProvider": "드라이브 유형(provider)이 없습니다",
  "login.invalidApiBase": "백엔드 서비스 URL이 올바르지 않아 로그인 정보를 저장할 수 없습니다",
  "login.noLoginUrl": "{name}의 공식 로그인 주소를 찾을 수 없습니다. 백엔드 설정을 확인하거나 로그인 URL을 직접 입력하세요.",
  "login.loginFailedRetry": "로그인에 실패했습니다. 다시 시도해 주세요.",
  "login.onlyHttpUrl": "http/https 로그인 페이지만 지원합니다",
  "login.customSite": "사용자 지정 사이트",
  "login.noCookieCaptured": "Cookie를 가져오지 못했습니다",
  "login.unknownError": "알 수 없는 오류",
  "login.saveIncomplete": "백엔드에서 반환한 계정 정보가 불완전합니다. 다시 시도해 주세요.",
  "login.saveHttpFailed": "자격 증명 저장 실패 (HTTP {status})",
  "login.saveTimeout": "자격 증명 저장 시간이 초과되었습니다. 네트워크를 확인 후 다시 시도하세요.",
  "login.backendUnreachable": "백엔드 서비스에 연결할 수 없습니다: {error}",
  "login.cookiePreview": "Cookie 항목 {count}개를 읽었습니다{keyNote}. 실제 값은 숨김 처리되었습니다",
  "login.cookieKeyNote": " (핵심 키: {keys})",
  "login.finishImport": "완료 후 가져오기",
  "login.reading": "읽는 중…",
};

const ES: Record<DesktopKey, string> = {
  "tray.show": "Mostrar PlumeDrive",
  "tray.parse": "Análisis rápido (mostrar ventana)",
  "tray.quit": "Salir",
  "dialog.pickDir": "Elegir carpeta",
  "dialog.startupFailedTitle": "PlumeDrive - Error al iniciar",
  "dialog.startupFailedMessage": "No se pudo iniciar el servicio principal de PlumeDrive",
  "dialog.startupFailedDetail": "{detail}\n\nSolución de problemas:\n1. Ejecuta pnpm --filter @plumedrive/core build en la raíz del proyecto para generar packages/core/dist/index.js;\n2. En modo desarrollo desde código fuente, asegúrate de tener tsx instalado (pnpm install);\n3. O usa la variable de entorno PLUME_CORE_ENTRY para indicar un punto de entrada compilado del core.",
  "dialog.startupErrorTitle": "PlumeDrive - Error de inicio",
  "error.httpOnly": "Por seguridad, solo se permiten enlaces http/https",
  "login.titleSave": "Iniciar sesión en {name} - Las credenciales se guardan solas",
  "login.titleCapture": "Iniciar sesión en {name} - Cookie leída al terminar",
  "login.listening": "Escuchando el estado de inicio de sesión",
  "login.timeout": "Tiempo de inicio de sesión agotado. Inténtalo de nuevo.",
  "login.capturedReading": "Credenciales detectadas, leyendo…",
  "login.verifyingSaving": "Verificando y guardando credenciales…",
  "login.loginSuccess": "Sesión iniciada. Credenciales guardadas con seguridad.",
  "login.importFailed": "Error al importar: {message}",
  "login.detectedConfirming": "Sesión detectada, confirmando…",
  "login.readingCreds": "Leyendo credenciales de sesión…",
  "login.readCookieFailed": "No se pudieron leer las cookies. Inténtalo más tarde.",
  "login.notLoggedIn": "Aún sin iniciar sesión: estás en modo invitado o faltan datos. Inicia sesión y luego pulsa Listo.",
  "login.pageLoadFailed": "No se pudo cargar la página: {error}. Recarga o vuelve a abrirla.",
  "login.cancelled": "Inicio de sesión cancelado",
  "login.createWindowFailed": "No se pudo crear la ventana de inicio: {error}",
  "login.missingProvider": "Falta el tipo de nube (provider)",
  "login.invalidApiBase": "URL del servicio no válida; no se pueden guardar las credenciales",
  "login.noLoginUrl": "No se encontró la URL oficial de acceso a {name}. Revisa la configuración o escribe una URL manualmente.",
  "login.loginFailedRetry": "Falló el inicio de sesión. Inténtalo de nuevo.",
  "login.onlyHttpUrl": "Solo se admiten páginas de inicio http/https",
  "login.customSite": "Sitio personalizado",
  "login.noCookieCaptured": "No se capturaron cookies",
  "login.unknownError": "Error desconocido",
  "login.saveIncomplete": "El servidor devolvió datos de cuenta incompletos. Inténtalo otra vez.",
  "login.saveHttpFailed": "Error al guardar credenciales (HTTP {status})",
  "login.saveTimeout": "Tiempo agotado al guardar credenciales. Revisa tu red y reintenta.",
  "login.backendUnreachable": "No se puede conectar con el servidor: {error}",
  "login.cookiePreview": "Campos de Cookie capturados: {count}{keyNote}; contenido oculto",
  "login.cookieKeyNote": " (claves principales: {keys})",
  "login.finishImport": "Listo e importar",
  "login.reading": "Leyendo…",
};

const FR: Record<DesktopKey, string> = {
  "tray.show": "Afficher PlumeDrive",
  "tray.parse": "Analyse rapide (afficher la fenêtre)",
  "tray.quit": "Quitter",
  "dialog.pickDir": "Choisir un dossier",
  "dialog.startupFailedTitle": "PlumeDrive - Échec du démarrage",
  "dialog.startupFailedMessage": "Impossible de démarrer le service principal de PlumeDrive",
  "dialog.startupFailedDetail": "{detail}\n\nDépannage :\n1. Exécutez pnpm --filter @plumedrive/core build à la racine du projet pour générer packages/core/dist/index.js ;\n2. En mode développement source, vérifiez que tsx est installé (pnpm install) ;\n3. Ou définissez la variable d'environnement PLUME_CORE_ENTRY sur un point d'entrée core compilé.",
  "dialog.startupErrorTitle": "PlumeDrive - Erreur de démarrage",
  "error.httpOnly": "Pour des raisons de sécurité, seuls les liens http/https sont autorisés",
  "login.titleSave": "Connexion à {name} - Identifiants enregistrés automatiquement",
  "login.titleCapture": "Connexion à {name} - Cookie lue automatiquement à la fin",
  "login.listening": "Écoute de l'état de connexion",
  "login.timeout": "Délai de connexion dépassé. Veuillez réessayer.",
  "login.capturedReading": "Identifiants détectés, lecture…",
  "login.verifyingSaving": "Vérification et enregistrement des identifiants…",
  "login.loginSuccess": "Connecté. Identifiants enregistrés en toute sécurité.",
  "login.importFailed": "Échec de l'import : {message}",
  "login.detectedConfirming": "Connexion détectée, confirmation…",
  "login.readingCreds": "Lecture des identifiants de connexion…",
  "login.readCookieFailed": "Impossible de lire les cookies. Veuillez réessayer plus tard.",
  "login.notLoggedIn": "Pas encore connecté : mode invité ou identifiants incomplets. Connectez-vous d'abord, puis cliquez sur Terminé.",
  "login.pageLoadFailed": "Échec du chargement de la page : {error}. Rechargez ou rouvrez-la.",
  "login.cancelled": "Connexion annulée",
  "login.createWindowFailed": "Impossible de créer la fenêtre de connexion : {error}",
  "login.missingProvider": "Type de cloud (provider) manquant",
  "login.invalidApiBase": "Adresse du service invalide ; impossible d'enregistrer les identifiants",
  "login.noLoginUrl": "URL officielle de connexion à {name} introuvable. Vérifiez la configuration ou saisissez une URL manuellement.",
  "login.loginFailedRetry": "Échec de la connexion. Veuillez réessayer.",
  "login.onlyHttpUrl": "Seules les pages de connexion http/https sont prises en charge",
  "login.customSite": "Site personnalisé",
  "login.noCookieCaptured": "Aucune cookie capturée",
  "login.unknownError": "Erreur inconnue",
  "login.saveIncomplete": "Informations de compte incomplètes renvoyées par le serveur. Réessayez.",
  "login.saveHttpFailed": "Échec de l'enregistrement des identifiants (HTTP {status})",
  "login.saveTimeout": "Délai dépassé lors de l'enregistrement. Vérifiez le réseau et réessayez.",
  "login.backendUnreachable": "Impossible de joindre le service : {error}",
  "login.cookiePreview": "Champs Cookie capturés : {count}{keyNote} ; contenu masqué",
  "login.cookieKeyNote": " (clés principales : {keys})",
  "login.finishImport": "Terminer et importer",
  "login.reading": "Lecture…",
};

const DE: Record<DesktopKey, string> = {
  "tray.show": "PlumeDrive anzeigen",
  "tray.parse": "Schnellanalyse (Fenster anzeigen)",
  "tray.quit": "Beenden",
  "dialog.pickDir": "Ordner auswählen",
  "dialog.startupFailedTitle": "PlumeDrive – Start fehlgeschlagen",
  "dialog.startupFailedMessage": "Der PlumeDrive-Kern-Dienst konnte nicht gestartet werden",
  "dialog.startupFailedDetail": "{detail}\n\nFehlerbehebung:\n1. Führen Sie im Projektstamm pnpm --filter @plumedrive/core build aus, um packages/core/dist/index.js zu erzeugen;\n2. Prüfen Sie im Quell-Entwicklungsmodus, ob tsx installiert ist (pnpm install);\n3. Oder geben Sie über die Umgebungsvariable PLUME_CORE_ENTRY einen kompilierten Core-Einstieg an.",
  "dialog.startupErrorTitle": "PlumeDrive – Startfehler",
  "error.httpOnly": "Aus Sicherheitsgründen sind nur http/https-Links erlaubt",
  "login.titleSave": "Bei {name} anmelden – Zugangsdaten werden automatisch gespeichert",
  "login.titleCapture": "Bei {name} anmelden – Cookie wird nach Abschluss gelesen",
  "login.listening": "Anmeldestatus wird überwacht",
  "login.timeout": "Anmelde-Zeitlimit überschritten. Bitte erneut versuchen.",
  "login.capturedReading": "Anmeldedaten erkannt, werden gelesen…",
  "login.verifyingSaving": "Anmeldedaten werden geprüft und gespeichert…",
  "login.loginSuccess": "Angemeldet. Zugangsdaten sicher gespeichert.",
  "login.importFailed": "Import fehlgeschlagen: {message}",
  "login.detectedConfirming": "Anmeldung erkannt, wird bestätigt…",
  "login.readingCreds": "Anmeldedaten werden gelesen…",
  "login.readCookieFailed": "Cookies konnten nicht gelesen werden. Bitte später erneut versuchen.",
  "login.notLoggedIn": "Noch nicht angemeldet: Gastmodus oder unvollständige Daten. Bitte zuerst anmelden und dann auf Fertig klicken.",
  "login.pageLoadFailed": "Seite konnte nicht geladen werden: {error}. Neu laden oder erneut öffnen.",
  "login.cancelled": "Anmeldung abgebrochen",
  "login.createWindowFailed": "Anmeldefenster konnte nicht erstellt werden: {error}",
  "login.missingProvider": "Cloud-Typ (Provider) fehlt",
  "login.invalidApiBase": "Ungültige Backend-Adresse; Anmeldedaten können nicht gespeichert werden",
  "login.noLoginUrl": "Offizielle Login-URL für {name} nicht gefunden. Bitte Backend-Einstellungen prüfen oder URL manuell eingeben.",
  "login.loginFailedRetry": "Anmeldung fehlgeschlagen. Bitte erneut versuchen.",
  "login.onlyHttpUrl": "Nur http/https-Anmeldeseiten werden unterstützt",
  "login.customSite": "Benutzerdefinierte Website",
  "login.noCookieCaptured": "Keine Cookies erfasst",
  "login.unknownError": "Unbekannter Fehler",
  "login.saveIncomplete": "Backend lieferte unvollständige Kontodaten. Bitte erneut versuchen.",
  "login.saveHttpFailed": "Zugangsdaten konnten nicht gespeichert werden (HTTP {status})",
  "login.saveTimeout": "Zeitlimit beim Speichern überschritten. Netzwerk prüfen und erneut versuchen.",
  "login.backendUnreachable": "Backend-Dienst nicht erreichbar: {error}",
  "login.cookiePreview": "Erfasste Cookie-Felder: {count}{keyNote}; Inhalte maskiert",
  "login.cookieKeyNote": " (Schlüsselwerte: {keys})",
  "login.finishImport": "Fertig & importieren",
  "login.reading": "Lesen…",
};

const RU: Record<DesktopKey, string> = {
  "tray.show": "Показать PlumeDrive",
  "tray.parse": "Быстрый разбор (показать окно)",
  "tray.quit": "Выход",
  "dialog.pickDir": "Выбор папки",
  "dialog.startupFailedTitle": "PlumeDrive — ошибка запуска",
  "dialog.startupFailedMessage": "Не удалось запустить основной сервис PlumeDrive",
  "dialog.startupFailedDetail": "{detail}\n\nЧто проверить:\n1. Выполните в корне проекта pnpm --filter @plumedrive/core build, чтобы создать packages/core/dist/index.js;\n2. В режиме исходного кода убедитесь, что установлен tsx (pnpm install);\n3. Либо укажите путь к собранной точке входа core в переменной окружения PLUME_CORE_ENTRY.",
  "dialog.startupErrorTitle": "PlumeDrive — сбой запуска",
  "error.httpOnly": "В целях безопасности разрешены только ссылки http/https",
  "login.titleSave": "Вход в {name} — данные сохранятся автоматически",
  "login.titleCapture": "Вход в {name} — Cookie считается автоматически по завершении",
  "login.listening": "Ожидание входа в аккаунт",
  "login.timeout": "Время входа истекло. Повторите попытку.",
  "login.capturedReading": "Данные входа обнаружены, чтение…",
  "login.verifyingSaving": "Проверка и сохранение данных входа…",
  "login.loginSuccess": "Вход выполнен. Данные надёжно сохранены.",
  "login.importFailed": "Ошибка импорта: {message}",
  "login.detectedConfirming": "Вход обнаружен, подтверждение…",
  "login.readingCreds": "Чтение данных входа…",
  "login.readCookieFailed": "Не удалось прочитать Cookie. Повторите попытку позже.",
  "login.notLoggedIn": "Вы ещё не вошли: гостевой режим или неполные данные. Сначала войдите, затем нажмите «Готово».",
  "login.pageLoadFailed": "Не удалось загрузить страницу: {error}. Обновите или откройте заново.",
  "login.cancelled": "Вход отменён",
  "login.createWindowFailed": "Не удалось создать окно входа: {error}",
  "login.missingProvider": "Не указан тип облака (provider)",
  "login.invalidApiBase": "Неверный адрес сервиса; невозможно сохранить данные входа",
  "login.noLoginUrl": "Не найден официальный адрес входа {name}. Проверьте настройки облака или введите URL вручную.",
  "login.loginFailedRetry": "Вход не удался. Повторите попытку.",
  "login.onlyHttpUrl": "Поддерживаются только страницы входа http/https",
  "login.customSite": "Свой сайт",
  "login.noCookieCaptured": "Cookie не получены",
  "login.unknownError": "Неизвестная ошибка",
  "login.saveIncomplete": "Сервер вернул неполные сведения об аккаунте. Повторите попытку.",
  "login.saveHttpFailed": "Не удалось сохранить данные входа (HTTP {status})",
  "login.saveTimeout": "Истекло время сохранения данных. Проверьте сеть и повторите.",
  "login.backendUnreachable": "Не удаётся связаться с сервисом: {error}",
  "login.cookiePreview": "Прочитано полей Cookie: {count}{keyNote}; значения скрыты",
  "login.cookieKeyNote": " (ключевые поля: {keys})",
  "login.finishImport": "Готово и импортировать",
  "login.reading": "Чтение…",
};

const PT_BR: Record<DesktopKey, string> = {
  "tray.show": "Mostrar PlumeDrive",
  "tray.parse": "Análise rápida (mostrar janela)",
  "tray.quit": "Sair",
  "dialog.pickDir": "Escolher pasta",
  "dialog.startupFailedTitle": "PlumeDrive - Falha ao iniciar",
  "dialog.startupFailedMessage": "Não foi possível iniciar o serviço principal do PlumeDrive",
  "dialog.startupFailedDetail": "{detail}\n\nComo resolver:\n1. Rode pnpm --filter @plumedrive/core build na raiz do projeto para gerar packages/core/dist/index.js;\n2. No modo de desenvolvimento pelo código-fonte, confira se o tsx está instalado (pnpm install);\n3. Ou use a variável de ambiente PLUME_CORE_ENTRY apontando para a entrada compilada do core.",
  "dialog.startupErrorTitle": "PlumeDrive - Erro ao iniciar",
  "error.httpOnly": "Por segurança, só é permitido abrir links http/https",
  "login.titleSave": "Entrar em {name} - Credenciais salvas automaticamente",
  "login.titleCapture": "Entrar em {name} - Cookie lida automaticamente ao concluir",
  "login.listening": "Monitorando o status de login",
  "login.timeout": "Tempo de login esgotado. Tente novamente.",
  "login.capturedReading": "Credenciais detectadas, lendo…",
  "login.verifyingSaving": "Verificando e salvando credenciais de login…",
  "login.loginSuccess": "Login feito. Credenciais salvas com segurança.",
  "login.importFailed": "Falha ao importar: {message}",
  "login.detectedConfirming": "Login detectado, confirmando…",
  "login.readingCreds": "Lendo credenciais de login…",
  "login.readCookieFailed": "Falha ao ler cookies. Tente novamente mais tarde.",
  "login.notLoggedIn": "Ainda não entrou: modo visitante ou dados incompletos. Faça login primeiro e depois clique em Concluído.",
  "login.pageLoadFailed": "Falha ao carregar a página: {error}. Recarregue ou abra de novo.",
  "login.cancelled": "Login cancelado",
  "login.createWindowFailed": "Não foi possível criar a janela de login: {error}",
  "login.missingProvider": "Faltou o tipo de nuvem (provider)",
  "login.invalidApiBase": "Endereço do serviço inválido; não é possível salvar credenciais",
  "login.noLoginUrl": "URL oficial de login do {name} não encontrada. Verifique as configurações ou digite uma URL manualmente.",
  "login.loginFailedRetry": "Login falhou. Tente novamente.",
  "login.onlyHttpUrl": "Só são aceitas páginas de login http/https",
  "login.customSite": "Site personalizado",
  "login.noCookieCaptured": "Nenhuma Cookie capturada",
  "login.unknownError": "Erro desconhecido",
  "login.saveIncomplete": "O servidor devolveu informações incompletas da conta. Tente de novo.",
  "login.saveHttpFailed": "Falha ao salvar credenciais (HTTP {status})",
  "login.saveTimeout": "Tempo esgotado ao salvar credenciais. Verifique a rede e tente de novo.",
  "login.backendUnreachable": "Não foi possível conectar ao serviço: {error}",
  "login.cookiePreview": "Campos de Cookie capturados: {count}{keyNote}; valores ocultos",
  "login.cookieKeyNote": " (chaves principais: {keys})",
  "login.finishImport": "Concluir e importar",
  "login.reading": "Lendo…",
};

export const DESKTOP_STRINGS: Record<DesktopLocale, Record<DesktopKey, string>> = {
  "zh-CN": ZH,
  "zh-TW": ZH_TW,
  en: EN,
  ja: JA,
  ko: KO,
  es: ES,
  fr: FR,
  de: DE,
  ru: RU,
  "pt-BR": PT_BR,
};

let activeDesktopLocale: DesktopLocale = "zh-CN";

export function getDesktopLocale(): DesktopLocale {
  return activeDesktopLocale;
}

export function setDesktopLocale(value: unknown): DesktopLocale {
  const next = normalizeDesktopLocale(value) || activeDesktopLocale;
  activeDesktopLocale = next;
  return next;
}

export function translateDesktop(locale: DesktopLocale, key: DesktopKey, params?: DesktopParams): string {
  const dict = DESKTOP_STRINGS[locale] || ZH;
  const template = dict[key] ?? EN[key] ?? ZH[key] ?? key;
  return interpolate(template, params);
}

/** 用当前桌面壳激活语言翻译 */
export function dt(key: DesktopKey, params?: DesktopParams): string {
  return translateDesktop(activeDesktopLocale, key, params);
}

const PROVIDER_INTL_NAMES: Record<string, string> = {
  quark: "Quark",
  baidu: "Baidu",
  aliyun: "Alipan",
  pan123: "123Pan",
  pan115: "115",
  xunlei: "Xunlei",
  uc: "UC",
  aligo: "Tianyi",
  c139: "139 Cloud",
  lanzou: "Lanzou",
  ilanzou: "iLanzou",
  guangya: "Guangya",
  gdrive: "Google Drive",
  onedrive: "OneDrive",
  openlist: "OpenList",
  webdav: "WebDAV",
  direct: "Direct",
};

const PROVIDER_ZH_TW_NAMES: Record<string, string> = {
  quark: "夸克",
  baidu: "百度",
  aliyun: "阿里雲盤",
  pan123: "123雲盤",
  pan115: "115",
  xunlei: "迅雷",
  uc: "UC",
  aligo: "天翼雲盤",
  c139: "139雲盤",
  lanzou: "藍奏雲",
  ilanzou: "iLanzou",
  guangya: "光鴨",
  gdrive: "Google Drive",
  onedrive: "OneDrive",
  openlist: "OpenList",
  webdav: "WebDAV",
  direct: "直鏈",
};

/** 桌面壳登录窗口的网盘显示名：简体中文保留原文，繁體映射繁中，其它语言使用国际品牌名。 */
export function localizedDesktopProviderName(id: string, fallback: string | undefined, locale: DesktopLocale = activeDesktopLocale): string {
  if (locale === "zh-CN" && fallback?.trim()) return fallback;
  const mapped = (locale === "zh-TW" ? PROVIDER_ZH_TW_NAMES : PROVIDER_INTL_NAMES)[id];
  if (mapped) return mapped;
  if (fallback?.trim() && (locale === "zh-CN" || !/[\u4e00-\u9fff]/.test(fallback))) return fallback;
  return id;
}

const DESKTOP_BACKEND_PREFIXES: Record<DesktopLocale, string> = {
  "zh-CN": "",
  "zh-TW": "伺服器訊息：",
  en: "Server message: ",
  ja: "サーバーからのメッセージ：",
  ko: "서버 메시지: ",
  es: "Mensaje del servidor: ",
  fr: "Message du serveur : ",
  de: "Servermeldung: ",
  ru: "Сообщение сервера: ",
  "pt-BR": "Mensagem do servidor: ",
};

/** 后端动态中文错误在非简体中文桌面登录窗口中的原文标识 */
export function dtBackend(message: string | null | undefined): string {
  const text = typeof message === "string" ? message : "";
  if (!text || activeDesktopLocale === "zh-CN" || !/[\u4e00-\u9fff]/.test(text)) return text;
  for (const prefix of Object.values(DESKTOP_BACKEND_PREFIXES)) {
    if (prefix && text.startsWith(prefix)) return text;
  }
  return `${DESKTOP_BACKEND_PREFIXES[activeDesktopLocale] || DESKTOP_BACKEND_PREFIXES.en}${text}`;
}
