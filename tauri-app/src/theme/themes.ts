// Theme system: every theme is a CSS-variable set applied to :root.
// Terminal (xterm) colors read the same variables so panes always match.

export interface ThemeColors {
  bg: string;
  bgPanel: string;
  bgElevated: string;
  bgHover: string;
  bgActive: string;
  border: string;
  text: string;
  textDim: string;
  textFaint: string;
  accent: string;
  accentDim: string;
  danger: string;
  success: string;
}

/** Terminal-side colors: xterm background/foreground/cursor/selection
 * plus the 16-color ANSI palette (egui theme editor parity). */
export interface TermPalette {
  background: string;
  foreground: string;
  cursor: string;
  selection: string;
  ansi: string[];
}

/** Per-theme font configuration (主题字体): overrides the global font
 * settings when settings.useThemeFont is on. Sizes in px. */
export interface ThemeFonts {
  uiFont: string;
  uiFontSize: number;
  termFont: string;
  termFontSize: number;
}

export interface Theme {
  id: string;
  name: string;
  dark: boolean;
  colors: ThemeColors;
  /** Present on custom themes; presets derive from their UI colors. */
  term?: TermPalette;
  /** Optional font pack (主题编辑器里配置). */
  font?: ThemeFonts;
}

export const THEMES: Theme[] = [
  {
    id: "midnight",
    name: "OpenNex Dark",
    dark: true,
    colors: {
      bg: "#0b0c0f", bgPanel: "#131519", bgElevated: "#1b1e24",
      bgHover: "#20242c", bgActive: "#ff5a2824", border: "#ffffff14",
      text: "#e8eaee", textDim: "#8b95a0", textFaint: "#5f6a76",
      accent: "#ff5a28", accentDim: "#ff5a2838",
      danger: "#e5484d", success: "#22c55e",
    },
  },
  {
    id: "nord",
    name: "Nord",
    dark: true,
    colors: {
      bg: "#2e3440", bgPanel: "#2b303b", bgElevated: "#3b4252",
      bgHover: "#434c5e", bgActive: "#4c566a", border: "#3b4252",
      text: "#eceff4", textDim: "#aab4c6", textFaint: "#6f7d95",
      accent: "#88c0d0", accentDim: "#33506b",
      danger: "#bf616a", success: "#a3be8c",
    },
  },
  {
    id: "gruvbox",
    name: "Gruvbox Dark",
    dark: true,
    colors: {
      bg: "#1d2021", bgPanel: "#22262a", bgElevated: "#282828",
      bgHover: "#32302f", bgActive: "#3c3836", border: "#3c3836",
      text: "#ebdbb2", textDim: "#a89984", textFaint: "#7c6f64",
      accent: "#fabd2f", accentDim: "#5c4a1e",
      danger: "#fb4934", success: "#b8bb26",
    },
  },
  {
    id: "dracula",
    name: "Dracula",
    dark: true,
    colors: {
      bg: "#1a1b26", bgPanel: "#16161e", bgElevated: "#24283b",
      bgHover: "#2f334d", bgActive: "#363b5e", border: "#292e42",
      text: "#c0caf5", textDim: "#8992b8", textFaint: "#565f89",
      accent: "#7aa2f7", accentDim: "#2f3d6b",
      danger: "#f7768e", success: "#9ece6a",
    },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    dark: true,
    colors: {
      bg: "#1a1b26", bgPanel: "#16161e", bgElevated: "#1f2335",
      bgHover: "#292e42", bgActive: "#2f334d", border: "#292e42",
      text: "#a9b1d6", textDim: "#737aa2", textFaint: "#565f89",
      accent: "#7dcfff", accentDim: "#2a3b56",
      danger: "#f7768e", success: "#9ece6a",
    },
  },
  {
    id: "catppuccin",
    name: "Catppuccin Mocha",
    dark: true,
    colors: {
      bg: "#1e1e2e", bgPanel: "#181825", bgElevated: "#24243a",
      bgHover: "#313244", bgActive: "#3b3b52", border: "#313244",
      text: "#cdd6f4", textDim: "#9399b2", textFaint: "#6c7086",
      accent: "#89b4fa", accentDim: "#31406b",
      danger: "#f38ba8", success: "#a6e3a1",
    },
  },
  {
    id: "one-dark",
    name: "One Dark",
    dark: true,
    colors: {
      bg: "#282c34", bgPanel: "#21252b", bgElevated: "#2f343d",
      bgHover: "#3a3f4b", bgActive: "#454b56", border: "#3a3f4b",
      text: "#dcdfe4", textDim: "#9da5b4", textFaint: "#636d83",
      accent: "#61afef", accentDim: "#2f4a66",
      danger: "#e06c75", success: "#98c379",
    },
  },
  {
    id: "rose-pine",
    name: "Rosé Pine",
    dark: true,
    colors: {
      bg: "#191724", bgPanel: "#1f1d2e", bgElevated: "#26233a",
      bgHover: "#312e48", bgActive: "#3f3a5a", border: "#312e48",
      text: "#e0def4", textDim: "#908caa", textFaint: "#6e6a86",
      accent: "#c4a7e7", accentDim: "#3d2f56",
      danger: "#eb6f92", success: "#31748f",
    },
  },
  {
    id: "everforest",
    name: "Everforest",
    dark: true,
    colors: {
      bg: "#2b3339", bgPanel: "#262d33", bgElevated: "#323c41",
      bgHover: "#3a454b", bgActive: "#414b52", border: "#3a454b",
      text: "#d3c6aa", textDim: "#9da9a0", textFaint: "#7a8478",
      accent: "#a7c080", accentDim: "#42503a",
      danger: "#e67e80", success: "#a7c080",
    },
  },
  {
    id: "paper",
    name: "OpenNex Light",
    dark: false,
    colors: {
      bg: "#ffffff", bgPanel: "#fbfbfa", bgElevated: "#ffffff",
      bgHover: "#f6f6f5", bgActive: "#fdeee7", border: "#10121414",
      text: "#101214", textDim: "#697077", textFaint: "#7a8087",
      accent: "#f04e17", accentDim: "#fdeee7",
      danger: "#c73e4a", success: "#1e9e50",
    },
  },
];

const KEY = "opennex-theme";
const USER_KEY = "opennex-user-themes";

// ---- user-defined themes (主题编辑器) ------------------------------------

export function getUserThemes(): Theme[] {
  try {
    const raw = JSON.parse(localStorage.getItem(USER_KEY) ?? "[]");
    if (Array.isArray(raw)) {
      return raw
        .filter((t: any) => t && typeof t.id === "string")
        .map((t: any) => normalizeTheme(t));
    }
  } catch {
    /* ignore */
  }
  return [];
}

export function persistUserThemes(list: Theme[]) {
  localStorage.setItem(USER_KEY, JSON.stringify(list));
}

function normalizeTheme(t: any): Theme {
  const term = t.term ?? {};
  return {
    id: String(t.id),
    name: String(t.name ?? "自定义主题"),
    dark: t.dark !== false,
    colors: { ...THEMES[0].colors, ...(t.colors ?? {}) },
    term: {
      background: String(term.background ?? ""),
      foreground: String(term.foreground ?? ""),
      cursor: String(term.cursor ?? ""),
      selection: String(term.selection ?? ""),
      ansi: Array.isArray(term.ansi) && term.ansi.length === 16 ? term.ansi.map(String) : [...defaultAnsi(t.dark !== false)],
    },
    font:
      t.font && typeof t.font === "object"
        ? {
            uiFont: String(t.font.uiFont ?? ""),
            uiFontSize: Number(t.font.uiFontSize ?? 13),
            termFont: String(t.font.termFont ?? ""),
            termFontSize: Number(t.font.termFontSize ?? 14),
          }
        : undefined,
  };
}

/** Canonical ANSI-16 sets (standard 8 + bright 8) per light/dark base. */
export function defaultAnsi(dark: boolean): string[] {
  return dark
    ? ["#282c34", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#abb2bf",
       "#5c6370", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#ffffff"]
    : ["#4b505b", "#d43d4f", "#2e8b57", "#c18401", "#0f6fad", "#8a4fbf", "#0e8a86", "#3d4452",
       "#8b93a5", "#d43d4f", "#2e8b57", "#c18401", "#0f6fad", "#8a4fbf", "#0e8a86", "#1d2129"];
}

/** `#RRGGBB` → `rgba(r,g,b,a)`; non-hex input passes through untouched. */
function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// ---- 对比度守卫 ----------------------------------------------------------
// 内置 10 套主题里,弱文字/次要文字对三种表面底色的对比度只有 2.35–3.85:1
// (WCAG AA 要求 4.5:1)。载入主题时把这些颜色向主题正文色混合,直到对最不利
// 表面(三种底色中对比度最低者)达标;浅色主题的强调色同理加深。主题保存的
// 原始值不变,只影响实际显示——自定义主题无需手动修正。

function hexToRgb(color: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(rgb: [number, number, number]): string {
  const h = (v: number) =>
    Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");
  return `#${h(rgb[0])}${h(rgb[1])}${h(rgb[2])}`;
}

/** 线性混合两个颜色:t=0 返回 a,t=1 返回 b;任一不可解析则原样返回 a。 */
export function mixColors(a: string, b: string, t: number): string {
  const pa = hexToRgb(a);
  const pb = hexToRgb(b);
  if (!pa || !pb) return a;
  return toHex([
    pa[0] + (pb[0] - pa[0]) * t,
    pa[1] + (pb[1] - pa[1]) * t,
    pa[2] + (pb[2] - pa[2]) * t,
  ]);
}

/** WCAG 相对亮度(0–1)。 */
function relLum(color: string): number {
  const c = hexToRgb(color);
  if (!c) return 0.5;
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 对比度(1–21)。 */
export function contrastRatio(a: string, b: string): number {
  const la = relLum(a);
  const lb = relLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export const CONTRAST_TARGET = 4.5;

/** 把 fg 向 toward 逐步混合,直到对 surfaces 中最不利者的对比度 ≥ target
 * (或已完全变成 toward)。 */
export function ensureContrast(
  fg: string,
  toward: string,
  surfaces: string[],
  target: number = CONTRAST_TARGET,
): string {
  if (!hexToRgb(fg) || !hexToRgb(toward)) return fg;
  const worst = (c: string) =>
    Math.min(...surfaces.map((s) => contrastRatio(c, s)));
  let color = fg;
  for (let t = 0.04; worst(color) < target && t <= 1; t += 0.04) {
    color = mixColors(fg, toward, t);
  }
  return color;
}

/** 一套主题色的守卫结果:弱文字 / 次要文字 / 强调色保证 ≥4.5:1。 */
export function guardedColors(
  colors: ThemeColors,
): Pick<ThemeColors, "textFaint" | "textDim" | "accent"> {
  // bgHover 也在守卫集合里:浮层行(hover 背景)上会叠 text-faint/dim 文字。
  const surfaces = [colors.bg, colors.bgPanel, colors.bgElevated, colors.bgHover];
  return {
    textFaint: ensureContrast(colors.textFaint, colors.text, surfaces),
    textDim: ensureContrast(colors.textDim, colors.text, surfaces),
    accent: ensureContrast(colors.accent, colors.text, surfaces),
  };
}

/** 适合放在 `color` 上的文字颜色(按亮度选深/浅),用于主题色背景上的
 * 按钮/徽标,避免写死深浅色。 */
export function textOn(color: string): "#101214" | "#ffffff" {
  return relLum(color) > 0.35 ? "#101214" : "#ffffff";
}

/** Derive a terminal palette from UI colors (preset themes without an
 * explicit term palette). */
export function deriveTerm(t: Theme): TermPalette {
  if (t.term && t.term.ansi.length === 16) return t.term;
  return {
    background: t.colors.bg,
    foreground: t.colors.text,
    cursor: t.colors.accent,
    selection: t.colors.accentDim,
    ansi: defaultAnsi(t.dark),
  };
}

/** Presets + user themes, presets first. */
export function allThemes(): Theme[] {
  return [...THEMES, ...getUserThemes()];
}

export function newThemeId(): string {
  return `user-${crypto.randomUUID?.() ?? Date.now()}`;
}

/** Draft a custom theme from an existing one (编辑副本). */
export function cloneAsCustom(src: Theme): Theme {
  return {
    id: newThemeId(),
    name: `${src.name} 副本`,
    dark: src.dark,
    colors: { ...src.colors },
    term: { ...deriveTerm(src), ansi: [...deriveTerm(src).ansi] },
    font: src.font ? { ...src.font } : undefined,
  };
}

/** 出厂默认字体包 = 预设主题的「主题字体」；uiFont/termFont 空串即应用
 * 默认字体栈（Geist Sans / JetBrains Mono）。 */
export const DEFAULT_FONT_PACK: ThemeFonts = {
  uiFont: "",
  uiFontSize: 13,
  termFont: "",
  termFontSize: 14,
};

export function getTheme(id: string): Theme {
  const t = allThemes().find((t) => t.id === id) ?? THEMES[0];
  // 预设主题没有字体包时按出厂默认包处理，「使用主题字体」对任何主题
  // 都有确定语义（预设 = 应用设计字体；自定义 = 编辑器里配置的字体）。
  return t.font ? t : { ...t, font: { ...DEFAULT_FONT_PACK } };
}

export function loadThemeId(): string {
  return localStorage.getItem(KEY) ?? THEMES[0].id;
}

export function applyTheme(id: string) {
  const theme = getTheme(id);
  applyThemeObject(theme);
  localStorage.setItem(KEY, theme.id);
}

// Re-entrancy guard for the theme event: applyBackgroundImage re-applies
// the theme tokens, and App listens to this event to re-run that apply —
// without the guard a nested applyThemeObject re-dispatches and the two
// calls chase each other forever (synchronous freeze, e.g. toggling
// 使用主题字体).
let dispatchingThemeEvent = false;

/** Apply a theme object's tokens to :root (used by the live editor too).
 * Terminal colors get dedicated --term-* variables so the terminal can
 * diverge from the UI palette. */
export function applyThemeObject(theme: Theme) {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(theme.colors)) {
    root.style.setProperty(`--${k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}`, v);
  }
  // 对比度守卫:显示层的弱文字/次要文字/强调色保证 ≥4.5:1(原始主题值
  // 不变)。浅色主题的强调色会自动加深到可作正文使用的程度。
  const guarded = guardedColors(theme.colors);
  root.style.setProperty("--text-faint", guarded.textFaint);
  root.style.setProperty("--text-dim", guarded.textDim);
  root.style.setProperty("--accent", guarded.accent);
  // Native controls (select popups, scrollbars, form widgets) must match
  // the theme's light/dark nature, or their default scheme fights the UI.
  root.style.setProperty("color-scheme", theme.dark ? "dark" : "light");
  // Shape/shadow tokens derive from the accent + dark flag so custom and
  // preset themes stay consistent (website parity: soft two-layer shadows,
  // translucent accent washes instead of solid tints).
  root.style.setProperty("--work-paper", theme.dark ? "var(--bg-elevated)" : "var(--bg)");
  root.style.setProperty("--work-canvas", theme.dark ? "var(--bg-panel)" : "color-mix(in srgb, var(--bg) 96.5%, var(--text))");
  root.style.setProperty("--accent-soft", withAlpha(theme.colors.accent, theme.dark ? 0.14 : 0.1));
  root.style.setProperty("--shadow-pop", theme.dark
    ? "0 1px 2px rgba(0, 0, 0, 0.4), 0 10px 28px rgba(0, 0, 0, 0.38)"
    : "0 1px 2px rgba(16, 18, 20, 0.06), 0 10px 28px rgba(16, 18, 20, 0.10)");
  root.style.setProperty("--shadow-lift", theme.dark
    ? "0 2px 6px rgba(0, 0, 0, 0.45), 0 18px 44px rgba(0, 0, 0, 0.52)"
    : "0 2px 6px rgba(16, 18, 20, 0.08), 0 18px 44px rgba(16, 18, 20, 0.14)");
  // FlexLayout declares its private --fl-* variables on each layout;
  // only the public --flexlayout-* inputs inherit from :root.
  const fl = {
    background: theme.colors.bg,
    base: theme.colors.bg,
    text: theme.colors.text,
    "tabset-background": theme.colors.bgElevated,
    "tabset-background-selected": theme.colors.bgElevated,
    "tabset-divider-line": theme.colors.border,
    "tab-content": theme.colors.bgPanel,
    "tab-selected": theme.colors.text,
    "tab-selected-background": theme.colors.bgPanel,
    "tab-unselected": theme.colors.textDim,
    "border-background": theme.colors.bgElevated,
    "border-divider-line": theme.colors.border,
    "border-tab-content": theme.colors.bgPanel,
    "border-tab-selected": theme.colors.text,
    "border-tab-selected-background": theme.colors.bgPanel,
    "border-tab-unselected": theme.colors.textDim,
    "border-tab-unselected-background": theme.colors.bgElevated,
    icon: theme.colors.textDim,
    overflow: theme.colors.textDim,
    focus: theme.colors.accent,
    splitter: theme.colors.border,
    "splitter-hover": theme.colors.bgHover,
    "splitter-drag": theme.colors.accentDim,
    "toolbar-button-hover": theme.colors.bgHover,
    "1": theme.colors.bgPanel,
    "2": theme.colors.bg,
    "3": theme.colors.bgElevated,
    "4": theme.colors.border,
    "5": theme.colors.bgHover,
    "6": theme.colors.bgActive,
  };
  for (const [k, v] of Object.entries(fl)) {
    root.style.setProperty(`--flexlayout-color-${k}`, v);
  }
  // Terminal-specific tokens (fall back to UI colors when unset).
  const term = deriveTerm(theme);
  root.style.setProperty("--term-background", term.background);
  root.style.setProperty("--term-foreground", term.foreground);
  root.style.setProperty("--term-cursor", term.cursor);
  root.style.setProperty("--term-selection", term.selection);
  term.ansi.forEach((c, i) => root.style.setProperty(`--term-ansi-${i}`, c));
  // Panes re-read the variables live (theme editor preview). Suppressed
  // when already inside a dispatch — the outer event covers this apply.
  if (!dispatchingThemeEvent) {
    dispatchingThemeEvent = true;
    try {
      window.dispatchEvent(new CustomEvent("opennex-terminal-theme"));
    } finally {
      dispatchingThemeEvent = false;
    }
  }
}

// ---- 全局背景图片（跨所有面板）------------------------------------------

export type BgImageFit = "cover" | "contain" | "tile";

export interface BgImageConfig {
  /** data URL（"" = 关闭）。 */
  data: string;
  /** 图片层不透明度 %。 */
  opacity: number;
  fit: BgImageFit;
  /** 面板不透明度 %：越低，背景图透过面板越多。 */
  panelAlpha: number;
}

/** 挂载/更新全局背景图片图层，并把面板色系降为半透明，
 * 让图片透过所有面板显示（终端保持不透明，保证可读性）。
 * 主题切换/编辑器预览后需重新调用（App 内已接线）。 */
export function applyBackgroundImage(cfg: BgImageConfig | null, theme: Theme) {
  const root = document.documentElement;
  let layer = document.getElementById("opennex-bg-layer") as HTMLDivElement | null;
  if (!cfg || !cfg.data) {
    layer?.remove();
    applyThemeObject(theme); // 恢复不透明面板
    return;
  }
  const a = Math.min(1, Math.max(0.3, cfg.panelAlpha / 100));
  root.style.setProperty("--bg", withAlpha(theme.colors.bg, a));
  root.style.setProperty("--bg-panel", withAlpha(theme.colors.bgPanel, a));
  root.style.setProperty("--bg-elevated", withAlpha(theme.colors.bgElevated, Math.min(1, a + 0.06)));
  root.style.setProperty("--bg-hover", withAlpha(theme.colors.bgHover, a));
  root.style.setProperty("--bg-active", withAlpha(theme.colors.bgActive, Math.min(1, a + 0.06)));
  // flexlayout 面板底色同步半透明（否则面板会盖住背景图）。
  const flAlpha: Record<string, string> = {
    background: withAlpha(theme.colors.bg, a),
    base: withAlpha(theme.colors.bg, a),
    "tabset-background": withAlpha(theme.colors.bgElevated, a),
    "tabset-background-selected": withAlpha(theme.colors.bgElevated, a),
    "tab-content": withAlpha(theme.colors.bgPanel, a),
    "border-background": withAlpha(theme.colors.bgElevated, a),
    "border-tab-content": withAlpha(theme.colors.bgPanel, a),
    "border-tab-selected-background": withAlpha(theme.colors.bgPanel, a),
    "1": withAlpha(theme.colors.bgPanel, a),
    "2": withAlpha(theme.colors.bg, a),
    "3": withAlpha(theme.colors.bgElevated, a),
    "5": withAlpha(theme.colors.bgHover, a),
  };
  for (const [k, v] of Object.entries(flAlpha)) {
    root.style.setProperty(`--flexlayout-color-${k}`, v);
  }
  // 终端底色同步半透明：背景图透过终端文字区域显示（文字保持可读）。
  root.style.setProperty(
    "--term-background",
    withAlpha(deriveTerm(theme).background, Math.min(1, a)),
  );
  if (!layer) {
    layer = document.createElement("div");
    layer.id = "opennex-bg-layer";
    layer.setAttribute("aria-hidden", "true");
    document.body.prepend(layer);
  }
  layer.style.position = "fixed";
  layer.style.inset = "0";
  layer.style.zIndex = "0";
  layer.style.pointerEvents = "none";
  layer.style.backgroundImage = `url("${cfg.data}")`;
  layer.style.backgroundSize = cfg.fit === "tile" ? "auto" : cfg.fit;
  layer.style.backgroundRepeat = cfg.fit === "tile" ? "repeat" : "no-repeat";
  layer.style.backgroundPosition = "center";
  layer.style.opacity = String(Math.min(100, Math.max(5, cfg.opacity)) / 100);
}

/** 背景图片激活时，把终端底色也降为半透明（其余调用路径不受影响）。 */
export function applyTerminalBackgroundAlpha(alpha: number) {
  const theme = getTheme(loadThemeId());
  const term = deriveTerm(theme);
  document.documentElement.style.setProperty(
    "--term-background",
    withAlpha(term.background, alpha),
  );
}
