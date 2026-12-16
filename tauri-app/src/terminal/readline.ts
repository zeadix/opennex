import type { Terminal } from "@xterm/xterm";

// Bash 5.1 / Readline 8.1 may insert CR LF CR at the *old* prompt wrap
// during SIGWINCH. xterm already wraps at its new width, so this creates
// a second line break. Only unwrap an exact repaint of the editable line.
// Do not guess from '$', colors, paths or the language of the prompt.
// Readline may also have made a hard break at the old margin. Keep
// candidate starts only at logical line boundaries, and only cross full
// rows. xterm markers track these rows as earlier output reflows.
function currentLines(term: Terminal) {
  const b = term.buffer.active;
  const lines: Prompt[] = [];
  if (b.type !== "normal" || !term.modes.bracketedPasteMode) return lines;
  const end = b.baseY + b.cursorY;
  if (b.getLine(end + 1)?.isWrapped) return lines;
  let text = "";
  for (let i = end; i >= b.baseY && end - i < 128; i--) {
    const row = b.getLine(i);
    if (!row) break;
    if (i < end && !b.getLine(i + 1)?.isWrapped && !row.getCell(term.cols - 1)?.getChars()) break;
    text = row.translateToString(true) + text;
    if (text.length > 16384) break;
    if (!row.isWrapped && text) {
      lines.push({ text, marker: term.registerMarker(i - end) });
    }
  }
  return lines;
}

type Prompt = { text: string; marker: ReturnType<Terminal["registerMarker"]> };

const erase = "\r\x1b[K";
const softBreak = "\r\n\r";

export class ReadlineRedraw {
  private lines: Prompt[] = [];
  private pending = new Uint8Array(0);
  private timeout?: number;

  constructor(private term: Terminal) {}

  beforeResize() {
    this.flush();
    this.lines = currentLines(this.term);
    if (this.lines.length) this.timeout = window.setTimeout(() => this.flush(), 250);
  }

  flush() {
    window.clearTimeout(this.timeout);
    if (this.pending.length) this.correctRedraw();
    for (const line of this.lines) line.marker?.dispose();
    this.lines = [];
    if (this.pending.length) {
      this.term.write(this.pending);
      this.pending = new Uint8Array(0);
    }
  }

  write(bytes: Uint8Array) {
    if (!this.lines.length) {
      this.term.write(bytes);
      return;
    }
    if (this.pending.length + bytes.length > 16384 || (!this.pending.length && bytes[0] !== 13)) {
      this.flush();
      this.term.write(bytes);
      return;
    }

    // PTY reads can split either a control sequence or a UTF-8 character.
    const firstChunk = !this.pending.length;
    const data = new Uint8Array(this.pending.length + bytes.length);
    data.set(this.pending);
    data.set(bytes, this.pending.length);
    this.pending = data;
    // Allow the final cursor adjustment to arrive in a separate PTY read.
    // Never extend the deadline for a stream of unrelated output.
    if (firstChunk) {
      window.clearTimeout(this.timeout);
      this.timeout = window.setTimeout(() => this.flush(), 20);
    }
  }

  private correctRedraw() {
    const raw = new TextDecoder().decode(this.pending);
    const prefix = raw.match(/^\r\x1b\[K(?:\x1b\[A)*/)?.[0];
    if (!prefix || raw.includes("\ufffd")) return;
    const payload = raw.slice(prefix.length);
    // A plain backspace restores an editing position. CR + backspaces
    // instead tries to compensate for a wrap at the obsolete width.
    const move = payload.match(/\r?\x08+$/)?.[0] ?? "";
    const body = payload.slice(0, payload.length - move.length);
    // A default Ubuntu prompt may set the window title (OSC 0) before SGR.
    const text = body.replace(/\x1b\][012];[^\x07\x1b\r\n]*(?:\x07|\x1b\\)|\x1b\[[0-9;:]*m|\r\n\r/g, "");
    const match = this.lines.find(line => line.text === text);
    if (!match?.marker || match.marker.isDisposed) return;
    // Readline may repeatedly move up by the *original* wrap count.
    // Clear each physical prompt row, even when the next grid is wider.
    const b = this.term.buffer.active;
    const up = b.baseY + b.cursorY - match.marker.line;
    if (b.type !== "normal" || up < 0 || up > b.cursorY) return;
    const start = erase + "\x1b[A\x1b[K".repeat(up);
    const tail = body.endsWith(softBreak) ? softBreak : "";
    const fixed = body.slice(0, body.length - tail.length).replaceAll(softBreak, "");
    this.pending = new TextEncoder().encode(start + fixed + tail + (move.startsWith("\r") ? "" : move));
  }
}
