[简体中文](./README.md) · [繁體中文](./README.zh-TW.md) · [English](./README.en.md) · [日本語](./README.ja.md) · [한국어](./README.ko.md) · [Español](./README.es.md) · [Français](./README.fr.md) · [Deutsch](./README.de.md) · [Русский](./README.ru.md) · [Português (Brasil)](./README.pt-BR.md)

# PlumeDrive 🪶

> **Vos clouds, en une seule phrase.** Plateforme open source de connexion multi-clouds unifiée, d'analyse de liens de partage à téléchargement haute vitesse et d'espace de travail IA natif en MCP.

PlumeDrive est une application de bureau / de service **local-first** et intégralement open source (**AGPL-3.0-or-later**) :
- **Reprend et améliore le flux de travail multi-clouds de PanTools** : une seule interface pour gérer plusieurs clouds et plusieurs comptes, enregistrer des partages en lot, rechercher entre comptes et surveiller des liens avec enregistrement automatique, le tout avec un serveur MCP standard intégré que l'IA appelle en un clic.
- **Porte le moteur d'analyse et de téléchargement du projet open source YunX (雲析)** : prise en charge de l'analyse de liens de partage Quark, UC, Xunlei, Baidu, Alipan, 123, 115, Tianyi Cloud (189), 139 (HeCaiYun), Lanzou, iLanzou, Guangya, Google Drive, OneDrive, etc. (algorithmes portés depuis [CYQawa/YunX](https://github.com/CYQawa/YunX) et [tidain/YunX-Desktop](https://github.com/tidain/YunX-Desktop)), associés à un moteur maison de téléchargement multi-thread par segments Range avec reprise sur incident pour écrire directement sur votre disque. N'importe quel lien direct HTTP/HTTPS est aussi détecté automatiquement (nom, taille, reprise) puis téléchargé directement.
- **Une connexion « sans appuyer manuellement sur F12 »** (version bureau Electron) : cliquez sur « Connexion web » pour ouvrir la **page de connexion officielle** de la plateforme cloud. Après un scan de QR code ou une connexion par compte, le programme capture les cookies, les fait valider par le serveur et les stocke chiffrés. Prend aussi en charge la **connexion par QR code intégrée à l'interface**, la connexion OAuth par redirection, le collage manuel de Cookie/Token et le pont avec un [OpenList](https://github.com/OpenListTeam/OpenList) local (qui importe directement les 40+ stockages déjà montés dans OpenList).
- **Design dynamique en verre dépoli façon Apple** : matériaux mats translucides en couches multiples, halos lumineux ambiants, bordures à réfraction de reflets internes, grain fin, animations physiques à ressort façon Apple et entrées en vague GSAP, avec thèmes sombre/clair et plusieurs palettes aurore.
- **Interface et documentation en dix langues** : l'interface intègre le chinois simplifié, le chinois traditionnel, l'anglais, le japonais, le coréen, l'espagnol, le français, l'allemand, le russe et le portugais du Brésil. Elle se change en un clic dans « Extensions et réglages » → « Langue de l'interface » avec sauvegarde automatique (et synchronisation du menu de la barre d'état système, des boîtes de dialogue système et des fenêtres de connexion intégrées).
- **Vérification en ligne et mise à jour en un clic** : la page « Extensions et réglages » comprend une carte de version et de mise à jour en ligne qui interroge les Releases officielles sur GitHub. Sous Windows portable, après vérification SHA-256, la mise à jour sauvegarde l'ancienne version automatiquement, remplace les fichiers du programme en un clic et redémarre pour terminer (comptes, réglages et téléchargements restent intacts). En mode source / Web, seules des consignes `git pull` s'affichent, sans jamais écraser le répertoire des sources.

## Vidéo de présentation

[![Couverture de la vidéo de PlumeDrive](docs/assets/promo-cover.jpg)](https://www.bilibili.com/video/BV1xjSYz5EMm)

> 📺 Vidéo verticale Bilibili (35 s, en chinois) : [J'ai créé un petit outil open source pour que l'IA télécharge elle-même les fichiers cloud, sans que j'aie à les déplacer à la main](https://www.bilibili.com/video/BV1xjSYz5EMm).
> Les listes d'analyse montrées sont des données d'exemple, les téléchargements sont de vrais tests locaux et la conversation IA est illustrative. La voix a été synthétisée par clonage vocal zero-shot IndexTTS2 à partir de la voix open source « 大肥魚 MeloTTS » (尹紫鹭幻想社 / CC BY-NC 4.0, usage non commercial uniquement).

## Contribuer

Vous êtes le bienvenu pour contribuer ! C'est un projet open source **porté par la communauté** : Issues, PR, documentation, tests et scénarios de non-régression par plateforme comptent autant les uns que les autres :

- 🐞 **Signaler un bug / une panne de parsing / proposer une fonctionnalité** : utilisez les modèles dans [Issues](https://github.com/mengyuruxing/PlumeDrive/issues/new/choose) (⚠️ anonymisez toujours : ne collez pas de Cookie, Token ou mot de passe réels) ;
- 💬 **Questions, partage de configurations, sondages et idées** : rejoignez les [Discussions](https://github.com/mengyuruxing/PlumeDrive/discussions) ;
- 🗺️ **La feuille de route** : consultez [ROADMAP.md](./ROADMAP.md) (les tâches étiquetées `good first issue` / `help wanted` sont idéales pour une première contribution) ;
- 🤝 **Avant d'envoyer une PR** : lisez [CONTRIBUTING.md](./CONTRIBUTING.md) (environnement de développement, ajout d'un nouveau cloud, structure du code, licence) ;
- 🔒 **Mode de collaboration et périmètre des droits** : le projet est sous **responsabilité des mainteneurs** — les contributions externes passent par Issues, Discussions et Fork + PR. Seuls les mainteneurs ont les droits d'écriture sur le dépôt et décident des fusions. `main` est protégée (PR obligatoire, approbation d'un mainteneur obligatoire, push forcé et suppression interdits). Détails dans [GOVERNANCE.md](./GOVERNANCE.md) ;
- 🛡️ **Vulnérabilités de sécurité** : signalez-les en privé selon [SECURITY.md](./SECURITY.md), sans ouvrir d'Issue publique ;
- 📜 **Code de conduite** : [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).

## Pour l'IA (intégration MCP)

Ouvrez la page « Intégration IA · MCP » et activez le service MCP (par défaut `http://127.0.0.1:18923/mcp`) :
1. Cliquez sur **« Écrire la config globale d'OpenCode en un clic »** (fusionne selon le format officiel OpenCode V2 `mcp.servers` dans `~/.config/opencode/opencode.json`, désactive OAuth, expose directement les outils et sauvegarde automatiquement le fichier d'origine). **OpenCode recharge la configuration à chaud sans redémarrage** ; tapez `/mcps` ou `/reload` dans une session pour voir l'état de connexion ;
2. Ou basculez sur l'onglet OpenCode (stdio), Claude (`type: "http"`) ou Cursor pour copier manuellement le JSON au format correspondant dans le fichier de configuration de chaque client.
3. **Aucun prompt à écrire à la main** : dès le handshake, le serveur MCP transmet automatiquement à l'IA des règles concises de routage et de périmètre via le champ standard `instructions` (distinguer « télécharger sur cet ordinateur » de « enregistrer dans un cloud », appeler d'abord `parse_share` pour obtenir `parseId`, omettre `targetDir` utilise le dossier de téléchargement par défaut, inutile de demander des cookies à l'utilisateur, etc.). Les détails des paramètres figurent dans la `description` de chaque outil.

Outils que l'IA peut appeler (**12**, préfixés automatiquement par `plumedrive_`, regroupés par usage) :
- **Comptes et analyse** : `list_accounts` (avec `includeProviders=true`, renvoie aussi les clouds compatibles, capacités et nombre de comptes) · `parse_share` (analyse liens ou texte de partage et renvoie fichiers et `parseId` ; avec `mode="detect"` détecte seulement liens, magnets et codes d'accès) · `list_share_folder` ;
- **Télécharger sur cet ordinateur** : `download_share_to_local` (télécharge les fichiers partagés sur le disque local, développe les dossiers récursivement et renvoie les chemins locaux) · `download_direct` (télécharge les liens directs HTTP/HTTPS en local) · `download_drive_files` (télécharge les fichiers d'un cloud connecté en local) ;
- **Enregistrer dans un cloud (sans téléchargement local)** : `save_share_to_cloud` (enregistre les fichiers partagés dans un dossier d'un compte cloud connecté) ;
- **Parcourir et rechercher votre cloud** : `list_drive_files` · `search_drive_files` ;
- **Tâches et connexion** : `get_download_tasks` · `control_download_task` · `get_account_help`.

> La surface d'outils est passée de 14 à 12 : `detect_links` est intégré à `parse_share(mode="detect")`, `list_providers` à `list_accounts(includeProviders=true)`, et `download_share` / `save_share` sont renommés en `download_share_to_local` / `save_share_to_cloud` pour distinguer « télécharger en local » de « enregistrer dans un cloud ». Les anciens noms restent des alias de compatibilité masqués (mêmes formes de réponse) mais n'apparaissent plus dans `tools/list`.

## Téléchargement et installation (version portable Windows)

Vous ne voulez pas installer d'environnement de développement ? Téléchargez directement la dernière archive `PlumeDrive-x.x.x-Windows-x64-Portable.zip` depuis la **[page Releases](https://github.com/mengyuruxing/PlumeDrive/releases/latest)** :

1. Décompressez tout le contenu dans le dossier de votre choix et double-cliquez sur **`PlumeDrive\PlumeDrive.exe`** pour lancer l'application (ni Node.js ni aucun runtime à installer) ;
2. Au premier lancement, si Windows SmartScreen affiche « Windows a protégé votre PC », cliquez sur « Informations complémentaires » → « Exécuter quand même » (message normal pour un build 100 % local hors ligne sans certificat de signature de code commercial) ;
3. Les comptes connectés sont chiffrés par défaut et stockés dans `%APPDATA%\PlumeDrive 云羽`. En bas à gauche, « Emplacement de téléchargement par défaut → Modifier » permet de choisir où enregistrer les fichiers ;
4. **Mise à jour en ligne** : dans « Extensions et réglages » → « Version et mises à jour », cliquez sur « Rechercher des mises à jour », puis, si une nouvelle version existe, sur « Mettre à jour vers vX.Y.Z en un clic » et confirmez. Le programme télécharge automatiquement le paquet portable officiel, vérifie obligatoirement l'empreinte SHA-256 fournie par GitHub Releases, sauvegarde l'ancienne version dans un sous-dossier `update-backup-*` du dossier de données, puis se ferme, remplace `PlumeDrive.exe` et `resources` et redémarre tout seul. La base de comptes (`vault.json` / `.vault-key`), les réglages et le dossier de téléchargement ne sont jamais modifiés ;
5. En cas d'exécution depuis les sources ou via `pnpm start`, la recherche de mise à jour indique simplement la dernière version et vous guide vers `git pull` ou Releases — elle ne remplace jamais les sources par le paquet portable ;
6. La version portable accepte l'argument facultatif `--plume-user-data-dir=<dossier>` pour isoler le dossier de données (pratique pour lancer plusieurs instances ou pour les tests).

## Démarrage rapide (développement depuis les sources)

Prérequis : Node.js ≥ 22.19 (24 recommandé), pnpm ≥ 10.26 (12 recommandé ; le dépôt déclare `>=10.26.0` dans `engines.pnpm` et configure `allowBuilds`).

```bash
pnpm install
# Lance ensemble le cœur backend (127.0.0.1:8787) et le serveur de dev Vite (127.0.0.1:5173)
pnpm dev
# Ouvrir http://127.0.0.1:5173 dans le navigateur
```

### Version bureau (Electron)

Le plus simple : **double-cliquez sur `启动云羽桌面版.cmd`** à la racine du dépôt, ou exécutez :

```bash
pnpm desktop
```

Le script vérifie automatiquement les fichiers compilés manquants (et lance `pnpm build` avant si besoin), puis ouvre la fenêtre de bureau (la fermer la réduit dans la barre d'état système ; clic droit sur l'icône de la barre d'état pour quitter).

**Construire le paquet portable (compilation locale hors ligne, sans téléchargement d'outils de signature)** :

```bash
pnpm dist
# Résultats :
#   release/PlumeDrive/PlumeDrive.exe                        — dossier portable prêt à l'emploi
#   release/PlumeDrive-0.3.2-Windows-x64-Portable.zip        — archive prête à partager

# Construire dans un dossier de sortie isolé (ne ferme ni n'écrase une instance PlumeDrive en cours sous release\) :
node scripts/build-portable.mjs --out D:\Temp\plume-portable-test
```

> Si votre réseau rencontre des erreurs de validation de certificats en téléchargeant les binaires Electron depuis GitHub ou en appelant les API des clouds (proxy d'entreprise / autorité racine antivirus), définissez la variable d'environnement système `NODE_USE_SYSTEM_CA=1` puis réessayez.

## Tests et non-régression du moteur de téléchargement

```bash
pnpm check              # Vérification complète : typage de tout le dépôt + tests unitaires (recommandé avant toute PR)
pnpm typecheck          # Vérification TypeScript seule
pnpm test               # Tests unitaires Vitest : hash Range multi-thread, détection de codes d'accès, chiffrement Vault, vecteurs de signature officiels 123, mise à jour en ligne, rapport de progression, garde de version, gardes dictionnaires i18n et README, etc.
pnpm build              # Compile frontend, cœur backend en fichier unique et coque bureau
pnpm test:downloads     # Emballe le core puis lance tous les scénarios de téléchargement isolés (ne touche ni votre vrai coffre de comptes ni vos dossiers par défaut)
```

`pnpm test:downloads` couvre : vérification SHA-256 octet par octet des segments Range multi-thread, renommage automatique `(1)` en cas de doublon, utilisation du dossier par défaut quand `targetDir` n'est pas fourni (chemins chinois), repli en flux unique quand le serveur ne gère pas Range, noms de fichiers chinois et caractères spéciaux, mise en pause générant `.plume.json` puis reprise jusqu'à concordance du hash, annulation et nouvel essai après échec, plafond de tâches simultanées, création de comptes et authentification sur services WebDAV / OpenList locaux, parcours de dossiers et téléchargement récursif conservant l'arborescence, Alipan (analyse de partage + code d'accès + sous-dossiers + téléchargement + enregistrement + vérification de compte + connexion par Cookie collée + normalisation de targetDir=0), Tianyi Cloud (code de partage / code d'accès + contrôle anti-risque à la connexion + message clair sur le téléchargement de partage), Google Drive (analyse de dossier + sous-dossiers + métadonnées HEAD de fichier seul), OneDrive (liens courts 1drv.ms + sous-dossiers + vérification du téléchargement) et mocks synthétiques hors ligne de liens directs ; enfin, de vrais appels MCP Streamable HTTP `download_direct` / `download_drive_files` / `get_download_tasks` / `control_download_task` vérifient que `localPath` est bien renvoyé.

> `pnpm test:downloads` exécute automatiquement `node scripts/bundle-core.mjs` au préalable (ou lancez `pnpm build:bundle` séparément) ; ne précisez `PLUME_SUITE_USE_PORTABLE=1` que pour tester l'ancienne copie présente dans `release/`.
> Les nouvelles API de clouds sont testées en injectant via `setHttpContext` une table fetch pointant vers des mocks locaux : aucun accès réel aux serveurs Aliyun / Tianyi / Google Drive / OneDrive et aucun vrai compte, Cookie ou Token requis.
> L'installation des dépendances utilise la configuration `allowBuilds` de pnpm 12 (voir `pnpm-workspace.yaml`) : lancez directement `pnpm install` / `pnpm check` / `pnpm test:downloads`, sans besoin de `--config.verify-deps-before-run=false`.

## Sécurité et conformité

- **Identifiants chiffrés localement** : les cookies/tokens de compte sont chiffrés en AES-256-GCM et stockés dans le dossier de données local (en version bureau, via `safeStorage` du système en priorité) et jamais envoyés à des serveurs tiers. L'interface et les journaux n'affichent que des valeurs masquées.
- **Écoute uniquement en boucle locale** : par défaut le service écoute sur `127.0.0.1` et valide l'en-tête Host contre le DNS Rebinding ; le port MCP accepte une protection facultative par Bearer Token.
- **Les liens directs refusent les adresses internes par défaut** : l'analyse et le téléchargement de liens directs (y compris `/api/download/url`, `download_direct` en MCP, le téléchargement de liens directs partagés et les redirections saut par saut) refusent par défaut `127.0.0.1`, les adresses LAN, link-local, les métadonnées cloud ainsi que les formes IPv4-mapped IPv6 comme `[::ffff:7f00:1]`. Seuls les NAS / adresses locales explicitement autorisés en activant « Autoriser les liens directs vers des adresses privées » dans « Extensions et réglages » passent. La lecture de sonde est annulée au plus tard après 2 Ko lus et les pages web (HTML) ne sont jamais traitées comme des fichiers. Les noms d'hôtes ne sont vérifiés que littéralement, sans résolution DNS : une entrée DNS pointant vers une IP interne (ex. `127.0.0.1.sslip.io` ou rebinding) reste un risque résiduel connu — gardez les services locaux liés uniquement au loopback.
- **Aucun contournement de limitation de débit ou des droits d'abonnement** : ce projet ne fournit ni accélérateur de téléchargement ni moyen de franchir les quotas d'enregistrement ou d'espace. Les règles de vitesse pour non-membres et les quotas de partage relèvent des fournisseurs de clouds ; l'outil ne fait qu'automatiser des actions manuelles dans le cadre des permissions légales de votre propre compte.
- **Risque de contrôle anti-fraude du compte** : les appels via cookies/API non officiels peuvent déclencher les contrôles anti-risque des clouds (notamment Baidu, que l'équipe officielle de YunX déconseille elle-même d'utiliser). Privilégiez les pilotes officiels OAuth / Open API (comme 115 Open, 123 Open ou les drivers officiels OpenList) et ne téléchargez que des contenus que vous êtes autorisé à télécharger.

## Licence

L'ensemble du projet est publié sous **GNU AGPL-3.0-or-later** (voir `LICENSE` et `NOTICE`).
Les stratégies d'analyse et de téléchargement étant partiellement portées du projet YunX-Desktop sous licence AGPL-3.0, toute version dérivée modifiée distribuée ou proposée en service sur un réseau doit de même fournir l'intégralité de son code source sous licence AGPL-3.0.
