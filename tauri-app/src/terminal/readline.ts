import type { Terminal } from "@xterm/xterm";

// Bash 5.1 / Readline 8.1 may insert CR LF CR at the *old* prompt wrap
// during SIGWINCH. xterm already wraps at its new width, so this creates
// a second line break. Only unwrap an exact repaint of the editable line.
// Do not guess from '$', colors, paths or the language of the prompt.
function currentLine(term: Terminal): string {
  const b = term.buffer.active;
  if (b.type !== "normal" || !term.modes.bracketedPasteMode) return "";
  const end = b.baseY + b.cursorY;
  let start = end;
  while (start > b.baseY && b.getLine(start)?.isWrapped) start--;
  if (b.getLine(start)?.isWrapped || b.getLine(end + 1)?.isWrapped) return "";
  let text = "";
  for (let i = start; i <= end; i++) text += b.getLine(i)?.translateToString(true) ?? "";
  return text;
}

const erase = "\r\x1b[K";
const softBreak = "\r\n\r";

export class ReadlineRedraw {
  private line = "";
  private pending = new Uint8Array(0);
  private timeout?: number;

  constructor(private term: Terminal) {}

  beforeResize() {
    this.flush();
    this.line = currentLine(this.term);
    if (this.line) this.timeout = window.setTimeout(() => this.flush(), 250);
  }

  flush() {
    window.clearTimeout(this.timeout);
    this.line = "";
    if (this.pending.length) {
      this.term.write(this.pending);
      this.pending = new Uint8Array(0);
    }
  }

  write(bytes: Uint8Array) {
    if (!this.line) {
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
    const raw = new TextDecoder().decode(data);
    const prefix = raw.match(/^\r\x1b\[K(?:\x1b\[A)*/)?.[0];
    const body = raw.slice(prefix?.length ?? 0);
    // A default Ubuntu prompt may set the window title (OSC 0) before SGR.
    const text = body.replace(/\x1b\][012];[^\x07\x1b\r\n]*(?:\x07|\x1b\\)|\x1b\[[0-9;:]*m|\r\n\r/g, "");
    if (prefix && text === this.line && !raw.includes("\ufffd") && body.includes(softBreak)) {
      // At the right margin Readline may explicitly advance the cursor.
      // Leave that final advance and all color codes intact.
      const tail = body.endsWith(softBreak) ? softBreak : "";
      const fixed = body.slice(0, body.length - tail.length).replaceAll(softBreak, "");
      this.pending = new TextEncoder().encode(prefix + fixed + tail);
    } else if (erase.startsWith(raw) || (prefix && text !== this.line)) {
      // Wait briefly for a split redraw. Do not keep extending the deadline
      // when a program starts streaming unrelated output.
      if (firstChunk) {
        window.clearTimeout(this.timeout);
        this.timeout = window.setTimeout(() => this.flush(), 24);
      }
      return;
    }
    this.flush();
  }
}
