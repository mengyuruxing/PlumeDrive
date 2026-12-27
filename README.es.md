[简体中文](./README.md) · [繁體中文](./README.zh-TW.md) · [English](./README.en.md) · [日本語](./README.ja.md) · [한국어](./README.ko.md) · [Español](./README.es.md) · [Français](./README.fr.md) · [Deutsch](./README.de.md) · [Русский](./README.ru.md) · [Português (Brasil)](./README.pt-BR.md)

# PlumeDrive 🪶

> **Tus nubes, en una sola frase.** Escritorio open source de inicio de sesión agregado en varias nubes, análisis de enlaces compartidos con descarga a alta velocidad y espacio de trabajo nativo con IA vía MCP.

PlumeDrive es una aplicación de escritorio/servicio **local-first** y totalmente open source (**AGPL-3.0-or-later**):
- **Recrea y mejora el flujo de trabajo multinube de PanTools**: un solo panel para gestionar varias nubes y varias cuentas, guardar compartidos en lote, buscar entre cuentas y vigilar enlaces con guardado automático, con un servicio MCP estándar integrado para que la IA lo use con un clic.
- **Porta el núcleo de análisis y descarga del proyecto open source YunX (雲析)**: admite análisis de enlaces compartidos de Quark, UC, Xunlei, Baidu, Alipan, 123, 115, Tianyi Cloud (189), 139 (HeCaiYun), Lanzou, iLanzou, Guangya, Google Drive, OneDrive y más (algoritmos portados de [CYQawa/YunX](https://github.com/CYQawa/YunX) y [tidain/YunX-Desktop](https://github.com/tidain/YunX-Desktop)), combinados con nuestro propio motor de descarga multihilo por segmentos Range con reanudación para guardar los archivos directamente en tu disco. Cualquier enlace directo HTTP/HTTPS también se detecta automáticamente con nombre, tamaño y soporte de reanudación, y se descarga al instante.
- **Experiencia de acceso «sin abrir F12 a mano»** (versión de escritorio Electron): al pulsar «Inicio de sesión web» se abre la **página oficial de acceso** de la nube. Tras entrar escaneando un QR o con tu cuenta, el programa captura las cookies automáticamente, las valida con el servidor y las guarda cifradas. También admite **inicio de sesión con QR dentro de la interfaz**, acceso por redirección OAuth, pegado manual de Cookie/Token y conexión puente con [OpenList](https://github.com/OpenListTeam/OpenList) local (incorporando directamente los más de 40 almacenamientos ya montados en OpenList).
- **Diseño dinámico de cristal esmerilado estilo Apple**: múltiples capas de material translúcido mate, luz ambiental fluida, bordes con refracción e iluminación interior, grano fino, física de animaciones spring al estilo Apple y entradas onduladas con GSAP, con temas claro/oscuro y varias paletas aurora.
- **Interfaz y documentación en diez idiomas**: la interfaz incluye chino simplificado, chino tradicional, inglés, japonés, coreano, español, francés, alemán, ruso y portugués de Brasil. Se cambia con un clic en «Extensiones y ajustes» → «Idioma de la interfaz» y se guarda automáticamente (sincronizándose además con el menú de la bandeja del sistema, los diálogos del sistema y la ventana integrada de inicio de sesión).
- **Comprobación de actualizaciones en línea y actualización en un clic**: la página «Extensiones y ajustes» incorpora una tarjeta de versión y actualizaciones que busca nuevas versiones en GitHub Releases. En la versión portátil de Windows, tras verificar SHA-256, hace una copia de seguridad automática, reemplaza los archivos del programa en un clic y reinicia para terminar de actualizar (tus cuentas, ajustes y archivos descargados quedan intactos). En modo código fuente / Web solo muestra instrucciones de `git pull` y nunca sobrescribe el código fuente.

## Vídeo promocional

[![Portada del vídeo de PlumeDrive](docs/assets/promo-cover.jpg)](https://www.bilibili.com/video/BV1xjSYz5EMm)

> 📺 Vídeo vertical de Bilibili (35 s, en chino): [Hice una pequeña herramienta open source para que la IA descargue archivos de la nube por mí, sin tener que moverlos a mano](https://www.bilibili.com/video/BV1xjSYz5EMm).
> En las imágenes, la lista de análisis son datos de ejemplo y las descargas son pruebas locales reales; la conversación con la IA es ilustrativa. La voz se sintetizó mediante clonación zero-shot de IndexTTS2 a partir de la voz open source «大肥魚 MeloTTS» (尹紫鹭幻想社 / CC BY-NC 4.0, solo uso no comercial).

## Participa y crea con nosotros

¡Tu ayuda es muy bienvenida! Este es un proyecto open source **impulsado por la comunidad** y las incidencias, PR, documentación, pruebas y casos de regresión por plataforma tienen la misma importancia:

- 🐞 **Reportar bugs / fallos al analizar enlaces / sugerir funciones**: usa las plantillas de [Issues](https://github.com/mengyuruxing/PlumeDrive/issues/new/choose) (⚠️ por favor anonimiza: no pegues cookies, tokens ni contraseñas reales);
- 💬 **Preguntas, configuraciones compartidas, encuestas e ideas**: pásate por [Discussions](https://github.com/mengyuruxing/PlumeDrive/discussions);
- 🗺️ **Qué sigue**: consulta [ROADMAP.md](./ROADMAP.md) (las tareas marcadas `good first issue` / `help wanted` son perfectas para empezar);
- 🤝 **Antes de abrir un PR**: lee [CONTRIBUTING.md](./CONTRIBUTING.md) (entorno de desarrollo, pasos para añadir una nube, estructura del código y licencias);
- 🔒 **Modelo de colaboración y límites de permisos**: este proyecto es **dirigido por sus mantenedores** — las contribuciones externas entran por Issues, Discussions y Fork + PR. Solo los mantenedores tienen permisos de escritura en el repositorio y deciden los merges. `main` tiene protección de rama activada (PR obligatorio, aprobación del mantenedor obligatoria, prohibido forzar push o borrar). Consulta [GOVERNANCE.md](./GOVERNANCE.md);
- 🛡️ **Vulnerabilidades de seguridad**: repórtalas en privado según [SECURITY.md](./SECURITY.md); no abras un Issue público;
- 📜 **Código de conducta**: [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).

## Para usarlo con IA (MCP)

Abre la página «Integración IA · MCP» y activa el servicio MCP (por defecto `http://127.0.0.1:18923/mcp`):
1. Haz clic en **«Escribir config global de OpenCode en un clic»** (fusiona en `~/.config/opencode/opencode.json` siguiendo el formato oficial `mcp.servers` de OpenCode V2, desactiva OAuth, expone las herramientas directamente y hace copia automática del archivo original). **OpenCode recarga la configuración en caliente sin reiniciar**; escribe `/mcps` o `/reload` en una sesión para ver el estado de conexión;
2. O cambia a las pestañas OpenCode (stdio), Claude (`type: "http"`) o Cursor, y copia manualmente el JSON en el formato correspondiente dentro del archivo de configuración de cada cliente.
3. **Sin escribir prompts a mano**: en el handshake, el servicio MCP entrega automáticamente a la IA reglas concisas de enrutamiento y límites mediante el campo estándar `instructions` (distinguir «descargar a este equipo» de «guardar en una nube», llamar primero a `parse_share` para obtener `parseId`, omitir `targetDir` usa la carpeta de descargas predeterminada, no hace falta pedir cookies al usuario, etc.). Los detalles de parámetros están en la `description` de cada herramienta.

Herramientas que la IA puede llamar (**12**, con prefijo automático `plumedrive_`, agrupadas por uso):
- **Cuentas y análisis**: `list_accounts` (con `includeProviders=true` también devuelve las nubes compatibles, capacidades y número de cuentas) · `parse_share` (analiza enlaces o texto de compartir y devuelve archivos y `parseId`; con `mode="detect"` solo detecta enlaces, magnet y códigos de acceso) · `list_share_folder`;
- **Descargar a este equipo**: `download_share_to_local` (descarga archivos compartidos al disco local, expande carpetas recursivamente y devuelve rutas locales) · `download_direct` (descarga enlaces directos HTTP/HTTPS en local) · `download_drive_files` (descarga archivos de una nube conectada en local);
- **Guardar en una nube (sin descarga local)**: `save_share_to_cloud` (guarda archivos compartidos en una carpeta de una cuenta de nube conectada);
- **Explorar y buscar tu nube**: `list_drive_files` · `search_drive_files`;
- **Tareas e inicio de sesión**: `get_download_tasks` · `control_download_task` · `get_account_help`.

> La superficie de herramientas se redujo de 14 a 12: `detect_links` se integró en `parse_share(mode="detect")`, `list_providers` en `list_accounts(includeProviders=true)`, y `download_share` / `save_share` se renombraron a `download_share_to_local` / `save_share_to_cloud` para distinguir «descargar en local» de «guardar en una nube». Los nombres antiguos siguen disponibles como alias de compatibilidad ocultos (mantienen sus formas de respuesta) pero ya no aparecen en `tools/list`.

## Descarga e instalación (versión portable para Windows)

¿No quieres montar un entorno de desarrollo? Descarga la última `PlumeDrive-x.x.x-Windows-x64-Portable.zip` directamente desde la **[página de Releases](https://github.com/mengyuruxing/PlumeDrive/releases/latest)**:

1. Descomprime todo el archivo en cualquier carpeta y haz doble clic en **`PlumeDrive\PlumeDrive.exe`** para ejecutarlo (sin instalar Node.js ni ningún runtime);
2. Si la primera vez aparece el aviso de Windows SmartScreen «Windows protegió tu PC», pulsa «Más información» → «Ejecutar de todos modos» (es el aviso normal en una compilación 100 % local y sin certificado de firma de código comercial);
3. Las cuentas con sesión iniciada se guardan cifradas por defecto en la carpeta `%APPDATA%\PlumeDrive 云羽` del sistema. En la esquina inferior izquierda, «Ubicación de descarga predeterminada → Modificar» te permite elegir dónde se guardan los archivos;
4. **Actualización en línea**: en «Extensiones y ajustes» → «Versión y actualizaciones», pulsa «Buscar actualizaciones» y, si aparece una versión nueva, haz clic en «Actualizar a vX.Y.Z en un clic» y confirma. El programa descarga automáticamente el paquete portátil oficial, verifica obligatoriamente el resumen SHA-256 proporcionado por GitHub Releases, guarda la copia de la versión antigua en una subcarpeta `update-backup-*` del directorio de datos, sale, reemplaza `PlumeDrive.exe` y `resources` y se reinicia solo. La base de cuentas (`vault.json` / `.vault-key`), los ajustes y la carpeta de descargas nunca se modifican durante el proceso;
5. Si ejecutas desde el código fuente o con `pnpm start`, buscar actualizaciones solo te avisa de la última versión y te orienta para hacer `git pull` o descargar desde Releases, sin sobrescribir el código con el paquete portátil;
6. La versión portable admite el parámetro opcional `--plume-user-data-dir=<carpeta>` para usar un directorio de datos independiente (útil para ejecutar varias instancias aisladas o hacer pruebas).

## Inicio rápido (desarrollo desde el código fuente)

Requisitos: Node.js ≥ 22.19 (se recomienda 24), pnpm ≥ 10.26 (se recomienda 12; el repositorio declara `>=10.26.0` en `engines.pnpm` y configura `allowBuilds`).

```bash
pnpm install
# Inicia a la vez el núcleo backend (127.0.0.1:8787) y el servidor de desarrollo Vite (127.0.0.1:5173)
pnpm dev
# Abre en el navegador http://127.0.0.1:5173
```

### Versión de escritorio (Electron)

La forma más sencilla: haz **doble clic en `启动云羽桌面版.cmd`** en la raíz del repositorio, o ejecuta:

```bash
pnpm desktop
```

Detecta automáticamente si faltan archivos compilados (y antes ejecuta `pnpm build`) y abre la ventana de escritorio (al cerrarla se minimiza a la bandeja del sistema; haz clic derecho en el icono de la bandeja para salir).

**Empaquetar la versión portable (compilación 100 % local y sin conexión, sin descargar herramientas de firma)**:

```bash
pnpm dist
# Resultados:
#   release/PlumeDrive/PlumeDrive.exe                        — carpeta portable lista para ejecutar
#   release/PlumeDrive-0.3.2-Windows-x64-Portable.zip        — zip listo para distribuir a otras personas

# Compilar a un directorio de salida aislado (no cierra ni sobrescribe el PlumeDrive en ejecución bajo release\):
node scripts/build-portable.mjs --out D:\Temp\plume-portable-test
```

> Si tu red presenta problemas de verificación de certificados al descargar los binarios de Electron de GitHub o al llamar a las APIs de las nubes (proxies corporativos o CA raíz de antivirus), define la variable de entorno del sistema `NODE_USE_SYSTEM_CA=1` y vuelve a intentarlo.

## Pruebas y regresión del motor de descargas

```bash
pnpm check              # Comprobación completa: tipos de todo el repo + tests unitarios (recomendado antes de un PR)
pnpm typecheck          # Solo comprobación de tipos TypeScript
pnpm test               # Unitarios con Vitest: hash en descargas Range multihilo, detección de códigos de acceso, cifrado Vault, vectores de firma oficiales de 123, actualizador, guardián de versión, diccionarios i18n y guardián de README, etc.
pnpm build              # Compila frontend, núcleo backend en un solo archivo y shell de escritorio
pnpm test:downloads     # Primero empaqueta el core y luego ejecuta todos los escenarios de descarga aislados (no toca tu base de cuentas ni carpetas por defecto)
```

`pnpm test:downloads` cubre: verificación SHA-256 byte a byte de segmentos Range multihilo, renombrado automático `(1)` cuando ya existe el nombre, uso de la carpeta predeterminada al omitir `targetDir` (rutas en chino), vuelta a un solo flujo cuando el servidor no soporta Range, nombres con chinos o caracteres especiales, pausa que genera `.plume.json` y reanudación hasta que el hash coincide, cancelación y reintento tras fallo, límite de tareas simultáneas, creación y autenticación de cuentas contra servicios locales WebDAV / OpenList, exploración de directorios y descarga recursiva conservando la jerarquía de carpetas, Alipan (análisis de compartido + código + subcarpetas + descarga + guardado + verificación de cuenta + login por Cookie pegada + normalización de targetDir=0), Tianyi Cloud (código de compartido/código de acceso + control antirriesgo de sesión + aviso claro al descargar compartidos), Google Drive (análisis de carpeta + subcarpetas + metadatos HEAD de archivo individual), OneDrive (enlaces cortos 1drv.ms + subcarpetas + verificación de descarga) y mocks sintéticos offline de enlaces directos; además verifica con llamadas MCP Streamable HTTP reales (`download_direct` / `download_drive_files` / `get_download_tasks` / `control_download_task`) que se devuelve `localPath`.

> `pnpm test:downloads` ejecuta primero `node scripts/bundle-core.mjs` automáticamente (también puedes correr `pnpm build:bundle` por separado); solo usa la copia antigua de `release/` si pones `PLUME_SUITE_USE_PORTABLE=1`.
> Las APIs de las nubes nuevas se prueban inyectando con `setHttpContext` asignaciones de fetch hacia mocks locales: no acceden a los servidores reales de Aliyun / Tianyi / Google Drive / OneDrive ni necesitan cuentas, cookies ni tokens reales.
> La instalación de dependencias usa `allowBuilds` de pnpm 12 (ver `pnpm-workspace.yaml`): basta ejecutar `pnpm install` / `pnpm check` / `pnpm test:downloads` sin `--config.verify-deps-before-run=false`.

## Seguridad y cumplimiento

- **Credenciales cifradas en local**: las cookies y tokens se cifran con AES-256-GCM y se guardan en el directorio de datos local (en escritorio se prefiere `safeStorage` del sistema), nunca se suben a terceros. La interfaz y los registros solo muestran máscaras.
- **Escucha solo en loopback local**: el servicio se enlaza por defecto a `127.0.0.1` y valida la cabecera Host contra DNS Rebinding; el puerto MCP puede protegerse opcionalmente con Bearer Token.
- **Los enlaces directos bloquean direcciones internas por defecto**: el análisis y la descarga de enlaces directos (incluidos `/api/download/url`, `download_direct` de MCP, descarga directa de compartidos y redirecciones salto a salto) rechazan por defecto `127.0.0.1`, direcciones LAN, link-local, metadatos de nube y formas IPv4-mapped IPv6 como `[::ffff:7f00:1]`. Solo se permiten NAS / direcciones locales si activas manualmente «Permitir enlaces directos a direcciones privadas» en «Extensiones y ajustes». La lectura de sonda cancela a más tardar tras 2 KB y las páginas web (HTML) nunca se tratan como archivos. Los nombres de host solo se validan como texto, sin resolver DNS, por lo que que un DNS apunte a IPs internas (p. ej. `127.0.0.1.sslip.io` o rebinding) sigue siendo un riesgo residual conocido: mantén los servicios locales escuchando únicamente en loopback.
- **No rompe límites de velocidad ni derechos de suscripción**: este proyecto no ofrece aceleración de descargas ni formas de saltarse límites de guardado o espacio. Las reglas de velocidad para cuentas gratuitas o de cuota de compartidos las decide cada proveedor; la herramienta solo hace dentro de los permisos legítimos de tu propia cuenta lo que harías manualmente.
- **Riesgo de control antirriesgo de la cuenta**: las llamadas a cookies/API no oficiales pueden activar los controles de riesgo de la nube (especialmente Baidu, para la que el propio equipo de YunX desaconseja usarlo). Usa preferentemente controladores oficiales OAuth / Open API (como 115 Open, 123 Open o los drivers oficiales de OpenList) y descarga únicamente contenido que tengas derecho a descargar.

## Licencia

Todo el proyecto se publica bajo **GNU AGPL-3.0-or-later** (consulta `LICENSE` y `NOTICE`).
Dado que parte de las estrategias de análisis y descarga se portaron del proyecto YunX-Desktop bajo AGPL-3.0, cualquier versión derivada modificada que se distribuya o se ofrezca como servicio a través de una red también debe publicar su código fuente completo bajo AGPL-3.0.
