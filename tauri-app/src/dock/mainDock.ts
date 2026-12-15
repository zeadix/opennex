// 主 dock:「终端工作区」+ 视图菜单里的工具面板(AI / 历史指令 / 指令收藏夹 /
// SSH / 系统资源 / 快捷设置)都是它的标签页,和终端标签一样可以拖拽。
//
// - 默认只有工作区一个标签页,且不显示标签条——窗口里仍然只有一条终端标签栏;
// - 从视图菜单打开面板:面板落在一个新的右侧标签组里(拖分隔条可调宽);再
//   打开别的面板,默认并进同一个标签组(一次看一个,其余是标签);
// - 任何面板标签都能拖:拖到工作区或别的标签组的四边 = 分屏停靠(左/右/上/
//   下),拖进标签条 = 并成标签组。布局持久化,重启后原样恢复。
// - 工作区标签不能关闭、不能拖走:终端区永远在。
import { Actions, DockLocation, Model, Node, TabNode, TabSetNode } from "flexlayout-react";
import type { Lang } from "../i18n";
import { panelTitles } from "./titles";
import { legacyToolPanels } from "./shellState";

export type ToolPanelId = "quick-settings" | "sysmon" | "ai" | "history" | "favorites" | "ssh" | "remote";
export const TOOL_PANELS: readonly ToolPanelId[] = ["quick-settings", "sysmon", "ai", "history", "favorites", "ssh", "remote"];

/** 终端工作区标签(component = "term")。 */
export const TERM_TAB_ID = "tab-term";
export const toolTabId = (id: ToolPanelId) => `tab-${id}`;

const KEY = "opennex-main-layout-v2";
/** 新开的面板标签组默认占的宽度(百分比)。 */
const NEW_PANEL_WEIGHT = 30;

function defaultJson(): any {
  return {
    global: {
      tabEnableClose: true,
      tabSetEnableDeleteWhenEmpty: true,
      tabSetEnableMaximize: false,
      tabSetMinWidth: 180,
      tabSetMinHeight: 100,
    },
    layout: {
      type: "row",
      weight: 100,
      children: [
        {
          type: "tabset",
          weight: 100,
          selected: 0,
          enableTabStrip: false,
          children: [
            {
              type: "tab",
              id: TERM_TAB_ID,
              name: "terminal",
              component: "term",
              enableClose: false,
              enableDrag: false,
              enableRenderOnDemand: false,
            },
          ],
        },
      ],
    },
  };
}

function isToolComponent(c: string): boolean {
  return (TOOL_PANELS as readonly string[]).includes(c);
}

/** 保存的布局在加载前整理一遍:丢掉不认识的面板(改版/降级后遗留)、空标签组,
 * 钉死工作区标签的属性。任何一步走不通都回退到默认布局。 */
function sanitize(json: any): any | null {
  if (!json || typeof json !== "object") return null;
  const j = JSON.parse(JSON.stringify(json));
  let hasTerm = false;
  const fixTab = (t: any): boolean => {
    if (!t || typeof t !== "object" || t.type !== "tab") return false;
    if (t.id === TERM_TAB_ID) {
      hasTerm = true;
      Object.assign(t, { component: "term", enableClose: false, enableDrag: false, enableRenderOnDemand: false });
      return true;
    }
    if (!isToolComponent(String(t.component))) return false;
    t.enableClose = true;
    t.enableRenderOnDemand = false;
    return true;
  };
  // 返回 false = 这个节点整理后是空的,应从父级移除。
  const fix = (n: any): boolean => {
    if (!n || typeof n !== "object") return false;
    if (n.type === "tab") return fixTab(n);
    if (Array.isArray(n.children)) {
      n.children = n.children.filter((c: any) => fix(c));
      if (n.children.length === 0) return false;
    }
    if (n.type === "tabset") {
      const sel = Number(n.selected);
      n.selected = Number.isInteger(sel) && sel >= 0 && sel < n.children.length ? sel : 0;
      n.enableTabStrip = !(n.children.length === 1 && n.children[0].id === TERM_TAB_ID);
      n.maximized = false;
    }
    return true;
  };
  if (!j.layout || !fix(j.layout) || !hasTerm) return null;
  return j;
}

function tabsets(model: Model): TabSetNode[] {
  const out: TabSetNode[] = [];
  model.visitNodes((n) => {
    if (n instanceof TabSetNode) out.push(n);
  });
  return out;
}

/** 面板标签(工作区标签之外的那些)。 */
function isToolTab(n: Node | undefined): boolean {
  return n instanceof TabNode && isToolComponent(String(n.getComponent()));
}

/** 只有「工作区」一个标签的标签组不显示标签条(窗口里只有终端自己的标签栏)。 */
export function syncMainDock(model: Model): void {
  for (const set of tabsets(model)) {
    const kids = set.getChildren();
    const want = !(kids.length === 1 && kids[0].getId() === TERM_TAB_ID);
    if (set.isEnableTabStrip() !== want) {
      model.doAction(Actions.updateNodeAttributes(set.getId(), { enableTabStrip: want }));
    }
  }
}

/** 标签名跟随界面语言。 */
export function renameMainTabs(model: Model, lang: Lang): void {
  const titles = panelTitles(lang);
  model.visitNodes((n) => {
    if (!(n instanceof TabNode)) return;
    const comp = n.getComponent();
    const name = comp === "term" ? titles.term : comp && isToolComponent(comp) ? titles[comp] : undefined;
    if (name && n.getName() !== name) model.doAction(Actions.renameTab(n.getId(), name));
  });
}

export function isToolOpen(model: Model, id: ToolPanelId): boolean {
  return model.getNodeById(toolTabId(id)) !== undefined;
}

export function openToolPanels(model: Model): ToolPanelId[] {
  return TOOL_PANELS.filter((id) => isToolOpen(model, id));
}

/** 工具标签组:优先取当前选中着面板的那个,其次第一个。 */
export function toolTabsetId(model: Model): string | undefined {
  const sets = tabsets(model).filter((s) => s.getChildren().some((c) => isToolTab(c)));
  const selected = sets.find((s) => isToolTab(s.getSelectedNode()));
  return (selected ?? sets[0])?.getId();
}

/** 从视图菜单打开一个面板:已开着 = 切过去;否则并进现有工具标签组,没有就
 * 在工作区右侧新开一个。 */
export function openToolPanel(model: Model, id: ToolPanelId, lang: Lang): void {
  const tabId = toolTabId(id);
  if (model.getNodeById(tabId)) {
    model.doAction(Actions.selectTab(tabId));
    return;
  }
  const tab = {
    type: "tab",
    id: tabId,
    name: panelTitles(lang)[id] ?? id,
    component: id,
    enableClose: true,
    enableRenderOnDemand: false,
  };
  const host = toolTabsetId(model);
  if (host) {
    model.doAction(Actions.addTab(tab, host, DockLocation.CENTER, -1));
    return;
  }
  const termSet = model.getNodeById(TERM_TAB_ID)?.getParent()?.getId();
  if (!termSet) return;
  model.doAction(Actions.addTab(tab, termSet, DockLocation.RIGHT, -1));
  // 新标签组默认占三成(权重按同级行内的比例分摊,所以两边一起定)。
  const set = model.getNodeById(tabId)?.getParent();
  if (set instanceof TabSetNode) {
    model.doAction(
      Actions.group([
        Actions.updateNodeAttributes(set.getId(), { weight: NEW_PANEL_WEIGHT }),
        Actions.updateNodeAttributes(termSet, { weight: 100 - NEW_PANEL_WEIGHT }),
      ]),
    );
  }
}

export function closeToolPanel(model: Model, id: ToolPanelId): void {
  if (isToolOpen(model, id)) model.doAction(Actions.deleteTab(toolTabId(id)));
}

/** 「工作区」开关的后半段:收起全部工具面板,把空间还给终端区。 */
export function closeAllToolPanels(model: Model): void {
  for (const id of openToolPanels(model)) closeToolPanel(model, id);
}

export function loadMainModel(lang: Lang): Model {
  let saved: any = null;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) saved = sanitize(JSON.parse(raw));
  } catch {
    saved = null;
  }
  let model: Model;
  try {
    model = Model.fromJson(saved ?? defaultJson());
  } catch {
    model = Model.fromJson(defaultJson());
  }
  // 改版前开着的工具面板(右侧「一次一个」的那一个,或更早主 dock 里的面板
  // 标签):第一次启动时按原样开出来。
  if (!saved) {
    for (const id of legacyToolPanels()) {
      if ((TOOL_PANELS as readonly string[]).includes(id)) openToolPanel(model, id as ToolPanelId, lang);
    }
  }
  renameMainTabs(model, lang);
  // 监听器里再改属性会再次触发监听:用标志位挡住重入。
  let updating = false;
  const sync = () => {
    if (updating) return;
    updating = true;
    try {
      syncMainDock(model);
    } finally {
      updating = false;
    }
  };
  sync();
  model.addChangeListener(sync);
  persistMainModel(model);
  return model;
}

export function persistMainModel(model: Model): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(model.toJson()));
  } catch {
    /* 存储不可用时保持现有布局可用 */
  }
}
