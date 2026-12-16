import { useEffect, useRef, useState } from "react";
import { FiArrowUpCircle, FiChevronDown, FiPlus, FiGlobe, FiCircle, FiSidebar, FiChevronRight } from "react-icons/fi";
import { allThemes, getTheme } from "../theme/themes";
import { LANGS, t, Lang } from "../i18n";
import { loadShortcuts } from "../shortcuts/shortcuts";
import PromptDialog from "./PromptDialog";

export default function TopBar({
  navWidth, onNewTerminal, locked,
  lang,
  onLang,
  themeId,
  onTheme,
  onPage,
  updateAvailable,
  currentVersion,
  panelChecks,
  onTogglePanel,
  onSaveLayout,
  onLoadLayout,
  onSaveLayoutAs,
  onCreateWorkspace,
}: {
  locked: boolean;
  navWidth: number;
  onNewTerminal: (rect: DOMRect) => void;
  lang: Lang;
  onLang: (l: Lang) => void;
  themeId: string;
  onTheme: (id: string) => void;
  onPage: (p: string) => void;
  updateAvailable: boolean;
  currentVersion: string;
  panelChecks: Record<string, boolean>;
  onTogglePanel: (panel: string) => void;
  onSaveLayout: () => void;
  onLoadLayout: () => void;
  onSaveLayoutAs: (name: string) => void;
  onCreateWorkspace: (name?: string) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const T = t(lang);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setOpen(null);
    };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    window.addEventListener("keydown", escape);
    window.addEventListener("mousedown", onDown);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", escape); };
  }, []);

  type MenuItem = {
    label: string;
    onClick?: () => void;
    checked?: boolean;
    /** 右侧显示的快捷键(从实际绑定读取)。 */
    shortcut?: string;
    /** 配色框（主题菜单）：[强调色, 次要色, 背景色] 三段色条。 */
    swatch?: [string, string, string];
  };

  const bs = loadShortcuts();

  // onClick 存在的菜单是直连按钮（无下拉，点击即执行）。
  const menus: { label: string; items?: MenuItem[]; onClick?: () => void }[] = [
    {
      label: T.menuWorkspace,
      items: [
        { label: T.newWorkspace, onClick: () => onCreateWorkspace() },
        { label: T.saveLayout, shortcut: bs.saveLayout, onClick: onSaveLayout },
        { label: T.loadLayout, onClick: onLoadLayout },
        { label: T.saveLayoutAs.replace(/(?:…|\.{3})$/, ""), onClick: () => setSaveAsOpen(true) },
      ],
    },
    {
      label: T.menuView,
      items: [
        { label: T.quickSettings, checked: !!panelChecks["quick-settings"], onClick: () => onTogglePanel("quick-settings") },
        { label: T.navPanel, shortcut: bs.toggleSidebar, checked: !!panelChecks.nav, onClick: () => onTogglePanel("nav") },
        { label: T.workArea, checked: !!panelChecks.term, onClick: () => onTogglePanel("term") },
        { label: T.sysmon, checked: !!panelChecks.sysmon, onClick: () => onTogglePanel("sysmon") },
        { label: T.ai, checked: !!panelChecks.ai, onClick: () => onTogglePanel("ai") },
        { label: T.history, checked: !!panelChecks.history, onClick: () => onTogglePanel("history") },
        { label: T.favorites, checked: !!panelChecks.favorites, onClick: () => onTogglePanel("favorites") },
        { label: T.ssh, checked: !!panelChecks.ssh, onClick: () => onTogglePanel("ssh") },
      ],
    },
    {
      // 与侧栏共用远程面板。
      label: T.menuRemote,
      onClick: () => onPage("remote"),
    },
    {
      label: T.theme,
      items: allThemes().map((th) => ({
        label: th.name,
        checked: th.id === themeId,
        swatch: [th.colors.accent, th.colors.danger, th.colors.bg] as [string, string, string],
        onClick: () => onTheme(th.id),
      })),
    },
    {
      label: T.language,
      items: LANGS.map((l) => ({
        label: l.label,
        checked: l.id === lang,
        onClick: () => onLang(l.id),
      })),
    },
    {
      // 设置按钮排在帮助左边（设计反馈）。
      label: T.settings,
      onClick: () => onPage("settings"),
    },
    {
      label: T.menuHelp,
      items: [
        { label: T.tutorial, onClick: () => onPage("tutorial") },
        { label: T.updateCheck, onClick: () => onPage("update") },
        { label: T.about, shortcut: currentVersion, onClick: () => onPage("about") },
      ],
    },
  ];

  const isDisplay = (label: string) => label === T.theme || label === T.language;
  const appOpen = open !== null && !isDisplay(open);
  const activeMenu = menus.find(m => m.label === open);
  const renderItems = (items: MenuItem[]) => items.map(it => (
    <div key={it.label} role="button" tabIndex={0}
      onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }}
      onClick={() => { it.onClick?.(); setOpen(null); }}
      className="work-option">
      {it.swatch && <span className="flex overflow-hidden rounded-[3px]">
        {it.swatch.map((c,k) => <i key={k} style={{width:5,height:14,background:c}} />)}
      </span>}
      <span className="truncate">{it.label}</span>
      <span className="ml-auto flex shrink-0 items-center gap-3">
        {it.shortcut && <kbd>{it.shortcut}</kbd>}
        {it.checked && <span className="text-[var(--accent)]">✓</span>}
      </span>
    </div>
  ));
  return (
    <div
      ref={barRef}
      className="work-top relative z-[8000] flex shrink-0 items-center"
    >
      <div className="work-brand" data-rail={!navWidth} title={"OpenNex " + currentVersion} style={{width: navWidth || undefined}}>
        <button className="brand-menu" aria-expanded={appOpen} aria-label="OpenNex"
          onClick={() => setOpen(appOpen ? null : "OpenNex")}>
          <img src="/app-icon.png" alt="" width={24} height={24} />
          <strong>OpenNex</strong><FiChevronDown size={11}/>
        </button>
        {appOpen && <div className="work-dropdown app-dropdown absolute top-full z-50">
          {activeMenu ? <>
            <button className="work-option" onClick={() => setOpen("OpenNex")}>
              <FiChevronRight className="rotate-180"/>{activeMenu.label}
            </button>
            {renderItems(activeMenu.items ?? [])}
          </> : menus.filter(m => !isDisplay(m.label)).map(m =>
            <button className="work-option" key={m.label} onClick={() => {
              if (m.items) setOpen(m.label);
              else { setOpen(null); m.onClick?.(); }
            }}>{m.label}{m.items && <FiChevronRight className="ml-auto"/>}</button>
          )}
        </div>}
        <button className="icon-btn" title={T.navPanel} onClick={() => {setOpen(null); onTogglePanel("nav");}}><FiSidebar /></button>
      </div>
      <button className="work-new" disabled={locked} title={T.newTerminalPick} onClick={e => {
        setOpen(null);
        onNewTerminal(e.currentTarget.getBoundingClientRect());
      }}><FiPlus size={16} /><span>{T.newTerminal}</span><FiChevronDown size={12} /></button>
      {menus.filter(m => isDisplay(m.label)).map(m => {
        const theme = m.label === T.theme;
        return <div key={m.label} className={"relative work-menu" + (theme ? " theme-menu" : "")}>
          <button title={m.label} aria-expanded={open === m.label}
            onClick={() => setOpen(open === m.label ? null : m.label)}
            onMouseEnter={() => { if (open && isDisplay(open)) setOpen(m.label); }}>
            {theme ? <FiCircle className="theme-glyph" size={14}/> : <FiGlobe size={14}/>}
            {m.label}
            <span className="menu-detail">{theme ? getTheme(themeId).name : LANGS.find(l => l.id === lang)?.label}</span>
            <FiChevronDown size={11}/>
          </button>
          {open === m.label && <div className="work-dropdown absolute top-full z-50">{renderItems(m.items ?? [])}</div>}
        </div>;
      })}
      <button
        className="work-version"
        title={T.updateCheck}
        aria-label={[T.updateCheck, "v" + currentVersion, updateAvailable && T.cUpdateLatest].filter(Boolean).join(" · ")}
        onClick={() => { setOpen(null); onPage("update"); }}
      >
        <span className="version-number">v{currentVersion}</span>
        {updateAvailable && (
          <span className="version-alert" title={T.cUpdateLatest}>
            <FiArrowUpCircle size={14} aria-hidden />
            <span>{T.cUpdateLatest}</span>
          </span>
        )}
      </button>

      {saveAsOpen && (
        <PromptDialog
          title={T.saveLayoutAs}
          okText={T.ok}
          cancelText={T.cancel}
          onOk={(name) => {
            onSaveLayoutAs(name);
            setSaveAsOpen(false);
          }}
          onCancel={() => setSaveAsOpen(false)}
        />
      )}
    </div>
  );
}
