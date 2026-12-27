/**
 * 在线更新卡片的已知枚举/阶段/错误本地化，以及未知后端文本标识。
 * zh-CN 始终保留后端原文；其它语言对已知文案本地化，动态未知中文走 backendText 标识。
 * License: AGPL-3.0-or-later
 */
import { interpolate, type Locale } from "./core";
import { BACKEND_TEXT_PREFIXES, localizedBackendText } from "./backendText";

type L10n = Record<Locale, string>;

const AUTO_REASON: Record<string, L10n> = {
  installed: {
    "zh-CN": "当前为安装版布局，暂不支持一键自更新。请前往 GitHub Releases 下载新版安装包覆盖安装（账号与设置保存在用户数据目录，不受影响）。",
    "zh-TW": "目前為安裝版佈局，暫不支援一鍵自更新。請前往 GitHub Releases 下載新版安裝套件覆蓋安裝（帳號與設定儲存在使用者資料目錄，不受影響）。",
    en: "Installed layout does not support one-click self-update. Download the new installer from GitHub Releases and install over it (accounts and settings stay in the user data folder and are unaffected).",
    ja: "インストール版レイアウトのため、ワンクリック自己更新には対応していません。GitHub Releases から新しいインストーラーをダウンロードして上書きインストールしてください（アカウントと設定はユーザーデータフォルダーに保存され、影響を受けません）。",
    ko: "설치판 레이아웃은 원클릭 자체 업데이트를 지원하지 않습니다. GitHub Releases에서 새 설치 프로그램을 내려받아 덮어 설치하세요(계정과 설정은 사용자 데이터 폴더에 저장되며 영향을 받지 않습니다).",
    es: "La versión instalada no admite autoatualización en un clic. Descarga el nuevo instalador desde GitHub Releases e instálalo encima (las cuentas y ajustes quedan en la carpeta de datos del usuario y no se alteran).",
    fr: "La version installée ne prend pas en charge l'auto-mise à jour en un clic. Téléchargez le nouvel installateur depuis GitHub Releases et installez-le par-dessus (les comptes et réglages restent dans le dossier de données utilisateur, sans être modifiés).",
    de: "Die Installationsversion unterstützt kein Ein-Klick-Selbstupdate. Laden Sie den neuen Installer von GitHub Releases herunter und installieren Sie ihn darüber (Konten und Einstellungen bleiben im Benutzerdatenordner erhalten).",
    ru: "Установленная версия не поддерживает самостоятельное обновление в один клик. Скачайте новый установщик со страницы GitHub Releases и установите поверх (аккаунты и настройки хранятся в папке данных пользователя и не затрагиваются).",
    "pt-BR": "A versão instalada não oferece autoatualização em 1 clique. Baixe o novo instalador no GitHub Releases e instale por cima (as contas e configurações ficam na pasta de dados do usuário e não são alteradas).",
  },
  source: {
    "zh-CN": "当前为源码 / Web 服务模式，不会用便携包覆盖源码或 git 目录。请使用 git pull 更新源码，或前往 Releases 下载新版便携包。",
    "zh-TW": "目前為原始碼 / Web 服務模式，不會用可攜包覆蓋原始碼或 git 目錄。請使用 git pull 更新原始碼，或前往 Releases 下載新版可攜包。",
    en: "Source / web service mode never overwrites source or git directories with the portable package. Run git pull to update the source, or download the new portable package from Releases.",
    ja: "ソース / Web サービスモードでは、ポータブル版でソースや git ディレクトリを上書きしません。git pull でソースを更新するか、Releases から新しいポータブル版をダウンロードしてください。",
    ko: "소스 / Web 서비스 모드에서는 포터블 패키지로 소스나 git 디렉터리를 덮어쓰지 않습니다. git pull로 소스를 업데이트하거나 Releases에서 새 포터블 패키지를 내려받으세요.",
    es: "El modo código fuente / servicio web no sobrescribe el código ni el directorio git con el paquete portátil. Ejecuta git pull para actualizar el código o descarga el nuevo paquete portátil en Releases.",
    fr: "Le mode source / service web n'écrase jamais le code source ni le dossier git avec le paquet portable. Lancez git pull pour mettre à jour le code, ou téléchargez le nouveau paquet portable depuis Releases.",
    de: "Im Quellcode- / Webdienstmodus wird das Quell- oder git-Verzeichnis niemals mit dem Portabelpaket überschrieben. Führen Sie git pull aus oder laden Sie das neue Portabelpaket von Releases herunter.",
    ru: "В режиме исходного кода / веб-сервиса портативный пакет никогда не перезаписывает исходники или каталог git. Выполните git pull или скачайте новый портативный пакет со страницы Releases.",
    "pt-BR": "O modo código-fonte / serviço web nunca sobrescreve o código ou o diretório git com o pacote portátil. Rode git pull para atualizar o código ou baixe o novo pacote portátil em Releases.",
  },
  dev: {
    "zh-CN": "当前为开发运行模式，不会自动替换程序文件。请使用 git pull 更新源码后重新构建。",
    "zh-TW": "目前為開發執行模式，不會自動替換程式檔案。請使用 git pull 更新原始碼後重新建置。",
    en: "Development mode does not replace program files automatically. Run git pull to update the source, then rebuild.",
    ja: "開発実行モードではプログラムファイルを自動置換しません。git pull でソースを更新してから再ビルドしてください。",
    ko: "개발 실행 모드에서는 프로그램 파일을 자동으로 교체하지 않습니다. git pull로 소스를 업데이트한 뒤 다시 빌드하세요.",
    es: "El modo de desarrollo no reemplaza los archivos del programa automáticamente. Ejecuta git pull para actualizar el código y vuelve a compilar.",
    fr: "Le mode développement ne remplace pas automatiquement les fichiers du programme. Lancez git pull pour mettre à jour le code, puis reconstruisez.",
    de: "Im Entwicklungsmodus werden Programmdateien nicht automatisch ersetzt. Führen Sie git pull aus und bauen Sie danach neu.",
    ru: "В режиме разработки файлы программы не заменяются автоматически. Выполните git pull, затем пересоберите проект.",
    "pt-BR": "O modo de desenvolvimento não substitui os arquivos do programa automaticamente. Rode git pull para atualizar o código e compile novamente.",
  },
  unsupported: {
    "zh-CN": "当前运行环境不支持一键自更新，请前往 GitHub Releases 页面手动下载新版。",
    "zh-TW": "目前執行環境不支援一鍵自更新，請前往 GitHub Releases 頁面手動下載新版。",
    en: "This environment does not support one-click self-update. Download the new version manually from GitHub Releases.",
    ja: "この実行環境はワンクリック自己更新に対応していません。GitHub Releases から新しいバージョンを手動でダウンロードしてください。",
    ko: "현재 실행 환경은 원클릭 자체 업데이트를 지원하지 않습니다. GitHub Releases에서 새 버전을 직접 내려받으세요.",
    es: "Este entorno no admite autoatualización en un clic. Descarga la nueva versión manualmente desde GitHub Releases.",
    fr: "Cet environnement ne prend pas en charge l'auto-mise à jour en un clic. Téléchargez la nouvelle version manuellement depuis GitHub Releases.",
    de: "Diese Umgebung unterstützt kein Ein-Klick-Selbstupdate. Laden Sie die neue Version manuell von GitHub Releases herunter.",
    ru: "Эта среда не поддерживает самостоятельное обновление в один клик. Скачайте новую версию вручную со страницы GitHub Releases.",
    "pt-BR": "Este ambiente não oferece autoatualização em 1 clique. Baixe a nova versão manualmente no GitHub Releases.",
  },
};

const SOURCE_LABEL: Record<string, L10n> = {
  officialApi: {
    "zh-CN": "GitHub 官方接口",
    "zh-TW": "GitHub 官方 API",
    en: "GitHub official API",
    ja: "GitHub 公式 API",
    ko: "GitHub 공식 API",
    es: "API oficial de GitHub",
    fr: "API officielle GitHub",
    de: "Offizielle GitHub-API",
    ru: "Официальный API GitHub",
    "pt-BR": "API oficial do GitHub",
  },
  officialWeb: {
    "zh-CN": "GitHub 官方网页（API 限流/直连自动切换）",
    "zh-TW": "GitHub 官方網頁（API 限流/直連自動切換）",
    en: "GitHub official Release page (auto-switch on API rate limits/direct access)",
    ja: "GitHub 公式リリースページ（API 制限/直接接続を自動切替）",
    ko: "GitHub 공식 Release 페이지(API 제한/직접 연결 자동 전환)",
    es: "Página oficial de Releases de GitHub (cambio automático por límite de API/conexión directa)",
    fr: "Page officielle Releases de GitHub (bascule auto en cas de limite API/accès direct)",
    de: "Offizielle GitHub-Release-Seite (automatischer Wechsel bei API-Limit/direktem Zugriff)",
    ru: "Официальная страница Releases GitHub (автопереключение при лимите API/прямом доступе)",
    "pt-BR": "Página oficial de Releases do GitHub (troca automática em limite de API/acesso direto)",
  },
  mirrorCross: {
    "zh-CN": "镜像元数据交叉核对（{hosts}）",
    "zh-TW": "鏡像中繼資料交叉核對（{hosts}）",
    en: "Mirror metadata cross-check ({hosts})",
    ja: "ミラーメタデータの相互照合（{hosts}）",
    ko: "미러 메타데이터 교차 검증({hosts})",
    es: "Verificación cruzada de metadatos en espejos ({hosts})",
    fr: "Vérification croisée des métadonnées des miroirs ({hosts})",
    de: "Abgleich der Mirror-Metadaten ({hosts})",
    ru: "Перекрёстная сверка метаданных зеркал ({hosts})",
    "pt-BR": "Verificação cruzada de metadados em espelhos ({hosts})",
  },
};

const SOURCE_NAME: Record<string, L10n> = {
  officialDirect: {
    "zh-CN": "GitHub 官方直连",
    "zh-TW": "GitHub 官方直連",
    en: "GitHub official direct",
    ja: "GitHub 公式直接接続",
    ko: "GitHub 공식 직접 연결",
    es: "GitHub oficial directo",
    fr: "GitHub officiel direct",
    de: "GitHub offiziell direkt",
    ru: "Официальный GitHub напрямую",
    "pt-BR": "GitHub oficial direto",
  },
  officialDirectPs: {
    "zh-CN": "GitHub 官方直连（PowerShell 系统代理）",
    "zh-TW": "GitHub 官方直連（PowerShell 系統代理）",
    en: "GitHub official direct (PowerShell system proxy)",
    ja: "GitHub 公式直接接続（PowerShell システムプロキシ）",
    ko: "GitHub 공식 직접 연결(PowerShell 시스템 프록시)",
    es: "GitHub oficial directo (proxy del sistema PowerShell)",
    fr: "GitHub officiel direct (proxy système PowerShell)",
    de: "GitHub offiziell direkt (PowerShell-Systemproxy)",
    ru: "Официальный GitHub напрямую (системный прокси PowerShell)",
    "pt-BR": "GitHub oficial direto (proxy do sistema PowerShell)",
  },
  mirror: {
    "zh-CN": "镜像源",
    "zh-TW": "鏡像來源",
    en: "Mirror source",
    ja: "ミラー取得元",
    ko: "미러 소스",
    es: "Fuente espejo",
    fr: "Source miroir",
    de: "Mirror-Quelle",
    ru: "Зеркальный источник",
    "pt-BR": "Fonte espelho",
  },
};

const STAGE: Record<string, L10n> = {
  fetching: {
    "zh-CN": "正在获取最新版本信息（自动切换官方/镜像源）…",
    "zh-TW": "正在取得最新版本資訊（自動切換官方/鏡像來源）…",
    en: "Fetching latest version info (auto-switching official/mirror sources)…",
    ja: "最新バージョン情報を取得しています（公式/ミラー取得元を自動切替）…",
    ko: "최신 버전 정보를 가져오는 중입니다(공식/미러 소스 자동 전환)…",
    es: "Obteniendo información de la última versión (cambio automático entre fuentes oficiales y espejos)…",
    fr: "Récupération des informations de la dernière version (bascule automatique entre sources officielles et miroirs)…",
    de: "Neueste Versionsinformationen werden abgerufen (automatischer Wechsel zwischen offiziellen Quellen und Mirrors)…",
    ru: "Получение сведений о последней версии (автопереключение официальных источников и зеркал)…",
    "pt-BR": "Obtendo informações da versão mais recente (troca automática entre fontes oficiais e espelhos)…",
  },
  downloadingAsset: {
    "zh-CN": "正在下载 {name}…",
    "zh-TW": "正在下載 {name}…",
    en: "Downloading {name}…",
    ja: "{name} をダウンロードしています…",
    ko: "{name} 다운로드 중…",
    es: "Descargando {name}…",
    fr: "Téléchargement de {name}…",
    de: "{name} wird heruntergeladen…",
    ru: "Загрузка {name}…",
    "pt-BR": "Baixando {name}…",
  },
  verifyingPackage: {
    "zh-CN": "正在校验更新包完整性（SHA-256）…",
    "zh-TW": "正在驗證更新套件完整性（SHA-256）…",
    en: "Verifying update package integrity (SHA-256)…",
    ja: "更新パッケージの整合性を検証しています（SHA-256）…",
    ko: "업데이트 패키지 무결성을 검증하는 중입니다(SHA-256)…",
    es: "Verificando la integridad del paquete (SHA-256)…",
    fr: "Vérification de l'intégrité du paquet (SHA-256)…",
    de: "Integrität des Update-Pakets wird geprüft (SHA-256)…",
    ru: "Проверка целостности пакета обновления (SHA-256)…",
    "pt-BR": "Verificando a integridade do pacote (SHA-256)…",
  },
  extracting: {
    "zh-CN": "正在解压并核对版本…",
    "zh-TW": "正在解壓並核對版本…",
    en: "Extracting and checking version…",
    ja: "展開してバージョンを確認しています…",
    ko: "압축을 풀고 버전을 확인하는 중…",
    es: "Extrayendo y comprobando la versión…",
    fr: "Extraction et vérification de la version…",
    de: "Entpacken und Version prüfen…",
    ru: "Распаковка и проверка версии…",
    "pt-BR": "Extraindo e conferindo a versão…",
  },
  ready: {
    "zh-CN": "更新包已就绪，即将重启 PlumeDrive 完成更新…",
    "zh-TW": "更新套件已就緒，即將重新啟動 PlumeDrive 完成更新…",
    en: "Update package is ready; restarting to finish the update…",
    ja: "更新パッケージの準備ができました。再起動して更新を完了します…",
    ko: "업데이트 패키지가 준비되었습니다. 재시작하여 업데이트를 완료합니다…",
    es: "El paquete está listo; reiniciando para completar la actualización…",
    fr: "Le paquet est prêt ; redémarrage pour terminer la mise à jour…",
    de: "Update-Paket ist bereit; Neustart zum Abschließen des Updates…",
    ru: "Пакет обновления готов; перезапуск для завершения обновления…",
    "pt-BR": "Pacote pronto; reiniciando para concluir a atualização…",
  },
  sourcePrefix: {
    "zh-CN": "源 {index}/{total} · {label}",
    "zh-TW": "來源 {index}/{total} · {label}",
    en: "Source {index}/{total} · {label}",
    ja: "取得元 {index}/{total} · {label}",
    ko: "소스 {index}/{total} · {label}",
    es: "Fuente {index}/{total} · {label}",
    fr: "Source {index}/{total} · {label}",
    de: "Quelle {index}/{total} · {label}",
    ru: "Источник {index}/{total} · {label}",
    "pt-BR": "Fonte {index}/{total} · {label}",
  },
  sourceLine: {
    "zh-CN": "{source}：{action}",
    "zh-TW": "{source}：{action}",
    en: "{source}: {action}",
    ja: "{source}：{action}",
    ko: "{source}: {action}",
    es: "{source}: {action}",
    fr: "{source} : {action}",
    de: "{source}: {action}",
    ru: "{source}: {action}",
    "pt-BR": "{source}: {action}",
  },
  proxy: {
    "zh-CN": "正在通过系统代理下载…",
    "zh-TW": "正在透過系統代理下載…",
    en: "Downloading via the system proxy…",
    ja: "システムプロキシ経由でダウンロードしています…",
    ko: "시스템 프록시를 통해 다운로드 중…",
    es: "Descargando mediante el proxy del sistema…",
    fr: "Téléchargement via le proxy système…",
    de: "Download über den Systemproxy…",
    ru: "Загрузка через системный прокси…",
    "pt-BR": "Baixando pelo proxy do sistema…",
  },
  connecting: {
    "zh-CN": "正在连接…",
    "zh-TW": "正在連線…",
    en: "Connecting…",
    ja: "接続しています…",
    ko: "연결 중…",
    es: "Conectando…",
    fr: "Connexion…",
    de: "Verbindung wird hergestellt…",
    ru: "Подключение…",
    "pt-BR": "Conectando…",
  },
  verifyingSha: {
    "zh-CN": "正在校验 SHA-256…",
    "zh-TW": "正在驗證 SHA-256…",
    en: "Verifying SHA-256…",
    ja: "SHA-256 を検証しています…",
    ko: "SHA-256 검증 중…",
    es: "Verificando SHA-256…",
    fr: "Vérification de SHA-256…",
    de: "SHA-256 wird geprüft…",
    ru: "Проверка SHA-256…",
    "pt-BR": "Verificando SHA-256…",
  },
  downloading: {
    "zh-CN": "正在下载更新包…",
    "zh-TW": "正在下載更新套件…",
    en: "Downloading update package…",
    ja: "更新パッケージをダウンロードしています…",
    ko: "업데이트 패키지 다운로드 중…",
    es: "Descargando el paquete de actualización…",
    fr: "Téléchargement du paquet de mise à jour…",
    de: "Update-Paket wird heruntergeladen…",
    ru: "Загрузка пакета обновления…",
    "pt-BR": "Baixando o pacote de atualização…",
  },
  hashOk: {
    "zh-CN": "SHA-256 校验通过（下载源：{label}）",
    "zh-TW": "SHA-256 驗證通過（下載來源：{label}）",
    en: "SHA-256 verified (source: {label})",
    ja: "SHA-256 検証合格（取得元：{label}）",
    ko: "SHA-256 검증 통과(소스: {label})",
    es: "SHA-256 verificado (origen: {label})",
    fr: "SHA-256 vérifié (source : {label})",
    de: "SHA-256 geprüft (Quelle: {label})",
    ru: "SHA-256 проверен (источник: {label})",
    "pt-BR": "SHA-256 verificado (origem: {label})",
  },
};

const ERROR: Record<string, L10n> = {
  emptyVersion: {
    "zh-CN": "GitHub 返回的版本号为空",
    "zh-TW": "GitHub 回傳的版本號為空",
    en: "GitHub returned an empty version number",
    ja: "GitHub が返したバージョン番号が空です",
    ko: "GitHub가 반환한 버전 번호가 비어 있습니다",
    es: "GitHub devolvió un número de versión vacío",
    fr: "GitHub a renvoyé un numéro de version vide",
    de: "GitHub hat eine leere Versionsnummer zurückgegeben",
    ru: "GitHub вернул пустой номер версии",
    "pt-BR": "O GitHub retornou um número de versão vazio",
  },
  officialEmpty: {
    "zh-CN": "官方 API 返回空版本号",
    "zh-TW": "官方 API 回傳空版本號",
    en: "The official API returned an empty version number",
    ja: "公式 API が空のバージョン番号を返しました",
    ko: "공식 API가 빈 버전 번호를 반환했습니다",
    es: "La API oficial devolvió un número de versión vacío",
    fr: "L'API officielle a renvoyé un numéro de version vide",
    de: "Die offizielle API hat eine leere Versionsnummer zurückgegeben",
    ru: "Официальный API вернул пустой номер версии",
    "pt-BR": "A API oficial retornou um número de versão vazio",
  },
  mirrorEmpty: {
    "zh-CN": "镜像 API 返回空版本号",
    "zh-TW": "鏡像 API 回傳空版本號",
    en: "The mirror API returned an empty version number",
    ja: "ミラー API が空のバージョン番号を返しました",
    ko: "미러 API가 빈 버전 번호를 반환했습니다",
    es: "La API espejo devolvió un número de versión vacío",
    fr: "L'API miroir a renvoyé un numéro de version vide",
    de: "Die Mirror-API hat eine leere Versionsnummer zurückgegeben",
    ru: "Зеркальный API вернул пустой номер версии",
    "pt-BR": "A API espelho retornou um número de versão vazio",
  },
  fetchFailed: {
    "zh-CN": "无法获取最新版本信息（官方接口/网页与镜像均不可达：{detail}）",
    "zh-TW": "無法取得最新版本資訊（官方 API/網頁與鏡像皆不可達：{detail}）",
    en: "Could not get the latest version info (official API/web and mirrors unreachable: {detail})",
    ja: "最新バージョン情報を取得できません（公式 API/ページとミラーに接続できません：{detail}）",
    ko: "최신 버전 정보를 가져올 수 없습니다(공식 API/페이지와 미러에 모두 연결 불가: {detail})",
    es: "No se pudo obtener la última versión (API/página oficial y espejos inaccesibles: {detail})",
    fr: "Impossible d'obtenir la dernière version (API/page officielle et miroirs inaccessibles : {detail})",
    de: "Neueste Versionsinformationen konnten nicht abgerufen werden (offizielle API/Webseite und Mirrors nicht erreichbar: {detail})",
    ru: "Не удалось получить сведения о последней версии (официальный API/сайт и зеркала недоступны: {detail})",
    "pt-BR": "Não foi possível obter a versão mais recente (API/página oficial e espelhos inacessíveis: {detail})",
  },
  connectFailed: {
    "zh-CN": "无法连接 GitHub 检查更新：{detail}",
    "zh-TW": "無法連線 GitHub 檢查更新：{detail}",
    en: "Could not connect to GitHub to check for updates: {detail}",
    ja: "GitHub に接続して更新を確認できません：{detail}",
    ko: "GitHub에 연결해 업데이트를 확인할 수 없습니다: {detail}",
    es: "No se pudo conectar con GitHub para buscar actualizaciones: {detail}",
    fr: "Impossible de se connecter à GitHub pour vérifier les mises à jour : {detail}",
    de: "Verbindung zu GitHub für die Updateprüfung fehlgeschlagen: {detail}",
    ru: "Не удалось подключиться к GitHub для проверки обновлений: {detail}",
    "pt-BR": "Não foi possível conectar ao GitHub para verificar atualizações: {detail}",
  },
  latest: {
    "zh-CN": "当前已是最新版本（{version}）",
    "zh-TW": "目前已是最新版本（{version}）",
    en: "Already up to date ({version})",
    ja: "すでに最新バージョンです（{version}）",
    ko: "이미 최신 버전입니다({version})",
    es: "Ya está actualizado ({version})",
    fr: "Déjà à jour ({version})",
    de: "Bereits aktuell ({version})",
    ru: "Уже установлена последняя версия ({version})",
    "pt-BR": "Já está atualizado ({version})",
  },
  noPackage: {
    "zh-CN": "该 Release 尚未上传 Windows 便携更新包，请稍后再试或前往 Releases 页面查看。",
    "zh-TW": "此 Release 尚未上傳 Windows 可攜更新套件，請稍後再試或前往 Releases 頁面查看。",
    en: "This release has no Windows portable update package yet. Try again later or check Releases.",
    ja: "この Release には Windows ポータブル更新パッケージがまだありません。後でもう一度試すか、Releases を確認してください。",
    ko: "이 Release에는 아직 Windows 포터블 업데이트 패키지가 없습니다. 잠시 후 다시 시도하거나 Releases를 확인하세요.",
    es: "Esta versión aún no tiene paquete portátil de Windows. Inténtalo más tarde o revisa Releases.",
    fr: "Cette release ne propose pas encore de paquet portable Windows. Réessayez plus tard ou consultez Releases.",
    de: "Für dieses Release wurde noch kein Windows-Portabelpaket hochgeladen. Später erneut versuchen oder Releases prüfen.",
    ru: "Для этого релиза ещё не загружен портативный пакет для Windows. Попробуйте позже или проверьте Releases.",
    "pt-BR": "Esta release ainda não tem pacote portátil para Windows. Tente de novo mais tarde ou veja em Releases.",
  },
  digestMissing: {
    "zh-CN": "未能获得可信的 SHA-256 摘要（官方源与镜像交叉核对不足），已拒绝安装，请前往 Releases 手动下载。",
    "zh-TW": "未能取得可信的 SHA-256 摘要（官方來源與鏡像交叉核對不足），已拒絕安裝，請前往 Releases 手動下載。",
    en: "No trusted SHA-256 digest is available (official/mirror cross-check insufficient); installation refused. Download manually from Releases.",
    ja: "信頼できる SHA-256 ハッシュを取得できません（公式/ミラーの相互照合不足）。インストールを拒否しました。Releases から手動でダウンロードしてください。",
    ko: "신뢰할 수 있는 SHA-256 해시를 얻지 못해(공식/미러 교차 검증 부족) 설치를 거부했습니다. Releases에서 직접 내려받으세요.",
    es: "No hay un resumen SHA-256 fiable (verificación oficial/espejos insuficiente); instalación rechazada. Descarga manualmente en Releases.",
    fr: "Aucun condensat SHA-256 fiable disponible (vérification officielle/miroirs insuffisante) ; installation refusée. Téléchargez manuellement depuis Releases.",
    de: "Kein vertrauenswürdiger SHA-256-Digest verfügbar (Abgleich offiziell/Mirrors unzureichend); Installation abgelehnt. Bitte manuell über Releases laden.",
    ru: "Достоверный SHA-256-хеш недоступен (недостаточно сверки официального источника и зеркал); установка отклонена. Скачайте вручную со страницы Releases.",
    "pt-BR": "Nenhum hash SHA-256 confiável disponível (verificação oficial/espelhos insuficiente); instalação recusada. Baixe manualmente em Releases.",
  },
  digestMismatch: {
    "zh-CN": "更新包 SHA-256 校验不一致（期望 {expected}…，实际 {actual}…），已拒绝安装。",
    "zh-TW": "更新套件 SHA-256 驗證不一致（預期 {expected}…，實際 {actual}…），已拒絕安裝。",
    en: "Update package SHA-256 mismatch (expected {expected}…, got {actual}…); installation refused.",
    ja: "更新パッケージの SHA-256 が一致しません（期待値 {expected}…、実際 {actual}…）。インストールを拒否しました。",
    ko: "업데이트 패키지 SHA-256이 일치하지 않습니다(예상 {expected}…, 실제 {actual}…). 설치를 거부했습니다.",
    es: "El SHA-256 del paquete no coincide (esperado {expected}…, obtenido {actual}…); instalación rechazada.",
    fr: "Le SHA-256 du paquet ne correspond pas (attendu {expected}…, obtenu {actual}…) ; installation refusée.",
    de: "SHA-256 des Update-Pakets stimmt nicht überein (erwartet {expected}…, erhalten {actual}…); Installation abgelehnt.",
    ru: "Несовпадение SHA-256 пакета обновления (ожидалось {expected}…, получено {actual}…); установка отклонена.",
    "pt-BR": "SHA-256 do pacote não confere (esperado {expected}…, obtido {actual}…); instalação recusada.",
  },
  allSources: {
    "zh-CN": "所有下载源均失败（已自动尝试 {count} 个源）：{detail}",
    "zh-TW": "所有下載來源皆失敗（已自動嘗試 {count} 個來源）：{detail}",
    en: "All download sources failed (tried {count} sources): {detail}",
    ja: "すべての取得元で失敗しました（{count} 個を自動試行）：{detail}",
    ko: "모든 다운로드 소스가 실패했습니다({count}개 자동 시도): {detail}",
    es: "Fallaron todas las fuentes de descarga (se probaron {count}): {detail}",
    fr: "Toutes les sources de téléchargement ont échoué ({count} essayées) : {detail}",
    de: "Alle Downloadquellen sind fehlgeschlagen ({count} automatisch versucht): {detail}",
    ru: "Все источники загрузки недоступны (автоматически проверено источников: {count}): {detail}",
    "pt-BR": "Todas as fontes de download falharam ({count} tentadas): {detail}",
  },
  budget: {
    "zh-CN": "更新下载总时长预算（约 {minutes} 分钟）已用尽，未再尝试后续下载源",
    "zh-TW": "更新下載總時長預算（約 {minutes} 分鐘）已用盡，未再嘗試後續下載來源",
    en: "The total update download budget (~{minutes} min) was exhausted; remaining sources were skipped",
    ja: "更新ダウンロードの総時間予算（約 {minutes} 分）を使い切ったため、残りの取得元を試しませんでした",
    ko: "업데이트 다운로드 총 시간 예산(약 {minutes}분)이 소진되어 나머지 소스는 시도하지 않았습니다",
    es: "Se agotó el presupuesto total de descarga (~{minutes} min); no se probaron más fuentes",
    fr: "Le budget total de téléchargement (~{minutes} min) est épuisé ; les sources restantes ont été ignorées",
    de: "Das Gesamt-Zeitbudget für den Update-Download (~{minutes} Min.) ist aufgebraucht; weitere Quellen wurden übersprungen",
    ru: "Общий бюджет времени на загрузку обновления (около {minutes} мин) исчерпан; оставшиеся источники пропущены",
    "pt-BR": "O orçamento total de download (~{minutes} min) acabou; as fontes restantes foram ignoradas",
  },
  timeoutHelper: {
    "zh-CN": "更新辅助脚本超时未完成，请检查网络/权限或查看 update.log",
    "zh-TW": "更新輔助指令碼逾時未完成，請檢查網路/權限或查看 update.log",
    en: "The update helper script timed out; check your network/permissions or update.log",
    ja: "更新補助スクリプトがタイムアウトしました。ネットワーク/権限を確認するか update.log を参照してください",
    ko: "업데이트 보조 스크립트가 시간 초과로 끝나지 않았습니다. 네트워크/권한을 확인하거나 update.log를 확인하세요",
    es: "El script auxiliar de actualización agotó el tiempo; revisa red/permisos o update.log",
    fr: "Le script d'assistance de mise à jour a expiré ; vérifiez le réseau/les droits ou update.log",
    de: "Das Update-Helferskript hat das Zeitlimit überschritten; Netzwerk/Rechte oder update.log prüfen",
    ru: "Вспомогательный скрипт обновления не завершился вовремя; проверьте сеть/права или update.log",
    "pt-BR": "O script auxiliar de atualização excedeu o tempo; confira rede/permissões ou update.log",
  },
  sourceDir: {
    "zh-CN": "检测到安装目录是源码 / git 仓库，已拒绝用便携包覆盖。",
    "zh-TW": "偵測到安裝目錄是原始碼 / git 倉庫，已拒絕用可攜包覆蓋。",
    en: "The install directory is a source / git repository; refusing to overwrite it with the portable package.",
    ja: "インストール先がソース / git リポジトリのため、ポータブル版での上書きを拒否しました。",
    ko: "설치 디렉터리가 소스 / git 저장소여서 포터블 패키지로 덮어쓰기를 거부했습니다.",
    es: "El directorio de instalación es un código fuente / repositorio git; se rechaza sobrescribirlo con el paquete portátil.",
    fr: "Le dossier d'installation est un code source / dépôt git ; refus de l'écraser avec le paquet portable.",
    de: "Das Installationsverzeichnis ist ein Quell-/git-Repository; Überschreiben mit dem Portabelpaket abgelehnt.",
    ru: "Каталог установки является исходниками / git-репозиторием; перезапись портативным пакетом отклонена.",
    "pt-BR": "A pasta de instalação é um código-fonte / repositório git; substituição pelo pacote portátil recusada.",
  },
  layout: {
    "zh-CN": "当前目录不是完整的 Windows 便携版布局（缺少 resources/app、core-dist 或 web-dist），已拒绝自动覆盖。",
    "zh-TW": "目前目錄不是完整的 Windows 可攜版佈局（缺少 resources/app、core-dist 或 web-dist），已拒絕自動覆蓋。",
    en: "This directory is not a complete Windows portable layout (missing resources/app, core-dist, or web-dist); automatic overwrite refused.",
    ja: "このディレクトリは完全な Windows ポータブル構成ではありません（resources/app、core-dist、web-dist のいずれかが不足）。自動上書きを拒否しました。",
    ko: "이 디렉터리는 완전한 Windows 포터블 구성이 아닙니다(resources/app, core-dist 또는 web-dist 누락). 자동 덮어쓰기를 거부했습니다.",
    es: "Este directorio no es una estructura portátil completa de Windows (falta resources/app, core-dist o web-dist); se rechaza la sobrescritura automática.",
    fr: "Ce dossier n'est pas une structure portable Windows complète (resources/app, core-dist ou web-dist manquant) ; écrasement automatique refusé.",
    de: "Dieses Verzeichnis ist keine vollständige Windows-Portabelstruktur (resources/app, core-dist oder web-dist fehlt); automatisches Überschreiben abgelehnt.",
    ru: "Этот каталог не является полной портативной структурой Windows (отсутствует resources/app, core-dist или web-dist); автоматическая перезапись отклонена.",
    "pt-BR": "Esta pasta não é uma estrutura portátil completa do Windows (falta resources/app, core-dist ou web-dist); sobrescrita automática recusada.",
  },
};

function tr(map: L10n, locale: Locale, params?: Record<string, string | number | null | undefined>): string {
  const template = map[locale] ?? map.en ?? map["zh-CN"];
  return params ? interpolate(template, params) : template;
}

function stripBackendPrefix(text: string): { raw: string; prefixed: boolean } {
  for (const prefix of Object.values(BACKEND_TEXT_PREFIXES)) {
    if (prefix && text.startsWith(prefix)) return { raw: text.slice(prefix.length), prefixed: true };
  }
  return { raw: text, prefixed: false };
}

function simpleError(raw: string, locale: Locale): string | null {
  if (raw === "GitHub 返回的版本号为空") return tr(ERROR.emptyVersion, locale);
  if (raw === "官方 API 返回空版本号") return tr(ERROR.officialEmpty, locale);
  if (raw === "镜像 API 返回空版本号") return tr(ERROR.mirrorEmpty, locale);
  if (raw === "更新辅助脚本超时未完成，请检查网络/权限或查看 update.log") return tr(ERROR.timeoutHelper, locale);
  if (raw === "检测到安装目录是源码 / git 仓库，已拒绝用便携包覆盖。") return tr(ERROR.sourceDir, locale);
  if (raw === "当前目录不是完整的 Windows 便携版布局（缺少 resources/app、core-dist 或 web-dist），已拒绝自动覆盖。") return tr(ERROR.layout, locale);
  let m = raw.match(/^当前已是最新版本（(.+)）$/);
  if (m) return tr(ERROR.latest, locale, { version: m[1] });
  m = raw.match(/^更新下载总时长预算（约 (\d+) 分钟）已用尽，未再尝试后续下载源$/);
  if (m) return tr(ERROR.budget, locale, { minutes: m[1] });
  m = raw.match(/^更新包 SHA-256 校验不一致（期望 (.+?)，实际 (.+?)），已拒绝安装$/);
  if (m) return tr(ERROR.digestMismatch, locale, { expected: m[1], actual: m[2] });
  if (raw.startsWith("该 Release 尚未上传 Windows 便携更新包")) return tr(ERROR.noPackage, locale);
  if (raw.startsWith("未能获得可信的 SHA-256 摘要")) return tr(ERROR.digestMissing, locale);
  m = raw.match(/^所有下载源均失败（已自动尝试 (\d+) 个源）：([\s\S]+)$/);
  if (m) return tr(ERROR.allSources, locale, { count: m[1], detail: localizeDetail(m[2], locale) });
  return null;
}

function localizeDetail(detail: string, locale: Locale): string {
  return detail
    .split(/[；;]\s*/)
    .map((part) => {
      const piece = part.trim();
      if (!piece) return "";
      const known = simpleError(piece, locale);
      if (known) return known;
      return localizedBackendText(piece, locale);
    })
    .filter(Boolean)
    .join("; ");
}

function matchError(raw: string, locale: Locale): string | null {
  const simple = simpleError(raw, locale);
  if (simple) return simple;
  let m = raw.match(/^无法获取最新版本信息（官方接口\/网页与镜像均不可达：([\s\S]+)）$/);
  if (m) return tr(ERROR.fetchFailed, locale, { detail: localizeDetail(m[1], locale) });
  m = raw.match(/^无法连接 GitHub 检查更新：([\s\S]+)$/);
  if (m) return tr(ERROR.connectFailed, locale, { detail: localizeDetail(m[1], locale) });
  return null;
}

export function localizeUpdateBackendError(message: string | null | undefined, locale: Locale): string {
  const text = typeof message === "string" ? message : "";
  if (!text || locale === "zh-CN") return text;
  const { raw, prefixed } = stripBackendPrefix(text);
  const mapped = matchError(raw, locale);
  if (mapped) return mapped;
  return prefixed ? text : localizedBackendText(raw, locale);
}

/** 已经是 errorMessage/ApiError 的结果：命中已知更新错误时替换，否则保留原有本地化/标识结果。 */
export function localizeUpdateCaughtError(message: string | null | undefined, locale: Locale): string {
  const text = typeof message === "string" ? message : "";
  if (!text || locale === "zh-CN") return text;
  const { raw } = stripBackendPrefix(text);
  return matchError(raw, locale) || text;
}

export function localizeUpdateSourceLabel(label: string | null | undefined, locale: Locale): string {
  const text = typeof label === "string" ? label : "";
  if (!text || locale === "zh-CN") return text;
  if (text === "GitHub 官方接口") return tr(SOURCE_LABEL.officialApi, locale);
  if (text === "GitHub 官方网页（API 限流/直连自动切换）") return tr(SOURCE_LABEL.officialWeb, locale);
  let m = text.match(/^镜像元数据交叉核对（(.+)）$/);
  if (m) return tr(SOURCE_LABEL.mirrorCross, locale, { hosts: m[1] });
  return localizedBackendText(text, locale);
}

export function localizeUpdateSourceName(label: string, locale: Locale): string {
  if (!label || locale === "zh-CN") return label;
  if (label === "GitHub 官方直连") return tr(SOURCE_NAME.officialDirect, locale);
  if (label === "GitHub 官方直连（PowerShell 系统代理）") return tr(SOURCE_NAME.officialDirectPs, locale);
  if (label === "镜像源") return tr(SOURCE_NAME.mirror, locale);
  return label;
}

export function localizeAutoUpdateReason(mode: string, raw: string | undefined, locale: Locale): string {
  const text = typeof raw === "string" ? raw : "";
  if (locale === "zh-CN") return text;
  const mapped = AUTO_REASON[mode]?.[locale] ?? AUTO_REASON[mode]?.en;
  if (mapped) return mapped;
  return localizeUpdateBackendError(text, locale);
}

export function localizeUpdateStage(stage: string | null | undefined, locale: Locale): string {
  const text = typeof stage === "string" ? stage : "";
  if (!text || locale === "zh-CN") return text;
  if (text === "正在获取最新版本信息（自动切换官方/镜像源）…") return tr(STAGE.fetching, locale);
  if (text === "正在校验更新包完整性（SHA-256）…") return tr(STAGE.verifyingPackage, locale);
  if (text === "正在解压并核对版本…") return tr(STAGE.extracting, locale);
  if (/^更新包已就绪，即将重启 .* 完成更新…$/.test(text)) return tr(STAGE.ready, locale);
  let m = text.match(/^正在下载 (.+)…$/);
  if (m) return tr(STAGE.downloadingAsset, locale, { name: m[1] });
  m = text.match(/^SHA-256 校验通过（下载源：(.+)）$/);
  if (m) return tr(STAGE.hashOk, locale, { label: localizeUpdateSourceName(m[1], locale) });
  m = text.match(/^源 (\d+)\/(\d+) · (.+?)：([\s\S]+)$/);
  if (m) {
    const prefix = tr(STAGE.sourcePrefix, locale, { index: m[1], total: m[2], label: localizeUpdateSourceName(m[3], locale) });
    const action = m[4];
    let localizedAction: string;
    if (action === "正在通过系统代理下载…") localizedAction = tr(STAGE.proxy, locale);
    else if (action === "正在连接…") localizedAction = tr(STAGE.connecting, locale);
    else if (action === "正在校验 SHA-256…") localizedAction = tr(STAGE.verifyingSha, locale);
    else if (action.startsWith("已下载 ")) localizedAction = tr(STAGE.downloading, locale);
    else localizedAction = localizedBackendText(action, locale);
    return tr(STAGE.sourceLine, locale, { source: prefix, action: localizedAction });
  }
  return localizedBackendText(text, locale);
}
