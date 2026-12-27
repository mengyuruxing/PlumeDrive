[简体中文](./README.md) · [繁體中文](./README.zh-TW.md) · [English](./README.en.md) · [日本語](./README.ja.md) · [한국어](./README.ko.md) · [Español](./README.es.md) · [Français](./README.fr.md) · [Deutsch](./README.de.md) · [Русский](./README.ru.md) · [Português (Brasil)](./README.pt-BR.md)

# PlumeDrive 🪶

> **Ihre Clouds – gesteuert mit einem Satz.** Open-Source-Plattform für gemeinsamen Multi-Cloud-Login, Analyse von Freigabelinks mit Highspeed-Download und nativer KI-MCP-Arbeitsbereich.

PlumeDrive ist eine vollständig quelloffene (**AGPL-3.0-or-later**), lokal ausgerichtete Desktop- und Dienst-Anwendung:
- **Bildet den Multi-Cloud-Workflow von PanTools nach und verbessert ihn**: eine Oberfläche für mehrere Clouds und mehrere Konten, Stapel-Übernahme, kontoübergreifende Suche und Link-Überwachung mit automatischer Übernahme – inklusive eingebautem standardkonformem MCP-Dienst für Ein-Klick-Aufrufe durch KI.
- **Portiert Analyse- und Download-Kern des Open-Source-Projekts YunX (雲析)**: unterstützt das Parsen von Freigabelinks von Quark, UC, Xunlei, Baidu, Alipan, 123, 115, Tianyi Cloud (189), 139 (HeCaiYun), Lanzou, iLanzou, Guangya, Google Drive, OneDrive und weiteren (Algorithmen portiert aus [CYQawa/YunX](https://github.com/CYQawa/YunX) und [tidain/YunX-Desktop](https://github.com/tidain/YunX-Desktop)). Zusammen mit der eigenentwickelten mehrfädigen Range-Segment-Download-Engine mit Wiederaufnahme landen die Dateien direkt auf Ihrer lokalen Festplatte. Beliebige HTTP/HTTPS-Direktlinks werden ebenfalls automatisch erkannt (Dateiname, Größe, Fortsetzbarkeit) und direkt geladen.
- **Anmelde-Komfort „ohne manuelles F12“** (Electron-Desktop-App): Ein Klick auf „Web-Anmeldung“ öffnet die **offizielle Login-Seite** der Cloud. Nach QR-Scan oder Konto-Anmeldung fängt das Programm die Cookies automatisch ab, lässt sie vom Backend prüfen und speichert sie verschlüsselt. Unterstützt außerdem **QR-Code-Login direkt in der Oberfläche**, OAuth-Weiterleitungs-Login, manuelles Einfügen von Cookie/Token sowie die Brücke zu einem lokalen [OpenList](https://github.com/OpenListTeam/OpenList) (bindet die dort bereits eingehängten 40+ Speicher direkt ein).
- **Dynamisches Apple-artiges Mattglas-Design**: mehrere halbtransparente Glasebenen, Umgebungs-Lichtströme, innere Glanzreflexions-Ränder, feine Körnung, physikalische Apple-Style-Federanimationen und GSAP-Wellen-Einstieg, mit Hell/Dunkel-Themen und mehreren Aurora-Farbschemata.
- **Zehnsprachige Oberfläche & Dokumentation**: unterstützt vereinfachtes Chinesisch, traditionelles Chinesisch, Englisch, Japanisch, Koreanisch, Spanisch, Französisch, Deutsch, Russisch und Portugiesisch (Brasilien). Umschalten per Klick unter „Erweiterungen & Einstellungen“ → „Oberflächensprache“, automatische Speicherung (synchronisiert auch Infobereichs-Menü, Systemdialoge und das eingebettete Anmeldefenster).
- **Online-Updateprüfung und Ein-Klick-Update**: „Erweiterungen & Einstellungen“ enthält eine Karte für Version und Online-Update, die offiziellen GitHub Releases prüft. Bei der Windows-Portabelversion werden nach SHA-256-Prüfung automatisch Sicherungskopien angelegt und Programmdateien per Klick ersetzt, gefolgt von einem Neustart zur Fertigstellung (Konten, Einstellungen und Downloads bleiben unverändert). Im Quell-/Web-Modus erscheinen nur `git pull`-Hinweise – Quelldateien werden niemals überschrieben.

## Werbevideo

[![Titelbild des PlumeDrive-Videos](docs/assets/promo-cover.jpg)](https://www.bilibili.com/video/BV1xjSYz5EMm)

> 📺 Vertikales Bilibili-Video (35 s, auf Chinesisch): [Ich habe ein kleines Open-Source-Werkzeug gebaut, mit dem die KI Cloud-Dateien selbst herunterlädt, statt dass ich sie manuell hin- und herschieben muss](https://www.bilibili.com/video/BV1xjSYz5EMm).
> Die gezeigten Listen sind Beispieldaten, die Downloads sind echte lokale Tests und das KI-Gespräch ist illustrativ. Die Stimme wurde per Zero-Shot-Stimmklonen mit IndexTTS2 auf Basis der Open-Source-Stimme „大肥魚 MeloTTS“ synthetisiert (尹紫鹭幻想社 / CC BY-NC 4.0, nur nichtkommerzielle Nutzung).

## Mitmachen

Wir freuen uns über Mitarbeit! Dies ist ein **gemeinschaftsgetriebenes** Open-Source-Projekt – Issues, PRs, Dokumentation, Tests und Plattform-Regressionssamples sind gleichermaßen wichtig:

- 🐞 **Fehler melden / defekte Link-Analyse melden / Funktionswünsche**: nutzen Sie die Vorlagen unter [Issues](https://github.com/mengyuruxing/PlumeDrive/issues/new/choose) (⚠️ bitte unbedingt anonymisieren – keine echten Cookies, Tokens oder Passwörter posten);
- 💬 **Fragen, Konfigurationsbeispiele, Umfragen und Ideen**: [Discussions](https://github.com/mengyuruxing/PlumeDrive/discussions);
- 🗺️ **Was als Nächstes kommt**: siehe [ROADMAP.md](./ROADMAP.md) (mit `good first issue` / `help wanted` markierte Aufgaben eignen sich am besten für den Einstieg);
- 🤝 **Vor dem Einreichen eines PR**: lesen Sie bitte [CONTRIBUTING.md](./CONTRIBUTING.md) (Entwicklungsumgebung, neue Cloud-Anbindung, Code-Struktur, Lizenzhinweise);
- 🔒 **Zusammenarbeit und Berechtigungsgrenzen**: Das Projekt folgt der **Maintainer-Verantwortung** – externe Beiträge laufen über Issues, Discussions sowie Fork + PR. Nur Maintainer besitzen Schreibzugriff auf das Repository und entscheiden über Merges. Für `main` ist Branch-Schutz aktiv (PR-Pflicht, Maintainer-Freigabe nötig, Force-Push/Löschen verboten). Details in [GOVERNANCE.md](./GOVERNANCE.md);
- 🛡️ **Sicherheitslücken**: bitte vertraulich gemäß [SECURITY.md](./SECURITY.md) melden, nicht als öffentliches Issue;
- 📜 **Verhaltenskodex**: [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).

## Für die KI nutzen (MCP)

Öffnen Sie die Seite „KI · MCP-Anbindung“ und aktivieren Sie den MCP-Dienst (Standard `http://127.0.0.1:18923/mcp`):
1. Klicken Sie auf **„OpenCode-Globalkonfig per Klick schreiben“** (fügt im offiziellen OpenCode-V2-Format `mcp.servers` in `~/.config/opencode/opencode.json` zusammen, schaltet OAuth ab, stellt Werkzeuge direkt bereit und legt ein automatisches Backup der Originaldatei an). **OpenCode lädt die Konfiguration automatisch im laufenden Betrieb neu – kein Neustart nötig**; geben Sie in einer Sitzung `/mcps` oder `/reload` ein, um den Verbindungsstatus zu sehen;
2. Oder wechseln Sie auf den Tab OpenCode (stdio), Claude (`type: "http"`) oder Cursor und kopieren Sie das passende Konfigurations-JSON manuell in die Konfigurationsdatei des jeweiligen Clients.
3. **Kein manuelles Schreiben von Prompts nötig**: Beim Handshake liefert der MCP-Server der KI automatisch knappe Routing- und Grenzregeln über das standardmäßige `instructions`-Feld (Unterscheidung „auf diesen PC herunterladen“ vs. „in eine Cloud speichern“, zuerst `parse_share` für eine `parseId` aufrufen, ohne `targetDir` gilt der Standard-Downloadordner, keine Cookies beim Benutzer abfragen usw.). Parameterdetails stehen in der `description` jedes Werkzeugs.

Werkzeuge, die die KI aufrufen kann (**12**, automatisches Präfix `plumedrive_`, nach Anwendungsfall gruppiert):
- **Konten & Analyse**: `list_accounts` (mit `includeProviders=true` werden auch unterstützte Clouds, Funktionen und Kontoanzahl zurückgegeben) · `parse_share` (analysiert Freigabelinks oder -text und liefert Dateien sowie `parseId`; mit `mode="detect"` werden nur Links, Magnete und Zugriffscodes erkannt) · `list_share_folder`;
- **Auf diesen PC herunterladen**: `download_share_to_local` (lädt freigegebene Dateien auf die lokale Festplatte, expandiert Ordner rekursiv und gibt lokale Pfade zurück) · `download_direct` (lädt HTTP/HTTPS-Direktlinks lokal herunter) · `download_drive_files` (lädt Dateien aus einem angemeldeten Cloud-Konto lokal herunter);
- **In eine Cloud speichern (kein lokaler Download)**: `save_share_to_cloud` (speichert freigegebene Dateien in einen Ordner eines angemeldeten Cloud-Kontos);
- **Eigene Cloud durchsuchen**: `list_drive_files` · `search_drive_files`;
- **Aufgaben & Anmeldung**: `get_download_tasks` · `control_download_task` · `get_account_help`.

> Die Werkzeugfläche wurde von 14 auf 12 reduziert: `detect_links` wurde in `parse_share(mode="detect")` integriert, `list_providers` in `list_accounts(includeProviders=true)`, und `download_share` / `save_share` wurden in `download_share_to_local` / `save_share_to_cloud` umbenannt, um „lokal herunterladen“ und „in eine Cloud speichern“ klar zu trennen. Alte Namen bleiben als versteckte Kompatibilitätsaliase aufrufbar (mit alten Rückgabeformen), erscheinen aber nicht mehr in `tools/list`.

## Herunterladen & Installieren (Windows-Portabelversion ohne Installation)

Keine Lust auf Einrichtung einer Entwicklungsumgebung? Laden Sie direkt die aktuelle `PlumeDrive-x.x.x-Windows-x64-Portable.zip` von der **[Releases-Seite](https://github.com/mengyuruxing/PlumeDrive/releases/latest)** herunter:

1. Entpacken Sie das Archiv vollständig in einen beliebigen Ordner und doppelklicken Sie auf **`PlumeDrive\PlumeDrive.exe`** – schon läuft es (ohne Node.js oder sonstige Laufzeitumgebung);
2. Falls beim ersten Start der Windows-SmartScreen-Hinweis „Der Computer wurde durch Windows geschützt“ erscheint, klicken Sie auf „Weitere Informationen“ → „Trotzdem ausführen“ (normaler Hinweis bei einem rein lokalen Offline-Build ohne kommerzielles Code-Signing-Zertifikat);
3. Angemeldete Cloud-Konten werden standardmäßig verschlüsselt im Systemordner `%APPDATA%\PlumeDrive 云羽` gespeichert. Unten links unter „Standard-Downloadspeicherort → Ändern“ legen Sie fest, wohin Dateien gespeichert werden;
4. **Online-Update**: Unter „Erweiterungen & Einstellungen“ → „Version & Online-Updates“ auf „Nach Updates suchen“ klicken; bei einer neuen Version „Mit einem Klick auf vX.Y.Z aktualisieren“ klicken und bestätigen. Das Programm lädt automatisch das offizielle Paket herunter, prüft zwingend den von GitHub Releases bereitgestellten SHA-256-Hash, sichert die alte Version in den Unterordner `update-backup-*` des Datenordners, beendet sich, ersetzt `PlumeDrive.exe` und `resources` und startet automatisch neu. Kontenbestand (`vault.json` / `.vault-key`), Einstellungen und Downloadordner werden zu keinem Zeitpunkt verändert;
5. Beim Ausführen aus dem Quellcode oder mit `pnpm start` zeigt die Updateprüfung lediglich die neueste Version an und verweist auf `git pull` oder Releases – der Quellcode wird niemals durch das Portabelpaket überschrieben;
6. Die Portabelversion unterstützt den optionalen Startparameter `--plume-user-data-dir=<Ordner>` für ein eigenes Datenverzeichnis (praktisch für getrennte Instanzen oder Tests).

## Schnellstart (Entwicklung mit Quellcode)

Voraussetzungen: Node.js ≥ 22.19 (empfohlen: 24), pnpm ≥ 10.26 (empfohlen: 12; im Repo ist `>=10.26.0` in `engines.pnpm` deklariert und `allowBuilds` konfiguriert).

```bash
pnpm install
# Startet Backend-Kern (127.0.0.1:8787) und Vite-Entwicklungsserver (127.0.0.1:5173) gemeinsam
pnpm dev
# Im Browser http://127.0.0.1:5173 öffnen
```

### Desktop-Version (Electron)

Am einfachsten: **`启动云羽桌面版.cmd`** im Stammverzeichnis des Repositories doppelklicken – oder ausführen:

```bash
pnpm desktop
```

Das Skript erkennt fehlende Build-Artefakte automatisch (führt bei Bedarf zuerst `pnpm build` aus) und öffnet das Desktop-Fenster (Schließen minimiert in den Infobereich; Rechtsklick auf das Tray-Symbol beendet die Anwendung).

**Portabelpaket bauen (reiner lokaler Offline-Build, kein Herunterladen von Signaturwerkzeugen nötig)**:

```bash
pnpm dist
# Ergebnisse:
#   release/PlumeDrive/PlumeDrive.exe                        — direkt startbares Portabelverzeichnis
#   release/PlumeDrive-0.4.0-Windows-x64-Portable.zip        — direkt weiterverteilbare ZIP-Datei

# In ein isoliertes Ausgabeverzeichnis bauen (beendet oder überschreibt kein unter release\ laufendes PlumeDrive):
node scripts/build-portable.mjs --out D:\Temp\plume-portable-test
```

> Tritt in Ihrem Netzwerk beim Herunterladen der Electron-Binärdateien von GitHub oder beim Aufruf von Cloud-APIs ein Zertifikatsprüfungsfehler auf (Firmenproxy / Root-Zertifikat von Antivirensoftware), setzen Sie bitte die Systemumgebungsvariable `NODE_USE_SYSTEM_CA=1` und versuchen Sie es erneut.

## Tests & Download-Engine-Regression

```bash
pnpm check              # Rundum-Prüfung: Type-Check des gesamten Repos + Unit-Tests (empfohlen vor jedem PR)
pnpm typecheck          # Nur TypeScript-Typprüfung
pnpm test               # Vitest-Unit-Tests u. a. zu Multi-Thread-Range-Hashes, Zugriffscode-Erkennung, Vault-Verschlüsselung, offiziellen 123-Signaturvektoren, Online-Updater, Fortschrittsmeldung, Versions-Pillen-Wächter, i18n-Wörterbüchern und README-Guard
pnpm build              # Baut Frontend, einzeldateiige Backend-Core-Bundle und Desktop-Shell
pnpm test:downloads     # Bündelt zuerst den Core und läuft dann isolierte Downloadszenarien durch (berührt weder Ihre echte Kontendatei noch Standardordner)
```

`pnpm test:downloads` deckt ab: Byte-genaue SHA-256-Prüfung mehrfädiger Range-Segmente, automatische Umbenennung mit `(1)` bei Namenskollision, Standard-Downloadordner ohne Angabe von `targetDir` (chinesische Pfade), Rückfall auf Einzelstream ohne Range-Unterstützung des Servers, chinesische und Sonderzeichen-Dateinamen, Pause mit Erzeugung von `.plume.json` und Fortsetzung bis zum übereinstimmenden Hash, Abbrechen und Wiederholen nach Fehlern, Obergrenze gleichzeitiger Aufgaben, Kontoanlage und Anmeldung an lokalen WebDAV-/OpenList-Diensten, Verzeichnisbrowsen und rekursiver Ordnerdownload mit erhaltener Hierarchie, Alipan (Freigabe-Parsing + Zugriffscode + Unterordner + Download + Übernahme + Konto-Verifizierung + Login per eingefügter Cookie + Normalisierung von targetDir=0), Tianyi Cloud (Freigabecode/Zugriffscode + Login-Risikokontrolle + klarer Hinweis beim Freigabe-Download), Google Drive (Ordner-Parsing + Unterordner + HEAD-Metadaten einzelner Dateien), OneDrive (1drv.ms-Kurzlinks + Unterordner + Download-Prüfung) sowie Offline-Mocks synthetischer Direktlinks; zusätzlich werden echte MCP-Streamable-HTTP-Aufrufe von `download_direct` / `download_drive_files` / `get_download_tasks` / `control_download_task` durchgeführt, um die Rückgabe von `localPath` zu prüfen.

> `pnpm test:downloads` führt automatisch zuerst `node scripts/bundle-core.mjs` aus (oder separat `pnpm build:bundle`); nur mit gesetzter Umgebungsvariable `PLUME_SUITE_USE_PORTABLE=1` wird die ältere Kopie in `release/` getestet.
> Die APIs neuer Clouds werden in Tests über `setHttpContext` mit fetch-Zuordnungen zu lokalen Mocks umgeleitet – es erfolgt kein Zugriff auf echte Server von Aliyun / Tianyi / Google Drive / OneDrive und es werden keine echten Konten, Cookies oder Tokens benötigt.
> Die Installation der Abhängigkeiten nutzt die pnpm-12-Konfiguration `allowBuilds` (siehe `pnpm-workspace.yaml`). Direkt `pnpm install` / `pnpm check` / `pnpm test:downloads` aufrufen – `--config.verify-deps-before-run=false` ist nicht nötig.

## Sicherheit & Rechtskonformität

- **Lokale Verschlüsselung von Zugangsdaten**: Konto-Cookies/Tokens werden mit AES-256-GCM verschlüsselt im lokalen Datenordner gespeichert (in der Desktop-App bevorzugt über das System-`safeStorage`) und niemals an Dritte hochgeladen. Oberfläche und Protokolle zeigen nur maskierte Werte.
- **Nur lokales Loopback-Listening**: Standardmäßig bindet der Dienst an `127.0.0.1` und prüft den Host-Header gegen DNS-Rebinding; der MCP-Port kann optional durch Bearer Token geschützt werden.
- **Allgemeine Direktlinks lehnen interne Adressen standardmäßig ab**: Direktlink-Parsing und -Download (einschließlich `/api/download/url`, MCP `download_direct`, Direktlink-Freigabe-Download und schrittweiser Redirect-Prüfung des Downloaders) verweigern standardmäßig `127.0.0.1`, LAN-, Link-Local- und Cloud-Metadaten-Adressen sowie IPv4-mapped-IPv6-Formen wie `[::ffff:7f00:1]`. NAS-/Lokaladressen werden erst freigegeben, wenn Sie unter „Erweiterungen & Einstellungen“ die Option „Direktlinks auf private IPs zulassen“ bewusst einschalten. Antwortkörper von Sondierungen werden spätestens nach 2 KB gelesen abgebrochen und Webseiten (HTML) niemals als Datei behandelt. Hostnamen werden nur textuell geprüft und nicht per DNS aufgelöst – zeigt ein DNS-Eintrag auf interne IPs (z. B. `127.0.0.1.sslip.io` / Rebinding), bleibt dies ein bekanntes Restrisiko. Halten Sie lokale Dienste daher nur am Loopback lauschend.
- **Kein Aushebeln von Geschwindigkeitslimits oder Mitgliedsrechten**: Dieses Projekt stellt keine Download-Beschleunigung oder Mittel zur Umgehung von Übernahme-/Speichergrenzen bereit. Regeln zu Tempolimits für Nicht-Mitglieder oder Freigabe-Kontingenten legen die jeweiligen Cloud-Anbieter fest. Das Werkzeug übernimmt innerhalb der gesetzlich zulässigen Berechtigungen Ihres eigenen Kontos lediglich Handarbeiten.
- **Risiko von Konten-Risikokontrollen**: Aufrufe über inoffizielle Cookies/APIs können Risikokontrollen der Cloud auslösen (insbesondere bei Baidu, wovor auch das YunX-Team offiziell warnt). Bevorzugen Sie offizielle OAuth-/Open-API-Treiber (etwa 115 Open, 123 Open oder offizielle OpenList-Treiber) und laden Sie nur Inhalte herunter, zu deren Download Sie berechtigt sind.

## Lizenz

Das gesamte Projekt steht unter **GNU AGPL-3.0-or-later** (siehe `LICENSE` und `NOTICE`).
Da Teile der Analyse- und Download-Strategien aus dem Projekt YunX-Desktop unter AGPL-3.0 portiert wurden, müssen auch alle abgeleiteten, veränderten Versionen, die weitergegeben oder über ein Netzwerk als Dienst angeboten werden, ihren vollständigen Quellcode ebenfalls unter AGPL-3.0 offenlegen.
