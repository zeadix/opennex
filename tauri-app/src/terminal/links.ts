import type { Terminal } from "@xterm/xterm";
import { invoke } from "./tauri";

// Keep the visible span separate from the HTTPS destination. A leading
// "./" still explicitly selects a local file, even if its name starts with www.
function webTarget(text: string) {
  if (/^https?:\/\//i.test(text)) return text;
  const www = /^(www(?:\\?\.[\p{L}\p{N}-]+)+\\?\.[\p{L}]{2,})(?::\d+)?(?:[/?#]|$)/iu.exec(text);
  if (!www) return;
  return "https://" + www[1].replace(/\\\./g, ".") + text.slice(www[1].length);
}

// Offsets in the string are UTF-16 units, but the pointer and underline use
// terminal cells. Map both halves of wide characters and all combining marks.
function hitTest(term: Terminal, row: number, col: number, local: boolean) {
  const buffer = term.buffer.active;
  const y = buffer.viewportY + row;
  let first = y, last = y;
  const limit = Math.ceil(8192 / term.cols) + 1;
  while (first && buffer.getLine(first)?.isWrapped) {
    first--;
    if (y - first > limit) return;
  }
  while (buffer.getLine(last + 1)?.isWrapped) {
    last++;
    if (last - first > limit) return;
  }
  let text = "";
  const starts: number[] = [], ends: number[] = [];
  for (let r = first; r <= last; r++) {
    const line = buffer.getLine(r);
    if (!line) return;
    for (let x = 0; x < term.cols; x++) {
      const cell = line.getCell(x);
      if (!cell?.getWidth()) continue;
      // xterm leaves a blank when a two-cell glyph wraps at the last column.
      if (r < last && x === term.cols - 1 && !cell.getChars() &&
          buffer.getLine(r + 1)?.getCell(0)?.getWidth() === 2) continue;
      const pos = (r - buffer.viewportY) * term.cols + x;
      const chars = cell.getChars() || " ";
      for (let i = 0; i < chars.length; i++) {
        starts.push(pos);
        ends.push(pos + cell.getWidth());
      }
      text += chars;
    }
  }
  const point = row * term.cols + col;
  const tokens = /(?:^|[\s([{=:"'<>，。])("[^"]+"|'[^']+'|https?:\/\/[^\s<>"']+|(?:[a-z]:[\\/]|[~.]?\.?[\\/]|[\w.\-\p{L}]+[\\/]|[\w\-\p{L}]*\.[\w\p{L}]+)[^\s<>"']*)/giu;
  for (const match of text.matchAll(tokens)) {
    const raw = match[1];
    const quoted = /^["']/.test(raw);
    const index = match.index! + match[0].length - raw.length + Number(quoted);
    let target = quoted ? raw.slice(1,-1) : raw.replace(/[.,;:!?，。；！、}\]]+$/u,"");
    if (!quoted && target.endsWith(")") && !target.includes("(")) target = target.slice(0,-1);
    const web = webTarget(target);
    if (!web) {
      if (!local || !/[\\/.]/.test(target) || target.includes("://")) continue;
      if (!quoted && match[0].startsWith(":")) target = target.replace(/[$#]$/, "");
      target = target.replace(/:\d+(?::\d+)?$/, "");
    }
    const start = starts[index], end = ends[index + target.length - 1];
    if (target && point >= start && point < end) return { target: web ?? target, start, end };
  }
}

export function attachTerminalLinks(term: Terminal, sessionId: number, local: () => boolean, failed: () => void) {
  const screen = term.element!.querySelector<HTMLElement>(".xterm-screen")!;
  const mac = /Mac/.test(navigator.platform);
  const modified = (e: KeyboardEvent | MouseEvent) =>
    (e.ctrlKey || (mac && e.metaKey)) && !e.altKey && !e.shiftKey;
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:8";
  screen.append(overlay);
  let pointer: MouseEvent | undefined;
  let pressed: ReturnType<typeof hitTest>;
  let active = false;

  function clear() {
    overlay.replaceChildren();
    screen.classList.remove("opennex-link-hover");
    screen.removeAttribute("title");
  }
  function lookup(e: MouseEvent) {
    const box = screen.getBoundingClientRect();
    const col = Math.floor((e.clientX - box.left) * term.cols / box.width);
    const row = Math.floor((e.clientY - box.top) * term.rows / box.height);
    if (col >= 0 && col < term.cols && row >= 0 && row < term.rows) {
      return hitTest(term, row, col, local());
    }
  }
  function draw() {
    clear();
    if (!active || !pointer) return;
    const link = lookup(pointer);
    if (!link) return;
    screen.classList.add("opennex-link-hover");
    screen.title = link.target;
    for (let i = Math.max(0, link.start); i < Math.min(link.end, term.rows * term.cols);) {
      const row = Math.floor(i / term.cols);
      const next = Math.min(link.end, (row + 1) * term.cols);
      const mark = document.createElement("div");
      mark.style.cssText = "position:absolute;border-bottom:2px solid var(--accent);";
      mark.style.left = (i % term.cols) * 100 / term.cols + "%";
      mark.style.width = (next - i) * 100 / term.cols + "%";
      mark.style.top = row * 100 / term.rows + "%";
      mark.style.height = 100 / term.rows + "%";
      overlay.append(mark);
      i = next;
    }
  }
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  function reset() {
    pointer = pressed = undefined;
    active = false;
    clear();
  }
  function key(e: KeyboardEvent) {
    if (!pointer || active === modified(e)) return;
    active = modified(e);
    draw();
  }
  window.addEventListener("keydown", key, options);
  window.addEventListener("keyup", key, options);
  window.addEventListener("blur", reset, options);
  screen.addEventListener("mouseleave", reset, options);
  screen.addEventListener("mousemove", e => {
    pointer = e;
    if (!active && !modified(e)) return;
    active = modified(e);
    draw();
  }, options);
  function consume(e: MouseEvent) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  screen.addEventListener("mousedown", e => {
    pressed = e.button === 0 && modified(e) ? lookup(e) : undefined;
    if (pressed) consume(e);
  }, options);
  screen.addEventListener("contextmenu", e => {
    if (mac && e.ctrlKey && lookup(e)) consume(e);
  }, options);
  screen.addEventListener("mouseup", e => {
    const down = pressed;
    pressed = undefined;
    if (!down || e.button !== 0) return;
    consume(e);
    const up = modified(e) && lookup(e);
    if (up && down.target === up.target && down.start === up.start) {
      void invoke("open_terminal_link", { sessionId: String(sessionId), target: up.target }).catch(failed);
    }
  }, options);
  const updates = [term.onScroll(reset), term.onResize(reset), term.onWriteParsed(() => {
    if (active) draw();
  })];
  return () => {
    events.abort();
    updates.forEach(item => item.dispose());
    overlay.remove();
  };
}
