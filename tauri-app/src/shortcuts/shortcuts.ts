// User-configurable keyboard shortcuts. Bindings are normalized strings
// like "Ctrl+Shift+N" (Modifier+...+Key, order: Ctrl, Shift, Alt, Meta).
// A binding may also be:
//   - a bare modifier ("Alt") = 「轻点」tap semantics (press & release alone)
//   - "" = unbound
// Persisted in localStorage ("opennex-shortcuts-v2") together with the
// active scheme ("opennex-shortcuts-scheme").
//
// 「终端友好」默认表:应用快捷键一律 Ctrl+Shift+…,Ctrl+字母 / F 键全部
// 还给终端程序(vim/less/opencode 的 Ctrl+F、Ctrl+N 等不再被应用抢走)。
// 旧默认(egui 方案)保留为「经典」方案,设置里可一键切回;老用户存档里
// 等于旧默认值的键视为未自定义,自动迁移到新默认,改过的键保持不变。

import type { Lang } from "../i18n";

export type ShortcutAction =
  | "newTerminal"
  | "nextTerminal"
  | "prevTerminal"
  | "nextPanel"
  | "closeTerminal"
  | "search"
  | "terminalInterrupt"
  | "terminalCopy"
  | "terminalPaste"
  | "lockWorkspace"
  | "workspaceNext"
  | "workspacePrev"
  | "toggleSidebar"
  | "zoomIn"
  | "zoomOut"
  | "saveLayout"
  | "paletteCopy" | "paletteStar" | "paletteEdit"
  | "historyMenu"
  | "openSettings"
  | "commandPalette";

type Labels = Record<Lang, string>;

export interface ShortcutGroup {
  id: string;
  label: Labels;
  actions: ShortcutAction[];
}

/** 设置页的分组清单(终端 / 终端标签 / 工作空间 / 界面)。 */
export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    id: "terminal",
    label: {
      zh: "终端", "zh-TW": "終端機", en: "Terminal", de: "Terminal", fr: "Terminal",
      ja: "ターミナル", it: "Terminale", ko: "터미널", hi: "टर्मिनल",
    },
    actions: ["terminalInterrupt", "terminalCopy", "terminalPaste", "search", "historyMenu"],
  },
  {
    id: "tabs",
    label: {
      zh: "终端标签", "zh-TW": "終端機標籤", en: "Terminal tabs", de: "Terminal-Tabs", fr: "Onglets de terminal",
      ja: "ターミナルタブ", it: "Schede terminale", ko: "터미널 탭", hi: "टर्मिनल टैब",
    },
    actions: ["newTerminal", "nextTerminal", "prevTerminal", "closeTerminal"],
  },
  {
    id: "workspace",
    label: {
      zh: "工作空间", "zh-TW": "工作空間", en: "Workspace", de: "Arbeitsbereich", fr: "Espace de travail",
      ja: "ワークスペース", it: "Workspace", ko: "워크스페이스", hi: "वर्कस्पेस",
    },
    actions: ["workspaceNext", "workspacePrev", "lockWorkspace", "saveLayout"],
  },
  {id:"palette",label:{zh:"指令面板内","zh-TW":"指令面板內",en:"In command history",de:"Im Verlauf",fr:"Historique",ja:"コマンド履歴",it:"Cronologia",ko:"명령 기록",hi:"इतिहास"},actions:["paletteEdit","paletteCopy","paletteStar"]},
  {
    id: "interface",
    label: {
      zh: "界面", "zh-TW": "介面", en: "Interface", de: "Oberfläche", fr: "Interface",
      ja: "インターフェース", it: "Interfaccia", ko: "인터페이스", hi: "इंटरफ़ेस",
    },
    actions: ["toggleSidebar", "nextPanel", "zoomIn", "zoomOut", "openSettings", "commandPalette"],
  },
];

/** 扁平清单(向后兼容的遍历用)。 */
export const SHORTCUT_ACTIONS: { id: ShortcutAction; label: Labels }[] = [
  {id:"paletteEdit",label:{zh:"编辑指令","zh-TW":"編輯指令",en:"Edit command",de:"Bearbeiten",fr:"Modifier",ja:"編集",it:"Modifica",ko:"편집",hi:"संपादित करें"}},
  {id:"paletteCopy",label:{zh:"复制指令","zh-TW":"複製指令",en:"Copy command",de:"Kopieren",fr:"Copier",ja:"コピー",it:"Copia",ko:"복사",hi:"कॉपी"}},
  {id:"paletteStar",label:{zh:"切换收藏","zh-TW":"切換收藏",en:"Toggle favorite",de:"Favorit",fr:"Favori",ja:"お気に入り",it:"Preferiti",ko:"즐겨찾기",hi:"पसंदीदा"}},
  { id: "terminalInterrupt", label: {
    zh: "中断 (^C)", "zh-TW": "中斷 (^C)", en: "Interrupt (^C)", de: "Unterbrechen (^C)", fr: "Interrompre (^C)",
    ja: "中断 (^C)", it: "Interrompi (^C)", ko: "중단 (^C)", hi: "बाधित करें (^C)" } },
  { id: "terminalCopy", label: {
    zh: "复制选中文本", "zh-TW": "複製選取文字", en: "Copy selection", de: "Auswahl kopieren", fr: "Copier la sélection",
    ja: "選択範囲をコピー", it: "Copia selezione", ko: "선택 복사", hi: "चयन कॉपी करें" } },
  { id: "terminalPaste", label: {
    zh: "粘贴到终端", "zh-TW": "貼上至終端機", en: "Paste into terminal", de: "Ins Terminal einfügen", fr: "Coller dans le terminal",
    ja: "ターミナルに貼り付け", it: "Incolla nel terminale", ko: "터미널에 붙여넣기", hi: "टर्मिनल में पेस्ट करें" } },
  { id: "search", label: {
    zh: "终端内搜索", "zh-TW": "終端機內搜尋", en: "Search in terminal", de: "Im Terminal suchen", fr: "Rechercher dans le terminal",
    ja: "ターミナル内を検索", it: "Cerca nel terminale", ko: "터미널에서 검색", hi: "टर्मिनल में खोजें" } },
  { id: "historyMenu", label: {
    zh: "呼出指令面板(轻点)", "zh-TW": "呼出指令面板(輕點)", en: "History and favorites (tap)", de: "Verlauf und Favoriten (Tippen)", fr: "Historique et favoris (touche seule)",
    ja: "履歴とお気に入り(軽く押す)", it: "Cronologia e preferiti (tocco)", ko: "기록 및 즐겨찾기(단독 탭)", hi: "इतिहास और पसंदीदा (टैप)" } },
  { id: "newTerminal", label: {
    zh: "新建终端", "zh-TW": "新建終端機", en: "New terminal", de: "Neues Terminal", fr: "Nouveau terminal",
    ja: "新規ターミナル", it: "Nuovo terminale", ko: "새 터미널", hi: "नया टर्मिनल" } },
  { id: "nextTerminal", label: {
    zh: "下一个终端标签", "zh-TW": "下一個終端機標籤", en: "Next terminal tab", de: "Nächstes Terminal", fr: "Terminal suivant",
    ja: "次のターミナル", it: "Terminale successivo", ko: "다음 터미널", hi: "अगला टर्मिनल" } },
  { id: "prevTerminal", label: {
    zh: "上一个终端标签", "zh-TW": "上一個終端機標籤", en: "Previous terminal tab", de: "Vorheriges Terminal", fr: "Terminal précédent",
    ja: "前のターミナル", it: "Terminale precedente", ko: "이전 터미널", hi: "पिछला टर्मिनल" } },
  { id: "closeTerminal", label: {
    zh: "关闭当前终端", "zh-TW": "關閉目前終端機", en: "Close current terminal", de: "Terminal schließen", fr: "Fermer le terminal",
    ja: "ターミナルを閉じる", it: "Chiudi terminale", ko: "터미널 닫기", hi: "टर्मिनल बंद करें" } },
  { id: "workspaceNext", label: {
    zh: "下一个工作空间", "zh-TW": "下一個工作空間", en: "Next workspace", de: "Nächster Arbeitsbereich", fr: "Espace suivant",
    ja: "次のワークスペース", it: "Workspace successivo", ko: "다음 워크스페이스", hi: "अगला वर्कस्पेस" } },
  { id: "workspacePrev", label: {
    zh: "上一个工作空间", "zh-TW": "上一個工作空間", en: "Previous workspace", de: "Vorheriger Arbeitsbereich", fr: "Espace précédent",
    ja: "前のワークスペース", it: "Workspace precedente", ko: "이전 워크스페이스", hi: "पिछला वर्कस्पेस" } },
  { id: "lockWorkspace", label: {
    zh: "锁定工作空间", "zh-TW": "鎖定工作空間", en: "Lock workspace", de: "Arbeitsbereich sperren", fr: "Verrouiller l'espace",
    ja: "ワークスペースをロック", it: "Blocca workspace", ko: "워크스페이스 잠금", hi: "वर्कस्पेस लॉक करें" } },
  { id: "saveLayout", label: {
    zh: "保存布局", "zh-TW": "儲存版面", en: "Save layout", de: "Layout speichern", fr: "Enregistrer la disposition",
    ja: "レイアウトを保存", it: "Salva layout", ko: "레이아웃 저장", hi: "लेआउट सहेजें" } },
  { id: "toggleSidebar", label: {
    zh: "显示/隐藏侧栏", "zh-TW": "顯示/隱藏側欄", en: "Toggle sidebar", de: "Seitenleiste umschalten", fr: "Basculer la barre latérale",
    ja: "サイドバー切替", it: "Mostra/nascondi barra", ko: "사이드바 전환", hi: "साइडबार टॉगल" } },
  { id: "nextPanel", label: {
    zh: "切换焦点面板", "zh-TW": "切換焦點面板", en: "Cycle panels", de: "Panels wechseln", fr: "Basculer les panneaux",
    ja: "パネル切替", it: "Cambia pannello", ko: "패널 전환", hi: "पैनल बदलें" } },
  { id: "zoomIn", label: {
    zh: "界面放大", "zh-TW": "介面放大", en: "Zoom in", de: "Vergrößern", fr: "Zoom avant",
    ja: "拡大", it: "Ingrandisci", ko: "확대", hi: "ज़ूम इन" } },
  { id: "zoomOut", label: {
    zh: "界面缩小", "zh-TW": "介面縮小", en: "Zoom out", de: "Verkleinern", fr: "Zoom arrière",
    ja: "縮小", it: "Riduci", ko: "축소", hi: "ज़ूम आउट" } },
  { id: "openSettings", label: {
    zh: "打开设置", "zh-TW": "開啟設定", en: "Open settings", de: "Einstellungen öffnen", fr: "Ouvrir les paramètres",
    ja: "設定を開く", it: "Apri impostazioni", ko: "설정 열기", hi: "सेटिंग खोलें" } },
  { id: "commandPalette", label: {
    zh: "命令面板", "zh-TW": "命令面板", en: "Command palette", de: "Befehlspalette", fr: "Palette de commandes",
    ja: "コマンドパレット", it: "Palette comandi", ko: "명령 팔레트", hi: "कमांड पैलेट" } },
];

export function shortcutLabel(id: ShortcutAction, lang: Lang): string {
  const a = SHORTCUT_ACTIONS.find((a) => a.id === id);
  return a ? a.label[lang] : id;
}

/** 默认 = 终端友好方案。 */
export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  newTerminal: "Ctrl+Shift+N",
  nextTerminal: "Ctrl+Tab",
  prevTerminal: "Ctrl+Shift+Tab",
  nextPanel: "Ctrl+Shift+Q",
  closeTerminal: "Ctrl+Shift+W",
  search: "Ctrl+Shift+F",
  terminalInterrupt: "Ctrl+C",
  terminalCopy: "Ctrl+Shift+C",
  terminalPaste: "Ctrl+Shift+V",
  saveLayout: "Ctrl+Shift+S",
  lockWorkspace: "Ctrl+Shift+L",
  workspaceNext: "Ctrl+Shift+ArrowDown",
  workspacePrev: "Ctrl+Shift+ArrowUp",
  toggleSidebar: "Ctrl+Shift+B",
  zoomIn: "Ctrl+=",
  zoomOut: "Ctrl+-",
  historyMenu: "Alt",
  paletteCopy: "Ctrl+C", paletteStar: "Ctrl+D", paletteEdit: "Tab",
  openSettings: "Ctrl+,",
  commandPalette: "Ctrl+Shift+P",
};

/** 经典方案 = 旧版(egui)默认键位,设置里可一键切回。 */
export const CLASSIC_SHORTCUTS: Record<ShortcutAction, string> = {
  newTerminal: "Ctrl+N",
  nextTerminal: "Ctrl+Tab",
  prevTerminal: "",
  nextPanel: "Ctrl+Q",
  closeTerminal: "Ctrl+E",
  search: "Ctrl+F",
  terminalInterrupt: "Ctrl+Shift+C",
  terminalCopy: "Ctrl+C",
  terminalPaste: "Ctrl+V",
  saveLayout: "Ctrl+S",
  lockWorkspace: "Ctrl+L",
  workspaceNext: "Ctrl+W",
  workspacePrev: "Ctrl+Shift+W",
  toggleSidebar: "F1",
  zoomIn: "Ctrl+=",
  zoomOut: "Ctrl+-",
  historyMenu: "Alt",
  paletteCopy: "Ctrl+C", paletteStar: "Ctrl+D", paletteEdit: "Tab",
  openSettings: "",
  commandPalette: "",
};

export type ShortcutScheme = "terminal" | "classic" | "custom";

const KEY = "opennex-shortcuts-v2";
const SCHEME_KEY = "opennex-shortcuts-scheme";
const MIGRATED_KEY = "opennex-shortcuts-migrated";

/** 迁移:存档里等于旧默认值的键视为「没改过」,跟随新默认;
 * 其余(用户改过的)保持。空串绑定 = 未绑定,同样视为未改过。 */
function migrateStored(stored: Partial<Record<ShortcutAction, string>>): Record<ShortcutAction, string> {
  const out = { ...DEFAULT_SHORTCUTS };
  for (const a of Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]) {
    const v = stored[a];
    if (typeof v === "string" && v && v !== CLASSIC_SHORTCUTS[a]) out[a] = v;
  }
  return out;
}

function readScheme(): ShortcutScheme {
  try {
    const s = localStorage.getItem(SCHEME_KEY);
    if (s === "classic" || s === "custom" || s === "terminal") return s;
  } catch { /* ignore */ }
  return "terminal";
}

// 按键路径上的缓存:loadShortcuts 在每次 keydown 都会被调用,
// localStorage 同步读 + JSON.parse 不能放在热路径。saveShortcuts
// 时失效,下次读取重载。
let cache: Record<ShortcutAction, string> | null = null;

export function invalidateShortcutsCache() {
  cache = null;
}

function readShortcutsFromStorage(): Record<ShortcutAction, string> {
  const scheme = readScheme();
  if (scheme === "classic") return { ...CLASSIC_SHORTCUTS };
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return migrateStored(typeof stored === "object" && stored ? stored : {});
  } catch {
    return { ...DEFAULT_SHORTCUTS };
  }
}

export function loadShortcuts(): Record<ShortcutAction, string> {
  // 模块级可变量的 narrowing 不跨语句,用局部中转
  const current = cache ?? readShortcutsFromStorage();
  cache = current;
  return current;
}

export function loadScheme(): ShortcutScheme {
  return readScheme();
}

/** 落盘。scheme 缺省 = 用户手动改了键位 → 方案变「自定义」。 */
export function saveShortcuts(s: Record<ShortcutAction, string>, scheme?: ShortcutScheme) {
  localStorage.setItem(KEY, JSON.stringify(s));
  localStorage.setItem(SCHEME_KEY, scheme ?? "custom");
  cache = null;
}

export function saveScheme(scheme: ShortcutScheme) {
  const data =
    scheme === "classic" ? { ...CLASSIC_SHORTCUTS } :
    scheme === "terminal" ? { ...DEFAULT_SHORTCUTS } :
    loadShortcuts();
  saveShortcuts(data, scheme);
}

/** 一次性迁移提示:旧版用户(存过 v2 键位)首次加载时返回 true。 */
export function consumeMigrationNotice(): boolean {
  try {
    if (localStorage.getItem(MIGRATED_KEY)) return false;
    const had = localStorage.getItem(KEY) !== null;
    localStorage.setItem(MIGRATED_KEY, "1");
    return had;
  } catch {
    return false;
  }
}

/** 「轻点」类绑定:裸修饰键。 */
const BARE_MODS = new Set(["Alt", "Ctrl", "Shift", "Meta"]);
export function isBareModifier(binding: string): boolean {
  return BARE_MODS.has(binding);
}
/** 绑定里的修饰键名 → KeyboardEvent.key 名。 */
const MOD_EVENT_KEY: Record<string, string> = { Ctrl: "Control", Alt: "Alt", Shift: "Shift", Meta: "Meta" };
export function bareModifierEventKey(binding: string): string {
  return MOD_EVENT_KEY[binding] ?? binding;
}

/** Normalize a KeyboardEvent into a binding string ("Ctrl+Shift+N").
 * 单独按下的修饰键返回裸修饰键名(轻点语义可录制)。 */
export function eventToBinding(e: KeyboardEvent): string | null {
  const key = e.key;
  const isMod = ["Control", "Shift", "Alt", "Meta"].includes(key);
  if (!isMod && (!key || key.length === 0)) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.shiftKey) parts.push("Shift");
  if (e.altKey) parts.push("Alt");
  if (e.metaKey) parts.push("Meta");
  if (isMod) return parts[parts.length - 1] ?? null;
  const k = key.length === 1 ? key.toUpperCase() : key;
  parts.push(k);
  return parts.join("+");
}

/** Does this event match a binding string? */
export function matchesBinding(e: KeyboardEvent, binding: string): boolean {
  if (!binding) return false;
  if (isBareModifier(binding)) return false; // 轻点绑定走 keyup 路径
  const parts = binding.split("+").map((p) => p.trim());
  const key = parts[parts.length - 1];
  const wantCtrl = parts.includes("Ctrl");
  const wantShift = parts.includes("Shift");
  const wantAlt = parts.includes("Alt");
  const wantMeta = parts.includes("Meta");
  if (e.ctrlKey !== wantCtrl || e.shiftKey !== wantShift || e.altKey !== wantAlt || e.metaKey !== wantMeta) {
    return false;
  }
  const k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return k === key;
}
