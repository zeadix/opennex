import { useI18n } from '../i18n-context';
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { SearchAddon } from "@xterm/addon-search";
import { FiCopy, FiClipboard, FiFile, FiFolder } from "react-icons/fi";
import { pathArguments, terminalPathTargets } from "./fileDrop";
import { attachListings } from "./listings";
import { defaultFileView, type FileView } from "../settings";
import { attachTerminalLinks } from "./links";
import { ReadlineRedraw } from "./readline";
import SearchBar from "./SearchBar";
import { loadShortcuts, matchesBinding } from "../shortcuts/shortcuts";
import {
  broadcastEnabled,
  broadcastGroup,
  broadcastInput,
  cursorBySlot,
  cursorRefreshers,
  focusedSlot,
  inputState,
  insertCommand,
  registerSocket,
  sockets,
  unregisterSocket,
  isEditableOutsideTerminal,
} from "./registry";

/** Drag an overlay by a handle; `apply` receives the new viewport position. */
export function beginOverlayDrag(e: React.MouseEvent, apply: (x: number, y: number) => void) {
  const el = (e.currentTarget as HTMLElement).parentElement;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const dx = e.clientX - rect.left;
  const dy = e.clientY - rect.top;
  const move = (ev: MouseEvent) => apply(ev.clientX - dx, ev.clientY - dy);
  const up = () => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
}
import { invoke } from "./tauri";
import { copyToClipboard, pasteFromClipboard } from "./clipboard";
import { mixColors } from "../theme/themes";
import { terminalFontOptions, preloadTermFonts } from "./fontStack";
import {
  createEdgeFill,
  dropScrollbarAllowance,
  guardCanvasBacking,
  installRenderer,
  fitTerminal,
  tuneCellWidth,
  type EdgeTheme,
} from "./render";

/** 最近一次读到的终端主题色中「底色延伸」要用的部分(所有 pane 共用同一套 CSS 变量)。 */
let edgeTheme: EdgeTheme = { background: "#0b0e14", ansi: [] };

/** 搜索高亮装饰色:以当前终端底色为基色调入黄色——深色主题得到暗黄底
 * (浅色文字仍可读),浅色主题得到淡黄底(深色文字仍可读)。decorations
 * 要求不透明 #RRGGBB,不能用半透明叠加。 */
function searchDecorations() {
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue("--term-background")
    .trim();
  const m = /^#([0-9a-fA-F]{6})$/.exec(raw);
  const base = m ? m[0] : "#101418";
  return {
    matchBackground: mixColors(base, "#ffd21e", 0.42),
    matchOverviewRuler: mixColors(base, "#ffd21e", 0.8),
    activeMatchBackground: mixColors(base, "#ffad1e", 0.66),
    activeMatchColorOverviewRuler: "#ffad1e",
  };
}

import "@xterm/xterm/css/xterm.css";

/**
 * Command suggestions for the typed `word` (port of egui's
 * completion.rs): history entries matching the WHOLE text by prefix,
 * ranked by re-run count; then PATH executables by prefix, skipping
 * names already covered by a history entry's first token.
 */
function suggestions(word: string, rankedHistory: string[], pathCmds: string[], limit = 10): string[] {
  if (!word) return [];
  const out: string[] = [];
  const covered = new Set<string>();
  for (const cmd of rankedHistory) {
    if (out.length >= limit) break;
    if (cmd.startsWith(word) && !out.includes(cmd)) {
      const first = cmd.split(/\s+/)[0];
      if (first) covered.add(first);
      out.push(cmd);
    }
  }
  for (const name of pathCmds) {
    if (out.length >= limit) break;
    if (name.startsWith(word) && !covered.has(name)) out.push(name);
  }
  return out;
}

function readTerminalTheme() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  // Dedicated --term-* tokens (theme editor) fall back to the UI colors.
  const ansi = Array.from({ length: 16 }, (_, i) => v(`--term-ansi-${i}`, "#000000"));
  const background = v("--term-background", v("--bg", "#0b0e14"));
  edgeTheme = { background, ansi };
  return {
    background,
    foreground: v("--term-foreground", v("--text", "#d7dce7")),
    cursor: v("--term-cursor", v("--accent", "#4fc3f7")),
    cursorAccent: v("--bg", "#0b0e14"),
    selectionBackground: v("--term-selection", v("--accent-dim", "#23465c")),
    black: ansi[0], red: ansi[1], green: ansi[2], yellow: ansi[3],
    blue: ansi[4], magenta: ansi[5], cyan: ansi[6], white: ansi[7],
    brightBlack: ansi[8], brightRed: ansi[9], brightGreen: ansi[10],
    brightYellow: ansi[11], brightBlue: ansi[12], brightMagenta: ansi[13],
    brightCyan: ansi[14], brightWhite: ansi[15],
  };
}

interface StartResult {
  session: string;
  wsPort: number;
  desktopKey?: string;
  windowsBuild?: number;
  /** 实际启动的程序名(可执行文件名):终端标签按它校正。 */
  shell?: string;
}

/** pane 根进程是否为命令行 shell。以非 shell 程序启动的 pane(根进程本身
 *  就是应用)不存在 shell 提示符,永不自动匹配;SSH / PowerShell / WSL 等虽
 *  走 command 通道,但进去之后仍是命令行 shell。 */
function isShellCommand(program: string): boolean {
  const name = program.split(/[\\/]/).pop() ?? "";
  return /^(ash|bash|cmd|csh|dash|elvish|fish|ksh|mksh|nu|powershell|pwsh|sh|ssh|tcsh|wsl|xonsh|yash|zsh)(\.exe)?$/i.test(name);
}

const ALT_ARROW: Record<string, string> = { ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D" };
/** xterm.js 用 navigator.platform 判 macOS(与它的按键编码规则保持同一判据)。 */
const IS_MAC = /Mac|iPhone|iPad|iPod/.test(navigator.platform);

/** Session-exit sentinel prefix (OSC 777). The backend appends the
 * real shell status after it (";exit 0" / ";exit 1" / ";closed"). */
const SENTINEL_PREFIX = "\x1b]777;session-exit";

/** Byte offset of the session-exit sentinel in a WS chunk (-1 if absent). */
function findSentinel(hay: Uint8Array): number {
  const pat = new TextEncoder().encode(SENTINEL_PREFIX);
  outer: for (let i = 0; i + pat.length <= hay.length; i++) {
    for (let j = 0; j < pat.length; j++) {
      if (hay[i + j] !== pat[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * One PTY-backed terminal. Raw bytes flow over a localhost WebSocket:
 * PTY(Rust) -> WS -> xterm.write, and xterm.onData -> WS -> PTY.
 * Resize: ResizeObserver -> fit -> resize message -> Rust resizes the
 * PTY winsize.
 */
interface TerminalPaneProps {
  workspaceId: number;
  sessionId: number;
  themeId: string;
  fontSize: number;
  command?: string[];
  shell?: string;
  cwd?: string;
  autoMatch?: boolean;
  /** 补全面板来源：auto=历史+系统合并；system=仅 PATH 命令；history=仅历史。 */
  suggestSource?: "auto" | "system" | "history";
  /** 开=补全面板跟随输入光标；关=固定位置（顶部拖拽条可拖、位置记忆）。 */
  followCursor?: boolean;
  copyOnSelect?: boolean;
  fileView?: FileView;
  onFontStep?: (delta: number) => void;
  name?: string;
  /** 标签自动命名:后端报告稳定前台程序名时回调(空名不回调)。 */
  /** 稳定前台程序名(标签自动命名);空串 = 程序退出、shell 回到前台。 */
  onAutoName?: (slot: number, name: string) => void;
  /** 会话已建立:`shell` 是后端实际启动的程序名(可执行文件名)。 */
  onShellStarted?: (slot: number, shell: string) => void;
}

export default function TerminalPane(props: TerminalPaneProps) {
  // Reset local caches and overlays before another workspace can render them.
  return <WorkspaceTerminalPane key={`${props.workspaceId}:${props.sessionId}`} {...props} />;
}

function WorkspaceTerminalPane({
  workspaceId,
  sessionId,
  themeId,
  fontSize,
  command,
  shell,
  cwd,
  autoMatch,
  suggestSource,
  followCursor,
  copyOnSelect,
  fileView = defaultFileView,
  onFontStep,
  name,
  onAutoName,
  onShellStarted,
}: TerminalPaneProps) {
  const T = useI18n();
  // Keep long-lived PTY callbacks current without restarting the session.
  const Tref = useRef(T);
  Tref.current = T;
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const viewRef = useRef(fileView);
  const listingRef = useRef<ReturnType<typeof attachListings> | null>(null);
  useEffect(() => {
    viewRef.current = fileView;
    listingRef.current?.schedule();
  }, [fileView, themeId, fontSize]);
  /** 悬浮滚动滑块(滚动时出现,停下后淡出)。 */
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  // 搜索命中计数(来自 SearchAddon 事件),转发给搜索条显示 2/3 或「无结果」。
  const [searchRes, setSearchRes] = useState<{ index: number; count: number } | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const fontChange = useRef(onFontStep);
  fontChange.current = onFontStep;
  const fitRef = useRef<{ fitAndSync: () => void } | null>(null);
  // Custom right-click menu — the webview's own context
  // menu is suppressed app-wide, this is the only menu terminals show.
  const [ctx, setCtx] = useState<{ x: number; y: number } | null>(null);
  // Auto-match state: current input line + suggestion list + history
  // cache. The overlay mirrors egui's HistoryNav: pristine (no arrows
  // used) Enter stays a plain terminal Enter and Tab completes; after
  // navigation Enter confirms the highlighted entry.
  const [suggest, setSuggest] = useState<{
    list: string[];
    word: string;
    sel: number;
    navigated: boolean;
  } | null>(null);
  const historyRef = useRef<{ id: number; cmd: string; hits: number }[]>([]);
  const pathCmdsRef = useRef<string[]>([]);
  // 数据源补拉去重：挂载时的首次请求已在途（初始 true），懒加载每来源
  // 每面板至多补拉一次。
  const pathCmdsLoadingRef = useRef(true);
  const histLoadingRef = useRef(true);
  const pathCmdsEnsuredRef = useRef(false);
  const histEnsuredRef = useRef(false);
  const suggestSourceRef = useRef(suggestSource);
  suggestSourceRef.current = suggestSource;
  const autoMatchRef = useRef(autoMatch);
  autoMatchRef.current = autoMatch;
  const copyOnSelectRef = useRef(copyOnSelect);
  copyOnSelectRef.current = copyOnSelect;
  const onAutoNameRef = useRef(onAutoName);
  onAutoNameRef.current = onAutoName;
  const onShellStartedRef = useRef(onShellStarted);
  onShellStartedRef.current = onShellStarted;
  // Latch: a palette/history insert rewrote the input line — auto-match
  // must stay closed until the next REAL keystroke (egui's
  // history_menu_just_closed latch).
  const suppressMatchRef = useRef(false);
  // Mirrors `suggest` for the one-time key handler inside the effect.
  const suggestRef = useRef(suggest);
  suggestRef.current = suggest;
  // 跟随=关 时的固定位置：拖拽后记忆到 localStorage，下次呼出仍在原位。
  const [suggestPos, setSuggestPos] = useState<{ x: number; y: number } | null>(() => {
    try {
      return JSON.parse(localStorage.getItem("opennex-suggest-pos") ?? "null");
    } catch {
      return null;
    }
  });
  const [suggestManual, setSuggestManual] = useState<{ x: number; y: number } | null>(null);
  const dragSuggest = (e: React.MouseEvent) => {
    if (followCursor) return; // 跟随光标模式：位置由输入光标决定，禁止拖拽
    const host = hostRef.current;
    if (!host) return;
    const hr = host.getBoundingClientRect();
    const zoom = hr.width > 0 && host.offsetWidth > 0 ? hr.width / host.offsetWidth : 1;
    beginOverlayDrag(e, (vx, vy) => {
      // 视口拖拽坐标 → pane 本地（除以缩放）
      const p = { x: (vx - hr.left) / zoom, y: (vy - hr.top) / zoom };
      setSuggestManual(p);
      setSuggestPos(p);
      localStorage.setItem("opennex-suggest-pos", JSON.stringify(p));
    });
  };
  // 每一轮弹出重新可拖（记忆位仍在，本次拖拽覆盖到关闭为止）。
  const prevOpen = useRef(false);
  useEffect(() => {
    const open = !!suggest;
    if (open && !prevOpen.current) setSuggestManual(null);
    prevOpen.current = open;
  }, [suggest]);
  // Live theme/font updates without recreating the PTY.
  useEffect(() => {
    const t = termRef.current;
    if (!t) return;
    t.options.theme = readTerminalTheme();
    t.options.fontSize = fontSize;
    t.options = terminalFontOptions();
    fitRef.current?.fitAndSync();
  }, [themeId, fontSize]);

  // Theme editor live preview + font changes: tokens changed under the
  // same theme id.
  useEffect(() => {
    const onTheme = () => {
      const t = termRef.current;
      if (!t) return;
      t.options.theme = readTerminalTheme();
      t.options = terminalFontOptions();
      // 字体族变化会改变字形宽度 → 重新 fit 并同步 PTY。
      fitRef.current?.fitAndSync();
    };
    window.addEventListener("opennex-terminal-theme", onTheme);
    return () => window.removeEventListener("opennex-terminal-theme", onTheme);
  }, []);

  // Context menu closes on any outside click or window blur.
  useEffect(() => {
    if (!ctx) return;
    const close = () => setCtx(null);
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
      termRef.current?.focus();
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("mousedown", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", close);
    };
  }, [ctx]);

  // 右键菜单的复制/粘贴:统一走剪贴板封装(原生插件 → Web API 三级兜底)。
  // 此前这里直接用 navigator.clipboard,WebKitGTK 下经常静默失败。
  const copySelection = async () => {
    const sel = termRef.current?.getSelection() ?? "";
    if (sel) await copyToClipboard(sel);
    setCtx(null);
    termRef.current?.focus();
  };
  const pickPaths = (kind: "files" | "folders") => {
    setCtx(null);
    if (hostRef.current) terminalPathTargets.get(hostRef.current)?.(kind);
  };
  const pasteClipboard = async () => {
    const text = await pasteFromClipboard();
    if (text) termRef.current?.paste(text);
    setCtx(null);
    termRef.current?.focus();
  };

  useEffect(() => {
    const term = new Terminal({
      fontSize: fontSize ?? 14,
      lineHeight: 1.3,
      ...terminalFontOptions(),
      cursorBlink: true,
      allowProposedApi: true,
      // 背景图片功能需要 xterm 背景可透明（无背景图时主题底色仍不透明）。
      allowTransparency: true,
      // 比单元格宽的回退字形(某些字体里的全角箭头等)横向压进本格,不压到
      // 右邻字符上。只有画布渲染器实现了它。
      rescaleOverlappingGlyphs: true,
      theme: readTerminalTheme(),
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    // unicode 11 宽度表:与 opencode 等现代 TUI 的宽度算法对齐,
    // 避免 emoji/宽字符列错位随内容累积(背景色块乱跑)
    const unicode11 = new Unicode11Addon();
    term.loadAddon(unicode11);
    term.unicode.activeVersion = "11";
    const search = new SearchAddon();
    searchRef.current = search;
    term.loadAddon(search);
    // 普通/备用屏幕共用同一网格。退出 TUI 时提示符常和切屏序列在同一帧，
    // 此时改变留白或行高会让 Shell 用旧宽度输出、再按新宽度重画同一行。
    const host = hostRef.current!;
    term.open(host);
    // Only visible text can supply a destination, never a hidden OSC 8 URI.
    term.parser.registerOscHandler(8, () => true);
    let lastFgName = "";
    const remote = (name: string) => /(?:^|[\\/])(ssh|wsl)(?:\.exe)?$/i.test(name);
    const local = () => !remote(command?.[0] ?? shell ?? "") && !remote(lastFgName);
    const listings = attachListings(term, host, sessionId, local, () => viewRef.current);
    listingRef.current = listings;
    const detachLinks = attachTerminalLinks(term, sessionId, local, listings, () => viewRef.current,
      () => window.dispatchEvent(new CustomEvent("opennex-toast", {
        detail: { text: Tref.current.uLinkFailed, ms: 3000 },
      })),
    );
    // 调试/测试入口:画布渲染器下 DOM 里不再有逐行节点,回归用例从这里读
    // 行列数、格尺寸和缓冲区文本(见 test/mouse-accuracy.mjs 等)。
    (hostRef.current as any)._opennexTerm = term;
    const fontsReady = preloadTermFonts(fontSize);
    let ws: WebSocket | null = null;
    let disposed = false;
    // 以 xterm 实际行列数为准。所有尺寸变更（包括字体、DPR 和布局）
    // 都走同一个出口；连接前的变化由 onopen 一次性补齐。
    let redraw: ReadlineRedraw | undefined;
    let atShell = false;
    let sentCols = 0, sentRows = 0;
    const syncGrid = () => {
      if (disposed || ws?.readyState !== WebSocket.OPEN) return;
      const { cols, rows } = term;
      if (cols === sentCols && rows === sentRows) return;
      ws.send(JSON.stringify({ type: "resize", cols, rows }));
      sentCols = cols;
      sentRows = rows;
    };
    const gridChange = term.onResize(syncGrid);
    // 画布渲染器:逐格拷贝字形(网格锁定,中文/符号不再拉动后面的字符),
    // 盒线与块元素由程序绘制,不依赖系统字体;初始化失败则留在 DOM 渲染器。
    // (不用 WebGL:WebKitGTK 在部分 Linux 显卡栈上整屏渲染成黑色。)
    const renderer = installRenderer(term);
    const unguardCanvas = renderer.canvas ? guardCanvasBacking(term, hostRef.current!) : () => {};
    dropScrollbarAllowance(term);
    const edgeFill = createEdgeFill(term, hostRef.current!, () => edgeTheme);
    // 字号/字体/DPR 变化后先把格宽就近取整,再按容器重算列数。
    const visible = () => host.clientWidth >= 60 && host.clientHeight >= 40;
    const refit = () => {
      if (disposed || !visible()) return;
      if (atShell && redraw?.resizing) {
        scheduleFit();
        return;
      }
      tuneCellWidth(term, renderer.canvas);
      fitTerminal(term, host, fit, renderer.canvas, () => { if (atShell) redraw?.beforeResize(); });
      edgeFill.paint();
    };
    let pendingFit: number | undefined;
    const scheduleFit = () => {
      if (disposed || pendingFit !== undefined) return;
      pendingFit = requestAnimationFrame(() => {
        pendingFit = undefined;
        refit();
      });
    };
    fitRef.current = { fitAndSync: scheduleFit };
    refit();
    // Web 字体是异步到位的(含按 unicode-range 懒加载的子集)。画布渲染器
    // 把字形栅格化进图集:字体到位前画进去的是回退字体的字形,不会自己
    // 更新——每次字体加载完成都作废整本图集,并按新的字体度量重新适配。
    const onFontsLoaded = () => {
      if (disposed) return;
      renderer.fontsLoaded();
      if (visible()) (term as any)._core?._charSizeService?.measure?.();
      scheduleFit();
    };
    const fontsApi = (document as any).fonts;
    fontsApi?.ready?.then?.(onFontsLoaded);
    fontsApi?.addEventListener?.("loadingdone", onFontsLoaded);
    // 跨屏移动(设备像素比变化):格宽就近取整的结果可能不同,重新适配。
    let dprQuery: MediaQueryList | null = null;
    const onDprChange = () => {
      dprQuery?.removeEventListener("change", onDprChange);
      if (disposed) return;
      dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      dprQuery.addEventListener("change", onDprChange);
      scheduleFit();
    };
    dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    dprQuery.addEventListener("change", onDprChange);

    // 命中计数(2/3)→ 搜索条;该事件仅在传入 decorations 时才会触发。
    search.onDidChangeResults((r) => {
      if (!disposed) setSearchRes({ index: r.resultIndex, count: r.resultCount });
    });

    // 多次刷新、删除交错时仅接受最新请求，避免已删记录重新进入建议。
    let historyRequest = 0;
    const refreshHistory = async () => {
      const request = ++historyRequest;
      const rows = await invoke<Array<{ id: number; cmd: string; hits: number }>>("get_history", { sessionId: String(sessionId) });
      if (disposed || request !== historyRequest) return false;
      historyRef.current = rows;
      return true;
    };
    // 几何自愈审计定时器（IIFE 内登记,清理在这里）。
    let auditTimer: number | undefined;
    // xterm textarea 的 focus 同步（IIFE 内异步挂载，清理在这里）。
    let focusCleanup: (() => void) | null = null;
    // 悬浮滚动滑块的淡出定时器（IIFE 内登记，清理在这里）。
    let thumbTimerCleanup: number | undefined;
    let ro: ResizeObserver | undefined;

    (async () => {
      refreshHistory()
        .catch(() => {})
        .finally(() => { histLoadingRef.current = false; });
      invoke<string[]>("list_path_commands")
        .then((c) => { if (!disposed) pathCmdsRef.current = c; })
        .catch(() => {})
        .finally(() => { pathCmdsLoadingRef.current = false; });
      // 首帧可能还在套用主题、加载等宽字体和恢复分屏布局。先取得稳定尺寸，
      // 让 Shell 第一个提示符就按最终网格排版。隐藏页不拿零尺寸做 fit。
      const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
      for (let i = 0; !disposed && !visible() && i < 100; i++) await pause(50);
      if (disposed) return;
      if (visible()) {
        await Promise.race([fontsReady, pause(350)]);
        if (disposed) return;
        let last = "";
        for (let i = 0; i < 6; i++) {
          await pause(20);
          if (disposed) return;
          if (!visible()) break;
          (term as any)._core?._charSizeService?.measure?.();
          refit();
          const size = `${term.cols}x${term.rows}`;
          if (last === size) break;
          last = size;
        }
      }
      let start: StartResult;
      try {
        start = await invoke("start_terminal", {
          cols: term.cols,
          rows: term.rows,
          command: command ?? null,
          shell: shell ?? null,
          name: name ?? null,
          sessionId: String(sessionId),
          workspaceId,
          cwd: cwd ?? null,
        });
      } catch (e) {
        if (!disposed) {
          term.writeln(`\x1b[31m[${Tref.current.uPtyFailed}: ${e}]\x1b[0m`);
        }
        return;
      }
      // A delayed response can belong to a workspace that was just detached.
      // Do not kill its session: another mount may already have reattached it.
      // Explicit tab/workspace deletion owns close_session.
      if (disposed) return;
      if (start.shell === "bash") redraw = new ReadlineRedraw(term);
      if (start.windowsBuild) {
        term.options.windowsPty = { backend: "conpty", buildNumber: start.windowsBuild };
      }
      if (start.shell) onShellStartedRef.current?.(sessionId, start.shell);
      ws = new WebSocket(`ws://127.0.0.1:${start.wsPort}/ws?session=${encodeURIComponent(start.session)}&desktop=${encodeURIComponent(start.desktopKey ?? "")}`);
      ws.binaryType = "arraybuffer";
      registerSocket(sessionId, ws);
      ws.onopen = () => {
        refit();
        syncGrid();
      };
      ws.onerror = () => {};
      ws.onmessage = (ev) => {
        if (disposed) return;
        if (typeof ev.data === "string") {
          // 文本帧 = 控制消息(二进制帧才是终端输出)
          try {
            const msg = JSON.parse(ev.data);
            if (msg && msg.type === "ptyState") applyPtyState(msg);
            // A failed native resize must be retried by the next geometry audit.
            if (msg?.type === "resizeFailed") sentCols = sentRows = 0;
            if (msg?.type === "historyRecorded" && !disposed) {
              void refreshHistory().catch(() => {});
              window.dispatchEvent(new CustomEvent("opennex-history-recorded", {detail: sessionId}));
            }
          } catch {
            /* 非法控制帧:忽略 */
          }
          return;
        }
        const bytes = new Uint8Array(ev.data as ArrayBuffer);
        // Session-exit sentinel (OSC 777) rides in its own chunk from the
        // pump — swap it for a visible end-of-session line and flip the
        // status badge (sessions now survive detaches, so the socket
        // stays open and onclose no longer signals this).
        const idx = findSentinel(bytes);
        if (idx >= 0) {
          redraw?.flush();
          if (idx > 0) term.write(bytes.subarray(0, idx));
          if (!disposed) {
            // 哨兵可携带真实退出状态(";exit N"/";closed")——显示出来
            const text = new TextDecoder().decode(bytes.subarray(idx));
            const m = /session-exit;([^\x07\x1b]+)/.exec(text);
            const detail = m ? ` ${m[1]}` : "";
            term.write(`\r\n\x1b[90m[${Tref.current.sessionEnded}${detail}]\x1b[0m\r\n`);
          }
          return;
        }
        if (redraw) redraw.write(bytes);
        else term.write(bytes);
      };
      // Auto-match: track the input line locally; the typed text (after
      // the prompt) is matched against history (whole-text prefix,
      // ranked by re-run count) and PATH executables. The overlay is
      // PRISTINE until an arrow key is used: Enter stays a plain
      // terminal Enter, Tab completes the highlighted suggestion.
      //
      // 行内容只在「自上次回车以来收到的都是可解释按键」(可打印字符、退格)
      // 时才等于 buf。方向键、Home/End、Ctrl+W/U/A/E、shell 自己的 Tab 补全、
      // 粘贴定界……都会改变真实行内容而本地无法推算——此时 lineKnown=false,
      // 自动匹配停用到下次回车。否则面板会基于错误的行内容,Tab 接受时把
      // 错误的字节写进命令行。
      let buf = "";
      let lineKnown = true;
      let lastKeyAt = 0;    // 最近一次按键(任意)
      let submittedAt = 0;
      let lastResetAt = 0;  // 最近一次「行被清空」(回车 / Ctrl+C)

      // ── 前台状态(后端权威)──────────────────────────────────────────
      // 「自动匹配只在 shell 提示符下激活」不能靠前端嗅探输出序列:切换
      // 工作空间会重建终端、只回放滚动缓冲尾部,开头的备用屏幕切换序列早被
      // 挤出去。后端持有 PTY,每次挂载先发状态帧、变化时推送:
      //   {"type":"ptyState","alt":..,"fgShell":..,"atPrompt":..}
      // 收到状态帧之前一律视为「不在提示符」——宁可少弹一次,也不能在程序里
      // 误弹。判定集合:全屏 TUI(备用屏幕)、不切屏的子程序(REPL、内联 TUI)、
      // 以非 shell 程序启动的 pane。
      const pty = { known: false, alt: false, fgShell: false, atPrompt: false };
      const rootIsShell = !command?.length || isShellCommand(command?.[0] ?? shell ?? "");
      inputState.set(sessionId, () => {
        if (!pty.known || pty.alt || !pty.fgShell || term.buffer.active.type === "alternate") return "busy";
        if (command?.[0] === "ssh") return "remote";
        if (!pty.atPrompt) return "busy";
        return !lineKnown || buf.length ? "append" : "ready";
      });
      let wasAtPrompt = false;
      let fgNameSynced = false;
      const applyPtyState = (next: { alt?: unknown; fgShell?: unknown; fgName?: unknown }) => {
        pty.known = true;
        pty.alt = next.alt === true;
        pty.fgShell = next.fgShell !== false;
        pty.atPrompt = pty.fgShell && !pty.alt && rootIsShell;
        // 标签自动命名:后端只在程序稳定 ≥1.5s 后发布名字;空串 = 程序退出、
        // shell 回到前台(标签改回默认名)。挂载后的第一帧总是同步一次——切换
        // 工作空间会重建终端,只靠「名字变了」会漏掉挂载时就已经在提示符下的
        // 终端(它的标签可能还停在早已退出的程序名上)。
        if (typeof next.fgName === "string" && (next.fgName !== lastFgName || !fgNameSynced)) {
          fgNameSynced = true;
          lastFgName = next.fgName;
          listings.schedule();
          onAutoNameRef.current?.(sessionId, next.fgName);
        }
        atShell = pty.atPrompt;
        if (pty.atPrompt !== wasAtPrompt) {
          wasAtPrompt = pty.atPrompt;
          buf = "";
          if (pty.atPrompt) {
            // 回到提示符 = shell 刚给出一个空行。状态帧最多晚约 100ms:若这
            // 期间(自上次清行之后)有过按键,分不清是给刚退出的程序还是给
            // 新提示符的 → 这一行不信任本地跟踪,直到下次回车。
            const typedSinceReset = lastKeyAt > lastResetAt;
            lineKnown = !(typedSinceReset && Date.now() - lastKeyAt < 250);
          } else {
            lineKnown = false;
            setSuggest(null);
          }
        }
      };
      // Backend already ranks newest-first with re-run counts — sort by hits.
      const rankedHistory = () =>
        [...historyRef.current].sort((a, b) => b.hits - a.hits).map((e) => e.cmd);
      // 数据源懒加载自愈：首次启动时 PATH 扫描/历史请求可能尚未返回（或
      // 曾静默失败），输入时发现来源为空就补拉一次，返回后立刻按当前输
      // 入刷新建议——修复“第一次输入不弹面板，回车一次后才开始弹”。
      const ensureSources = () => {
        const src = suggestSourceRef.current ?? "auto";
        if (src !== "history" && !pathCmdsEnsuredRef.current
            && pathCmdsRef.current.length === 0 && !pathCmdsLoadingRef.current) {
          pathCmdsEnsuredRef.current = true;
          pathCmdsLoadingRef.current = true;
          invoke<string[]>("list_path_commands")
            .then((c) => {
              pathCmdsRef.current = c;
              updateSuggest();
            })
            .catch(() => {})
            .finally(() => {
              pathCmdsLoadingRef.current = false;
            });
        }
        if (src !== "system" && !histEnsuredRef.current
            && historyRef.current.length === 0 && !histLoadingRef.current) {
          histEnsuredRef.current = true;
          histLoadingRef.current = true;
          refreshHistory()
            .then(updated => { if (updated) updateSuggest(); })
            .catch(() => {})
            .finally(() => {
              histLoadingRef.current = false;
            });
        }
      };
      const updateSuggest = () => {
        if (!autoMatchRef.current || suppressMatchRef.current) {
          setSuggest(null);
          return;
        }
        // 自动匹配只在 shell 提示符下激活:全屏 TUI 里的对话、子程序里的
        // 输入都不是 shell 指令;本地行内容不可信时同样不弹。
        // (xterm 自己的备用屏幕判定作为第二道保险)
        const xtermAlt = (term.buffer.active.type ?? "normal") === "alternate";
        if (!pty.atPrompt || !lineKnown || xtermAlt) {
          setSuggest(null);
          return;
        }
        const word = buf.replace(/^\s+/, "");
        // 面板来源可配：auto=历史+系统合并（原行为）；system=仅 PATH；
        // history=仅会话历史。
        const src = suggestSourceRef.current ?? "auto";
        ensureSources();
        const hist = src === "system" ? [] : rankedHistory();
        const paths = src === "history" ? [] : pathCmdsRef.current;
        const m = word ? suggestions(word, hist, paths, 10) : [];
        if (m.length === 0 || (m.length === 1 && m[0] === word)) {
          setSuggest(null);
          return;
        }
        // Exclusive with the Alt palette: opening the auto-match list
        // closes the palette.
        window.dispatchEvent(new CustomEvent("opennex-close-palette"));
        // Keep the selection across edits; every fresh edit re-opens
        // PRISTINE mode (egui: navigation must be redone after typing).
        setSuggest((prev) => ({
          list: m,
          word,
          sel: prev ? Math.min(prev.sel, m.length - 1) : 0,
          navigated: false,
        }));
      };
      // Track the input caret in PANE-LOCAL px + host viewport rect.
      // 补全面板在本 pane 内渲染（同一坐标系，天然跟随本终端光标）；
      // 历史面板用 host 矩形×缩放把本地坐标映射回视口。各 pane 写各
      // 自的桶，多终端互不覆盖。
      const updateCursorPos = () => {
        try {
          const host = hostRef.current;
          if (!host) return;
          const rect = host.getBoundingClientRect();
          const dims = (term as any)?._core?._renderService?.dimensions?.css;
          const cw = dims?.cell?.width ?? 9;
          const ch = dims?.cell?.height ?? 20;
          const zoom = rect.width > 0 && host.offsetWidth > 0 ? rect.width / host.offsetWidth : 1;
          // 网格贴着容器左上角铺开(无内边距),光标位置即列/行号 × 格尺寸。
          cursorBySlot.set(sessionId, {
            x: (term.buffer.active.cursorX ?? 0) * cw,
            y: (term.buffer.active.cursorY ?? 0) * ch,
            h: ch,
            host: { left: rect.left, top: rect.top, w: rect.width, h: rect.height },
            zoom,
          });
        } catch {
          /* ignore */
        }
      };
      term.onData((data) => {
        if (data.includes("\r") && pty.atPrompt && data.indexOf("\r") === data.length - 1) {
          const typed = data.slice(0, -1);
          listings.submit(lineKnown && !/[\x00-\x1f]/.test(typed) ? buf + typed : undefined, start.shell ?? "");
        } else if (data.includes("\r") || data.includes("\x03")) listings.finish();
        // A real keystroke re-arms auto-match after a palette insert.
        suppressMatchRef.current = false;
        lastKeyAt = Date.now();
        for (const ch of data) {
          if (ch === "\r") {
            submittedAt = lastKeyAt;
            buf = "";
            lineKnown = true;
            lastResetAt = lastKeyAt;
          } else if (ch === "\x03") {
            // Ctrl+C:shell 丢弃当前行并给出新提示符
            buf = "";
            lineKnown = true;
            lastResetAt = lastKeyAt;
          } else if (ch === "\x7f" || ch === "\b") {
            if (lineKnown && buf) buf = buf.slice(0, -1);
          } else if (ch >= " ") {
            if (lineKnown) buf += ch;
          } else {
            lineKnown = false;
          }
        }
        updateCursorPos();
        updateSuggest();
        const bytes = new TextEncoder().encode(data);
        if (ws && ws.readyState === WebSocket.OPEN) {
          redraw?.onInput(data);
          ws.send(bytes);
        }
        // Broadcast mode: replicate keystrokes to the group.
        if (broadcastGroup.has(sessionId) || broadcastEnabled.value) {
          broadcastInput(sessionId, bytes);
        }
      });
      // Keep the tracked caret fresh WITHOUT keystrokes too (shell output
      // redraws, scrolls, pane resizes) — the Alt palette reads it at open.
      // 弹层打开时：回显把光标推进后立即重新对齐（键入时刻算的是回显前
      // 的坐标，可见光标比面板晚一拍）。
      let lastAppliedCell = "";
      term.onRender(() => {
        updateCursorPos();
        if (suggestRef.current) {
          const key = `${term.buffer.active.cursorX}|${term.buffer.active.cursorY}`;
          if (key !== lastAppliedCell) {
            lastAppliedCell = key;
            setSuggest((s) => (s ? { ...s } : s));
          }
        }
      });
      term.onScroll(() => updateCursorPos());
      // Alt 面板打开前由 registry 逐一调用，强制刷新光标屏幕坐标。
      cursorRefreshers.add(updateCursorPos);
      (hostRef.current as any)._cursorCleanup = () => cursorRefreshers.delete(updateCursorPos);
      // 键盘焦点 = 聚焦终端：Tab 切换标签、启动自动聚焦都不经过
      // mousedown。同步 focusedSlot，指令面板定位/AI 插入等依赖它
      // 找到「当前终端」（否则面板取不到光标分桶 → 落到固定位置）。
      // xterm 的 textarea 是异步开放的：轮询到它出现再挂监听。
      const focusSync = () => { focusedSlot.value = sessionId; };
      let focusEl: HTMLTextAreaElement | null = null;
      const attachFocusSync = () => {
        const ta = (term as any)?.textarea as HTMLTextAreaElement | null | undefined;
        if (!ta) return false;
        focusEl = ta;
        ta.addEventListener("focus", focusSync);
        return true;
      };
      // 立刻挂一次:终端变为可见时的首帧聚焦可能早于轮询,监听没就位就会漏掉
      // 这次 focus 事件——「当前聚焦终端」停留在上一个终端,Ctrl+F 会把搜索框
      // 开在已被隐藏的旧终端里。
      let focusTimer = 0;
      if (!attachFocusSync()) {
        focusTimer = window.setInterval(() => {
          if (attachFocusSync()) window.clearInterval(focusTimer);
        }, 200);
      }
      window.setTimeout(() => window.clearInterval(focusTimer), 15_000);
      focusCleanup = () => {
        window.clearInterval(focusTimer);
        window.clearTimeout(focusTimer);
        focusEl?.removeEventListener("focus", focusSync);
      };
      // IME 组合感知（中文/日文输入法）：WebKitGTK 组合期的 keydown 带
      // 真实 keyCode（不是标准 229）且 isComposing 时序不可靠，xterm 会
      // 在非修饰键 keydown 时强制 finalize 组合——预编辑串被当作普通键
      // 入重发（按空格确认候选时“粘贴”出已输入的拼音字母）。组合期事
      // 件从 xterm 的 helper textarea 冒泡到 host，这里统一跟踪组合状态；
      // 组合期所有 keydown 一律 return false：xterm 不再强制 finalize
      // （组合由 compositionend 一次性提交），终端快捷键与补全面板也不
      // 会劫持输入法的候选导航（方向键/空格/回车）。
      let composing = 0;
      let picking = false;
      terminalPathTargets.set(host, async source => {
        const warn = (text: string) => window.dispatchEvent(new CustomEvent("opennex-toast", {
          detail: { text, ms: 2800 },
        }));
        const program = start.shell || command?.[0]?.split(/[\\/]/).pop() || "";
        const blocked = () => {
          const t = Tref.current;
          if (disposed || !host.getClientRects().length || host.closest("[data-workspace-locked]") ||
              ws?.readyState !== WebSocket.OPEN || sockets.get(sessionId) !== ws) return t.hpOffline;
          if (broadcastEnabled.value) return t.hpBroadcast;
          const state = inputState.get(sessionId)?.();
          if (Date.now() - submittedAt < 150 || composing || !isShellCommand(program) ||
              /^ssh(?:\.exe)?$/i.test(program) || /^ssh(?:\.exe)?$/i.test(lastFgName) ||
              (state !== "ready" && state !== "append")) return t.uDropPrompt;
        };
        if (picking) return;
        const reason = blocked();
        if (reason) { warn(reason); return; }
        let paths: string[];
        if (Array.isArray(source)) {
          paths = source;
        } else {
          picking = true;
          const before = lastKeyAt;
          try {
            paths = await invoke<string[]>("pick_terminal_paths", {
              sessionId: String(sessionId), folders: source === "folders",
            });
          } catch {
            if (!disposed) warn(Tref.current.uPickerFailed);
            return;
          } finally {
            picking = false;
          }
          // A native chooser can outlive the tab or the prompt it came from.
          if (disposed || focusedSlot.value !== sessionId || !host.getClientRects().length) return;
          const changed = blocked();
          if (changed || before !== lastKeyAt) { warn(changed || Tref.current.uDropPrompt); return; }
          if (!paths.length) { term.focus(); return; }
        }
        const t = Tref.current;
        const text = pathArguments(paths, program, lineKnown ? buf : "");
        if (!text) return warn(t.uDropInvalid);
        term.focus();
        focusedSlot.value = sessionId;
        const result = insertCommand(sessionId, text, "append");
        if (result !== "ok") warn(result === "unavailable" ? t.hpOffline : t.uDropPrompt);
      });
      const compHost = hostRef.current;
      const compStart = () => {
        composing++;
        // 组合开始时同步清残留：xterm 的 compositionstart 监听在
        // textarea 层（先于本 host 冒泡监听执行），已把 start 记成
        // 残留长度——清空 textarea 后把它的 start 校正为 0，本轮
        // substring 才会从空串起算；快速连打也不串位。
        try {
          const ta = (termRef.current as any)?.textarea as HTMLTextAreaElement | undefined;
          const ch = (termRef.current as any)?._core?._compositionHelper;
          if (ta && ta.value && ch?._compositionPosition) {
            ta.value = "";
            ch._compositionPosition.start = 0;
          }
        } catch { /* 私有路径缺失时退回纯 50ms 兜底清理 */ }
      };
      const compEnd = () => {
        composing = Math.max(0, composing - 1);
        // WebKitGTK 提交组合后不清 helper textarea（xterm 全程依赖
        // _compositionPosition 的位置记录规避旧文本），残留会让下一轮
        // 组合的 start/end 与 diff 全部错位——第二次提交把上一次的
        // 文本一起重发（"一"之后再输"二"出来"一二"）。等 xterm
        // finalize 的异步读取（setTimeout 0）完成后再清空：start 归零、
        // diff 快照干净，残留不复存在。清空触发的普通 input 事件不在
        // xterm 的数据路径上（_handleAnyTextareaChanges 仅由 229
        // keydown 触发），不会造成误发送/误删除。
        window.setTimeout(() => {
          const ta = (termRef.current as any)?.textarea as HTMLTextAreaElement | undefined;
          if (ta && ta.value && composing === 0) ta.value = "";
        }, 50);
      };
      compHost?.addEventListener("compositionstart", compStart);
      compHost?.addEventListener("compositionend", compEnd);
      (hostRef.current as any)._compCleanup = () => {
        compHost?.removeEventListener("compositionstart", compStart);
        compHost?.removeEventListener("compositionend", compEnd);
      };
      // Overlay + search key handling (single dispatcher; suggestRef
      // mirrors the latest overlay state for this one-time handler).
      // ── 终端级动作(设置 → 快捷键 可改):中断 / 复制选中 / 粘贴 ──
      // 提取成函数:keydown 与命令面板事件(opennex-terminal-*)共用。
      const sendInterrupt = () => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          const bytes = new TextEncoder().encode("\x03");
          ws.send(bytes);
          if (pty.atPrompt) {
            buf = "";
            lineKnown = true;
            lastResetAt = Date.now();
            setSuggest(null);
          }
          if (broadcastGroup.has(sessionId) || broadcastEnabled.value) {
            broadcastInput(sessionId, bytes);
          }
        }
      };
      const copySelection = (sel: string) => {
        copyText(sel).then((ok) => {
          if (ok) {
            window.dispatchEvent(
              new CustomEvent("opennex-toast", {
                detail: { text: Tref.current.uCopiedClipboard, ms: 1000 },
              }),
            );
          }
        });
      };
      const doInterrupt = () => {
        // 终端友好方案:中断键(默认 Ctrl+C)在有选中且未开「拖选自动
        // 复制」时执行复制并取消选中(系统终端的习惯);其余情况照旧
        // 发送 ^C。
        const sel = term.getSelection();
        if (sel && !copyOnSelectRef.current) {
          term.clearSelection();
          copySelection(sel);
          return;
        }
        sendInterrupt();
      };
      const doCopySel = () => {
        const sel = term.getSelection();
        if (!sel) return; // 无选中:放行(默认 Ctrl+Shift+C 在 shell 里无副作用)
        copySelection(sel);
      };
      const doPaste = () => {
        void pasteClipboard();
      };
      // 命令面板/外部调用(路由到聚焦终端)。
      const onInterruptEvt = () => {
        if (focusedSlot.value === sessionId && !disposed) doInterrupt();
      };
      const onCopyEvt = () => {
        if (focusedSlot.value === sessionId && !disposed) doCopySel();
      };
      const onPasteEvt = () => {
        if (focusedSlot.value === sessionId && !disposed) doPaste();
      };
      window.addEventListener("opennex-terminal-interrupt", onInterruptEvt);
      window.addEventListener("opennex-terminal-copy", onCopyEvt);
      window.addEventListener("opennex-terminal-paste", onPasteEvt);
      (host as any)._termActionCleanup = () => {
        window.removeEventListener("opennex-terminal-interrupt", onInterruptEvt);
        window.removeEventListener("opennex-terminal-copy", onCopyEvt);
        window.removeEventListener("opennex-terminal-paste", onPasteEvt);
      };

      term.attachCustomKeyEventHandler((e) => {
        if (e.type !== "keydown") return true;
        // IME 组合期：候选导航/确认键不进终端逻辑（含组合期间的
        // Ctrl+F 等——输入法消耗的按键不会是这些组合）。
        if (composing > 0 || e.isComposing || e.keyCode === 229) return false;
        // 终端级快捷键（设置 → 快捷键 可改）：搜索 / 中断 / 复制选中 / 粘贴。
        const sc = loadShortcuts();
        if (matchesBinding(e, sc.search)) {
          if (!disposed) setSearchOpen(true);
          return false;
        }
        if (matchesBinding(e, sc.terminalInterrupt)) {
          e.preventDefault();
          doInterrupt();
          return false;
        }
        if (matchesBinding(e, sc.terminalCopy)) {
          doCopySel();
          return false;
        }
        if (matchesBinding(e, sc.terminalPaste)) {
          e.preventDefault();
          doPaste();
          return false;
        }
        // 系统终端通行的剪贴板键(非 macOS):Shift+Insert 粘贴、Ctrl+Insert 复制。
        // 不拦的话 xterm 会把这两个键当普通功能键发给 shell。macOS 的
        // Cmd+V / Cmd+C 走 WebView 的原生编辑命令,这里不碰。
        if (!IS_MAC && e.key === "Insert" && !e.altKey) {
          if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            doPaste();
            return false;
          }
          if (e.ctrlKey && !e.shiftKey && !e.metaKey) {
            e.preventDefault();
            doCopySel();
            return false;
          }
        }
        // Alt + 方向键:xterm.js 在非 macOS 平台会把它改写成 Ctrl+方向键
        // (readline 里两者都是「按词移动」的便利映射),但很多 TUI 区分这两个
        // 键——opencode 默认 alt+left/right 切换会话。系统终端发送的是标准
        // 编码,这里还原,保证组合键原样送达程序。
        if (
          !IS_MAC && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey &&
          e.key in ALT_ARROW
        ) {
          e.preventDefault();
          if (ws && ws.readyState === WebSocket.OPEN) {
            const bytes = new TextEncoder().encode(`\x1b[1;3${ALT_ARROW[e.key]}`);
            ws.send(bytes);
            if (broadcastGroup.has(sessionId) || broadcastEnabled.value) {
              broadcastInput(sessionId, bytes);
            }
          }
          return false;
        }
        const sg = suggestRef.current;
        if (!sg) return true;
        if (e.key === "ArrowDown" && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          setSuggest((s) => (s ? { ...s, sel: Math.min(s.sel + 1, s.list.length - 1), navigated: true } : s));
          return false;
        }
        if (e.key === "ArrowUp" && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          setSuggest((s) => (s ? { ...s, sel: Math.max(0, s.sel - 1), navigated: true } : s));
          return false;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setSuggest(null);
          return false;
        }
        if (e.key === "Enter" && !e.ctrlKey && !e.altKey) {
          // Enter 永远执行当前输入行。此前「浏览过建议(navigated)时
          // 回车 = 删掉已输入并插入选中历史指令」极易被感知为误触发:
          // 用户按 ↑ 本想调 shell 历史、回车本想执行,结果整行被历史
          // 指令替换。接受建议的交互是 Tab(保留不变)。
          setSuggest(null);
          return true;
        }
        if (e.key === "Tab" && !e.ctrlKey && !e.altKey) {
          // Tab accepts the highlighted suggestion: send only the
          // remainder beyond the typed word.
          e.preventDefault();
          const full = sg.list[sg.sel];
          const rest = full.startsWith(sg.word) ? full.slice(sg.word.length) : full;
          if (rest) {
            const bytes = new TextEncoder().encode(rest);
            if (ws && ws.readyState === WebSocket.OPEN) ws.send(bytes);
          }
          buf = full;
          setSuggest(null);
          return false;
        }
        return true;
      });
      // History palette inserts bypass onData — resync the tracked line.
      const onLineSet = (ev: Event) => {
        const d = (ev as CustomEvent).detail ?? {};
        if (d.slot === sessionId) {
          if (d.append) {
            if (lineKnown) buf += d.text;
          } else {
            buf = String(d.text ?? "");
            lineKnown = true;
          }
          // Inserted text must not re-open the auto-match overlay.
          suppressMatchRef.current = true;
          setSuggest(null);
        }
      };
      window.addEventListener("opennex-line-set", onLineSet);
      (hostRef.current as any)._lineSetCleanup = () => window.removeEventListener("opennex-line-set", onLineSet);
      // Alt palette opening closes the auto-match list (exclusive pair).
      const onHistoryChange = (e: Event) => {
        const {slot, id} = (e as CustomEvent).detail;
        if (slot !== sessionId) return;
        ++historyRequest;
        historyRef.current = id == null ? [] : historyRef.current.filter(row => row.id !== id);
        setSuggest(null);
      };
      window.addEventListener("opennex-history-changed", onHistoryChange);
      const onCloseSuggest = () => setSuggest(null);
      window.addEventListener("opennex-close-suggest", onCloseSuggest);
      (hostRef.current as any)._closeSuggestCleanup = () => {
        window.removeEventListener("opennex-close-suggest", onCloseSuggest);
        window.removeEventListener("opennex-history-changed", onHistoryChange);
      };
      // A dead socket must never look like a live terminal: show the
      // session end so keystrokes are visibly going nowhere.
      ws.onclose = () => {
        if (!disposed) {
          redraw?.flush();
          term.write(`\r\n\x1b[90m[${Tref.current.sessionEnded}]\x1b[0m\r\n`);
        }
      };
      // 焦点跟随可见性:终端从隐藏变为可见(启动恢复、新建终端、标签被选中、
      // 切换工作空间)时把键盘焦点交给它。flexlayout 用 display:none 隐藏非
      // 活动标签,被隐藏的终端若持有焦点,焦点会落回 body——此前启动后、
      // Ctrl+N / Ctrl+Tab 之后打字都进不了任何终端,必须先用鼠标点一下。
      let hasShown = false;
      const syncVisibilityFocus = () => {
        if (disposed) return;
        const el = hostRef.current;
        const visible = !!el && el.clientWidth >= 60 && el.clientHeight >= 40;
        if (!visible) return;
        const firstShow = !hasShown;
        hasShown = true;
        // 再次可见(切换标签)时不抢别的输入框的焦点;首次可见(启动、新建
        // 终端、切到还没显示过的标签)则直接聚焦——用户刚明确切到了它。
        if (document.activeElement?.closest("[data-testid=history-palette]")) return;
        if (!firstShow && isEditableOutsideTerminal(document.activeElement)) return;
        term.focus();
      };
      let wasVisible = false;
      ro = new ResizeObserver(() => {
        if (disposed) return;
        const shown = visible();
        if (shown && !wasVisible) {
          // 隐藏标签加载字体时没有可测尺寸，重新可见后再量一次。
          (term as any)._core?._charSizeService?.measure?.();
          scheduleFit();
          syncVisibilityFocus();
        } else if (shown) {
          // Use the latest bounds once per frame, including during a drag.
          scheduleFit();
        }
        wasVisible = shown;
      });
      ro.observe(host);
      // 兜底校对丢失的布局通知，不再给尺寸未变的 PTY 重复发送 resize。
      auditTimer = window.setInterval(() => {
        if (disposed || document.hidden || !visible()) return;
        refit();
        syncGrid();
      }, 2000);
      // 兜底:状态帧是连接后的第一帧,正常毫秒级到达。万一它没来(协议被
      // 将来的改动弄坏等),宁可退回「按提示符处理」的旧行为,也不能让
      // 自动匹配整个失效——全屏 TUI 仍由上面 xterm 的备用屏幕判定挡住。
      window.setTimeout(() => {
        if (!disposed && !pty.known) applyPtyState({ alt: false, fgShell: true });
      }, 2000);
      // Ctrl+wheel = font size (matches the egui build's behavior).
      const onWheel = (e: WheelEvent) => {
        if (!e.ctrlKey || !fontChange.current) return;
        e.preventDefault();
        if (e.deltaY !== 0) fontChange.current(e.deltaY < 0 ? 1 : -1);
      };
      host.addEventListener("wheel", onWheel, { passive: false });
      (host as any)._wheelCleanup = () => host.removeEventListener("wheel", onWheel);
      // 拖选即复制（设置可关）：松开鼠标时把选中文本送入剪贴板。
      // copyToClipboard = 原生插件 → Web API → execCommand 三级兜底
      // (WebKitGTK 下 navigator.clipboard 不可靠,见 clipboard.ts)。
      const copyText = copyToClipboard;
      const onMouseUp = () => {
        if (!copyOnSelectRef.current) return;
        const sel = term.getSelection();
        // trim: 从空白处单击只产生一个空 cell 的"选区",不能当成复制目标
        if (!sel || !sel.trim()) return;
        copyText(sel).then((ok) => {
          if (ok) {
            term.focus();
            window.dispatchEvent(
              new CustomEvent("opennex-toast", { detail: { text: Tref.current.uCopiedClipboard, ms: 1000 } }),
            );
          }
        });
      };
      host.addEventListener("mouseup", onMouseUp);
      (host as any)._mouseupCleanup = () => host.removeEventListener("mouseup", onMouseUp);
      // 空白处启动框选:xterm 的 screen 元素只覆盖已渲染的行列,点在
      // 内容下方的空白时 mousedown 落在宿主上,xterm 从未开始选区——
      // 之后拖过文字也不会有选区(首点在文字行则正常)。把这类
      // mousedown 合成一个事件转交给 xterm 的 screen 元素,其坐标换算
      // 会把行号钳到最后一行,于是从任意空白位置都能正常起选、拖选、
      // 触发"拖选自动复制"。
      const screenEl = host.querySelector<HTMLElement>(".xterm-screen");
      // 滚动位置指示:xterm 自己的滚动条不再占位(见 styles.css),滚动时在
      // 右缘显示一条悬浮滑块,停下后淡出——系统 overlay 滚动条的交互。
      let thumbTimer = 0;
      const syncScrollbar = (show: boolean) => {
        const el = thumbRef.current;
        if (!el) return;
        const b = term.buffer.active;
        const ch = (term as any)?._core?._renderService?.dimensions?.css?.cell?.height ?? 0;
        const track = ch * term.rows;
        if (track <= 0 || b.length <= term.rows) {
          el.style.opacity = "0";
          return;
        }
        if (show) {
          el.style.opacity = "1";
          window.clearTimeout(thumbTimer);
          thumbTimer = window.setTimeout(() => {
            el.style.opacity = "0";
          }, 900);
          thumbTimerCleanup = thumbTimer;
        } else if (el.style.opacity !== "1") return;
        const h = Math.max(28, Math.round((track * term.rows) / b.length));
        const top = Math.round((b.viewportY / (b.length - term.rows)) * (track - h));
        el.style.height = `${h}px`;
        el.style.top = `${top}px`;
      };
      term.onScroll(() => syncScrollbar(true));
      term.onRender(() => syncScrollbar(false));
      const onMouseDown = (e: MouseEvent) => {
        if (e.button !== 0 || (e.target as HTMLElement)?.closest?.(".xterm")) return;
        if (!screenEl || !copyOnSelectRef.current) return;
        screenEl.dispatchEvent(
          new MouseEvent("mousedown", {
            bubbles: true, cancelable: true, view: window,
            clientX: e.clientX, clientY: e.clientY, button: 0, buttons: 1,
          }),
        );
        e.preventDefault();
      };
      host.addEventListener("mousedown", onMouseDown);
      (host as any)._mousedownFwdCleanup = () => host.removeEventListener("mousedown", onMouseDown);
      // Right-click opens OUR menu, never the webview's.
      const onCtxMenu = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        focusedSlot.value = sessionId;
        setCtx({ x: e.clientX, y: e.clientY });
      };
      host.addEventListener("contextmenu", onCtxMenu);
      (host as any)._ctxCleanup = () => host.removeEventListener("contextmenu", onCtxMenu);
      // External search request (global shortcut routes to the focused pane).
      const onSearchEvent = () => {
        if (focusedSlot.value === sessionId && !disposed) setSearchOpen(true);
      };
      window.addEventListener("opennex-search", onSearchEvent);
      (host as any)._searchEvtCleanup = () => window.removeEventListener("opennex-search", onSearchEvent);
      // 焦点循环(Ctrl+Shift+Q):侧栏 → 终端 → 工具面板。终端这一站
      // = 让当前聚焦终端收回键盘焦点。
      const onFocusEvent = () => {
        if (focusedSlot.value === sessionId && !disposed) termRef.current?.focus();
      };
      window.addEventListener("opennex-focus-terminal", onFocusEvent);
      (host as any)._focusEvtCleanup = () => window.removeEventListener("opennex-focus-terminal", onFocusEvent);
      // Ctrl+F opens the search strip.
      const onKey = (e: KeyboardEvent) => {
        if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === "f" || e.key === "F")) {
          e.preventDefault();
          if (!disposed) setSearchOpen(true);
        }
      };
      host.addEventListener("keydown", onKey);
      (host as any)._keyCleanup2 = () => host.removeEventListener("keydown", onKey);
    })();

    return () => {
      disposed = true;
      ro?.disconnect();
      if (pendingFit !== undefined) cancelAnimationFrame(pendingFit);
      fitRef.current = null;
      (host as any)._cursorCleanup?.();
      (host as any)._wheelCleanup?.();
      (host as any)._keyCleanup2?.();
      (host as any)._compCleanup?.();
      (host as any)._mousedownFwdCleanup?.();
      (host as any)._ctxCleanup?.();
      (host as any)._mouseupCleanup?.();
      (host as any)._lineSetCleanup?.();
      (host as any)._closeSuggestCleanup?.();
      (host as any)._searchEvtCleanup?.();
      (host as any)._focusEvtCleanup?.();
      (host as any)._termActionCleanup?.();
      window.clearInterval(auditTimer);
      window.clearTimeout(thumbTimerCleanup);
      focusCleanup?.();
      dprQuery?.removeEventListener("change", onDprChange);
      fontsApi?.removeEventListener?.("loadingdone", onFontsLoaded);
      edgeFill.dispose();
      unguardCanvas();
      unregisterSocket(sessionId);
      ws?.close();
      search.dispose();
      redraw?.flush();
      gridChange.dispose();
      terminalPathTargets.delete(host);
      detachLinks();
      listings.dispose();
      listingRef.current = null;
      term.dispose();
      termRef.current = null;
      delete (host as any)._opennexTerm;
    };
  }, [sessionId, workspaceId, command, shell]);

  return (
    <div
      ref={hostRef}
      data-term-slot={sessionId}
      // 网格和留白共用终端主题底色。
      className="term-host absolute inset-0 overflow-hidden"
      style={{ background: "var(--term-background, var(--bg))" }}
      onMouseDown={() => {
        focusedSlot.value = sessionId;
      }}
    >
      <div ref={thumbRef} className="term-scrollbar" />
      {suggest &&
        (() => {
        // 渲染期实时定位（pane 本地坐标系）：
        //   跟随=开：光标列左对齐、光标行下方，贴底翻上方，夹在 pane 内。
        //   跟随=关：固定位置（拖拽记忆位 > pane 右下角），顶部拖拽条。
        // 同一坐标系，无缩放/跨终端换算，不可能锚错终端。
        const t = termRef.current;
        const host = hostRef.current;
        const paneW = host?.clientWidth || 420;
        const paneH = host?.clientHeight || 260;
        const dims = (t as any)?._core?._renderService?.dimensions?.css;
        const cw = dims?.cell?.width ?? 9;
        const ch = dims?.cell?.height ?? 20;
        const col = t?.buffer.active.cursorX ?? 0;
        const row = t?.buffer.active.cursorY ?? 0;
        const width = Math.max(220, Math.min(480, paneW - 8));
        const estH = suggest.list.length * 25 + (followCursor ? 26 : 48);
        let left: number;
        let top: number;
        if (followCursor) {
          left = Math.max(2, Math.min(col * cw, paneW - width - 2));
          const lineTop = row * ch;
          top = lineTop + ch + 2;
          if (top + estH > paneH - 2) top = lineTop - estH - 2;
          top = Math.max(2, Math.min(top, Math.max(2, paneH - estH - 2)));
        } else {
          const pos = suggestManual ?? suggestPos;
          const lineTop = row * ch;
          if (pos) {
            left = Math.max(2, Math.min(pos.x, paneW - width - 2));
            top = Math.max(2, Math.min(pos.y, Math.max(2, paneH - estH - 2)));
            // 贴底时自动翻到光标上方(放得下才翻)。
            if (top + estH > paneH - 2 && lineTop - estH - 2 >= 2) top = Math.max(2, lineTop - estH - 2);
          } else {
            left = paneW - width - 6;
            top = Math.max(2, paneH - estH - 8);
          }
        }
        return (
        <div
          data-testid="suggest-panel"
          className="animate-fade-up absolute z-[6000] overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] shadow-2xl"
          style={{ left, top, width }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {!followCursor && (
            <div
              className="overlay-grip"
              title={T.uDragPosition}
              onMouseDown={(e) => {
                e.stopPropagation();
                dragSuggest(e);
              }}
            >
              <svg width="22" height="6" aria-hidden="true">
                {[3, 11, 19].map((cx) => (
                  <g key={cx}>
                    <circle cx={cx} cy="1.5" r="1.2" fill="currentColor" />
                    <circle cx={cx} cy="4.5" r="1.2" fill="currentColor" />
                  </g>
                ))}
              </svg>
            </div>
          )}
          <div className="max-h-[220px] overflow-y-auto py-1">
            {suggest.list.map((cmd, i) => (
              <div
                key={i}
                onMouseEnter={() => setSuggest((s) => (s ? { ...s, sel: i, navigated: true } : s))}
                onClick={() => {
                  const del = "\x7f".repeat([...suggest.word].length);
                  const bytes = new TextEncoder().encode(del + cmd);
                  const socket = sockets.get(sessionId);
                  if (socket && socket.readyState === WebSocket.OPEN) socket.send(bytes);
                  // 直发 socket 不经过 onData——行跟踪须经 line-set 事件同步,
                  // 否则本地行内容仍是旧词,下一次按键的面板就基于错误的行。
                  window.dispatchEvent(
                    new CustomEvent("opennex-line-set", { detail: { slot: sessionId, text: cmd } }),
                  );
                  setSuggest(null);
                }}
                className={`pop-item cursor-pointer ${i === suggest.sel ? "sel" : ""} font-mono`}
              >
                <span className="min-w-0 flex-1 truncate">{cmd}</span>
              </div>
            ))}
          </div>
          <div className="pop-foot">
            <span>
              {suggest.navigated ? T.uSuggestNavigated : T.uSuggestPristine}
            </span>
          </div>
        </div>
        );
      })()}
      {searchOpen && (
        <SearchBar
          res={searchRes}
          onSearch={(q) => {
            if (!q) {
              searchRef.current?.clearDecorations();
              setSearchRes(null);
              return;
            }
            searchRef.current?.findNext(q, { decorations: searchDecorations() });
          }}
          onNext={() => void searchRef.current?.findNext("", { decorations: searchDecorations() })}
          onPrev={() => void searchRef.current?.findPrevious("", { decorations: searchDecorations() })}
          onClose={() => {
            searchRef.current?.clearDecorations();
            setSearchRes(null);
            setSearchOpen(false);
            termRef.current?.focus();
          }}
        />
      )}
      {ctx &&
        createPortal(
        <div
          className="ctx-menu animate-fade-up fixed"
          ref={menu => {
            if (!menu) return;
            menu.style.left = Math.max(4, Math.min(ctx.x, innerWidth - menu.offsetWidth - 5)) + "px";
            menu.style.top = Math.max(4, Math.min(ctx.y, innerHeight - menu.offsetHeight - 12)) + "px";
          }}
          style={{
            width: "max-content", maxWidth: "calc(100vw - 10px)",
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <button className="ctx-item" disabled={!termRef.current?.hasSelection()} onClick={copySelection}>
            <FiCopy size={13} /> {T.copy}
          </button>
          <button className="ctx-item" onClick={pasteClipboard}>
            <FiClipboard size={13} /> {T.paste}
          </button>
          <div role="separator" style={{ margin: "4px 6px", borderTop: "1px solid var(--border)" }} />
          <button className="ctx-item" onClick={() => pickPaths("files")}>
            <FiFile size={13} /> {T.uPickFiles}
          </button>
          <button className="ctx-item" onClick={() => pickPaths("folders")}>
            <FiFolder size={13} /> {T.uPickFolders}
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}
