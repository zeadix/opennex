[简体中文](README.md) | [English](README.en.md) | **繁體中文** | [Deutsch](README.de.md) | [Français](README.fr.md) | [日本語](README.ja.md) | [Italiano](README.it.md) | [한국어](README.ko.md) | [हिन्दी](README.hi.md)

# OpenNex

跨平台終端工作台。依專案管理分割視窗、分頁與 SSH 工作階段，支援 9 種介面語言。

[下載](https://opennex.zeadix.com/zh/download/) · [使用指南](https://opennex.zeadix.com/zh/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex](https://opennex.zeadix.com/ss/zh-workspace.webp)

- 搜尋指令歷史與收藏，確認參數後再執行。
- 在手機上以唯讀模式查看選取的終端，需要輸入時再授權。

| Windows | macOS | Linux |
| --- | --- | --- |
| x64 · ARM64 | Apple Silicon | x64 · ARM64 |
| EXE · MSI (x64) · ZIP (x64) | DMG | deb · AppImage |

## 開發與測試

[Python 3.9+](https://www.python.org/) · [Node.js 22.12+](https://nodejs.org/) · npm · [Rust stable](https://www.rust-lang.org/) · [Tauri 2](https://v2.tauri.app/start/prerequisites/)

在桌面版儲存庫根目錄執行。首次啟動自動安裝缺少的前端相依套件。鎖定檔變更後執行 `python3 run.py setup` (Windows · `py -3 run.py setup`)。

### 跨平台啟動

自動啟動 Vite 與桌面程式，結束時關閉本次啟動的服務。開發預設使用 5183，若已占用則自動改用下一個可用連接埠，瀏覽器測試使用 5185。

```bash
# Linux / macOS
python3 run.py dev
```

```powershell
# Windows
py -3 run.py dev
```

### 檢查與測試

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py check` | `py -3 run.py check` | TypeScript · rustfmt · Clippy |
| `python3 run.py test` | `py -3 run.py test` | Rust + Node.js |
| `python3 run.py test ui` | `py -3 run.py test ui` | Playwright · Chromium + WebKit |
| `python3 run.py test all` | `py -3 run.py test all` | Rust + Node.js + Playwright |

## 本機打包

打包前自動建置前端，依本機系統與架構選擇格式。也可指定單一格式。本機建置不產生簽署更新套件。

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py build` | `py -3 run.py build` | 僅產生執行檔 |
| `python3 run.py package` | `py -3 run.py package` | 安裝套件 |

Linux 缺少 librsvg 開發套件時，預設只產生 deb。建置 AppImage 前請安裝相依套件。

Ubuntu / Debian · `sudo apt install pkg-config librsvg2-dev`

| OS | 安裝套件 | CLI |
| --- | --- | --- |
| Linux | deb + AppImage | `python3 run.py package deb` · `python3 run.py package appimage` |
| macOS | app + DMG | `python3 run.py package dmg` |
| Windows x64 | MSI + NSIS | `py -3 run.py package msi` · `py -3 run.py package nsis` |
| Windows ARM64 | NSIS | `py -3 run.py package nsis` |

輸出目錄

- `tauri-app/src-tauri/target/release/opennex-tauri` (Windows · `opennex-tauri.exe`)
- `tauri-app/src-tauri/target/release/bundle/`

正式簽署發行由 CI 處理。 [GitHub Actions](.github/workflows/release.yml) · [Tauri](tauri-app/src-tauri/tauri.conf.json)

[React + TypeScript](tauri-app/src/) · [Rust](tauri-app/src-tauri/src/) · [MIT](LICENSE)
