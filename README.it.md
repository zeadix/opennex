[简体中文](README.md) | [English](README.en.md) | [繁體中文](README.zh-TW.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [日本語](README.ja.md) | **Italiano** | [한국어](README.ko.md) | [हिन्दी](README.hi.md)

# OpenNex

OpenNex organizza pannelli, schede e sessioni SSH per progetto. L’interfaccia è disponibile in 9 lingue.

[Scarica](https://opennex.zeadix.com/en/download/) · [Guida](https://opennex.zeadix.com/en/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex](https://opennex.zeadix.com/ss/en-workspace.webp)

- Cerca i comandi nella cronologia e nei preferiti e controlla i parametri prima di eseguirli.
- Visualizza i terminali selezionati sul telefono in sola lettura e abilita la scrittura quando serve.

| Windows | macOS | Linux |
| --- | --- | --- |
| x64 · ARM64 | Apple Silicon | x64 · ARM64 |
| EXE · MSI (x64) · ZIP (x64) | DMG | deb · AppImage |

## Sviluppo e test

[Python 3.9+](https://www.python.org/) · [Node.js 22.12+](https://nodejs.org/) · npm · [Rust stable](https://www.rust-lang.org/) · [Tauri 2](https://v2.tauri.app/start/prerequisites/)

Esegui i comandi dalla radice del repository desktop. Le dipendenze mancanti vengono installate al primo avvio. Dopo modifiche al file di blocco esegui `python3 run.py setup` (Windows · `py -3 run.py setup`).

### Avvio multipiattaforma

Vite e l’app si avviano insieme. Il server si arresta alla chiusura. Se la porta 5183 è occupata, il server usa la successiva disponibile. I test del browser usano la porta 5185.

```bash
# Linux / macOS
python3 run.py dev
```

```powershell
# Windows
py -3 run.py dev
```

### Controlli e test

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py check` | `py -3 run.py check` | TypeScript · rustfmt · Clippy |
| `python3 run.py test` | `py -3 run.py test` | Rust + Node.js |
| `python3 run.py test ui` | `py -3 run.py test ui` | Playwright · Chromium + WebKit |
| `python3 run.py test all` | `py -3 run.py test all` | Rust + Node.js + Playwright |

## Build locale

Lo script compila il frontend e sceglie i formati in base a sistema e architettura. Puoi specificare un solo formato. La build locale esclude gli aggiornamenti firmati.

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py build` | `py -3 run.py build` | Solo eseguibile |
| `python3 run.py package` | `py -3 run.py package` | Pacchetti di installazione |

Senza il pacchetto di sviluppo librsvg, Linux genera solo un deb. Installa la dipendenza per AppImage.

Ubuntu / Debian · `sudo apt install pkg-config librsvg2-dev`

| OS | Pacchetti di installazione | CLI |
| --- | --- | --- |
| Linux | deb + AppImage | `python3 run.py package deb` · `python3 run.py package appimage` |
| macOS | app + DMG | `python3 run.py package dmg` |
| Windows x64 | MSI + NSIS | `py -3 run.py package msi` · `py -3 run.py package nsis` |
| Windows ARM64 | NSIS | `py -3 run.py package nsis` |

Cartella di destinazione

- `tauri-app/src-tauri/target/release/opennex-tauri` (Windows · `opennex-tauri.exe`)
- `tauri-app/src-tauri/target/release/bundle/`

La CI gestisce i rilasci firmati. [GitHub Actions](.github/workflows/release.yml) · [Tauri](tauri-app/src-tauri/tauri.conf.json)

[React + TypeScript](tauri-app/src/) · [Rust](tauri-app/src-tauri/src/) · [MIT](LICENSE)
