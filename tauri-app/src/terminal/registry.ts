// Process-wide registry of live terminal sockets. Enables cross-cutting
// features (broadcast input, AI insert-to-terminal) without prop
// drilling through the dock layout.

export const sockets = new Map<number, WebSocket>();

/** Slots subscribed to broadcast input. */
export const broadcastGroup = new Set<number>();
export const broadcastEnabled = { value: false };

/** The pane the user last clicked/focused — target for "insert". 常驻的
 *  工具面板(历史指令等)靠订阅跟随焦点切换。 */
let focused = 0;
const focusListeners = new Set<() => void>();
export const focusedSlot = {
  get value(): number {
    return focused;
  },
  set value(slot: number) {
    if (slot === focused) return;
    focused = slot;
    focusListeners.forEach((l) => l());
  },
};
export function subscribeFocusedSlot(fn: () => void): () => void {
  focusListeners.add(fn);
  return () => {
    focusListeners.delete(fn);
  };
}
export function getFocusedSlot(): number {
  return focused;
}

/** 元素是否为「终端之外的可编辑控件」(AI 输入、搜索框、设置表单、指令
 *  面板的搜索…)。xterm 自己的隐藏输入框不算。两处用它来决定「不要打扰
 *  用户正在打字的地方」:终端专属快捷键不触发、终端不抢焦点。 */
export function isEditableOutsideTerminal(el: Element | null): boolean {
  if (!el || el.closest(".xterm")) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable;
}

/** Session slot -> last activity unix ms, mirrored from App's poll so
 * components outside the dock models (busy dots) can read it freely. */
export const activityStore: { map: Record<string, number> } = { map: {} };

/** Per-pane cursor-position refreshers — the Alt palette runs them all
 * right before mounting so it positions against the LIVE caret, not a
 * coordinate cached from the last keystroke/render. */
export const cursorRefreshers = new Set<() => void>();

/** 每个终端自己的光标位置：pane 本地 px（与终端同一缩放上下文，绝无
 * 跨空间换算误差）+ 宿主元素可视矩形 + 缩放系数。自动补全面板直接在
 * pane 内渲染（天然跟随）；历史面板用宿主矩形把本地坐标映射回视口。
 * 各终端写各自的桶，互不覆盖 —— 多终端下不可能锚错终端。 */
export const cursorBySlot = new Map<
  number,
  {
    x: number;
    y: number;
    h: number;
    host: { left: number; top: number; w: number; h: number };
    zoom: number;
  }
>();

// DEV 调试出口：浏览器控制台可直接检查光标跟随的实际状态（生产构建剔除）。
const isDev = Boolean((import.meta as any).env?.DEV) || location.hostname === "localhost";
if (isDev) {
  (window as any).__opennexCursorDebug = { cursorBySlot, focusedSlot };
}

export function registerSocket(slot: number, ws: WebSocket) {
  sockets.set(slot, ws);
}

export function unregisterSocket(slot: number) {
  inputState.delete(slot);
  sockets.delete(slot);
}

export function sendTo(slot: number, data: Uint8Array): boolean {
  const ws = sockets.get(slot);
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(data);
    return true;
  }
  return false;
}

/** Broadcast input to every OTHER session in the broadcast group. */
export function broadcastInput(fromSlot: number, data: Uint8Array) {
  if (!broadcastEnabled.value || !broadcastGroup.has(fromSlot)) return false;
  let sent = false;
  for (const slot of broadcastGroup) {
    if (slot === fromSlot) continue;
    if (sendTo(slot, data)) sent = true;
  }
  return sent;
}

export type InputState = "ready" | "append" | "remote" | "busy";
export const inputState = new Map<number, () => InputState>();
export const unsafeCommand = (text: string) => !text.trim() || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(text);

export function insertCommand(slot: number, text: string, confirmed?: InputState) {
  if (unsafeCommand(text)) return "unsafe";
  if (broadcastEnabled.value) return "broadcast";
  const host = document.querySelector<HTMLElement>(`[data-term-slot="${slot}"]`);
  if (
    !slot ||
    slot !== focusedSlot.value ||
    !host?.getClientRects().length ||
    getComputedStyle(host).visibility === "hidden" ||
    host.closest("[data-workspace-locked]")
  ) {
    return "unavailable";
  }
  if (sockets.get(slot)?.readyState !== WebSocket.OPEN) return "unavailable";
  const state = inputState.get(slot)?.() ?? "busy";
  if (state === "busy" || (state !== "ready" && state !== confirmed)) return state;
  try {
    if (!sendTo(slot, new TextEncoder().encode(text))) return "unavailable";
  } catch {
    return "unavailable";
  }
  window.dispatchEvent(new CustomEvent("opennex-line-set", { detail: { slot, text, append: true } }));
  return "ok";
}
