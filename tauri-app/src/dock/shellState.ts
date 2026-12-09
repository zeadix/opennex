// 外壳 UI 状态(侧栏开关/宽度)。工具面板的开合与位置归主 dock 布局管
// (mainDock.ts,键 opennex-main-layout-v2),这里不再保存。
//
// 两个旧键只在迁移时读一次:opennex-main-layout(更早的主 dock 布局)决定
// 侧栏是否展开;它和 opennex-shell-state 里的 toolPanel(改版前右侧「一次
// 一个」的面板)里开着的面板,由主 dock 首次启动时按原样开出来。

const KEY = "opennex-shell-state";
const LEGACY_KEY = "opennex-main-layout";
const MIGRATED_KEY = "opennex-shell-migrated";

export interface ShellUiState {
  navOpen: boolean;
  navWidth: number;
}

const DEFAULTS: ShellUiState = { navOpen: true, navWidth: 200 };

export function loadShellState(): ShellUiState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      navOpen: typeof raw.navOpen === "boolean" ? raw.navOpen : DEFAULTS.navOpen,
      navWidth: Math.min(420, Math.max(160, Number(raw.navWidth) || DEFAULTS.navWidth)),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function persistShellState(s: ShellUiState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage 不可用时保持现状可用 */
  }
}

/** 一次性迁移:从旧主 dock 布局读出「导航栏是否开着」。 */
export function migrateLegacyLayout(): Partial<ShellUiState> | null {
  try {
    if (localStorage.getItem(MIGRATED_KEY)) return null;
    localStorage.setItem(MIGRATED_KEY, "1");
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return null;
    const tabs = legacyTabs(JSON.parse(raw));
    return { navOpen: tabs.includes("nav") };
  } catch {
    return null;
  }
}

function legacyTabs(layout: unknown): string[] {
  const tabs: string[] = [];
  const walk = (n: unknown) => {
    if (!n || typeof n !== "object") return;
    const o = n as Record<string, unknown>;
    if (Array.isArray(o)) {
      o.forEach(walk);
      return;
    }
    if (typeof o.id === "string" && o.type === "tab") tabs.push(o.id);
    if (o.children) walk(o.children);
    if (o.layout) walk(o.layout);
  };
  walk(layout);
  return tabs;
}

const OLD_TAB_PANELS: Record<string, string> = {
  "tab-ai": "ai",
  "tab-history": "history",
  "tab-favorites": "favorites",
  "tab-ssh": "ssh",
  "tab-sysmon": "sysmon",
  "tab-quick-settings": "quick-settings",
};

/** 旧版本里开着的工具面板(去重,保持先后);没有则空数组。 */
export function legacyToolPanels(): string[] {
  const out: string[] = [];
  const push = (id: string | undefined) => {
    if (id && !out.includes(id)) out.push(id);
  };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    push(typeof raw.toolPanel === "string" ? raw.toolPanel : undefined);
    const old = localStorage.getItem(LEGACY_KEY);
    if (old) for (const tab of legacyTabs(JSON.parse(old))) push(OLD_TAB_PANELS[tab]);
  } catch {
    /* 旧数据读不出来:不迁移 */
  }
  return out;
}
