[简体中文](README.md) | [English](README.en.md) | [繁體中文](README.zh-TW.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [日本語](README.ja.md) | **Italiano** | [한국어](README.ko.md) | [हिन्दी](README.hi.md)

# OpenNex

OpenNex riunisce terminali locali e sessioni SSH per progetto su Windows, macOS e Linux. Controlla modifiche, server di sviluppo e test in una sola finestra.

[Scarica](https://opennex.zeadix.com/en/download/) · [Guida](https://opennex.zeadix.com/en/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex con Git, file, server di sviluppo e test](assets/readme/en-workspace.webp)

Ogni spazio di lavoro salva le proprie schede e la disposizione dei pannelli. Dal menu contestuale di una scheda puoi creare una sessione indipendente con la stessa shell, la stessa cartella e una copia della cronologia.

## Aprire i file dal terminale

Esegui `ls`, `dir` o `Get-ChildItem` in locale. Tieni premuto **Ctrl** e passa sul nome per vedere il percorso. Un clic apre il file con l’app predefinita o la cartella nel gestore dei file. Su macOS funziona anche **⌘**.

![Aprire i file dal terminale](assets/readme/en-files.webp)

- **Percorsi** – Trascina file o cartelle nel terminale o sceglili dal menu contestuale. Verifica il percorso assoluto prima di premere Invio.
- **Icone** – Puoi nasconderle dalle impostazioni rapide o generali. I nomi rimangono cliccabili.

## Ritrovare i comandi con Alt

Premi brevemente **Alt** per cercare nella cronologia e nei preferiti per comando, nome o nota. Seleziona con **↑ ↓** e inserisci con **Invio**. Verifica cartella, argomenti e host prima di premere nuovamente **Invio**.

<img src="assets/readme/en-commands.webp" alt="Ritrovare i comandi con Alt" width="560">

## Accesso remoto e strumenti

- **Controllo remoto** – Visualizza i terminali scelti dal telefono su una rete locale fidata. L’accesso iniziale è in sola lettura. Puoi concedere o revocare il permesso di scrittura.
- **Assistente IA** – Analizza gli errori usando il contesto del terminale e verifica i suggerimenti prima di inserirli.
- **Preferenze** – 9 lingue, temi chiari e scuri, caratteri e scorciatoie personalizzabili. Fai clic sulla versione per verificare gli aggiornamenti.

## Download e installazione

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
