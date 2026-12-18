[简体中文](README.md) | [English](README.en.md) | [繁體中文](README.zh-TW.md) | **Deutsch** | [Français](README.fr.md) | [日本語](README.ja.md) | [Italiano](README.it.md) | [한국어](README.ko.md) | [हिन्दी](README.hi.md)

# OpenNex

OpenNex bündelt lokale Terminals und SSH-Sitzungen nach Projekt unter Windows, macOS und Linux. Behalte Änderungen, Entwicklungsserver und Tests im selben Fenster im Blick.

[Download](https://opennex.zeadix.com/en/download/) · [Anleitung](https://opennex.zeadix.com/en/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex mit Git, Verzeichnisliste, Server und Tests](assets/readme/en-workspace.webp)

Jeder Arbeitsbereich speichert seine Tabs und Aufteilung. Über das Kontextmenü eines Tabs öffnest du eine unabhängige Sitzung mit derselben Shell, demselben Verzeichnis und einer Kopie des Befehlsverlaufs.

## Dateien aus Verzeichnislisten öffnen

Führe lokal `ls`, `dir` oder `Get-ChildItem` aus. Halte **Strg** gedrückt und zeige auf einen Namen, um den Pfad zu sehen. Ein Klick öffnet die Datei in der Standardanwendung oder den Ordner im Dateimanager. Unter macOS funktioniert auch **⌘**.

![Dateien aus Verzeichnislisten öffnen](assets/readme/en-files.webp)

- **Pfade einfügen** – Ziehe Dateien oder Ordner ins Terminal oder wähle sie im Kontextmenü aus. Prüfe die absoluten Pfade vor der Eingabe.
- **Symbole** – In den Schnell- oder allgemeinen Einstellungen kannst du die Symbole ausblenden. Die Namen bleiben anklickbar.

## Befehle mit Alt finden

Tippe **Alt** an und durchsuche Verlauf und Favoriten nach Befehl, Name oder Notiz. Mit **↑ ↓** auswählen und mit **Enter** einfügen. Prüfe Verzeichnis, Argumente und Host, bevor du erneut **Enter** drückst.

<img src="assets/readme/en-commands.webp" alt="Befehle mit Alt finden" width="560">

## Fernzugriff und Werkzeuge

- **Fernsteuerung** – Zeige ausgewählte Terminals im Smartphone-Browser im vertrauenswürdigen LAN an. Der Zugriff ist zunächst schreibgeschützt. Eingaben kannst du jederzeit erlauben und wieder sperren.
- **KI-Assistent** – Analysiere Fehler im Terminalkontext und prüfe Vorschläge vor dem Einfügen.
- **Anpassung** – 9 Sprachen, helle und dunkle Designs, eigene Schriften und Tastenkürzel. Klicke zum Prüfen auf Updates auf die Versionsnummer.

## Download und Installation

| Windows | macOS | Linux |
| --- | --- | --- |
| x64 · ARM64 | Apple Silicon | x64 · ARM64 |
| EXE · MSI (x64) · ZIP (x64) | DMG | deb · AppImage |

## Entwicklung und Tests

[Python 3.9+](https://www.python.org/) · [Node.js 22.12+](https://nodejs.org/) · npm · [Rust stable](https://www.rust-lang.org/) · [Tauri 2](https://v2.tauri.app/start/prerequisites/)

Im Stammverzeichnis des Desktop-Repos ausführen. Fehlende Frontend-Abhängigkeiten werden beim ersten Start installiert. Nach Änderungen der Lockdatei `python3 run.py setup` (Windows · `py -3 run.py setup`) ausführen.

### Start auf allen Plattformen

Vite und App starten gemeinsam. Beim Beenden stoppt der eigene Server. Ist Port 5183 belegt, nutzt der Entwicklungsserver den nächsten freien Port. Browsertests verwenden Port 5185.

```bash
# Linux / macOS
python3 run.py dev
```

```powershell
# Windows
py -3 run.py dev
```

### Prüfungen und Tests

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py check` | `py -3 run.py check` | TypeScript · rustfmt · Clippy |
| `python3 run.py test` | `py -3 run.py test` | Rust + Node.js |
| `python3 run.py test ui` | `py -3 run.py test ui` | Playwright · Chromium + WebKit |
| `python3 run.py test all` | `py -3 run.py test all` | Rust + Node.js + Playwright |

## Lokale Builds

Der Build erstellt das Frontend und wählt die Formate anhand von System und Architektur. Ein einzelnes Format ist optional. Lokale Builds enthalten keine signierten Updates.

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py build` | `py -3 run.py build` | Nur Programmdatei |
| `python3 run.py package` | `py -3 run.py package` | Installationspakete |

Ohne das librsvg-Entwicklungspaket wird unter Linux nur ein deb erstellt. Für AppImage die Abhängigkeit installieren.

Ubuntu / Debian · `sudo apt install pkg-config librsvg2-dev`

| OS | Installationspakete | CLI |
| --- | --- | --- |
| Linux | deb + AppImage | `python3 run.py package deb` · `python3 run.py package appimage` |
| macOS | app + DMG | `python3 run.py package dmg` |
| Windows x64 | MSI + NSIS | `py -3 run.py package msi` · `py -3 run.py package nsis` |
| Windows ARM64 | NSIS | `py -3 run.py package nsis` |

Ausgabeordner

- `tauri-app/src-tauri/target/release/opennex-tauri` (Windows · `opennex-tauri.exe`)
- `tauri-app/src-tauri/target/release/bundle/`

Die CI erstellt signierte Releases. [GitHub Actions](.github/workflows/release.yml) · [Tauri](tauri-app/src-tauri/tauri.conf.json)

[React + TypeScript](tauri-app/src/) · [Rust](tauri-app/src-tauri/src/) · [MIT](LICENSE)
