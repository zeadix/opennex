[简体中文](README.md) | [English](README.en.md) | [繁體中文](README.zh-TW.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | **日本語** | [Italiano](README.it.md) | [한국어](README.ko.md) | [हिन्दी](README.hi.md)

# OpenNex

OpenNex は Windows、macOS、Linux 向けのターミナルです。ローカルシェルと SSH セッションをプロジェクト別にまとめ、変更内容、開発サーバー、テスト結果を一画面で確認できます。

[ダウンロード](https://opennex.zeadix.com/en/download/) · [ガイド](https://opennex.zeadix.com/en/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![Git、ファイル一覧、開発サーバー、テストを並べた分割画面](assets/readme/en-workspace.webp)

タブと分割レイアウトはワークスペースごとに保存されます。タブを右クリックして複製すると、同じシェルと作業ディレクトリで、記録済みの履歴を引き継いだ独立したセッションが開きます。

## 一覧からファイルを開く

ローカルで `ls`、`dir`、`Get-ChildItem` を実行します。**Ctrl** を押しながら名前にポインターを合わせるとパスが表示され、クリックすると既定のアプリやファイルマネージャーで開きます。macOS では **⌘** も使えます。

![一覧からファイルを開く](assets/readme/en-files.webp)

- **パスの挿入**　ファイルやフォルダーをドロップするか、右クリックメニューから選択します。絶対パスを確認してから Enter を押します。
- **アイコンの切り替え**　クイック設定または一般設定で非表示にしても、名前はクリックできます。

## Alt でコマンドを検索

**Alt** を軽く押すと、履歴とお気に入りをコマンド、名前、メモで検索できます。**↑ ↓** で選び、**Enter** で挿入します。ディレクトリ、引数、接続先を確認し、もう一度 **Enter** を押して実行します。

<img src="assets/readme/en-commands.webp" alt="Alt でコマンドを検索" width="560">

## リモート操作とツール

- **リモート操作**　信頼できる LAN 内でスマートフォンから選択した端末を閲覧できます。初期状態は読み取り専用で、入力権限はいつでも付与・解除できます。
- **AI アシスタント**　端末の出力を使ってエラーを分析し、提案されたコマンドを挿入前に確認できます。
- **カスタマイズ**　9 言語、ライト・ダークテーマ、フォント、ショートカットに対応。バージョン番号から更新を確認できます。

## ダウンロードとインストール

| Windows | macOS | Linux |
| --- | --- | --- |
| x64 · ARM64 | Apple Silicon | x64 · ARM64 |
| EXE · MSI (x64) · ZIP (x64) | DMG | deb · AppImage |

## 開発とテスト

[Python 3.9+](https://www.python.org/) · [Node.js 22.12+](https://nodejs.org/) · npm · [Rust stable](https://www.rust-lang.org/) · [Tauri 2](https://v2.tauri.app/start/prerequisites/)

デスクトップ版のリポジトリ直下で実行します。初回に不足する依存関係を自動でインストールします。ロックファイル変更後は `python3 run.py setup` (Windows · `py -3 run.py setup`) を実行します。

### 全プラットフォーム共通の起動方法

Vite とアプリが同時に起動し、終了時にサーバーを停止します。開発時は 5183 が使用中なら次の空きポートを使います。ブラウザテストには 5185 を使います。

```bash
# Linux / macOS
python3 run.py dev
```

```powershell
# Windows
py -3 run.py dev
```

### チェックとテスト

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py check` | `py -3 run.py check` | TypeScript · rustfmt · Clippy |
| `python3 run.py test` | `py -3 run.py test` | Rust + Node.js |
| `python3 run.py test ui` | `py -3 run.py test ui` | Playwright · Chromium + WebKit |
| `python3 run.py test all` | `py -3 run.py test all` | Rust + Node.js + Playwright |

## ローカルビルド

フロントエンドをビルドし、OS とアーキテクチャから形式を選びます。形式の個別指定も可能です。署名付き更新パッケージは生成しません。

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py build` | `py -3 run.py build` | 実行ファイルのみ |
| `python3 run.py package` | `py -3 run.py package` | インストーラー |

Linux で librsvg 開発パッケージがない場合は deb のみを生成します。AppImage には次の依存関係が必要です。

Ubuntu / Debian · `sudo apt install pkg-config librsvg2-dev`

| OS | インストーラー | CLI |
| --- | --- | --- |
| Linux | deb + AppImage | `python3 run.py package deb` · `python3 run.py package appimage` |
| macOS | app + DMG | `python3 run.py package dmg` |
| Windows x64 | MSI + NSIS | `py -3 run.py package msi` · `py -3 run.py package nsis` |
| Windows ARM64 | NSIS | `py -3 run.py package nsis` |

出力先

- `tauri-app/src-tauri/target/release/opennex-tauri` (Windows · `opennex-tauri.exe`)
- `tauri-app/src-tauri/target/release/bundle/`

署名付きの正式リリースは CI が処理します。 [GitHub Actions](.github/workflows/release.yml) · [Tauri](tauri-app/src-tauri/tauri.conf.json)

[React + TypeScript](tauri-app/src/) · [Rust](tauri-app/src-tauri/src/) · [MIT](LICENSE)
