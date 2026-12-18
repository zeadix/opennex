[简体中文](README.md) | [English](README.en.md) | [繁體中文](README.zh-TW.md) | **Deutsch** | [Français](README.fr.md) | [日本語](README.ja.md) | [Italiano](README.it.md) | [한국어](README.ko.md) | [हिन्दी](README.hi.md)

# OpenNex

OpenNex bündelt geteilte Terminalansichten, Tabs und SSH-Sitzungen nach Projekt. Die Oberfläche ist in 9 Sprachen verfügbar.

[Download](https://opennex.zeadix.com/en/download/) · [Anleitung](https://opennex.zeadix.com/en/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex](https://opennex.zeadix.com/ss/en-workspace.webp)

- Durchsuche Verlauf und Favoriten und prüfe die Argumente vor der Ausführung.
- Öffne ausgewählte Terminals auf dem Smartphone im Lesemodus und erlaube Eingaben bei Bedarf.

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
