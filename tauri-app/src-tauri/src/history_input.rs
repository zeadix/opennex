//! Decode a copy of PTY input for history only. Never change the bytes sent to the shell.
#[derive(Default)]
pub(super) struct LineBuf {
    bytes: Vec<u8>,
    escape: Vec<u8>,
    paste: bool,
    trailing_break: bool,
    skip: bool,
}

// Non-editing reports sent by the emulator. PSReadLine requests the
// cursor position between keystrokes, including during normal typing.
fn terminal_report(seq: &[u8]) -> bool {
    let (params, count) = match seq {
        [b'[', b'<', params @ .., b'M' | b'm'] => (params, 3),
        [b'[', params @ .., b'R'] => (params, 2),
        _ => return false,
    };
    let mut fields = params.split(|&b| b == b';');
    (0..count).all(|_| {
        fields
            .next()
            .is_some_and(|v| !v.is_empty() && v.iter().all(u8::is_ascii_digit))
    }) && fields.next().is_none()
}

// Older versions discarded ESC and retained the tail. Hide only legacy rows
// at read time. Never execute, rewrite or infer a command from a damaged tail.
pub(super) fn legacy_artifact(cmd: &str) -> bool {
    let bytes = cmd.as_bytes();
    // Backspacing in an old session could also remove the final M/m.
    let mouse = cmd.strip_prefix("[<").is_some_and(|params| {
        let mut fields = params.splitn(3, ';');
        (0..2).all(|_| {
            fields
                .next()
                .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
        }) && fields
            .next()
            .is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()))
    });
    mouse
        || cmd.starts_with("[200~")
        || cmd.starts_with("[201~")
        || (matches!(bytes, [b'[', b'A'..=b'D' | b'H' | b'F', ..]) && !cmd.contains(']'))
        || cmd.contains('\u{fffd}')
}

impl LineBuf {
    pub(super) fn clear(&mut self) {
        self.bytes.clear();
        self.escape.clear();
        self.skip = false;
        self.paste = false;
        self.trailing_break = false;
    }

    fn discard(&mut self) {
        self.bytes.clear();
        self.skip = true;
    }

    // An escape sequence and even a single UTF-8 character can span WS frames.
    fn control(&mut self, b: u8) {
        if self.escape.len() == 1 && b == b'[' {
            self.escape.push(b);
            return;
        }
        if self.escape.len() >= 2 && (0x20..=0x3f).contains(&b) && self.escape.len() < 48 {
            self.escape.push(b);
            return;
        }
        self.escape.push(b);
        match &self.escape[1..] {
            b"[200~" if !self.paste => self.paste = true,
            b"[201~" if self.paste => self.paste = false,
            b"[I" | b"[O" if !self.paste => {}
            seq if !self.paste && terminal_report(seq) => {}
            // Arrow keys, completion and other edits can change the real line.
            _ => self.discard(),
        }
        self.escape.clear();
    }

    // Count only submit keys outside bracketed paste, not pasted line breaks.
    pub(super) fn feed(&mut self, input: &[u8]) -> (Vec<String>, usize) {
        let mut lines = Vec::new();
        let mut returns = 0;
        for &b in input {
            if b == 0x1b {
                if !self.escape.is_empty() {
                    self.discard();
                    self.escape.clear();
                }
                self.escape.push(b);
            } else if self.paste && b < 0x20 && !matches!(b, b'\r' | b'\n') {
                self.discard();
                self.escape.clear();
            } else if matches!(b, b'\r' | b'\n') {
                if self.paste {
                    // A trailing newline is common when copying from a document.
                    // Further text means a multiline block with ambiguous results.
                    self.trailing_break = true;
                    self.escape.clear();
                    continue;
                }
                returns += 1;
                if !self.skip && self.escape.is_empty() {
                    if let Ok(text) = std::str::from_utf8(&self.bytes) {
                        let line = text.trim_end();
                        if !line.is_empty() {
                            lines.push(line.to_owned());
                        }
                    }
                }
                self.clear();
            } else if !self.escape.is_empty() {
                self.control(b);
            } else if !self.paste && matches!(b, 0x03 | 0x15) {
                self.clear();
            } else if !self.skip {
                match b {
                    _ if self.trailing_break => self.discard(),
                    0x7f | 0x08 if !self.paste => {
                        while self.bytes.pop().is_some_and(|b| b & 0xc0 == 0x80) {}
                    }
                    0..=0x1f | 0x7f => self.discard(),
                    _ if self.bytes.len() >= 16384 => self.discard(),
                    _ => self.bytes.push(b),
                }
            }
        }
        (lines, returns)
    }
}
