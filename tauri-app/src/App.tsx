import { listenForFileDrops } from "./terminal/fileDrop";
import { useEffect, useMemo, useRef, useState } from "react";
import { Actions, DockLocation, Model, TabNode } from "flexlayout-react";
import DockRoot from "./dock/DockRoot";
import {
  defaultTabName,
  setDefaultShellProgram,
  ensureSelection,
  termModelFrom,
  newTermJson,
  nextSlot,
  seedTermSlots,
  renumberTermJson,
  collectModelTermSlots,
  withCwd,
  cwdMapFromJson,
  termTabsetId,
  canCloseTerminal,
} from "./dock/model";
import { loadShellState, persistShellState, migrateLegacyLayout, type ShellUiState } from "./dock/shellState";
import {
  TOOL_PANELS, TERM_TAB_ID,
  loadMainModel,
  persistMainModel,
  renameMainTabs,
  isToolOpen,
  openToolPanel,
  closeToolPanel,
  closeAllToolPanels,
  openToolPanels,
  type ToolPanelId,
} from "./dock/mainDock";
import { panelTitles } from "./dock/titles";
import { I18nProvider } from "./i18n-context";
import { useTheme } from "./theme/useTheme";
import { allThemes, applyBackgroundImage, getTheme } from "./theme/themes";
import { useSettings } from "./settings";
import { loadLang, saveLang, t, LANGS, Lang } from "./i18n";
import { loadShortcuts, matchesBinding, isBareModifier, bareModifierEventKey, consumeMigrationNotice, type ShortcutAction } from "./shortcuts/shortcuts";
import { activityStore, broadcastGroup, focusedSlot, isEditableOutsideTerminal } from "./terminal/registry";
import { DEFAULT_TERM_FONT } from "./terminal/fontStack";
import { selectedShell, type ShellInfo } from "./shells";
import type { PickerTarget } from "./components/ShellPicker";
import { checkForUpdates, startUpdateCheck, useUpdates } from "./updates";
import { startAiTaskTicker } from "./aiTasks";
import { confirm, ConfirmHost } from "./confirm";
import SshPage, { SshHost, loadHosts, saveHosts } from "./pages/SshPage";
import UpdatePage from "./pages/UpdatePage";
import FloatingWindow, { FloatWin } from "./dock/FloatingWindow";
import SettingsPage from "./pages/SettingsPage";
import MonitorPage from "./pages/MonitorPage";
import AboutPage from "./pages/AboutPage";
import TutorialPage from "./pages/TutorialPage";
import {
  loadWorkspaces,
  makeWorkspace,
  persistWorkspaces,
  jsonTermSlots,
  maxJsonSlot,
  loadTemplates,
  persistTemplates,
  Workspace,
  WsTemplate,
} from "./workspaces";
import TopBar from "./components/TopBar";
import CommandPalette, { loadRecentCommands, recordRecentCommand, type CommandItem } from "./components/CommandPalette";
import { SHORTCUT_ACTIONS, shortcutLabel } from "./shortcuts/shortcuts";
import {historyScopes, type ScopeSlots} from "./terminal/historyModel";
import HistoryOverlay from "./terminal/HistoryOverlay";

/** 首启提示文案(小贴士,避免与教程「快速上手」撞名):轻点 Alt / 命令面板 /
 * 拖标签分屏。快捷键从实际绑定读取。 */
function firstRunHints(lang: Lang, bs: Record<ShortcutAction, string>): { title: string; tips: string[]; ok: string } {
  const alt = bs.historyMenu || "Alt";
  const cp = bs.commandPalette || "Ctrl+Shift+P";
  switch (lang) {
    case "zh":
      return { title: "小提示", tips: [`轻点 ${alt} 呼出历史指令`, `${cp} 打开命令面板`, "拖动标签即可分屏"], ok: "知道了" };
    case "zh-TW":
      return { title: "小提示", tips: [`輕點 ${alt} 呼出歷史指令`, `${cp} 開啟命令面板`, "拖曳標籤即可分割"], ok: "知道了" };
    case "de":
      return { title: "Tipps", tips: [`${alt}-Tipp für den Verlauf`, `${cp} öffnet die Befehlspalette`, "Tabs ziehen zum Teilen"], ok: "Verstanden" };
    case "fr":
      return { title: "Astuces", tips: [`Touchez ${alt} pour l'historique`, `${cp} ouvre la palette`, "Glissez les onglets pour diviser"], ok: "Compris" };
    case "ja":
      return { title: "ヒント", tips: [`${alt} 単押しで履歴パレット`, `${cp} でコマンドパレット`, "タブをドラッグで分割"], ok: "了解" };
    case "it":
      return { title: "Suggerimenti", tips: [`Tocca ${alt} per la cronologia`, `${cp} apre la palette`, "Trascina le schede per dividere"], ok: "Ho capito" };
    case "ko":
      return { title: "팁", tips: [`${alt} 단독 탭으로 기록 팔레트`, `${cp} 명령 팔레트`, "탭을 드래그해 분할"], ok: "알겠어요" };
    case "hi":
      return { title: "सुझाव", tips: [`इतिहास के लिए ${alt} टैप करें`, `${cp} कमांड पैलेट`, "विभाजित करने के लिए टैब खींचें"], ok: "समझ गया" };
    default:
      return { title: "Tips", tips: [`Tap ${alt} for command history`, `${cp} opens the command palette`, "Drag tabs to split panes"], ok: "Got it" };
  }
}

function filterDefined<T extends object>(v: Partial<T> | null): Partial<T> {
  if (!v) return {};
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null)) as Partial<T>;
}

/** 全局快捷键的匹配顺序(保持与原 if/else 链一致)。 */
const GLOBAL_ORDER: ShortcutAction[] = [
  "historyMenu",
  "newTerminal",
  "closeTerminal",
  "search",
  "lockWorkspace",
  "workspaceNext",
  "workspacePrev",
  "nextTerminal",
  "prevTerminal",
  "nextPanel",
  "saveLayout",
  "toggleSidebar",
  "zoomIn",
  "zoomOut",
  "openSettings",
  "commandPalette",
];

async function closeSessions(slots: number[]) {
  if (slots.length === 0) return;
  try {
    const m = await import("@tauri-apps/api/core");
    await Promise.all(
      slots.map((s) => m.invoke("close_session", { sessionId: String(s) }).catch(() => {})),
    );
  } catch {
    /* non-tauri dev — ignore */
  }
}

export default function App() {
  const [themeId, setThemeId] = useTheme();
  const [lang, setLang] = useState<Lang>(loadLang);
  useEffect(() => saveLang(lang), [lang]);
  const titles = panelTitles(lang);
  const [settings, updateSettings] = useSettings();
  const [sshHosts, setSshHosts] = useState<SshHost[]>(loadHosts);
  const [picker, setPicker] = useState<PickerTarget | null>(null);
  const [shells, setShells] = useState<ShellInfo[]>([]);
  const [activities, setActivities] = useState<Record<string, number>>({});
  const [historyOverlay, setHistoryOverlay] = useState<{slot: number; name: string; workspace: number; scopes:ScopeSlots; initial?:string} | null>(null);
  const historyOpenRef = useRef(false);
  historyOpenRef.current = !!historyOverlay;
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  // 首次启动的非阻塞提示(3 条);「知道了」后不再出现。
  const [showHints, setShowHints] = useState(() => {
    try { return !localStorage.getItem("opennex-hints-v1"); } catch { return false; }
  });
  const [hintsReady, setHintsReady] = useState(false);
  useEffect(() => {
    if (!showHints) return;
    const t = window.setTimeout(() => setHintsReady(true), 2000);
    return () => window.clearTimeout(t);
  }, [showHints]);
  const dismissHints = () => {
    setShowHints(false);
    try { localStorage.setItem("opennex-hints-v1", "1"); } catch { /* ignore */ }
  };
  const [windows, setWindows] = useState<FloatWin[]>([]);
  const winZ = useRef(1);
  const updates = useUpdates();
  useEffect(startUpdateCheck, []);
  useEffect(listenForFileDrops, []);
  // AI 定时任务调度器：每秒检查到期的「定时执行命令」任务。
  useEffect(startAiTaskTicker, []);
  // 一次性：快捷键迁移提示（旧默认已切换为终端友好方案）。
  useEffect(() => {
    if (consumeMigrationNotice()) {
      showToast(
        lang === "zh" || lang === "zh-TW"
          ? "快捷键已切换为终端友好方案：复制 Ctrl+Shift+C · 粘贴 Ctrl+Shift+V · 中断 Ctrl+C，可在 设置 → 快捷键 切回经典方案"
          : "Shortcuts switched to the terminal-friendly scheme: copy Ctrl+Shift+C · paste Ctrl+Shift+V · interrupt Ctrl+C. Switch back in Settings → Shortcuts",
        6000,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const showToast = (msg: string, ms = 2200) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), ms);
  };
  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  /** 每类浮窗记住上次位置(会话内);重开时回到原位而不是层叠偏移。 */
  const lastWinPos = useRef<Record<string, { x: number; y: number }>>({});
  /** Open (or focus) a floating page window, centered by default. */
  const openWindow = (id: string, title: string, w = 620, h = 680) => {
    setWindows((prev) => {
      const existing = prev.find((x) => x.id === id);
      const maxZ = prev.reduce((m, x) => Math.max(m, x.z), 0);
      if (existing) return prev.map((x) => (x.id === id ? { ...x, z: maxZ + 1 } : x));
      const vw = window.innerWidth, vh = window.innerHeight;
      const last = lastWinPos.current[id];
      // 默认居中;记住的位置夹回视口内(窗口尺寸可能已变化)。
      const x = Math.min(Math.max(8, last?.x ?? (vw - w) / 2), Math.max(8, vw - w - 8));
      const y = Math.min(Math.max(8, last?.y ?? (vh - h) / 2 - 20), Math.max(8, vh - 120));
      return [...prev, { id, title, w, h, x, y, z: maxZ + 1 }];
    });
  };
  const closeWindow = (id: string) => setWindows((prev) => prev.filter((x) => x.id !== id));
  const focusWindow = (id: string) =>
    setWindows((prev) => {
      const maxZ = prev.reduce((m, x) => Math.max(m, x.z), 0);
      const target = prev.find((x) => x.id === id);
      if (!target || target.z === maxZ) return prev;
      return prev.map((x) => (x.id === id ? { ...x, z: maxZ + 1 } : x));
    });
  const moveWindow = (id: string, nx: number, ny: number) => {
    lastWinPos.current[id] = { x: nx, y: ny };
    setWindows((prev) => prev.map((x) => (x.id === id ? { ...x, x: nx, y: ny } : x)));
  };

  // Esc 关闭最上层浮窗。终端握住了 Esc(vim/less 等)时不抢——焦点在
  // .xterm 里产生的按键一律放行;浮窗内部的对话框(如 PromptDialog)先
  // 处理并 stopPropagation,也不会误关整窗。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const el = e.target as HTMLElement | null;
      if (el && el.closest(".xterm")) return;
      setWindows((prev) => {
        if (!prev.length) return prev;
        const top = prev.reduce((m, x) => (x.z > m.z ? x : m));
        return prev.filter((x) => x.id !== top.id);
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---- workspaces own only terminal layouts -------------------------------------
  const [workspaces, setWorkspaces] = useState<Workspace[]>(loadWorkspaces);
  const [activeWsId, setActiveWsId] = useState(workspaces[0]?.id ?? 1);

  // One-time: advance the global terminal-slot counter past every saved
  // layout so new terminals can never collide with another workspace's
  // saved sessions.
  useMemo(() => {
    let max = 0;
    for (const w of workspaces) max = Math.max(max, maxJsonSlot(w.termJson));
    seedTermSlots(max);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 外壳状态(侧栏/工具面板)在所有工作空间切换中保持不变。
  const [shellUi, setShellUi] = useState<ShellUiState>(() => {
    const base = loadShellState();
    // 一次性:从旧主 dock 布局迁移「导航栏开关 + 开着的工具面板」。
    const legacy = migrateLegacyLayout();
    return { ...base, ...filterDefined(legacy) };
  });
  useEffect(() => {
    persistShellState(shellUi);
  }, [shellUi]);
  const navOpen = shellUi.navOpen;
  const navWidth = shellUi.navWidth;
  const setNavOpen = (v: boolean) => setShellUi((s) => ({ ...s, navOpen: v }));
  const setNavWidth = (w: number) => setShellUi((s) => ({ ...s, navWidth: w }));
  // 窄窗口自动折叠侧栏(<1000px;只折叠,不自动展开)。
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 1000) setShellUi((s) => (s.navOpen ? { ...s, navOpen: false } : s));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const [termModel, setTermModel] = useState<Model>(() =>
    termModelFrom(withCwd(workspaces[0]?.termJson, workspaces[0]?.cwdMap), nextSlot),
  );

  // ---- terminal path memory ----------------------------------------------
  const termModelRef = useRef(termModel);
  termModelRef.current = termModel;
  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;
  const activeWsIdRef = useRef(activeWsId);
  activeWsIdRef.current = activeWsId;
  const cwdRef = useRef<Record<string, string>>({});
  const captureCwdMap = async (): Promise<Record<string, string>> => {
    const slots = collectModelTermSlots(termModelRef.current);
    if (slots.length === 0) return {};
    try {
      const m = await import("@tauri-apps/api/core");
      const map: Record<string, string> = {};
      await Promise.all(
        slots.map(async (slot) => {
          try {
            const cwd = await m.invoke<string | null>("session_cwd", { sessionId: String(slot) });
            if (cwd) map[String(slot)] = cwd;
          } catch {
            /* session gone */
          }
        }),
      );
      return map;
    } catch {
      return {};
    }
  };
  /** Persist the live cwd map onto a workspace record (fire-and-forget). */
  const storeCwdMap = (id: number) => {
    void captureCwdMap().then((cwdMap) => {
      cwdRef.current = cwdMap;
      if (Object.keys(cwdMap).length === 0) return;
      setWorkspaces((prev) => prev.map((w) => (w.id === id ? { ...w, cwdMap } : w)));
    });
  };

  useEffect(() => {
    persistWorkspaces(workspaces);
  }, [workspaces]);

  /** Snapshot the terminal layout into the active workspace's committed copy. */
  const commitLayout = () => {
    const snapTerm = termModel.toJson();
    setWorkspaces((prev) =>
      prev.map((w) => (w.id === activeWsId ? { ...w, termJson: snapTerm } : w)),
    );
    storeCwdMap(activeWsId);
  };

  // App close without an explicit save: best-effort commit straight to
  // localStorage (setState would not flush in time).
  const commitRef = useRef<() => void>(() => {});
  commitRef.current = () => {
    try {
      const list: Workspace[] = JSON.parse(localStorage.getItem("opennex-workspaces") ?? "[]");
      const i = list.findIndex((w) => w.id === activeWsId);
      if (i >= 0) {
        list[i].termJson = termModel.toJson();
        if (Object.keys(cwdRef.current).length > 0) list[i].cwdMap = cwdRef.current;
        localStorage.setItem("opennex-workspaces", JSON.stringify(list));
      }
    } catch {
      /* ignore */
    }
  };
  useEffect(() => {
    const h = () => commitRef.current();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  /** Switch workspaces: commit the outgoing layout, load the target's
   * committed copy (live sessions reattach by slot id). */
  const switchWorkspace = (id: number) => {
    if (id === activeWsId) return;
    const target = workspaces.find((w) => w.id === id);
    if (!target) return;
    const snapTerm = termModel.toJson();
    setWorkspaces((prev) =>
      prev.map((w) => (w.id === activeWsId ? { ...w, termJson: snapTerm } : w)),
    );
    storeCwdMap(activeWsId);
    setTermModel(termModelFrom(withCwd(target.termJson, target.cwdMap), nextSlot));
    setActiveWsId(id);
  };

  const createWorkspace = (name?: string) => {
    commitLayout();
    const w = makeWorkspace(name ?? `${t(lang).cWorkspace} ${workspaces.length + 1}`);
    w.termJson = newTermJson(preferred); // one fresh terminal on a unique slot
    setWorkspaces((prev) => [...prev, w]);
    void captureCwdMap().then((cwdMap) => cwdRef.current = cwdMap);
    setTermModel(termModelFrom(w.termJson, nextSlot));
    setActiveWsId(w.id);
  };

  /** Template copy: identical layout, fresh terminal slots (the copy
   * must not share PTY sessions with the template's source). */
  const createFromTemplate = (tpl: WsTemplate, name: string) => {
    commitLayout();
    // Inject the template's per-terminal paths BEFORE renumbering — the
    // cwd travels with each tab config to its fresh slot.
    const src = withCwd(tpl.termJson ?? newTermJson(), tpl.cwdMap);
    const { json: termJson, max } = renumberTermJson(src);
    seedTermSlots(max);
    const w = makeWorkspace(name || tpl.name);
    w.termJson = termJson;
    w.cwdMap = cwdMapFromJson(termJson);
    setWorkspaces((prev) => [...prev, w]);
    setTermModel(termModelFrom(termJson, nextSlot));
    setActiveWsId(w.id);
  };

  const deleteWorkspace = async (id: number) => {
    const w = workspacesRef.current.find((x) => x.id === id);
    if (!w) return;
    const live = id === activeWsIdRef.current;
    const slots = live ? collectModelTermSlots(termModelRef.current) : jsonTermSlots(w.termJson);
    // 删除工作空间会关掉它里面的终端(正在跑的程序随之结束)——先确认。
    if (slots.length > 0) {
      const L = t(lang);
      const ok = await confirm({
        title: L.deleteWorkspace,
        message: L.cDeleteWsConfirm.replace("{name}", () => w.name).replace("{n}", String(slots.length)),
      });
      if (!ok) return;
    }
    void closeSessions(slots);
    // 对话框开着的时候列表可能变了:一律按最新的状态算。
    const rest = workspacesRef.current.filter((x) => x.id !== id);
    if (rest.length === 0) {
      const nw = makeWorkspace(t(lang).cDefaultWorkspace);
      nw.termJson = newTermJson(preferred);
      setWorkspaces([nw]);
      setTermModel(termModelFrom(nw.termJson, nextSlot));
      setActiveWsId(nw.id);
      return;
    }
    setWorkspaces(rest);
    if (activeWsIdRef.current === id) {
      const next = rest[0];
      setTermModel(termModelFrom(withCwd(next.termJson, next.cwdMap), nextSlot));
      setActiveWsId(next.id);
    }
  };

  const renameWorkspace = (id: number, name: string) =>
    setWorkspaces((prev) => prev.map((w) => (w.id === id ? { ...w, name } : w)));
  const setLockPassword = (id: number, hash: string) =>
    setWorkspaces((prev) => prev.map((w) => (w.id === id ? { ...w, lockHash: hash } : w)));
  const unlockWorkspace = (id: number) =>
    setWorkspaces((prev) => prev.map((w) => (w.id === id ? { ...w, locked: false } : w)));
  const toggleLock = (id: number) =>
    setWorkspaces((prev) =>
      prev.map((w) =>
        w.id === id ? { ...w, locked: w.lockHash ? !w.locked : true } : w,
      ),
    );

  // ---- templates ---------------------------------------------------------
  const [templates, setTemplates] = useState<WsTemplate[]>(loadTemplates);
  useEffect(() => {
    persistTemplates(templates);
  }, [templates]);

  /** Menu 工作空间 > 布局另存为… / row right-click > 保存为模板. */
  const saveLayoutAsTemplate = (wsId: number, name: string) => {
    const live = wsId === activeWsId;
    const termJson = live ? termModel.toJson() : workspaces.find((w) => w.id === wsId)?.termJson;
    // Live save captures each terminal's current cwd so the template
    // restores paths on copy.
    void (async () => {
      const cwdMap = live ? await captureCwdMap() : (workspaces.find((w) => w.id === wsId)?.cwdMap ?? {});
      setTemplates((prev) => [
        ...prev,
        {
          id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
          name,
          termJson: termJson ? JSON.parse(JSON.stringify(termJson)) : undefined,
          cwdMap,
          createdAt: Date.now(),
        },
      ]);
      showToast(t(lang).tplSaved);
    })();
  };

  const saveLayout = () => {
    commitLayout();
    showToast(t(lang).layoutSaved);
  };
  const loadLayout = () => {
    const w = workspaces.find((x) => x.id === activeWsId);
    setTermModel(termModelFrom(withCwd(w?.termJson, w?.cwdMap), nextSlot));
    showToast(t(lang).layoutLoaded);
  };

  useEffect(() => {
    import("@tauri-apps/api/core")
      .then((m) => m.invoke<ShellInfo[]>("list_shells"))
      .then(setShells)
      .catch(() => {});
  }, []);
  // Workspace busy indicator: poll per-session last activity every 3s.
  useEffect(() => {
    const poll = () => {
      import("@tauri-apps/api/core")
        .then((m) => m.invoke<Record<string, number>>("session_activities"))
        .then((m) => {
          activityStore.map = m;
          setActivities(m);
        })
        .catch(() => {});
      void captureCwdMap().then((cwdMap) => (cwdRef.current = cwdMap));
    };
    poll();
    const id = window.setInterval(poll, 3000);
    return () => window.clearInterval(id);
  }, []);

  // ---- 主 dock:工作区 + 视图菜单的工具面板 --------------------------------
  // 工具面板是主 dock 的标签页:打开后落在工作区右侧的标签组里,可拖分隔条
  // 调宽,可拖到四边分屏停靠,也可互相并成标签组(见 dock/mainDock.ts)。
  // 主 dock 与终端 dock 是两个 Model:面板进不了终端区,终端也离不开终端区。
  // 布局随模型变化持久化;bump 让视图菜单的勾选跟上拖拽带来的开合。
  const [mainModel] = useState<Model>(() => loadMainModel(lang));
  const [, bumpMain] = useState(0);
  const onMainModelChange = () => {
    persistMainModel(mainModel);
    bumpMain((v) => v + 1);
  };
  useEffect(() => {
    renameMainTabs(mainModel, lang);
  }, [lang]);
  const MAIN_PANELS = TOOL_PANELS;
  const panelChecks: Record<string, boolean> = {
    nav: navOpen,
    // 「工作区」的勾选 = 没有任何工具面板占着位置。
    term: openToolPanels(mainModel).length === 0,
  };
  for (const p of TOOL_PANELS) panelChecks[p] = isToolOpen(mainModel, p);
  const togglePanel = (panel: string) => {
    if (panel === "nav") {
      setNavOpen(!navOpen);
      return;
    }
    if (panel === "term") {
      // 「工作区」开关 = 收起全部工具面板,把空间还给终端区。
      closeAllToolPanels(mainModel);
      return;
    }
    if (!(TOOL_PANELS as readonly string[]).includes(panel)) return;
    const id = panel as ToolPanelId;
    if (isToolOpen(mainModel, id)) closeToolPanel(mainModel, id);
    else openToolPanel(mainModel, id, lang);
  };

  // ---- global shortcuts (recordable in Settings; dispatched here) -------
  // Refs mirror the latest closures; the capture listener installs once.
  const addTerminalRef = useRef(() => {});
  addTerminalRef.current = () => addTerminal();
  const toggleLockRef = useRef(() => {});
  toggleLockRef.current = () => toggleLock(activeWsId);
  const cycleWsRef = useRef((_d: number) => {});
  cycleWsRef.current = (d: number) => {
    const idx = workspaces.findIndex((w) => w.id === activeWsId);
    if (idx < 0 || workspaces.length === 0) return;
    const next = workspaces[(idx + d + workspaces.length) % workspaces.length];
    switchWorkspace(next.id);
  };
  const closeTabRef = useRef(() => {});
  closeTabRef.current = () => {
    try {
      const ts: any = termModel.getNodeById(termTabsetId(termModel));
      const children = ts?.getChildren?.() ?? [];
      const sel = ts?.getSelectedNode?.() ?? children[ts.getSelected?.() ?? 0];
      if (sel && canCloseTerminal(termModel, sel.getId())) {
        const slot = /term-(\d+)/.exec(sel.getId())?.[1];
        if (slot) {
          void closeSessions([Number(slot)]);
          broadcastGroup.delete(Number(slot));
        }
        termModel.doAction(Actions.deleteTab(sel.getId()));
      }
    } catch {
      /* no tabset */
    }
  };
  /** Cycle the selected terminal tab inside the terminal dock. */
  const nextTerminalRef = useRef(() => {});
  nextTerminalRef.current = () => {
    try {
      const set: any = termModel.getNodeById(termTabsetId(termModel));
      const kids: any[] = set?.getChildren?.() ?? [];
      if (kids.length < 1) return;
      const cur = set.getSelectedNode?.() ?? kids[set.getSelected?.() ?? 0];
      const idx = kids.findIndex((k) => k.getId?.() === cur?.getId?.());
      termModel.doAction(Actions.selectTab(kids[(idx + 1) % kids.length].getId()));
    } catch {
      /* ignore */
    }
  };
  /** 切换焦点:侧栏 → 终端 → 工具面板(循环)。 */
  const nextPanelRef = useRef(() => {});
  nextPanelRef.current = () => {
    const active = document.activeElement as HTMLElement | null;
    const regions: (() => boolean)[] = [
      // 侧栏:聚焦第一个可聚焦控件
      () => {
        const el = document.querySelector<HTMLElement>("[data-nav-sidebar]");
        if (!el) return false;
        (el.querySelector<HTMLElement>("button, input, [tabindex]") ?? el).focus();
        return true;
      },
      // 终端区:让当前聚焦终端重新接收键盘
      () => {
        window.dispatchEvent(new CustomEvent("opennex-focus-terminal"));
        return true;
      },
      // 工具面板(开着且此刻显示着的那个;和别的面板并成标签组时只有一个可见)
      () => {
        const el = [...document.querySelectorAll<HTMLElement>("[data-toolpanel]")].find(
          (n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== "hidden",
        );
        if (!el) return false;
        (el.querySelector<HTMLElement>("input, textarea, select, button, [tabindex]") ?? el).focus();
        return true;
      },
    ];
    const inSidebar = !!active?.closest("[data-nav-sidebar]");
    const inTool = !!active?.closest("[data-toolpanel]");
    // 当前所在区域的下一步:侧栏→终端,终端→工具,工具→侧栏;默认从侧栏开始
    const order: string[] = ["sidebar", "term", "tool"];
    const cur = inSidebar ? "sidebar" : inTool ? "tool" : "term";
    const start = order.indexOf(cur);
    for (let i = 1; i <= order.length; i++) {
      const next = order[(start + i) % order.length];
      if (regions[order.indexOf(next)]()) return;
    }
  };
  /** 反向循环终端标签(Ctrl+Shift+Tab)。 */
  const prevTerminalRef = useRef(() => {});
  prevTerminalRef.current = () => {
    try {
      const set: any = termModel.getNodeById(termTabsetId(termModel));
      const kids: any[] = set?.getChildren?.() ?? [];
      if (kids.length < 1) return;
      const cur = set.getSelectedNode?.() ?? kids[set.getSelected?.() ?? 0];
      const idx = kids.findIndex((k) => k.getId?.() === cur?.getId?.());
      termModel.doAction(Actions.selectTab(kids[(idx - 1 + kids.length) % kids.length].getId()));
    } catch {
      /* ignore */
    }
  };
  const saveLayoutRef = useRef(() => {});
  saveLayoutRef.current = () => saveLayout();
  const openPageRef = useRef((_p: string) => {});
  openPageRef.current = (p: string) => openPage(p);
  const togglePanelRef = useRef<(panel: string) => void>(() => {});
  togglePanelRef.current = (panel) => togglePanel(panel);
  const uiFontSizeRef = useRef(settings.uiFontSize);
  uiFontSizeRef.current = settings.uiFontSize;
  const updateSettingsRef = useRef(updateSettings);
  updateSettingsRef.current = updateSettings;
  /** 全局动作执行器:快捷键与命令面板共用。 */
  const runActionRef = useRef((id: ShortcutAction) => {});
  runActionRef.current = (id: ShortcutAction): void => {
    switch (id) {
      case "historyMenu": {
        if (historyOverlay) {
          setHistoryOverlay(null);
          window.dispatchEvent(new Event("opennex-focus-terminal"));
          break;
        }
        if (locked) { showToast(t(lang).uWorkspaceLocked); break; }
        const slot = focusedSlot.value;
        const pane = termModel.getNodeById("term-" + slot);
        if (!(pane instanceof TabNode) || !document.querySelector(`[data-term-slot="${slot}"]`)?.getClientRects().length) {
          showToast(t(lang).hpOffline);
          break;
        }
        setPicker(null);
        setCommandPaletteOpen(false);
        window.dispatchEvent(new CustomEvent("opennex-close-suggest"));
        setHistoryOverlay({ slot, name: pane.getName(), workspace: activeWsId, scopes:historyScopes(slot,activeWsId,termModel.toJson(),workspaces) });
        break;
      }
      case "newTerminal":
        addTerminalRef.current();
        break;
      case "closeTerminal":
        closeTabRef.current();
        break;
      case "search":
        window.dispatchEvent(new CustomEvent("opennex-search"));
        break;

        case "lockWorkspace":
        toggleLockRef.current();
        break;
      case "workspaceNext":
        cycleWsRef.current(1);
        break;
      case "workspacePrev":
        cycleWsRef.current(-1);
        break;
      case "nextTerminal":
        nextTerminalRef.current();
        break;
      case "prevTerminal":
        prevTerminalRef.current();
        break;
      case "nextPanel":
        nextPanelRef.current();
        break;
      case "saveLayout":
        saveLayoutRef.current();
        break;
      case "toggleSidebar":
        togglePanelRef.current("nav");
        break;
      case "openSettings":
        openPageRef.current("settings");
        break;
      case "commandPalette":
        setHistoryOverlay(null);
        setCommandPaletteOpen((v) => !v);
        break;
      case "zoomIn":
      case "zoomOut": {
        const step = id === "zoomIn" ? 1 : -1;
        const next = Math.min(18, Math.max(11, uiFontSizeRef.current + step));
        if (next !== uiFontSizeRef.current) updateSettingsRef.current({ uiFontSize: next });
        break;
      }
      default:
        break;
    }
  };

  // ---- 全局快捷键 ----------------------------------------------------------
  // 焦点在别的文本框(AI 输入、搜索框、设置表单)里时不生效的动作:它们会
  // 关终端 / 锁工作空间 / 保存布局 / 打开终端搜索,在用户打字时触发等于在
  // 其背后操作终端——实测在搜索框里按 Ctrl+L 会把工作空间锁上。焦点不在
  // 文本框里时(终端本体、按钮、刚新建完终端的 body)照常生效。
  useEffect(() => {
    const TERMINAL_ONLY: Partial<Record<ShortcutAction, true>> = {
      closeTerminal: true,
      lockWorkspace: true,
      saveLayout: true,
      search: true,
    };
    const run = (id: ShortcutAction): void => {
      runActionRef.current(id);
    };

    // 「轻点」绑定——裸修饰键(默认是 Alt)的含义是「单独按一下」:按下
    // 后、松开前没按过别的键,松开时才算一次呼出。若在按下时就触发,任何
    // 组合键(readline 的 Alt+B / Alt+. / Alt+Backspace、opencode 默认的
    // alt+left/right 切会话…)都会先弹出指令面板,紧接着的回车就把选中的
    // 历史指令填进了输入行。
    let tapArmed: { eventKey: string; action: ShortcutAction } | null = null;
    const tapBinding = (bs: Record<ShortcutAction, string>) => {
      for (const id of GLOBAL_ORDER) {
        if (isBareModifier(bs[id])) return { action: id, eventKey: bareModifierEventKey(bs[id]) };
      }
      return null;
    };
    // 按下的修饰键里,除了轻点键自身(它的事件里 altKey/ctrlKey 必然为
    // true)之外,没有别的修饰键 = 纯轻点。
    const tapClean = (e: KeyboardEvent, eventKey: string) => {
      const mods: [boolean, string][] = [
        [e.ctrlKey, "Control"], [e.shiftKey, "Shift"], [e.altKey, "Alt"], [e.metaKey, "Meta"],
      ];
      return mods.every(([held, name]) => !held || name === eventKey);
    };
    // 面板按 Enter 填入后焦点已回到 xterm，长按产生的重复键不能执行刚填入的行。
    let historyEnter = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        if (!e.repeat) historyEnter = historyOpenRef.current;
        else if (historyEnter) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
      }
      if (document.querySelector("[data-recording]") || e.isComposing || e.keyCode === 229) { tapArmed = null; return; }
      const bs = loadShortcuts();
      const inHistory = historyOpenRef.current;
      // 浮层内的搜索、Tab 导航和确认框优先于工作区快捷键。
      if (inHistory && ((e.target as Element | null)?.closest?.("[data-history-dialog]") ||
          (!matchesBinding(e, bs.historyMenu) && !matchesBinding(e, bs.commandPalette) &&
           !(isBareModifier(bs.historyMenu) && e.key === bareModifierEventKey(bs.historyMenu))))) {
        tapArmed = null;
        return;
      }
      const tap = tapBinding(bs);
      if (tap && e.key === tap.eventKey) {
        if (!inHistory && tap.action === "historyMenu" && isEditableOutsideTerminal(e.target as Element)) {
          tapArmed = null;
          return;
        }
        // 按下:进入待命。带着其他修饰键按下的不算;长按的重复事件不打断。
        if (!e.repeat) tapArmed = tapClean(e, tap.eventKey) ? tap : null;
        e.preventDefault();
        return;
      }
      // 修饰键按住期间来了别的键 → 这是一次组合键,不是轻点
      tapArmed = null;
      for (const id of GLOBAL_ORDER) {
        if (!matchesBinding(e, bs[id])) continue;
        if (TERMINAL_ONLY[id] && isEditableOutsideTerminal(e.target as Element | null)) return;
        // 应用消费了这个按键,就不能再让它到达终端。xterm 不看
        // defaultPrevented——只 preventDefault 时按键照样发给 shell/TUI:
        // Ctrl+S 保存布局的同时向终端发了 XOFF(输出被冻住)、Ctrl+W 切走
        // 工作空间的同时让旧 shell 删掉一个词、Ctrl+Tab 切终端的同时往
        // 输入行塞了一个 Tab。
        e.preventDefault();
        e.stopPropagation();
        run(id);
        return;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Enter") historyEnter = false;
      if (!tapArmed || e.key !== tapArmed.eventKey) return;
      const { action, eventKey } = tapArmed;
      tapArmed = null;
      if (!tapClean(e, eventKey)) return;
      e.preventDefault();
      run(action);
    };
    // 切走窗口(如 Alt+Tab)后不会收到修饰键的松开事件:下次回来不应被
    // 迟到的 keyup 触发。
    const onBlur = () => {
      historyEnter = false;
      tapArmed = null;
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // 教程「试一下」跳页面。
  useEffect(() => {
    const onPage = (e: Event) => {
      const p = (e as CustomEvent<string>).detail;
      if (typeof p === "string") openPageRef.current(p);
    };
    window.addEventListener("opennex-open-page", onPage);
    return () => window.removeEventListener("opennex-open-page", onPage);
  }, []);

  // 命令面板之外的入口(空状态按钮、教程「试一下」)复用全局动作执行器。
  useEffect(() => {
    const onRun = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (typeof id === "string") runActionRef.current(id as ShortcutAction);
    };
    window.addEventListener("opennex-run-action", onRun);
    const onEdit = (e:Event) => {
      runActionRef.current("historyMenu");
      const initial = (e as CustomEvent<string>).detail;
      setHistoryOverlay(prev=>prev && {...prev,initial});
    };
    window.addEventListener("opennex-edit-favorite",onEdit);
    return () => {
      window.removeEventListener("opennex-run-action", onRun);
      window.removeEventListener("opennex-edit-favorite",onEdit);
    };
  }, []);

  // The auto-match overlay closes the Alt palette (exclusive pair).
  useEffect(() => {
    const close = () => setHistoryOverlay(null);
    window.addEventListener("opennex-close-palette", close);
    return () => window.removeEventListener("opennex-close-palette", close);
  }, []);

  // Panes surface lightweight hints (e.g. copy-on-select) via this event.
  // detail: string, or { text, ms } for a custom toast duration.
  useEffect(() => {
    const onToast = (e: Event) => {
      const msg = (e as CustomEvent).detail;
      if (typeof msg === "string") showToast(msg);
      else if (msg && typeof msg === "object") showToast(String(msg.text ?? ""), Number(msg.ms) || 2200);
    };
    window.addEventListener("opennex-toast", onToast);
    return () => window.removeEventListener("opennex-toast", onToast);
  }, []);

  // Sync the history cap to the backend whenever it changes.
  useEffect(() => {
    import("@tauri-apps/api/core")
      .then((m) => m.invoke("set_history_cap", { cap: settings.historyCap }))
      .catch(() => {});
  }, [settings.historyCap, activeWsId]);

  // User theme packs may change without a themeId change (re-save).
  const [themesV, setThemesV] = useState(0);
  useEffect(() => {
    const bump = () => setThemesV((v) => v + 1);
    window.addEventListener("opennex-themes-changed", bump);
    return () => window.removeEventListener("opennex-themes-changed", bump);
  }, []);

  // Effective font pack: the theme's fonts win when 使用主题字体 is on
  // and the theme defines one; otherwise the global settings apply.
  const effFonts = useMemo(() => {
    if (settings.useThemeFont) {
      const th = getTheme(themeId);
      if (th.font) return th.font;
    }
    return {
      uiFont: settings.uiFont,
      uiFontSize: settings.uiFontSize,
      termFont: settings.termFont,
      termFontSize: settings.fontSize,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.useThemeFont, settings.uiFont, settings.uiFontSize, settings.termFont, settings.fontSize, themeId, themesV]);

  // Font settings: UI family via --ui-font, terminal family via --mono
  // (panes re-read both on the terminal-style event). --ui-zoom-inv 是
  // 界面缩放的倒数:终端画布用它逃逸 CSS zoom(WebKitGTK 下 xterm 的
  // 鼠标坐标在 zoom≠1 时不自洽,框选错位),视觉缩放改由
  // fontSize × uiScale 等效实现。
  useEffect(() => {
    const root = document.documentElement;
    if (effFonts.uiFont) root.style.setProperty("--ui-font", effFonts.uiFont);
    else root.style.removeProperty("--ui-font");
    root.style.setProperty("--mono", effFonts.termFont || DEFAULT_TERM_FONT);
    window.dispatchEvent(new CustomEvent("opennex-terminal-theme"));
  }, [effFonts]);

  /** UI scale from the effective 界面字号 (13px = 1.0). */
  const uiScale = effFonts.uiFontSize / 13;
  // 默认 shell 防御:设置指向的 shell 若已不在检测目录(如受限的
  // rbash 被下架),忽略之,新终端回退系统默认($SHELL)。
  const preferred = selectedShell(shells, settings);
  const effDefaultShell = preferred?.program ?? null;
  // 解析后的默认 shell(后端的规则:设置 → $SHELL → 回退):新终端的标签名和
  // 「默认 Shell」菜单都用它。设置变了就重新问一次。
  const [resolvedShell, setResolvedShell] = useState("");
  useEffect(() => {
    let alive = true;
    import("@tauri-apps/api/core")
      .then((m) => m.invoke<string>("default_shell", { shell: effDefaultShell ?? "" }))
      .then((sh) => alive && setResolvedShell(sh || ""))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [effDefaultShell]);
  useEffect(() => setDefaultShellProgram(resolvedShell), [resolvedShell]);

  // 全局背景图片：图层 + 半透明面板。主题切换/编辑器预览后需重新应用。
  const bgCfg = settings.bgImageData
    ? {
        data: settings.bgImageData,
        opacity: settings.bgImageOpacity,
        fit: settings.bgImageFit,
        panelAlpha: settings.bgImagePanelAlpha,
      }
    : null;
  useEffect(() => {
    const reapply = () => applyBackgroundImage(bgCfg, getTheme(themeId));
    reapply();
    window.addEventListener("opennex-terminal-theme", reapply);
    return () => window.removeEventListener("opennex-terminal-theme", reapply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bgCfg?.data, bgCfg?.opacity, bgCfg?.fit, bgCfg?.panelAlpha, themeId]);

  /** Open a page as a floating window (terminals stay in the dock). */
  const openPage = (p: string) => {
    if (p==="remote"||p==="remote-wan"){
      openToolPanel(mainModel,"remote",lang);
      if(p==="remote-wan") window.dispatchEvent(new Event("opennex-wan"));
      return;
    }
    if (p === "update") void checkForUpdates();
    if (p === "terminal") {
      mainModel.doAction(Actions.selectTab(TERM_TAB_ID));
    } else {
      openWindow(p, titles[p] ?? p, p === "update" ? 520 : 640, p === "update" ? 480 : 700);
    }
  };

  const locked = !!workspaces.find(w => w.id === activeWsId)?.locked;
  useEffect(() => {
    if (locked || (historyOverlay && historyOverlay.workspace !== activeWsId)) setHistoryOverlay(null);
  }, [activeWsId, locked, historyOverlay]);

  const addTerminal = (sh: ShellInfo | null = preferred ?? null, host?: SshHost, target?: PickerTarget) => {
    const tabsetId = target?.tabsetId ?? termTabsetId(termModel);
    if (locked || !termModel.getNodeById(tabsetId)) return;
    const command = host
      ? ["ssh", "-p", String(host.port), `${host.user}@${host.host}`]
      : sh ? [sh.program, ...sh.args] : null;
    openPage("terminal");
    const insert = (parent: string, location: DockLocation) => {
      const slot = nextSlot();
      const id = `term-${slot}`;
      termModel.doAction(Actions.addNode({
        type: "tab", id,
        name: host?.name ?? (sh?.args.includes("-d") ? sh.name : defaultTabName(slot, sh?.program ?? resolvedShell)),
        component: "termpane",
        enableClose: true,
        enableRenderOnDemand: false,
        config: { slot, command, shell: sh?.program ?? null },
      }, parent, location, -1));
      return termModel.getNodeById(id)?.getParent();
    };
    const mode = target?.split;
    const next = insert(tabsetId, mode === "below" ? DockLocation.BOTTOM : mode ? DockLocation.RIGHT : DockLocation.CENTER);
    if (mode === "three" && next) {
      const left = termModel.getNodeById(tabsetId);
      if (left && left.getParent() === next.getParent() && left.getParent()?.getChildren().length === 2) {
        termModel.doAction(Actions.group([
          Actions.updateNodeAttributes(tabsetId, { weight: 57 }),
          Actions.updateNodeAttributes(next.getId(), { weight: 43 }),
        ]));
      }
      insert(next.getId(), DockLocation.BOTTOM);
      termModel.doAction(Actions.setActiveTabset(tabsetId));
    }
  };

  const connectSsh = (h: SshHost) => {
    saveHosts(sshHosts);
    addTerminal(null, h);
  };

  // ---- 命令面板动作清单(每次渲染重建,保证闭包最新)----------------------
  const TL = t(lang);
  const commandItems: CommandItem[] = (() => {
    const bs = loadShortcuts();
    const enTitles = panelTitles("en");
    const items: CommandItem[] = [];
    // 快捷键动作(与设置页同一份清单;终端专属三键经事件路由到聚焦终端)
    for (const a of SHORTCUT_ACTIONS) {
      if (a.id === "commandPalette" || a.id.startsWith("palette")) continue;
      items.push({
        id: `action:${a.id}`,
        title: shortcutLabel(a.id, lang),
        alias: lang !== "en" ? shortcutLabel(a.id, "en") : undefined,
        shortcut: bs[a.id] || undefined,
        run: () => {
          if (a.id === "terminalInterrupt") window.dispatchEvent(new CustomEvent("opennex-terminal-interrupt"));
          else if (a.id === "terminalCopy") window.dispatchEvent(new CustomEvent("opennex-terminal-copy"));
          else if (a.id === "terminalPaste") window.dispatchEvent(new CustomEvent("opennex-terminal-paste"));
          else runActionRef.current(a.id);
        },
      });
    }
    // 工具面板 + 侧栏 + 工作区动作
    for (const pnl of MAIN_PANELS) {
      items.push({
        id: `panel:${pnl}`,
        title: titles[pnl] ?? pnl,
        alias: lang !== "en" ? enTitles[pnl] : undefined,
        run: () => pnl==="remote" ? openPageRef.current("remote") : togglePanelRef.current(pnl),
      });
    }
    items.push({
      id: "panel:nav",
      title: titles.nav,
      alias: lang !== "en" ? enTitles.nav : undefined,
      shortcut: bs.toggleSidebar || undefined,
      run: () => togglePanelRef.current("nav"),
    });
    items.push({ id: "ws:new", title: TL.newWorkspace, run: () => createWorkspace() });
    items.push({ id: "ws:save", title: TL.saveLayout, shortcut: bs.saveLayout || undefined, run: () => saveLayoutRef.current() });
    items.push({ id: "ws:load", title: TL.loadLayout, run: () => loadLayout() });
    // 主题 / 语言 / 页面
    for (const th of allThemes()) {
      items.push({ id: `theme:${th.id}`, title: th.name, hint: TL.theme, alias: lang !== "en" ? "theme" : undefined, run: () => setThemeId(th.id) });
    }
    for (const l of LANGS) {
      items.push({ id: `lang:${l.id}`, title: l.label, hint: TL.language, alias: lang !== "en" ? "language" : undefined, run: () => setLang(l.id) });
    }
    for (const p of ["settings", "tutorial", "about", "update", "remote-wan"] as const) {
      items.push({
        id: `page:${p}`,
        title: titles[p] ?? p,
        alias: lang !== "en" ? enTitles[p] ?? p : undefined,
        run: () => openPageRef.current(p),
      });
    }
    // 最近使用优先
    const recent = loadRecentCommands();
    return items.sort((x, y) => {
      const ix = recent.indexOf(x.id);
      const iy = recent.indexOf(y.id);
      return (ix === -1 ? 999 : ix) - (iy === -1 ? 999 : iy);
    });
  })();

  return (
    <I18nProvider lang={lang}>
    <div className="flex h-full flex-col">
      <div className="shrink-0" style={{ zoom: uiScale }}>
      <TopBar
        locked={locked}
        navWidth={navOpen ? navWidth : 0}
        onNewTerminal={rect => {
          const parent = termModel.getNodeById(`term-${focusedSlot.value}`)?.getParent();
          setPicker({ x: rect.left, y: rect.bottom, tabsetId: parent?.getId() ?? termTabsetId(termModel) });
        }}
        lang={lang}
        onLang={setLang}
        themeId={themeId}
        onTheme={setThemeId}
        onPage={openPage}
        updateAvailable={updates.tauri.available || (!updates.error && !!updates.result?.updateAvailable)}
        currentVersion={updates.current ?? "—"}
        panelChecks={panelChecks}
        onTogglePanel={togglePanel}
        onSaveLayout={saveLayout}
        onLoadLayout={loadLayout}
        onSaveLayoutAs={(name) => saveLayoutAsTemplate(activeWsId, name)}
        onCreateWorkspace={(name) => createWorkspace(name)}
      />
      </div>
      <div className="relative flex min-h-0 flex-1">
      {/* 终端 dock 区不吃界面 zoom:WebKitGTK 下嵌套/缩放坐标系会让
          xterm 的 fit 与鼠标坐标错乱(框选/滚轮/点击 TUI 全部失效)。
          终端的视觉缩放由 fontSize × uiScale 等效实现。 */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <DockRoot
      plusMenu={picker}
      setPlusMenu={setPicker}
      onPalette={() => { setHistoryOverlay(null); setCommandPaletteOpen(true); }}
      cwdMap={cwdRef.current}
      onTool={(id) => openToolPanel(mainModel, id, lang)}
      termModel={termModel}
      onModelChange={() => {
        ensureSelection(termModel);
      }}
      themeId={themeId}
      onTheme={setThemeId}
      lang={lang}
      onLang={(l: Lang) => { setLang(l); }}
      fontSize={Math.round(effFonts.termFontSize * uiScale)}
      onFontStep={(delta) => updateSettings({ fontSize: Math.max(8, Math.min(28, effFonts.termFontSize + delta)) })}
      onOpenPage={openPage}
      onAddTerminal={addTerminal}
      shells={shells}
      defaultShell={resolvedShell}
      workspaces={workspaces}
      activeWsId={activeWsId}
      uiSnapshot={() => ({
        workspaces: workspaces.map((w) => ({
          name: w.name,
          terminals: w.id === activeWsId ? collectModelTermSlots(termModel) : jsonTermSlots(w.termJson),
        })),
        activeWorkspace: workspaces.find((w) => w.id === activeWsId)?.name ?? null,
        focusedSlot: focusedSlot.value,
      })}
      onSwitchWorkspace={switchWorkspace}
      onCreateWorkspace={() => createWorkspace()}
      onDeleteWorkspace={deleteWorkspace}
      onRenameWorkspace={renameWorkspace}
      onSetLockPassword={setLockPassword}
      onUnlock={unlockWorkspace}
      onToggleLock={toggleLock}
      templates={templates}
      onCreateFromTemplate={(tpl, name) => createFromTemplate(tpl, name)}
      onSaveAsTemplate={(wsId, name) => saveLayoutAsTemplate(wsId, name)}
      onDeleteTemplate={(id) => setTemplates((prev) => prev.filter((x) => x.id !== id))}
      sshHosts={sshHosts}
      onSshHosts={(h) => {
        setSshHosts(h);
        saveHosts(h);
      }}
      onConnectSsh={connectSsh}
      settings={settings}
      onSettings={updateSettings}
      activities={activities}
      navOpen={navOpen}
      navWidth={navWidth}
      onNavWidth={setNavWidth}
      mainModel={mainModel}
      onMainModelChange={onMainModelChange}
    />
      </div>
      <ConfirmHost />
      {historyOverlay && !locked && historyOverlay.workspace === activeWsId && (
        <HistoryOverlay key={historyOverlay.slot} sessionId={historyOverlay.slot}
          scopes={historyOverlay.scopes} initial={historyOverlay.initial} terminalName={historyOverlay.name} follow={settings.followCursor} onClose={() => setHistoryOverlay(null)} />
      )}
      {commandPaletteOpen && (
        <CommandPalette
          items={commandItems}
          onClose={() => setCommandPaletteOpen(false)}
          onRun={(item) => {
            recordRecentCommand(item.id);
            item.run();
          }}
        />
      )}
      {toast && (
        <div className="animate-fade-up pointer-events-none fixed left-1/2 top-10 z-[9500] -translate-x-1/2 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-4 py-2 text-[12px] text-[var(--text)] shadow-2xl">
          {toast}
        </div>
      )}
      {showHints && hintsReady && (
        <div className="animate-fade-up fixed bottom-4 right-4 z-[6500] w-[320px] rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3 shadow-[var(--shadow-lift)]">
          <div className="mb-2 text-[13px] font-semibold">{firstRunHints(lang, loadShortcuts()).title}</div>
          <ul className="space-y-1.5">
            {firstRunHints(lang, loadShortcuts()).tips.map((tip, i) => (
              <li key={i} className="flex items-start gap-2 text-[12px] leading-relaxed text-[var(--text-dim)]">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[var(--accent)]" />
                <span className="min-w-0">{tip}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex justify-end">
            <button
              className="rounded-md border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--text-dim)] hover:text-[var(--text)]"
              onClick={dismissHints}
            >
              {firstRunHints(lang, loadShortcuts()).ok}
            </button>
          </div>
        </div>
      )}
      {windows.map((w) => (
        <FloatingWindow key={w.id} win={{ ...w, title: titles[w.id] ?? w.title }} onFocus={focusWindow} onClose={closeWindow} onMove={moveWindow}>
          {w.id === "settings" && (
            <SettingsPage settings={settings} onSettings={updateSettings} themeId={themeId} onTheme={setThemeId} lang={lang} />
          )}
          {w.id === "ssh" && (
            <SshPage hosts={sshHosts} onHosts={(h) => { setSshHosts(h); saveHosts(h); }} onConnect={connectSsh} />
          )}
          {w.id === "update" && <UpdatePage lang={lang} />}
          {w.id === "about" && <AboutPage lang={lang} />}
          {w.id === "tutorial" && <TutorialPage lang={lang} />}
        </FloatingWindow>
      ))}
      </div>
    </div>
    </I18nProvider>
  );
}
