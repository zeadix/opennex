import type { IMarker, Terminal } from "@xterm/xterm";
import { listingIconsEnabled, type FileView } from "../settings";
import { gridLine } from "./gridLine";
import { indexListing, listingDirectory, matchRow, type Listing, type Entry } from "./directory";
import { iconFor } from "./listingIcons";
import { invoke } from "./tauri";

type Block = {
  command: IMarker;
  end?: IMarker;
  entries?: Map<string, Entry>;
};
type Item = Entry & {start: number; end: number; gap: number};

export function attachListings(term: Terminal, host: HTMLElement, sessionId: number,
    local: () => boolean, settings: () => FileView) {
  const screen = term.element!.querySelector<HTMLElement>(".xterm-screen")!;
  // Sibling of the clipped host so the left inset can hold the first icon.
  const layer = document.createElement("div");
  layer.className = "terminal-list-icons";
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = "position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:3";
  host.before(layer);
  const blocks: Block[] = [];
  let active: Block | undefined;
  let frame = 0, timeout = 0, disposed = false;
  let items: Item[] = [];

  function release(block: Block) {
    block.command.dispose();
    block.end?.dispose();
    block.entries = undefined;
  }

  // Track the end while the normal buffer is still active. Entering the
  // alternate screen makes registerMarker unavailable until the app exits.
  function markEnd() {
    const b = term.buffer.active;
    if (!active || b.type !== "normal" || active.end?.line === b.baseY + b.cursorY) return;
    active.end?.dispose();
    active.end = term.registerMarker(0);
  }

  function finish() {
    window.clearTimeout(timeout);
    if (!active) return;
    markEnd();
    if (!active.end) release(active);
    active = undefined;
    schedule();
  }

  function schedule() {
    if (!disposed && !frame && blocks.length) frame = requestAnimationFrame(render);
  }

  function touchesListing(start: number, end: number) {
    const top = term.buffer.active.viewportY;
    return blocks.some(block => block.entries && !block.end?.isDisposed &&
      block.command.line < top + end && (block.end?.line ?? Infinity) > top + start);
  }

  function render() {
    frame = 0;
    items = [];
    layer.replaceChildren();
    const b = term.buffer.active;
    if (b.type !== "normal" || !local() || !screen.clientWidth || !blocks.length) return;
    const first = b.viewportY, stop = first + term.rows;
    // Trim old snapshots as soon as the scrollback drops their final line.
    for (let i = blocks.length - 1; i >= 0; i--) {
      if (blocks[i] !== active && blocks[i].end?.isDisposed) release(blocks.splice(i, 1)[0]);
    }
    for (const block of blocks) {
      if (!block.entries || block.end?.isDisposed) continue;
      const from = block.command.line;
      const until = block.end?.line ?? (b.baseY + b.cursorY);
      if (from >= stop || until <= first || from === until) continue;
      for (let y = Math.max(from + 1, first); y < Math.min(stop, until); y++) {
        const line = gridLine(term, y - first);
        if (!line) continue;
        y = line.last;
        if (line.first <= from || line.last >= until) continue;
        for (const match of matchRow(line.text, block.entries)) {
          const start = line.starts[match.index];
          const end = line.ends[match.index + match.length - 1];
          const gap = line.text.slice(0, match.index).match(/ *$/)![0].length;
          items.push({ ...match, start, end, gap });
        }
      }
    }
    if (!items.length) return;
    const view = settings();
    if (!listingIconsEnabled(view)) return;
    const bounds = layer.getBoundingClientRect(), rect = screen.getBoundingClientRect();
    const scale = bounds.width / layer.offsetWidth || 1;
    const left = (rect.left - bounds.left) / scale, top = (rect.top - bounds.top) / scale;
    const cw = rect.width / scale / term.cols, ch = rect.height / scale / term.rows;
    const ideal = ch * (view.smallIcons ? 0.48 : 0.66);
    const icons = document.createDocumentFragment();
    let previousRow = -1;
    for (const item of items) {
      if (item.start < 0 || item.start >= term.cols * term.rows) continue;
      const row = Math.floor(item.start / term.cols), col = item.start % term.cols;
      const gap = Math.min(item.gap, col) * cw;
      const gutter = previousRow !== row && left >= 8;
      previousRow = row;
      if (!(item.folder ? view.folderIcons : view.fileIcons)) continue;
      const space = gutter ? left : gap;
      // Keep the icon grouped with its own name. A two-cell ls separator
      // must still leave most of one cell clear after the preceding name.
      const inset = gutter ? 3 : Math.max(2, Math.round(cw * 0.25));
      const separation = gutter ? 2 : Math.max(6, cw * 0.85);
      const size = Math.floor(Math.min(ideal, space - separation - inset));
      if (size < 6) continue;
      const icon = iconFor(item, view.monoIcons);
      icon.setAttribute("width", String(size));
      icon.setAttribute("height", String(size));
      icon.style.left = Math.round(left + (gutter ? 0 : col * cw) - size - inset) + "px";
      icon.style.top = Math.round(top + row * ch + (ch - size) / 2) + "px";
      icons.append(icon);
    }
    layer.append(icons);
  }

  function submit(input: string | undefined, shell: string) {
    finish();
    const b = term.buffer.active;
    const view = settings();
    if (!local() || b.type !== "normal" || !(listingIconsEnabled(view) || view.openFiles || view.openFolders)) return;
    const ps = /^(pwsh|powershell)(\.exe)?$/i.test(shell);
    const echo = (input === undefined || ps)
      ? gridLine(term, b.baseY + b.cursorY - b.viewportY)?.text.trimEnd() ?? "" : "";
    // On history recall, completion and bracketed paste, only accept a
    // complete command after a conventional prompt, never arbitrary output.
    const line = input ?? /(?:^PS [^>]+>|[$#%>❯])\s*([^$#%>❯]*)$/.exec(echo)?.[1];
    if (!line) return;
    const directory = listingDirectory(line, shell);
    if (directory === undefined) return;
    const promptDir = ps ? /^PS ((?:[a-z]:[\\/]|\/)[^>]+)>/i.exec(echo)?.[1] : undefined;
    const block: Block = { command: term.registerMarker(0) };
    blocks.push(block);
    active = block;
    while (blocks.length > 40) release(blocks.shift()!);
    timeout = window.setTimeout(finish, 3000);
    void invoke<Listing | null>("terminal_listing", {sessionId: String(sessionId), directory, promptDir})
      .then(listing => {
        if (disposed || !blocks.includes(block) || !listing?.entries.length) return;
        block.entries = indexListing(listing);
        // Retain recent output, but bound memory per terminal for huge listings.
        let count = 0;
        for (let i = blocks.length - 1; i >= 0; i--) {
          count += blocks[i].entries?.size ?? 0;
          if (count > 24000) { blocks.splice(0, i + 1).forEach(release); break; }
        }
        schedule();
      }).catch(() => { /* An inaccessible directory stays plain text. */ });
  }

  const observer = new ResizeObserver(schedule);
  observer.observe(screen);
  const subscriptions = [
    term.onWriteParsed(() => {
      if (!active) return;
      const last = active.end?.line;
      markEnd();
      if (last !== active.end?.line) schedule();
      window.clearTimeout(timeout);
      timeout = window.setTimeout(finish, 800);
    }),
    term.onRender(({ start, end }) => {
      if (touchesListing(start, end)) schedule();
    }),
    term.onScroll(schedule), term.onResize(schedule),
    term.buffer.onBufferChange(() => { finish(); schedule(); }),
  ];
  return {
    submit, finish, schedule,
    lookup(point: number) {
      if (frame) { cancelAnimationFrame(frame); render(); }
      const match = items.find(item => point >= item.start && point < item.end);
      if (match) return match;
      // Pending and unmatched rows must not fall through to generic links.
      // A filename could be a domain, or exist in a different working directory.
      const b = term.buffer.active;
      const y = b.viewportY + Math.floor(point / term.cols);
      if (b.type === "normal" && blocks.some(block =>
          block.command.line < y && y < (block.end?.line ?? b.baseY + b.cursorY))) return null;
    },
    dispose() {
      disposed = true;
      window.clearTimeout(timeout);
      cancelAnimationFrame(frame);
      subscriptions.forEach(s => s.dispose());
      blocks.forEach(release);
      observer.disconnect();
      layer.remove();
    },
  };
}
