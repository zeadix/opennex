# OpenNex — Product Context

## What
OpenNex 是一个跨平台(Windows/macOS/Linux)工作空间终端管理器:多工作空间、分屏终端、按终端隔离的会话命令记忆、AI 权限模式助手、SSH 主机与远程控制(局域网二维码 / 广域网隧道)、终端友好可录制快捷键、十套主题与自定义主题编辑器、在线自更新。

当前唯一迭代线是 **Tauri 2 + React + TypeScript 桌面客户端**(`tauri-app/`;Rust 端 portable-pty + WebSocket 会话服务)。旧 egui 桌面版已于 v0.1.68 移除;官网(`website/`,Astro)独立部署。

## Who
- 主画像 Alex：开发者/运维，键盘流，开多终端跑 TUI（vim/opencode/htop），要求效率与低干扰
- 次画像 Jordan：轻度命令行用户，鼠标流，需要可发现的操作路径与温和的引导

## Register
产品型界面（design serves the product）。基调：**专业克制**——信息密度可高但必须有层级，动效仅用于反馈而非装饰，颜色来自主题系统不做临时发挥。对标产品：Alacritty 的性能专注 + Windows Terminal 的管理能力。

## Design Ground Rules
- 所有 UI 颜色走主题 token（--bg/--bg-panel/--bg-elevated/--text/--accent/...），禁止硬编码；弱文字/次要文字由对比度守卫保证 ≥4.5:1
- 交互控件必须 hover/pressed/focus 三态
- 字号层级：11（辅助）/12（正文）/13（菜单·标签）/15（面板标题），间距 4 的倍数
- 弹窗与浮窗可 Esc 关闭（终端焦点内的 Esc 永远属于终端程序）；危险操作有确认；反馈走 toast（可读不依赖时长）
- 应用快捷键一律 `Ctrl+Shift+…`（终端友好方案，默认表见 `tauri-app/src/shortcuts/shortcuts.ts`）；`Ctrl+字母/F 键` 留给终端程序；经典(旧 egui)方案可在设置切回
- 外壳层级：左侧固定工作空间侧栏（可折叠/拖宽，<1000px 自动折叠）、单条终端标签栏（自动命名：稳定前台程序名 ≥1.5s 才改）、右侧工具面板一次一个（AI/历史/收藏/SSH/系统资源/快捷设置）
- 终端显示（三平台一致，实现见 `tauri-app/src/terminal/render.ts`，回归 `test/terminal-render.mjs`）：画布渲染器逐格拷贝字形（中文/符号不拉动后续字符），盒线与块元素程序绘制、不依赖系统字体；容器无内边距，不足一格的余量用最后一列/行的底色延伸；CJK 回退用内置 Maple Mono CN 子集（`scripts/build-cjk-subset.py`，汉字恰为两格，OFL）
- 空状态必须说明能做什么并给一个主按钮（EmptyState 组件）
- i18n：9 语言全量覆盖，禁止 UI 层硬编码文案
