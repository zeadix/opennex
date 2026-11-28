// 外壳 UI 状态(侧栏开关/宽度 + 右侧工具面板),独立于旧的主 dock
// flexlayout 布局。旧布局数据("opennex-main-layout")保留不删,可回滚;
// 首次升级时读一次它完成迁移。

const KEY = "opennex-shell-state";
const LEGACY_KEY = "opennex-main-layout";
const MIGRATED_KEY = "opennex-shell-migrated";

export interface ShellUiState {
  navOpen: boolean;
  navWidth: number;
  /** 右侧工具面板(一次一个);null = 关闭。 */
  toolPanel: string | null;
}

const DEFAULTS: ShellUiState = { navOpen: true, navWidth: 200, toolPanel: null };

export function loadShellState(): ShellUiState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      navOpen: typeof raw.navOpen === "boolean" ? raw.navOpen : DEFAULTS.navOpen,
      navWidth: Math.min(420, Math.max(160, Number(raw.navWidth) || DEFAULTS.navWidth)),
      toolPanel: typeof raw.toolPanel === "string" ? raw.toolPanel : null,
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

/** 一次性迁移:从旧主 dock 布局读出「导航栏是否开着 + 哪些工具面板开着」。
 * 工具面板右侧一次只显示一个——按 AI → 历史 → 收藏 → SSH → 监控 → 快捷
 * 设置的优先级取第一个;旧的布局 JSON 原样保留。 */
export function migrateLegacyLayout(): Partial<ShellUiState> | null {
  try {
    if (localStorage.getItem(MIGRATED_KEY)) return null;
    localStorage.setItem(MIGRATED_KEY, "1");
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return null;
    const layout = JSON.parse(raw);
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
    const tool = ["tab-ai", "tab-history", "tab-favorites", "tab-ssh", "tab-sysmon", "tab-quick-settings"]
      .find((id) => tabs.includes(id));
    const panelMap: Record<string, string> = {
      "tab-ai": "ai",
      "tab-history": "history",
      "tab-favorites": "favorites",
      "tab-ssh": "ssh",
      "tab-sysmon": "sysmon",
      "tab-quick-settings": "quick-settings",
    };
    return {
      navOpen: tabs.includes("nav"),
      toolPanel: tool ? panelMap[tool] : null,
    };
  } catch {
    return null;
  }
}
