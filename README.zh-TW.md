[简体中文](README.md) | [English](README.en.md) | **繁體中文** | [Deutsch](README.de.md) | [Français](README.fr.md) | [日本語](README.ja.md) | [Italiano](README.it.md) | [한국어](README.ko.md) | [हिन्दी](README.hi.md)

# OpenNex

OpenNex 是適用於 Windows、macOS 和 Linux 的終端機工作台。依專案整理本機終端機與 SSH 工作階段，在同一個視窗查看程式碼異動、執行服務與追蹤測試結果。

[下載](https://opennex.zeadix.com/zh/download/) · [使用指南](https://opennex.zeadix.com/zh/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex 分割畫面中的 Git 狀態、目錄清單、開發伺服器與測試](assets/readme/zh-workspace.webp)

各工作區分別保存分頁與分割配置。用滑鼠右鍵按一下分頁，即可複製出獨立的終端機，沿用原本的 Shell、工作目錄與已記錄的指令歷程。

## 從目錄清單開啟檔案

在本機執行 `ls`、`dir` 或 `Get-ChildItem`。按住 **Ctrl** 將滑鼠移到名稱上查看路徑，按一下即可用預設應用程式開啟檔案，或用檔案管理員開啟資料夾。macOS 也支援 **⌘**。

![從目錄清單開啟檔案](assets/readme/zh-files.webp)

- **插入路徑**　拖入檔案或資料夾，或從右鍵選單挑選。確認絕對路徑後再按 Enter。
- **切換圖示**　在快捷設定或一般設定中切換。隱藏圖示後仍可按一下名稱開啟檔案。

## 用 Alt 找回指令

輕按 **Alt**，依指令、名稱或備註搜尋歷程與收藏。用 **↑ ↓** 選擇，按 **Enter** 填入。檢查目錄、參數與主機後，再按 **Enter** 執行。

<img src="assets/readme/zh-commands.webp" alt="用 Alt 找回指令" width="560">

## 遠端控制與工作台工具

- **遠端控制**　在可信任的區域網路內，以手機瀏覽器唯讀查看指定終端機。可隨時授予或撤銷輸入權限。
- **AI 助手**　搭配終端機內容分析錯誤，檢查建議的指令後再填入。
- **個人化**　支援 9 種介面語言、深淺色主題、自訂字型與快速鍵。按一下版本號即可檢查更新。

## 下載與安裝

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
