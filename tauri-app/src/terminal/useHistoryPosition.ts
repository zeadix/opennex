import { useLayoutEffect, useRef } from "react";
import { cursorBySlot, cursorRefreshers } from "./registry";
import { beginOverlayDrag } from "./TerminalPane";

const KEY = "opennex-palette-pos";
type Point = { x: number; y: number };

function savedPosition(): Point | undefined {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "null");
    if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) return p;
  } catch { /* 使用默认位置 */ }
}

/** 跟随模式以打开时的终端为准。固定模式记住用户位置，缩小窗口时保留拖动条。 */
export function useHistoryPosition(sessionId: number, follow: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const position = useRef<Point>();
  const place = () => {
    const panel = ref.current;
    if (!panel) return;
    const gap = 6;
    const width = panel.offsetWidth;
    let height = Math.min(410, innerHeight - gap * 2);
    let x = innerWidth - width - 24, y = 56;
    const cursor = follow && cursorBySlot.get(sessionId);
    if (cursor && cursor.host.w > 0) {
      const top = cursor.host.top + cursor.y * cursor.zoom;
      const bottom = top + cursor.h * cursor.zoom;
      const above = top - 2 * gap, below = innerHeight - bottom - 2 * gap;
      x = cursor.host.left + cursor.x * cursor.zoom;
      height = Math.min(height, Math.max(292, above, below));
      y = below >= height || below >= above ? bottom + gap : top - height - gap;
    } else if (!follow && position.current) {
      ({ x, y } = position.current);
    }
    panel.style.height = height + "px";
    panel.style.left = Math.max(gap, Math.min(x, innerWidth - width - gap)) + "px";
    panel.style.top = Math.max(gap, Math.min(y, innerHeight - height - gap)) + "px";
  };

  useLayoutEffect(() => {
    position.current = savedPosition();
    const refresh = () => {
      if (follow) cursorRefreshers.forEach(fn => fn());
      place();
    };
    refresh();
    const timer = window.setTimeout(refresh, 180);
    window.addEventListener("resize", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", refresh);
    };
  }, [sessionId, follow]);

  const drag = (e: React.MouseEvent) => {
    if (follow || e.button !== 0) return;
    e.preventDefault();
    beginOverlayDrag(e, (x, y) => {
      if (!ref.current) return;
      position.current = { x, y };
      place();
      position.current = {x: ref.current.offsetLeft, y: ref.current.offsetTop};
      try { localStorage.setItem(KEY, JSON.stringify(position.current)); }
      catch { /* 本次打开仍可移动 */ }
    });
  };
  return {ref, drag};
}
