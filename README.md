**简体中文** | [English](README.en.md) | [繁體中文](README.zh-TW.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [日本語](README.ja.md) | [Italiano](README.it.md) | [한국어](README.ko.md) | [हिन्दी](README.hi.md)

# OpenNex

跨平台终端工作台。按项目组织分屏、标签和 SSH 会话，支持 9 种界面语言。

[下载](https://opennex.zeadix.com/zh/download/) · [使用指南](https://opennex.zeadix.com/zh/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex](https://opennex.zeadix.com/ss/zh-workspace.webp)

- 在指令面板搜索历史和收藏，检查参数后再执行。
- 可在手机上只读查看选中的终端，需要输入时再授权。

| Windows | macOS | Linux |
| --- | --- | --- |
| x64 · ARM64 | Apple Silicon | x64 · ARM64 |
| EXE · MSI (x64) · ZIP (x64) | DMG | deb · AppImage |

## 开发与测试

[Python 3.9+](https://www.python.org/) · [Node.js 22.12+](https://nodejs.org/) · npm · [Rust stable](https://www.rust-lang.org/) · [Tauri 2](https://v2.tauri.app/start/prerequisites/)

在客户端仓库根目录运行。首次启动自动安装缺失的前端依赖，锁文件变更后运行 `python3 run.py setup` (Windows · `py -3 run.py setup`)。

### 跨平台启动

自动启动 Vite 和桌面端，退出后回收本次启动的服务。开发端口默认 5183，占用时自动顺延，浏览器测试使用 5185。

```bash
# Linux / macOS
python3 run.py dev
```

```powershell
# Windows
py -3 run.py dev
```

### 检查与测试

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py check` | `py -3 run.py check` | TypeScript · rustfmt · Clippy |
| `python3 run.py test` | `py -3 run.py test` | Rust + Node.js |
| `python3 run.py test ui` | `py -3 run.py test ui` | Playwright · Chromium + WebKit |
| `python3 run.py test all` | `py -3 run.py test all` | Rust + Node.js + Playwright |

## 本地打包

打包前自动构建前端，按本机系统和架构选择格式。可指定单个格式。本地构建不生成签名更新包。

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py build` | `py -3 run.py build` | 仅生成可执行文件 |
| `python3 run.py package` | `py -3 run.py package` | 安装包 |

Linux 缺少 librsvg 开发包时，默认只生成 deb。要构建 AppImage，先安装依赖。

Ubuntu / Debian · `sudo apt install pkg-config librsvg2-dev`

| OS | 安装包 | CLI |
| --- | --- | --- |
| Linux | deb + AppImage | `python3 run.py package deb` · `python3 run.py package appimage` |
| macOS | app + DMG | `python3 run.py package dmg` |
| Windows x64 | MSI + NSIS | `py -3 run.py package msi` · `py -3 run.py package nsis` |
| Windows ARM64 | NSIS | `py -3 run.py package nsis` |

输出目录

- `tauri-app/src-tauri/target/release/opennex-tauri` (Windows · `opennex-tauri.exe`)
- `tauri-app/src-tauri/target/release/bundle/`

正式签名发布由 CI 处理。 [GitHub Actions](.github/workflows/release.yml) · [Tauri](tauri-app/src-tauri/tauri.conf.json)

[React + TypeScript](tauri-app/src/) · [Rust](tauri-app/src-tauri/src/) · [MIT](LICENSE)
