import type { Terminal } from "@xterm/xterm";

// Offsets in the string are UTF-16 units, but the pointer and underline use
// terminal cells. Map both halves of wide characters and all combining marks.
export function gridLine(term: Terminal, row: number) {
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
  return { text, starts, ends, first, last };
}
