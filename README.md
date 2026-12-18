**简体中文** | [English](README.en.md) | [繁體中文](README.zh-TW.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [日本語](README.ja.md) | [Italiano](README.it.md) | [한국어](README.ko.md) | [हिन्दी](README.hi.md)

# OpenNex

OpenNex 是适用于 Windows、macOS 和 Linux 的终端工作台。按项目组织本地终端和 SSH 会话，在同一个窗口里查看代码变更、运行服务、跟踪测试结果。

[下载](https://opennex.zeadix.com/zh/download/) · [使用指南](https://opennex.zeadix.com/zh/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex 深色工作台，左侧查看 Git 状态和目录，右侧同时运行开发服务和测试](assets/readme/zh-workspace.webp)

每个工作空间独立保存分屏和标签布局。想在当前目录再开一个终端？右键标签，选择 **创建相同控制台**。新标签沿用原来的 Shell、工作目录和已记录的指令历史，两个会话可以独立操作。

## 从目录列表直接打开文件

在本地终端运行 `ls`、`dir` 或 `Get-ChildItem`。按住 **Ctrl** 悬停查看路径，单击名称即可用默认应用打开文件，或用文件管理器打开目录。macOS 也支持 **⌘**。

![从目录列表直接打开文件](assets/readme/zh-files.webp)

- **插入路径**　拖入文件或文件夹，或在终端右键菜单中选择路径。绝对路径会填入命令行，确认后再按回车。
- **切换图标**　在「快捷设置」或「设置 → 通用 → 终端文件增强」里切换目录列表图标。隐藏图标后仍可点击打开文件。

## 用 Alt 找回用过的指令

轻按 **Alt**，按指令、名称或备注搜索历史与收藏。用 **↑ ↓** 选择，按 **Enter** 填入终端。检查目录、参数和目标主机后，再按一次 **Enter** 执行。

<img src="assets/readme/zh-commands.webp" alt="用 Alt 找回用过的指令" width="560">

## 远程控制与工作台工具

- **远程控制**　在可信局域网内，用手机浏览器查看选中的终端。默认只读，需要输入时再授权，随时可以撤销。
- **AI 助手**　结合终端上下文分析报错，查看建议的指令，再决定是否填入。
- **个性化**　支持 9 种界面语言、明暗主题、自定义字体和快捷键。点击右上角版本号即可检查更新。

## 下载安装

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
