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
  const cursor = b.baseY + b.cursorY;
  let end = cursor;
  while (end - cursor < 127 && b.getLine(end + 1)?.isWrapped) end++;
  let text = "";
  let unpadded = "";
  for (let i = end; i >= b.baseY && end - i < 128; i--) {
    const row = b.getLine(i);
    if (!row) break;
    const next = i < end ? b.getLine(i + 1) : undefined;
    if (next && !next.isWrapped && !row.getCell(term.cols - 1)?.getChars()) break;
    const part = row.translateToString(true);
    // Readline fills the last cell when a double-width character won't
    // fit. Compare both ways, keeping real spaces in the rendered bytes.
    const pad = next?.isWrapped && next.getCell(0)?.getWidth() === 2 &&
      row.getCell(term.cols - 1)?.getChars() === " ";
    const margin = i === cursor && b.cursorX === 0 && row.isWrapped && part === " ";
    unpadded = (pad || margin ? part.slice(0, -1) : part) + unpadded;
    text = part + text;
    if (text.length > 16384) break;
    if (i <= cursor && !row.isWrapped && text) {
      lines.push({ text, unpadded, below: end - cursor, marker: term.registerMarker(i - cursor) });
    }
  }
  return lines;
}

type Prompt = { text: string; unpadded: string; below: number; marker: ReturnType<Terminal["registerMarker"]> };

const erase = "\r\x1b[K";
const softBreak = "\r\n\r";
const responseTimeout = 80;

export class ReadlineRedraw {
  private lines: Prompt[] = [];
  private pending = new Uint8Array(0);
  private timeout?: number;
  private writing = 0;
  private typed = "";
  private editUntil = 0;

  constructor(private term: Terminal) {}

  // A resize truncates the cursor line in xterm 5.5. Let Readline restore
  // it and let xterm parse that write before measuring for the next resize.
  get resizing() {
    return this.lines.length > 0 || this.writing > 0 || performance.now() < this.editUntil;
  }

  private render(bytes: Uint8Array) {
    this.writing++;
    this.term.write(bytes, () => this.writing--);
  }

  beforeResize() {
    this.flush();
    this.lines = currentLines(this.term);
    if (this.lines.length) this.timeout = window.setTimeout(() => this.flush(), responseTimeout);
  }

  // A PTY read can contain the repaint and the next keystroke together.
  // Only allow a printable suffix actually typed during this resize.
  onInput(data: string) {
    const control = /[\x00-\x1f\x7f]/.test(data);
    // A paste or cursor edit can repaint multiple rows at the OLD width.
    // Let those writes settle before taking the next snapshot. Never wait
    // indefinitely for keys that don't echo (e.g. Home at column zero).
    if ((control || data.length > 1) && this.term.modes.bracketedPasteMode) {
      this.editUntil = performance.now() + responseTimeout;
    }
    if (this.lines.length && this.typed.length + data.length <= 16384 && !control) {
      this.typed += data;
    }
  }

  flush() {
    window.clearTimeout(this.timeout);
    if (this.pending.length) this.correctRedraw();
    this.typed = "";
    for (const line of this.lines) line.marker?.dispose();
    this.lines = [];
    if (this.pending.length) {
      this.render(this.pending);
      this.pending = new Uint8Array(0);
    }
  }

  write(bytes: Uint8Array) {
    if (this.editUntil) {
      const now = performance.now();
      this.editUntil = this.editUntil <= now ? 0 : Math.min(this.editUntil, now + 16);
    }
    if (!this.lines.length) {
      if (this.term.modes.bracketedPasteMode && this.term.buffer.active.type === "normal") this.render(bytes);
      else this.term.write(bytes);
      return;
    }
    if (this.pending.length + bytes.length > 16384) {
      this.flush();
      this.term.write(bytes);
      return;
    }

    // PTY reads can split either a control sequence or a UTF-8 character.
    const startsControl = !this.pending.includes(27) && bytes.includes(27);
    const data = new Uint8Array(this.pending.length + bytes.length);
    data.set(this.pending);
    data.set(bytes, this.pending.length);
    this.pending = data;
    // Allow the final cursor adjustment to arrive in a separate PTY read.
    // Never extend the deadline for a stream of unrelated output.
    if (startsControl) {
      window.clearTimeout(this.timeout);
      this.timeout = window.setTimeout(() => this.flush(), 6);
    }
  }

  private correctRedraw() {
    const raw = new TextDecoder().decode(this.pending);
    // When editing above the final row, Readline first moves down to it.
    // An echo sent just before SIGWINCH can arrive *after* the resize.
    // Consume it only if the repaint contains that very same suffix.
    // Readline forces a pending right-margin wrap with a space and CR.
    // That space is padding, not part of the echoed input.
    const startOfRedraw = raw.indexOf(erase);
    if (startOfRedraw < 0 || raw.includes("\ufffd")) return;
    const echo = raw.slice(0, startOfRedraw).replace(/(?:\r\n+)+\r$/, "").replaceAll(" \r", "");
    if (/[\x00-\x1f\x7f]/.test(echo)) return;
    const payload = raw.slice(startOfRedraw + erase.length).replace(/^(?:\x1b\[A)+/, "");
    // A plain backspace restores an editing position. CR + backspaces
    // instead tries to compensate for a wrap at the obsolete width.
    const move = payload.match(/(?:\r?\x08+|(?:\x1b\[A)*\r(?:\x1b\[C)+|(?:\x1b\[A)+)$/)?.[0] ?? "";
    const body = payload.slice(0, payload.length - move.length);
    // A default Ubuntu prompt may set the window title (OSC 0) before SGR.
    const text = body
      .replace(/\x1b\][012];[^\x07\x1b\r\n]*(?:\x07|\x1b\\)|\x1b\[[0-9;:]*m|\r\n\r/g, "")
      .replaceAll(" \x1b[K", "").replaceAll(" \r", "");
    const matches = (previous: string) => {
      const repaint = previous + echo;
      return text.startsWith(repaint) && this.typed.startsWith(text.slice(repaint.length));
    };
    const match = this.lines.find(line => matches(line.text) || matches(line.unpadded));
    if (!match?.marker || match.marker.isDisposed) return;
    // Readline may repeatedly move up by the *original* wrap count.
    // Clear each physical prompt row, even when the next grid is wider.
    const b = this.term.buffer.active;
    const up = b.baseY + b.cursorY - match.marker.line;
    if (b.type !== "normal" || up < 0 || up > b.cursorY) return;
    const down = Math.min(match.below, this.term.rows - b.cursorY - 1);
    const start = erase + "\x1b[B\x1b[K".repeat(down) + "\x1b[A\x1b[K".repeat(up + down);
    const tail = body.endsWith(softBreak) ? softBreak : "";
    const fixed = body.slice(0, body.length - tail.length).replaceAll(softBreak, "");
    this.pending = new TextEncoder().encode(start + fixed + tail + (move.startsWith("\r\x08") ? "" : move));
  }
}
