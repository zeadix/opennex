import "./tools.css";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Layout, Model, Actions, Action, DockLocation, type TabNode } from "flexlayout-react";
// REQUIRED: flexlayout's structural classes (tabsets, tabs, dividers)
// carry the entire layout geometry — without this sheet the dock
// collapses into stacked blocks.
import "flexlayout-react/style/dark.css";
import {
  FiTerminal, FiColumns, FiChevronDown, FiFolder, FiSearch, FiStar, FiClock, FiActivity, FiSettings, FiZap, FiGitBranch, FiCommand, FiCopy, FiEdit2, FiLayers, FiPlus, FiRadio,
  FiSmartphone, FiServer, FiTrash2, FiUnlock, FiX,
} from "react-icons/fi";
import LockOverlay from "./LockOverlay";
import { sha256, LOCK_SALT, WsTemplate, jsonTermSlots } from "../workspaces";
import TerminalPane from "../terminal/TerminalPane";
import SshPage, { SshHost } from "../pages/SshPage";
import HistoryPage from "../pages/HistoryPage";
import FavoritesPage from "../pages/FavoritesPage";
import MonitorPage from "../pages/MonitorPage";
import AiPage from "../pages/AiPage";
import SettingsPage from "../pages/SettingsPage";
import {useRemote} from "../pages/useRemote";
import RemotePage from "../pages/RemotePage";
import UpdatePage from "../pages/UpdatePage";
import SysmonPage from "../pages/SysmonPage";
import QuickSettingsPage from "../pages/QuickSettingsPage";
import PromptDialog from "../components/PromptDialog";
import type { Settings } from "../settings";
import {
  canCloseTerminal, collectModelTermSlots, isDefaultTabName, defaultTabName, nextSlot, seedTermSlots,
} from "./model";
import { panelTitles } from "./titles";
import { invoke } from "../terminal/tauri";
import { t } from "../i18n";
import ShellPicker, { type PickerTarget } from "../components/ShellPicker";
import StatusBar from "../components/StatusBar";
import { loadShortcuts } from "../shortcuts/shortcuts";
import { selectedShell, type ShellInfo } from "../shells";
import { isToolOpen, type ToolPanelId } from "./mainDock";
import type { Lang } from "../i18n";
import { activityStore, broadcastEnabled, broadcastGroup, focusedSlot, getFocusedSlot, subscribeFocusedSlot } from "../terminal/registry";

export type Page = "terminal" | "ssh" | "history" | "ai" | "settings" | "remote" | "update" | "favorites" | "monitor" | "sysmon" | "quick-settings";

/** 右侧工具面板(一次一个)。 */
export type { ToolPanelId } from "./mainDock";

export default function DockRoot({
  termModel,
  onModelChange,
  themeId,
  onTheme,
  lang,
  onLang,
  fontSize,
  onFontStep,
  onOpenPage,
  onAddTerminal,
  shells,
  defaultShell,
  workspaces,
  activities,
  activeWsId,
  onSwitchWorkspace,
  onCreateWorkspace,
  onDeleteWorkspace,
  onToggleLock,
  onRenameWorkspace,
  onSetLockPassword,
  onUnlock,
  templates,
  onCreateFromTemplate,
  onSaveAsTemplate,
  onDeleteTemplate,
  sshHosts,
  onSshHosts,
  onConnectSsh,
  settings,
  onSettings,
  plusMenu, setPlusMenu, onPalette, onTool, cwdMap,
  navOpen,
  navWidth,
  onNavWidth,
  mainModel,
  onMainModelChange,
}: {
  termModel: Model;
  onModelChange: () => void;
  themeId: string;
  onTheme: (id: string) => void;
  lang: Lang;
  onLang: (l: Lang) => void;
  fontSize: number;
  onFontStep?: (delta: number) => void;
  onOpenPage: (p: Page) => void;
  onAddTerminal: (sh: ShellInfo | null, host: SshHost | undefined, target: PickerTarget) => void;
  shells: ShellInfo[];
  defaultShell: string;
  workspaces: { id: number; name: string; locked: boolean; lockHash?: string; termJson?: unknown }[];
  uiSnapshot?: () => unknown;
  activities: Record<string, number>;
  activeWsId: number;
  onSwitchWorkspace: (id: number) => void;
  onCreateWorkspace: () => void;
  onDeleteWorkspace: (id: number) => void;
  onToggleLock: (id: number) => void;
  onRenameWorkspace: (id: number, name: string) => void;
  onSetLockPassword: (id: number, hash: string) => void;
  onUnlock: (id: number) => void;
  templates: WsTemplate[];
  onCreateFromTemplate: (tpl: WsTemplate, name: string) => void;
  onSaveAsTemplate: (wsId: number, name: string) => void;
  onDeleteTemplate: (id: string) => void;
  sshHosts: SshHost[];
  onSshHosts: (h: SshHost[]) => void;
  onConnectSsh: (h: SshHost) => void;
  settings: Settings;
  onSettings: (patch: Partial<Settings>) => void;
  plusMenu: PickerTarget | null;
  setPlusMenu: (target: PickerTarget | null) => void;
  onPalette: () => void;
  onTool: (id: ToolPanelId) => void;
  cwdMap: Record<string, string>;
  navOpen: boolean;
  navWidth: number;
  onNavWidth: (w: number) => void;
  /** 主 dock(工作区 + 视图菜单的工具面板)。 */
  mainModel: Model;
  onMainModelChange: () => void;
}) {
  const T = t(lang);
  const titles = panelTitles(lang);
  const [wanRequest,requestWan]=useState(0);
  useEffect(()=>{
    const open=()=>requestWan(v=>v+1);
    window.addEventListener("opennex-wan",open);
    return ()=>window.removeEventListener("opennex-wan",open);
  },[]);
  // Workspace right-click menu / prompts / template hover menu.
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; wsId: number } | null>(null);
  const [prompt, setPrompt] = useState<
    { title: string; value?: string; onOk: (v: string) => void } | null
  >(null);
  const [tplMenu, setTplMenu] = useState(false);
  const [tplPosition, setTplPosition] = useState({ left: 0, top: 0 });
  const [, refreshBroadcast] = useState(0);
  // Term-tab context menu state (rename / duplicate / close).
  const [termTabMenu, setTermTabMenu] = useState<{ x: number; y: number; tabId: string; name: string } | null>(null);
  // 标签自动命名:每个 slot 最近一次自动命名的名字,以及自动命名之前的名字。
  // 当前标签名是默认名(`<shell> <n>`)或上一次的自动名时才允许再次自动改名
  // (用户手动改过的名字永久保留)。
  const autoNamesRef = useRef<Record<number, string>>({});
  const baseNamesRef = useRef<Record<number, string>>({});
  // progName 为空 = 程序退出、shell 回到前台:标签改回自动命名之前的名字。
  const onAutoName = (slot: number, progName: string) => {
    const id = `term-${slot}`;
    const node = termModel.getNodeById(id) as any;
    if (!node) return;
    const cur = String(node.getName?.() ?? "");
    const lastAuto = autoNamesRef.current[slot];
    if (!progName) {
      // 期间用户手动改过名(当前名字不是那次自动名)的,保留用户的。
      if (cur === lastAuto && baseNamesRef.current[slot]) {
        termModel.doAction(Actions.renameTab(id, baseNamesRef.current[slot]));
        onModelChange();
      }
      autoNamesRef.current[slot] = "";
      return;
    }
    const isAuto = isDefaultTabName(cur) || cur === lastAuto;
    if (!isAuto || cur === progName) return;
    // 只在第一次接管时记下原名;之后换程序(top → vim)仍以它为准。
    if (!baseNamesRef.current[slot] || isDefaultTabName(cur)) baseNamesRef.current[slot] = cur;
    autoNamesRef.current[slot] = progName;
    termModel.doAction(Actions.renameTab(id, progName));
    onModelChange();
  };
  // 会话建立:后端报回实际启动的程序名。标签还是「默认名」时按它校正——新建
  // 标签时只知道默认 shell 的解析结果(甚至只是按平台猜的),实际启动的才作数
  // (设置刚改过、旧版本存下的布局、平台猜错……都在这里归位)。
  const onShellStarted = (slot: number, shell: string) => {
    const id = `term-${slot}`;
    const node = termModel.getNodeById(id) as any;
    if (!node) return;
    const cur = String(node.getName?.() ?? "");
    node.getExtraData().shell = shell;
    const want = `${shell} ${slot}`;
    if (!isDefaultTabName(cur) || cur === want) return;
    termModel.doAction(Actions.renameTab(id, want));
    onModelChange();
  };
  // Broadcast is PER-WORKSPACE: switching (or unmounting) a workspace
  // clears the group so keystrokes never leak into another workspace's
  // terminals.
  const [broadcast, setBroadcast] = useState(false);
  const toggleBroadcast = () => {
    const next = !broadcast;
    setBroadcast(next);
    broadcastEnabled.value = next;
    broadcastGroup.clear();
    if (next) {
      // Collect live session slots from the model (defensive traversal —
      // getRootRow typing varies across versions).
      const root: any = (termModel as any).getRootRow?.() ?? {};
      const stack: any[] = [...(root.getChildren?.() ?? [])];
      while (stack.length) {
        const n: any = stack.pop();
        if (!n) continue;
        if (n.getType?.() === "tab") {
          const m = /term-(\d+)/.exec(n.getId?.() ?? "");
          if (m) broadcastGroup.add(Number(m[1]));
        } else {
          stack.push(...(n.getChildren?.() ?? []));
        }
      }
    }
  };
  // Switching workspaces must tear the broadcast group down with the
  // outgoing workspace — otherwise typing in one workspace's terminal
  // lands in the previous workspace's shells too.
  useEffect(() => {
    setBroadcast(false);
    broadcastEnabled.value = false;
    broadcastGroup.clear();
  }, [activeWsId, termModel]);
  useEffect(() => () => {
    broadcastEnabled.value = false;
    broadcastGroup.clear();
  }, []);

  useEffect(() => {
    setRowMenu(null);
    setPrompt(null);
    setTplMenu(false);
    setTermTabMenu(null);
    setPlusMenu(null);
  }, [activeWsId, termModel, setPlusMenu]);

  useEffect(() => {
    if (!tplMenu) return;
    const close = () => setTplMenu(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [tplMenu]);

  // Outside click closes the tabset "+" picker.
  useEffect(() => {
    if (!plusMenu) return;
    const close = () => setPlusMenu(null);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [plusMenu, setPlusMenu]);

  // Right-click workspace menu / prompts close on any outside click.
  useEffect(() => {
    if (!rowMenu && !prompt) return;
    const close = () => setRowMenu(null);
    window.addEventListener("mousedown", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", close);
    };
  }, [rowMenu, prompt]);
  useEffect(() => {
    if (!termTabMenu) return;
    const close = () => setTermTabMenu(null);
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("mousedown", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", escape, true);
    };
  }, [termTabMenu]);

  // 侧栏拖宽:右缘把手,mousemove 期间夹取 160–420。
  const startNavResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = navWidth;
    const move = (ev: MouseEvent) => {
      onNavWidth(Math.min(420, Math.max(160, startW + ev.clientX - startX)));
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  // ---- 工具面板内容(主 dock 的标签页)---------------------------------------
  // `active` = 这个标签此刻是否显示着:隐藏在标签组背后的面板不该继续轮询。
  const toolPanelContent = (id: ToolPanelId, active: boolean) => {
    switch (id) {
      case "quick-settings":
        return <QuickSettingsPage settings={settings} onSettings={onSettings} lang={lang} />;
      case "sysmon":
        return <SysmonPage active={active} getWsSlots={() => collectModelTermSlots(termModel)} />;
      case "ai":
        return (
          <AiPage
            uiSnapshot={() => ({
              workspaces: workspaces.map((w) => ({
                name: w.name,
                terminals: w.id === activeWsId ? collectModelTermSlots(termModel) : jsonTermSlots(w.termJson),
              })),
              activeWorkspace: workspaces.find((w) => w.id === activeWsId)?.name ?? null,
              focusedSlot: focusedSlot.value,
            })}
          />
        );
      case "history":
        return <HistoryPage active={active} />;
      case "favorites":
        return <FavoritesPage onEdit={cmd=>window.dispatchEvent(new CustomEvent("opennex-edit-favorite",{detail:cmd}))} />;
      case "remote":
        return <RemotePage key={activeWsId} active={active} remote={remote} wanRequest={wanRequest}
          workspace={activeWsId} locked={locked}
          slots={collectModelTermSlots(termModel).map(slot=>({
            id:String(slot),name:(termModel.getNodeById("term-"+slot) as any)?.getName() || "#"+slot
          }))}/>;
      case "ssh":
        return <SshPage hosts={sshHosts} onHosts={onSshHosts} onConnect={onConnectSsh} />;
      default:
        return null;
    }
  };

  /** 主 dock 的标签页工厂:工作区标签 = 终端区;其余 = 包着 data-toolpanel 的工具面板。 */
  const mainFactory = (node: any) => {
    if (node.getComponent() === "term") return termArea;
    const active = node.getParent?.()?.getSelectedNode?.()?.getId?.() === node.getId?.();
    const id = String(node.getComponent());
    return (
      <div data-toolpanel={id} className="relative h-full min-h-0 min-w-0 overflow-hidden">
        {toolPanelContent(id as ToolPanelId, active)}
      </div>
    );
  };

  // ---- 终端区(每个工作空间自己的 dock model)-----------------------------
  const activeWs = workspaces.find((w: any) => w.id === activeWsId);
  const locked = !!activeWs?.locked;
  const remote=useRemote(isToolOpen(mainModel,"remote"),activeWsId,locked);
  // A pending copy must not populate a hidden, locked or replaced workspace.
  const copyScope = useRef<Model | null>(null);
  useEffect(() => {
    copyScope.current = locked ? null : termModel;
    return () => { copyScope.current = null; };
  }, [termModel, activeWsId, locked]);

  const copyTerminal = async (tabId: string) => {
    setTermTabMenu(null);
    const original = termModel.getNodeById(tabId);
    const source = /^term-(\d+)$/.exec(tabId)?.[1];
    if (!original || !source || locked) return;
    const config = (original as TabNode).getConfig() ?? {};
    const current = () => copyScope.current === termModel && termModel.getNodeById(tabId) === original;
    const notify = (text: string) => window.dispatchEvent(new CustomEvent("opennex-toast", {
      detail: { text, ms: 3000 },
    }));
    type Snapshot = {command: string[] | null; cwd: string | null; fallback: boolean};
    let slot = nextSlot();
    let prepared = false;
    try {
      let snapshot: Snapshot;
      for (;;) {
        const result = await invoke<Snapshot | {retryAfter: number}>("copy_terminal", {
          source, target: String(slot), workspaceId: activeWsId,
        });
        if (!("retryAfter" in result)) {
          snapshot = result;
          prepared = true;
          break;
        }
        if (!current()) return;
        seedTermSlots(result.retryAfter);
        slot = nextSlot();
      }
      if (!current()) return;
      const id = "term-" + slot;
      const command = snapshot.command ?? config.command ?? null;
      const shell = command?.[0] ?? config.shell ?? null;
      const cwd = snapshot.cwd ?? cwdMap[source] ?? config.cwd ?? null;
      const parent = original.getParent();
      if (!parent) return;
      const index = parent.getChildren().indexOf(original);
      if (index < 0) return;
      termModel.doAction(Actions.addNode({
        type: "tab", id, component: "termpane", name: defaultTabName(slot, shell ?? defaultShell),
        enableClose: true, enableRenderOnDemand: false,
        config: { slot, command, shell, cwd },
      }, parent.getId(), DockLocation.CENTER, index + 1, true));
      termModel.doAction(Actions.setActiveTabset(parent.getId()));
      focusedSlot.value = slot;
      if (snapshot.fallback) notify(T.cCopyTerminalFallback);
    } catch (error) {
      console.error("copy_terminal", error);
      if (current()) notify(T.cCopyTerminalFailed);
    } finally {
      if (prepared && !termModel.getNodeById("term-" + slot)) {
        void invoke("close_session", { sessionId: String(slot) }).catch(() => {});
      }
    }
  };

  const termFactory = (tn: any) => {
    const tcomp = tn.getComponent();
    if (tcomp === "termpane") {
      const cfg = tn.getConfig() ?? {};
      return (
        <TerminalPane
          sessionId={cfg.slot ?? 0}
          workspaceId={activeWsId}
          themeId={themeId}
          fontSize={fontSize}
          shell={cfg.shell}
          cwd={cfg.cwd}
          command={cfg.command}
          name={tn.getName?.()}
          autoMatch={settings.autoMatch}
          suggestSource={settings.suggestSource}
          followCursor={settings.followCursor}
          copyOnSelect={settings.copyOnSelect}
          fileView={settings.fileView}
          onFontStep={onFontStep}
          onAutoName={onAutoName}
          onShellStarted={onShellStarted}
        />
      );
    }
    return null;
  };

  const termArea = (
    <div className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
      <div data-workspace-locked={locked || undefined} className="term-dock relative min-h-0 flex-1">
        <Layout
          key={activeWsId}
          model={termModel}
          factory={termFactory}
          onModelChange={onModelChange}
          onAction={(a: Action) => {
            // Closing a terminal tab is the ONLY thing that ends its
            // session — unmounts from workspace switches/drag must
            // not kill the running shell (detach-safe backend).
            if (a.type === Actions.DELETE_TAB) {
              if (!canCloseTerminal(termModel, String(a.data?.node ?? ""))) return undefined;
              const m = /term-(\d+)/.exec(String(a.data?.node ?? ""));
              if (m) {
                invoke("close_session", { sessionId: m[1] }).catch(() => {});
                // A closed terminal must not linger in the broadcast group.
                broadcastGroup.delete(Number(m[1]));
              }
            }
            return a;
          }}
          onRenderTab={(node, renderValues) => {
            if (node.getComponent() === "termpane") {
              const slot = Number((/term-(\d+)/.exec(node.getId() ?? "") ?? [])[1] ?? 0);
              // Right-click a terminal tab: rename / duplicate / close; 前缀是忙闲点。
              renderValues.content = (
                <span
                  className="flex items-center gap-1.5"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setTermTabMenu({ x: e.clientX, y: e.clientY, tabId: node.getId(), name: node.getName() });
                  }}
                >
                  {node.getName() === "git" ? <FiGitBranch size={14}/> :
                    /^(vite|npm|node|pnpm)$/.test(node.getName()) ? <FiZap size={14}/> :
                    <ShellSymbol slot={slot} />}
                  {node.getName()}
                  <TabActivityDot slot={slot} />
                </span>
              );
            }
            if (node.getComponent() !== "termpane" || !broadcast) return;
            const slot = Number((/term-(\d+)/.exec(node.getId() ?? "") ?? [])[1] ?? 0);
            if (!slot) return;
            const inGroup = broadcastGroup.has(slot);
            renderValues.buttons.push(
              <button
                key="bcast"
                className={`icon-btn !p-0.5 ${inGroup ? "!text-[var(--danger)]" : "!text-[var(--text-faint)]"}`}
                title={inGroup ? T.cBroadcastLeave : T.cBroadcastJoin}
                onClick={(e) => {
                  e.stopPropagation();
                  if (inGroup) broadcastGroup.delete(slot);
                  else broadcastGroup.add(slot);
                  refreshBroadcast((v) => v + 1);
                }}
              >
                <FiRadio size={11} />
              </button>,
            );
          }}
          onRenderTabSet={(node, renderValues) => {
            const pick = (button: HTMLButtonElement, split?: PickerTarget["split"]) => {
              const rect = button.getBoundingClientRect();
              setPlusMenu({ x: rect.left, y: rect.bottom, tabsetId: node.getId(), split });
            };
            renderValues.stickyButtons.push(
              <button key="new-term" className="icon-btn pane-new" aria-label={T.cTerminalArea + " · " + T.sshHosts + " / Shell"} title={T.newTerminal}
                onClick={e => { e.stopPropagation(); pick(e.currentTarget); }}>
                <FiPlus size={15} /><FiChevronDown size={10} />
              </button>,
            );
            renderValues.buttons.push(
              <button key="split" className="icon-btn" title={T.sTut2Title}
                onClick={e => { e.stopPropagation(); pick(e.currentTarget, "right"); }}>
                <FiColumns size={14} />
              </button>,
            );
            // 工作区广播(原导航栏头部)——固定在标签栏最右侧。
            renderValues.buttons.push(
              <button
                key="bcast-toggle"
                className={`icon-btn !p-1 ${broadcast ? "!text-[var(--danger)]" : ""}`}
                title={broadcast ? T.cBroadcastStop : T.cBroadcastStart}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleBroadcast();
                }}
              >
                <FiRadio size={13} />
              </button>,
            );
          }}
        />
      </div>
      {locked && (
        <LockOverlay
          mode={activeWs?.lockHash ? "unlock" : "set"}
          onSubmit={async (pwd) => {
            if (!activeWs) return false;
            if (activeWs.lockHash) {
              const hash = await sha256(LOCK_SALT + pwd);
              if (hash === activeWs.lockHash) {
                onUnlock(activeWs.id);
                return true;
              }
              return false;
            }
            onSetLockPassword(activeWs.id, await sha256(LOCK_SALT + pwd));
            return true;
          }}
        />
      )}
    </div>
  );

  const tools = [
    ["ai", FiCommand], ["history", FiClock], ["favorites", FiStar],
    ["ssh", FiServer], ["remote", FiSmartphone], ["sysmon", FiActivity],
  ] as const;
  return (
    <>
    <div className="relative z-[1] flex flex-1 w-full min-h-0">
        <nav
          data-nav-sidebar={navOpen || undefined}
          className="work-nav relative flex min-h-0 shrink-0 flex-col overflow-y-auto border-r border-[var(--border)] bg-[var(--bg)] px-2 py-3"
          style={{ width: navOpen ? navWidth : 48 }} data-rail={!navOpen}
        >
          <button className="work-search" onClick={onPalette} title={T.cpPlaceholder}>
            <FiSearch size={14}/>{navOpen && <><span className="truncate">{T.cpPlaceholder}</span>
              <kbd>{loadShortcuts().commandPalette.replace("Ctrl+Shift+", "Ctrl ⇧ ")}</kbd></>}
          </button>
          <div className="work-heading flex shrink-0 items-center justify-between px-2 pb-1">
            <span className="text-[11px] font-semibold tracking-wider text-[var(--text-faint)]">{T.nav}</span>
            <div className="flex items-center gap-0.5">
              <button className="icon-btn !p-1" title={T.newWorkspace} onClick={onCreateWorkspace}>
                <FiPlus size={13} />
              </button>
              <div className="relative template-trigger">
                <button
                  className="icon-btn !p-1"
                  title={templates.length > 0 ? T.cTemplateCreate : T.cTemplateEmpty}
                  onMouseDown={(e) => e.stopPropagation()}
                  onMouseEnter={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setTplPosition({ left: Math.max(4, Math.min(rect.right - 192, window.innerWidth - 196)), top: rect.bottom + 4 });
                    setTplMenu(true);
                  }}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setTplPosition({ left: Math.max(4, Math.min(rect.right - 192, window.innerWidth - 196)), top: rect.bottom + 4 });
                    setTplMenu(true);
                  }}
                >
                  <FiLayers size={13} />
                </button>
                {tplMenu && templates.length > 0 && createPortal(
                  <div
                    className="fixed z-50 max-h-80 w-48 overflow-y-auto rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] py-1"
                    style={tplPosition}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    {templates.map((tpl) => (
                      <div
                        key={tpl.id}
                        className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[12px] text-[var(--text-dim)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                        onClick={() => {
                          setTplMenu(false);
                          onCreateFromTemplate(tpl, tpl.name);
                        }}
                      >
                        <FiLayers size={11} className="shrink-0 text-[var(--text-faint)]" />
                        <span className="min-w-0 flex-1 truncate">{tpl.name}</span>
                        <span className="shrink-0 font-mono text-[10px] text-[var(--text-faint)]">
                          {jsonTermSlots(tpl.termJson).length} {T.cTerminals}
                        </span>
                      </div>
                    ))}
                  </div>,
                  document.body,
                )}
              </div>
            </div>
          </div>
          <div data-testid="workspace-list" className="work-list">
            {workspaces.map((w) => {
              const isActive = w.id === activeWsId;
              return (
                <div
                  key={w.id} title={w.name} aria-current={isActive} tabIndex={0}
                  onKeyDown={e => {if(e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.currentTarget.click(); }}}
                  onClick={() => { onSwitchWorkspace(w.id); onOpenPage("terminal"); }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setRowMenu({ x: e.clientX, y: e.clientY, wsId: w.id });
                  }}
                  className={`workspace-row group flex shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[12px] transition-colors ${
                    isActive ? "bg-[var(--accent-dim)] text-[var(--text)]" : "text-[var(--text-dim)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                  }`}
                >
                  <FiFolder size={15} className="shrink-0"/>
                  {w.locked && <FiLock size={12} className="shrink-0 text-[var(--accent)]" />}
                  <span className="min-w-0 flex-1 truncate">{w.name}</span>
                  <WorkspaceActivityDot slots={wsSlots(w)} lang={lang} />
                  <button
                    className="icon-btn !p-0.5 shrink-0 opacity-0 group-hover:opacity-100 hover:!text-[var(--danger)]"
                    title={T.deleteWorkspace}
                    onClick={(e) => { e.stopPropagation(); onDeleteWorkspace(w.id); }}
                  >
                    <svg width="11" height="11" viewBox="0 0 12 12"><path d="M2 2 L10 10 M10 2 L2 10" stroke="currentColor" strokeWidth="1.6" /></svg>
                  </button>
                </div>
              );
            })}
          </div>
          <div className="work-tools">
            {navOpen && <div className="work-heading flex items-center justify-between">{T.workTools}
              <button className="icon-btn quick-tool" title={T.quickSettings} onClick={() => onTool("quick-settings")}><FiLayers size={13}/></button></div>}
            {tools.map(([id, Icon]) => (
              <button key={id} title={titles[id]} aria-label={titles[id]} data-sharing={id==="remote" ? remote.info?.state : undefined} className={id==="remote" && remote.info?.mode ? "work-tool remote-live" : "work-tool"} data-open={isToolOpen(mainModel,id)}
                onClick={() => onTool(id)}><Icon size={15}/>{navOpen && titles[id]}</button>
            ))}
          </div>
          <button className="work-tool work-settings" title={T.settings} onClick={() => onOpenPage("settings")}>
            <FiSettings size={15}/>{navOpen && T.settings}
          </button>
          {navOpen && <div
            className="absolute inset-y-0 right-0 z-10 w-[3px] cursor-col-resize transition-colors hover:bg-[var(--accent-dim)]"
            onMouseDown={startNavResize} title={T.navPanel}
          />}
        </nav>

      {/* ── 主 dock:工作区 + 工具面板 ──────────────────────────────── */}
      <div className="main-dock relative h-full min-w-0 flex-1 overflow-hidden">
        <Layout
          model={mainModel}
          factory={mainFactory}
          onModelChange={onMainModelChange}
        />
      </div>

      {plusMenu &&
        createPortal(
        <ShellPicker target={plusMenu} onLayout={split => setPlusMenu({...plusMenu, split})} shells={shells} selected={selectedShell(shells, settings)}
          resolved={defaultShell} hosts={sshHosts}
          onDefault={sh => onSettings({shell: sh.program, shellArgs: sh.args})}
          onSelect={sh => {setPlusMenu(null); onAddTerminal(sh, undefined, plusMenu);}}
          onHost={h => {setPlusMenu(null); onAddTerminal(null, h, plusMenu);}}
          close={() => setPlusMenu(null)}
        />,
        document.body,
      )}
      {termTabMenu &&
        createPortal(
        <div
          className="ctx-menu animate-fade-up"
          style={{
            left: Math.max(4, Math.min(termTabMenu.x, window.innerWidth - 244)),
            top: Math.max(4, Math.min(termTabMenu.y, window.innerHeight - 128)),
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <button
            className="ctx-item"
            onClick={() => {
              const menu = termTabMenu;
              setTermTabMenu(null);
              setPrompt({
                title: T.cRenameTerminal,
                value: menu.name,
                onOk: (v) => termModel.doAction(Actions.renameTab(menu.tabId, v)),
              });
            }}
          >
            <FiEdit2 size={13} /> {T.rename}
          </button>
          <button
            className="ctx-item"
            disabled={locked}
            onClick={() => void copyTerminal(termTabMenu.tabId)}
          >
            <FiCopy size={13} /> {T.cCopyTerminal}
          </button>
          <button
            className="ctx-item hover:!text-[var(--danger)] disabled:opacity-40"
            disabled={!canCloseTerminal(termModel, termTabMenu.tabId)}
            onClick={() => {
              if (!canCloseTerminal(termModel, termTabMenu.tabId)) return;
              const slot = /term-(\d+)/.exec(termTabMenu.tabId)?.[1];
              if (slot) {
                invoke("close_session", { sessionId: slot }).catch(() => {});
                broadcastGroup.delete(Number(slot));
              }
              termModel.doAction(Actions.deleteTab(termTabMenu.tabId));
              setTermTabMenu(null);
            }}
          >
            <FiTrash2 size={13} /> {T.cCloseTerminal}
          </button>
        </div>,
        document.body,
      )}
      {rowMenu &&
        createPortal(
        <div
          className="ctx-menu animate-fade-up"
          style={{
            left: Math.max(4, Math.min(rowMenu.x, window.innerWidth - 176)),
            top: Math.max(4, Math.min(rowMenu.y, window.innerHeight - 168)),
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {(() => {
            const L = t(lang);
            const ws = workspaces.find((w) => w.id === rowMenu.wsId);
            if (!ws) return null;
            return (
              <>
                <button
                  className="ctx-item"
                  onClick={() => {
                    setRowMenu(null);
                    setPrompt({
                      title: L.rename,
                      value: ws.name,
                      onOk: (v) => onRenameWorkspace(ws.id, v),
                    });
                  }}
                >
                  <FiEdit2 size={13} /> {L.rename}
                </button>
                <button
                  className="ctx-item"
                  onClick={() => {
                    setRowMenu(null);
                    onToggleLock(ws.id);
                  }}
                >
                  <FiUnlock size={13} /> {ws.locked ? L.unlock : L.lock}
                </button>
                <button
                  className="ctx-item"
                  onClick={() => {
                    setRowMenu(null);
                    setPrompt({
                      title: L.tplNamePrompt,
                      value: ws.name,
                      onOk: (v) => onSaveAsTemplate(ws.id, v),
                    });
                  }}
                >
                  <FiCopy size={13} /> {L.saveAsTemplate}
                </button>
                <div className="my-1 h-px bg-[var(--border)]" />
                <button
                  className="ctx-item hover:!text-[var(--danger)]"
                  onClick={() => {
                    setRowMenu(null);
                    onDeleteWorkspace(ws.id);
                  }}
                >
                  <FiTrash2 size={13} /> {L.deleteWorkspace}
                </button>
              </>
            );
          })()}
        </div>,
        document.body,
      )}
      {prompt &&
        createPortal(
          <PromptDialog
            title={prompt.title}
            defaultValue={prompt.value}
            okText={t(lang).ok}
            cancelText={t(lang).cancel}
            onOk={(v) => {
              const fn = prompt.onOk;
              setPrompt(null);
              fn(v);
            }}
            onCancel={() => setPrompt(null)}
          />,
          document.body,
        )}
    </div>
    <StatusBar model={termModel} cwdMap={cwdMap} resolved={defaultShell} locked={locked}
      workspace={activeWs?.name} onPick={rect => {
        const parent = termModel.getNodeById(`term-${focusedSlot.value}`)?.getParent();
        if (parent) setPlusMenu({ x: rect.left, y: rect.top, tabsetId: parent.getId() });
      }} onMonitor={() => onTool("sysmon")} />
    </>
  );

  /** Per-workspace busy slots: the active workspace uses the live model;
   * others use their committed layout JSON. */
  function wsSlots(w: { id: number; termJson?: unknown }) {
    return w.id === activeWsId ? collectModelTermSlots(termModel) : jsonTermSlots(w.termJson);
  }
}

const ACTIVITY_IDLE_MS = 10_000;

/** Pure busy decision shared by every workspace indicator: a slot with no
 * recorded activity (startup) is NEVER busy; otherwise busy within the
 * idle window. */
export function isSlotBusy(lastActivityMs: number, now: number): boolean {
  if (lastActivityMs <= 0) return false;
  return now - lastActivityMs < ACTIVITY_IDLE_MS;
}

function ShellSymbol({slot}: {slot: number}) {
  const active = useSyncExternalStore(subscribeFocusedSlot, getFocusedSlot);
  return <FiTerminal size={15} className={active === slot ? "term-symbol" : undefined} />;
}

function Pulse() {
  return <span className="activity-pulse" aria-hidden="true"><i/><i/><i/></span>;
}

function WorkspaceActivityDot({ slots, lang }: { slots: number[]; lang: Lang }) {
  const T = t(lang);
  const isBusy = () => {
    const now = Date.now();
    return slots.some((slot) => isSlotBusy(activityStore.map[String(slot)] ?? 0, now));
  };
  const [state, setState] = useState<"busy" | "idle" | "none">(() =>
    slots.length === 0 ? "none" : isBusy() ? "busy" : "idle",
  );
  useEffect(() => {
    const tick = () => {
      const now = Date.now();
      setState(
        slots.length === 0
          ? "none"
          : slots.some((slot) => isSlotBusy(activityStore.map[String(slot)] ?? 0, now))
            ? "busy"
            : "idle",
      );
    };
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [slots]);
  return <span className="activity-count" title={state === "busy" ? T.busy : T.idle}>
    {state === "busy" ? <Pulse/> : slots.length || null}
  </span>;
}

function TabActivityDot({ slot }: { slot: number }) {
  const [state, setState] = useState<"busy" | "idle" | "none">("none");
  useEffect(() => {
    if (!slot) return;
    const tick = () => {
      const last = activityStore.map[String(slot)] ?? 0;
      setState(last <= 0 ? "none" : isSlotBusy(last, Date.now()) ? "busy" : "idle");
    };
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [slot]);
  return state === "busy" ? <Pulse/> : null;
}

function FiLock({ size, className }: { size: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className}>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}
