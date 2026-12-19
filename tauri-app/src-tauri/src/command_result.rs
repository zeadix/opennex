//! A command is only a candidate until the same interactive shell reports
//! its result. The signal is private to this PTY, not a match on error text.
use super::{history_input::LineBuf, platform, private_command};
use portable_pty::CommandBuilder;
use std::sync::Mutex;

pub struct Capture {
    pub input: Mutex<Input>,
    pub changed: tokio::sync::watch::Sender<()>,
    // Keep startup files alive until the shell has sourced them.
    _startup: Option<tempfile::TempDir>,
}

#[derive(Default)]
pub struct Input {
    line: LineBuf,
    reports: bool,
    waiting: bool,
    candidate: Option<String>,
    running_since: Option<u64>,
    foreground_seen: bool,
    interrupted: Option<std::time::Instant>,
    closed: bool,
}

impl Input {
    pub fn observe_foreground(&mut self) {
        self.foreground_seen = self.candidate.is_some();
    }

    // Only expose a candidate once a stable foreground process confirms
    // the launch. Keep it out of persisted history and autocomplete.
    pub fn mark_running(&mut self) -> bool {
        if self.candidate.is_none() || self.running_since.is_some() {
            return false;
        }
        self.observe_foreground();
        self.running_since = Some(super::unix_ms());
        true
    }

    pub fn running(&self) -> Option<(&str, u64)> {
        Some((self.candidate.as_deref()?, self.running_since?))
    }

    pub fn close(&mut self) {
        self.running_since = None;
        self.closed = true;
        self.line.clear();
        self.candidate = None;
    }

    pub fn submit(&mut self, input: &[u8], prompt: bool, mut record: impl FnMut(String)) {
        if self.closed {
            return;
        }
        // Once a child has taken the foreground, Ctrl+C stops a launched
        // program. At a prompt it cancels an unsubmitted line instead.
        if self.foreground_seen {
            if input == b"\x03" {
                self.interrupted = Some(std::time::Instant::now());
            }
            return;
        }
        if input.contains(&3) {
            self.waiting = false;
            self.candidate = None;
        }
        if !prompt {
            self.line.clear();
            return;
        }
        let (lines, returns) = self.line.feed(input);
        if !self.reports {
            // Unknown shell / user profile replaced our integration.
            for line in lines {
                record(line);
            }
            return;
        }
        if returns == 0 || (!self.waiting && lines.is_empty()) {
            return;
        }
        // Additional input before the next prompt may be a continuation or
        // stdin to a running program. Never associate it with another result.
        self.candidate = if self.waiting || returns != 1 || input.contains(&3) {
            None
        } else {
            lines
                .into_iter()
                .next()
                .filter(|s| !private_command(s) && !s.starts_with('#'))
        };
        self.waiting = true;
    }

    pub fn finish(&mut self, status: u32) -> Option<String> {
        // POSIX SIGINT, generic failure from PowerShell / Python handlers,
        // and Windows STATUS_CONTROL_C_EXIT require an observed user stop.
        let stopped = self.interrupted.take().is_some_and(|sent| {
            matches!(status, 130 | 0xc000013a)
                || (status == 1 && sent.elapsed() <= std::time::Duration::from_secs(2))
        });
        self.foreground_seen = false;
        self.running_since = None;
        self.reports = true;
        self.waiting = false;
        self.candidate
            .take()
            .filter(|_| (status == 0 || stopped) && !self.closed)
    }
}

impl Capture {
    pub fn install(cmd: &mut CommandBuilder, program: &str, args: &[String]) -> (Self, Marker) {
        let marker = Marker::new();
        let startup = install_hook(cmd, program, args, &marker.tag);
        (
            Self {
                input: Mutex::default(),
                changed: tokio::sync::watch::channel(()).0,
                _startup: startup,
            },
            marker,
        )
    }
}

// Preserve normal shell startup and never append a probe to a user's input.
// Only profiles launched as interactive shells may receive a prompt hook.
fn install_hook(
    cmd: &mut CommandBuilder,
    program: &str,
    args: &[String],
    tag: &str,
) -> Option<tempfile::TempDir> {
    if !args.iter().all(|a| {
        matches!(
            a.as_str(),
            "-l" | "--login" | "-i" | "--norc" | "--noprofile" | "-NoLogo" | "-NoProfile"
        )
    }) {
        return None;
    }
    let fmt = format!(r"\033]6973;{tag};%s\007");
    match platform::file_stem(program).as_str() {
        "bash" => {
            if std::env::var_os("PROMPT_COMMAND").is_none() {
                cmd.env(
                    "PROMPT_COMMAND",
                    format!(
                        "builtin printf '{fmt}' \"$?\"; export -n PROMPT_COMMAND\n{}",
                        include_str!("bash-prompt.sh")
                            .trim_end()
                            .replace("\r\n", "\n")
                    ),
                );
            }
        }
        "zsh" | "sh" | "dash" | "ash" => {
            let dir = tempfile::Builder::new()
                .prefix("opennex-shell-")
                .tempdir()
                .ok()?;
            let zsh = platform::file_stem(program) == "zsh";
            let (key, file) = if zsh {
                ("ZDOTDIR", ".zshenv")
            } else {
                ("ENV", "init.sh")
            };
            let path = dir.path().join(file);
            let mut script = if let Some(prev) = std::env::var_os(key) {
                cmd.env("OPENNEX_PREV_INIT", prev);
                format!("{key}=\"$OPENNEX_PREV_INIT\"; export {key}; unset OPENNEX_PREV_INIT\n")
            } else {
                format!("unset {key}\n")
            };
            if zsh {
                script.push_str(
                    r#"[ ! -r "${ZDOTDIR-$HOME}/.zshenv" ] || source "${ZDOTDIR-$HOME}/.zshenv"
_opennex_result() { builtin printf 'FORMAT' "$?" }
precmd_functions=(_opennex_result "${precmd_functions[@]}")
"#
                    .replace("FORMAT", &fmt)
                    .as_str(),
                );
            } else {
                script.push_str(
                    r#"if [ -n "${ENV-}" ] && [ -r "$ENV" ]; then . "$ENV"; fi
PS1='$(printf '\''FORMAT'\'' "$?")'"${PS1-}"
"#
                    .replace("FORMAT", &fmt)
                    .as_str(),
                );
            }
            std::fs::write(&path, script).ok()?;
            cmd.env(key, if zsh { dir.path() } else { path.as_path() });
            return Some(dir);
        }
        "fish" => {
            cmd.arg("--init-command");
            cmd.arg(format!("function __opennex_result --on-event fish_postexec; builtin printf '{fmt}' $status; end; builtin printf '{fmt}' 0"));
        }
        "pwsh" | "powershell" => {
            cmd.arg("-NoExit");
            cmd.arg("-Command");
            cmd.arg(r#"$global:__OpenNexPrompt = $function:prompt; function global:prompt { $ok = $?; [Console]::Write(('{0}]6973;TAG;{1}{2}' -f [char]27,[int](!$ok),[char]7)); & $global:__OpenNexPrompt }"#.replace("TAG",tag));
        }
        _ => {}
    }
    None
}

// OSC can be split at any byte boundary. Strip only our own short frames
// before scrollback, mobile clients and xterm see them.
pub struct Marker {
    tag: String,
    prefix: Vec<u8>,
    tail: Vec<u8>,
}
impl Marker {
    pub fn new() -> Self {
        let tag = uuid::Uuid::new_v4().simple().to_string();
        Self {
            prefix: format!("\x1b]6973;{tag};").into_bytes(),
            tag,
            tail: Vec::new(),
        }
    }
    pub fn filter(&mut self, bytes: &[u8], mut finish: impl FnMut(u32)) -> Vec<u8> {
        let mut out = Vec::with_capacity(bytes.len());
        for &b in bytes {
            if self.tail.is_empty() && b != 27 {
                out.push(b);
                continue;
            }
            if b == 27 {
                out.append(&mut self.tail);
            }
            self.tail.push(b);
            let len = self.tail.len();
            if len <= self.prefix.len() {
                if !self.prefix.starts_with(&self.tail) {
                    out.append(&mut self.tail);
                }
            } else if b == 7 {
                let status = &self.tail[self.prefix.len()..len - 1];
                if status.is_empty() {
                    out.append(&mut self.tail);
                } else {
                    finish(
                        std::str::from_utf8(status)
                            .ok()
                            .and_then(|s| s.parse().ok())
                            .unwrap_or(u32::MAX),
                    );
                    self.tail.clear();
                }
            } else if !b.is_ascii_digit() || len > self.prefix.len() + 10 {
                out.append(&mut self.tail);
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_survive_splits_without_changing_terminal_output() {
        let mut marker = Marker::new();
        let bytes = format!(
            "\x1b[32m中文\x1b]6973;{};127\x07\x1b]6973;{};0\x07\x1b[0m",
            marker.tag, marker.tag
        );
        for i in 0..=bytes.len() {
            let mut results = Vec::new();
            let mut output = marker.filter(&bytes.as_bytes()[..i], |ok| results.push(ok));
            output.extend(marker.filter(&bytes.as_bytes()[i..], |ok| results.push(ok)));
            assert_eq!(output, "\x1b[32m中文\x1b[0m".as_bytes());
            assert_eq!(results, [127, 0]);
        }
    }

    #[test]
    fn unknown_result_uses_legacy_capture_and_known_result_waits() {
        let mut input = Input::default();
        let mut saved = Vec::new();
        input.submit(b"unknown\r", true, |s| saved.push(s));
        assert_eq!(saved, ["unknown"]);
        assert_eq!(input.finish(0), None);
        input.submit(b"false\r", true, |_| panic!("early write"));
        assert_eq!(input.finish(1), None);
        input.submit(b"echo ok\r", true, |_| panic!("early write"));
        assert_eq!(input.finish(0).as_deref(), Some("echo ok"));
        assert_eq!(input.finish(0), None);
        for cmd in [
            "API_KEY=test\r",
            " echo private\r",
            "first\rsecond\r",
            "\x1b[A\r",
            "\r",
        ] {
            input.submit(cmd.as_bytes(), true, |_| panic!("early write"));
            assert_eq!(input.finish(0), None);
        }
        input.submit(b"sleep 5\r", true, |_| panic!());
        input.submit(b"\x03", false, |_| panic!());
        assert_eq!(input.finish(0), None);
        input.submit(b"pwd\r", true, |_| panic!());
        input.close();
        assert_eq!(input.finish(0), None);
    }

    #[test]
    fn interrupt_only_keeps_an_observed_launch() {
        let mut input = Input::default();
        input.finish(0);
        let cmd = "python3 viewer.py target/dev/check/model.xml";
        for status in [130, 1, 0xc000013a, 0, 127] {
            input.submit(
                format!("\x1b[200~{cmd}\x1b[201~\r").as_bytes(),
                true,
                |_| panic!(),
            );
            input.observe_foreground();
            input.submit(b"\x03", false, |_| panic!());
            assert_eq!(
                input.finish(status).as_deref(),
                (status != 127).then_some(cmd)
            );
            assert_eq!(input.finish(0), None);
        }
        for line in [
            "unfinished\x03",
            "echo '\r\x03",
            "API_KEY=test\r",
            "no_such_cmd\r",
        ] {
            input.submit(line.as_bytes(), true, |_| panic!());
            input.submit(b"\x03", true, |_| panic!());
            assert_eq!(input.finish(130), None);
        }
        input.submit(b"false\r", true, |_| panic!());
        input.observe_foreground();
        assert_eq!(input.finish(1), None);
    }

    #[test]
    fn running_command_is_visible_until_its_actual_result() {
        let id = "running-history-test";
        let cmd = "python3 viewer.py target/dev/check/model.xml";
        let mut input = Input::default();
        input.finish(0);
        for success in [true, false] {
            let pasted = format!("\x1b[200~{cmd}\x1b[201~\r");
            for chunk in pasted.as_bytes().chunks(3) {
                input.submit(chunk, true, |_| panic!("early write"));
            }
            assert!(input.running().is_none());
            assert!(input.mark_running());
            assert!(!input.mark_running());
            let rows = crate::history_rows(id, input.running());
            assert_eq!(rows.len(), 1);
            assert_eq!(rows[0]["cmd"], cmd);
            assert_eq!(rows[0]["running"], true);
            assert_eq!(rows[0]["hits"], if success { 0 } else { 1 });
            input.submit(b"stdin\r", false, |_| panic!("stdin recorded"));
            if let Some(line) = input.finish(u32::from(!success)) {
                crate::history().lock().unwrap().record(id, line);
            }
            assert!(input.running().is_none());
            let saved = crate::history_rows(id, None);
            assert_eq!(saved.len(), 1);
            assert_eq!(saved[0]["cmd"], cmd);
            assert_eq!(saved[0]["hits"], 1);
        }
        crate::history().lock().unwrap().remove_session(id);
        input.submit(b"export API_KEY=test\r", true, |_| panic!());
        assert!(!input.mark_running());
    }

    #[test]
    fn pasted_commands_wait_for_enter_and_shell_result() {
        let mut input = Input::default();
        input.finish(0);
        for b in "\x1b[<65;50;44M\x1b[Iec\x1b[12;43Rho \x1b[200~中文\x1b[201~\x1b[O".bytes() {
            input.submit(&[b], true, |_| panic!("premature write"));
        }
        assert!(!input.waiting);
        input.submit(b"\r", true, |_| panic!());
        assert_eq!(input.finish(0).as_deref(), Some("echo 中文"));
        for (text, success, expected) in [
            ("\x1b[200~pwd\r\x1b[201~\r", true, Some("pwd")),
            ("\x1b[200~false\x1b[201~\r", false, None),
            ("\x1b[200~echo ok\rsecond\x1b[201~\r", true, None),
            ("\x1b[200~export API_KEY=test\x1b[201~\r", true, None),
            ("\x1b[200~ echo hidden\x1b[201~\r", true, None),
            ("\x1b[A\r", true, None),
            ("\x1b[<0;18;23m\r", true, None),
            ("git status\r", true, Some("git status")),
        ] {
            input.submit(text.as_bytes(), true, |_| panic!());
            assert_eq!(input.finish(u32::from(!success)).as_deref(), expected);
        }
    }

    #[test]
    fn fallback_capture_ignores_paste_delimiters_and_damaged_lines() {
        let mut input = Input::default();
        let mut saved = vec![];
        for text in [
            "git \x1b[200~status\x1b[201~\r",
            "\x1b[200~one\rsecret\rthree\x1b[201~\r",
            "echo 错\x7f好\r",
            "echo \x1b[Dedit\r",
            "\x1b[200~cancel\x1b[201~\x03ls\r",
        ] {
            input.submit(text.as_bytes(), true, |cmd| saved.push(cmd));
        }
        input.submit(b"echo \xe4\xb8\r", true, |_| panic!("invalid UTF-8"));
        input.submit(b"\x1b[200~private\x1b[201~\r", false, |_| {
            panic!("not a prompt")
        });
        assert_eq!(saved, ["git status", "echo 好", "ls"]);
    }

    #[test]
    fn old_control_tails_are_distinct_from_shell_expressions() {
        use crate::history_input::legacy_artifact;
        for text in ["[A", "[<65;50;44M", "[<0;18;27do it", "[201~", "[C损坏�"] {
            assert!(legacy_artifact(text));
        }
        for text in [
            "[ -e foo ]",
            "[[ -f x ]]",
            "[ABC]*",
            "echo '[201~'",
            "echo 中文",
        ] {
            assert!(!legacy_artifact(text));
        }
    }

    #[cfg(unix)]
    #[test]
    fn interactive_shells_only_commit_success_and_preserve_exit_code() {
        use crate::{history, spawn_pty, SessionMap};
        use std::sync::Arc;
        use std::time::{Duration, Instant};
        let pwsh = std::env::var("OPENNEX_TEST_PWSH").unwrap_or_else(|_| "/usr/bin/pwsh".into());
        for (prog, opts) in [
            ("/bin/bash", vec!["--noprofile", "--norc"]),
            ("/bin/sh", vec![]),
            ("/bin/dash", vec!["-l"]),
            ("/bin/zsh", vec![]),
            ("/usr/bin/fish", vec![]),
            (pwsh.as_str(), vec!["-NoProfile"]),
        ] {
            if !std::path::Path::new(prog).is_file() {
                continue;
            }
            eprintln!("Testing interactive shell: {prog}");
            let id = format!("result-{prog}");
            let sessions: Arc<SessionMap> = Arc::default();
            let command = std::iter::once(prog)
                .chain(opts)
                .map(String::from)
                .collect();
            spawn_pty(
                id.clone(),
                1,
                prog.into(),
                sessions.clone(),
                100,
                30,
                Some(command),
                None,
                None,
            )
            .unwrap();
            let s = sessions.get(&id).unwrap();
            // In this headless PTY there is no xterm.js to answer PSReadLine's
            // cursor position queries. Respond to each request once, even if
            // the escape sequence was split across reader chunks.
            let cursor = std::cell::Cell::new(0);
            let wait = |check: &dyn Fn() -> bool| {
                let until = Instant::now() + Duration::from_secs(10);
                while !check() {
                    assert!(Instant::now() < until, "shell response timeout: {prog}");
                    let output = s.scrollback.lock().unwrap();
                    let requests = output[cursor.get()..]
                        .windows(4)
                        .filter(|w| *w == b"\x1b[6n")
                        .count();
                    cursor.set(output.len().saturating_sub(3));
                    drop(output);
                    for _ in 0..requests {
                        let report = b"\x1b[1;1R";
                        s.capture
                            .input
                            .lock()
                            .unwrap()
                            .submit(report, true, |_| panic!("cursor report recorded"));
                        s.writer.lock().unwrap().write_all(report).unwrap();
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
            };
            wait(&|| s.capture.input.lock().unwrap().reports);
            let submit = |line: &str| {
                let bytes = format!("{line}\r");
                let mut writer = s.writer.lock().unwrap();
                s.capture
                    .input
                    .lock()
                    .unwrap()
                    .submit(bytes.as_bytes(), true, |_| panic!("premature history"));
                writer.write_all(bytes.as_bytes()).unwrap();
                writer.flush().unwrap();
            };
            let done = || wait(&|| !s.capture.input.lock().unwrap().waiting);
            for line in ["opennex_nosuchcmd_2276", "cd /nonexistent_opennex_2276"] {
                submit(line);
                done();
                assert!(
                    history().lock().unwrap().get(&id).is_empty(),
                    "failed: {prog} {line}"
                );
            }
            if prog != pwsh {
                submit("false");
                done();
                assert!(history().lock().unwrap().get(&id).is_empty());
                if prog != "/usr/bin/fish" {
                    submit("test $? -eq 1");
                    done();
                    assert_eq!(
                        history().lock().unwrap().get(&id).len(),
                        1,
                        "$? changed in {prog}"
                    );
                    // The previous test succeeded, so the same command now fails.
                    submit("test $? -eq 1");
                    done();
                    assert_eq!(history().lock().unwrap().get(&id)[0].hits, 1);
                }
                submit("sleep 0.15");
                assert!(history()
                    .lock()
                    .unwrap()
                    .get(&id)
                    .iter()
                    .all(|e| e.cmd != "sleep 0.15"));
                done();
                assert_eq!(history().lock().unwrap().get(&id)[0].cmd, "sleep 0.15");
            }
            for _ in 0..2 {
                submit("pwd");
                done();
            }
            if prog == "/bin/bash" {
                // xterm sends delimiters only after the shell enables mode 2004.
                // The Bash shipped with macOS uses an older Readline without it.
                let bracketed = s
                    .scrollback
                    .lock()
                    .unwrap()
                    .windows(8)
                    .any(|w| w == b"\x1b[?2004h");
                for command in ["echo 中文", "false"] {
                    if bracketed {
                        submit(&format!("\x1b[200~{command}\x1b[201~"));
                    } else {
                        submit(command);
                    }
                    done();
                    let latest = history().lock().unwrap().get(&id)[0].cmd.clone();
                    assert_eq!(
                        latest, "echo 中文",
                        "bracketed={bracketed}, command={command}"
                    );
                }
                // Verify a real foreground process with the shell's own
                // bracketed-paste mode and wait for the prompt after Ctrl+C.
                crate::spawn_fg_poller(sessions.clone());
                let cmd = "sleep 30";
                if bracketed {
                    submit(&format!("\x1b[200~{cmd}\x1b[201~"));
                } else {
                    submit(cmd);
                }
                wait(&|| s.capture.input.lock().unwrap().running().is_some());
                assert!(!history()
                    .lock()
                    .unwrap()
                    .get(&id)
                    .iter()
                    .any(|r| r.cmd == cmd));
                s.capture
                    .input
                    .lock()
                    .unwrap()
                    .submit(b"\x03", false, |_| panic!());
                s.writer.lock().unwrap().write_all(b"\x03").unwrap();
                done();
                assert_eq!(history().lock().unwrap().get(&id)[0].cmd, cmd);
                // The stock coloured prompt wraps twice at this width.
                // Verify the installed hook (including the Bash dollar escape)
                // and the actual bytes echoed by Readline, before rendering.
                assert!(s.resize_grid(33, 18));
                submit(
                    r"PS1='\[\e[32m\]user0000000@test-Victus-by-HP-Gaming-Laptop-16-r0xxx\[\e[0m\]:\[\e[34m\]~/proj/my/mvditor\[\e[0m\]\$ '",
                );
                done();
                wait(&|| {
                    let bytes = s.scrollback.lock().unwrap();
                    bytes.ends_with(b"\n$ ") || bytes.ends_with(b"\n# ")
                });
                s.writer.lock().unwrap().write_all(b"312").unwrap();
                wait(&|| s.scrollback.lock().unwrap().ends_with(b"312"));
            }
            let store = history().lock().unwrap();
            let row = store.get(&id).iter().find(|row| row.cmd == "pwd").unwrap();
            assert_eq!(row.cmd, "pwd");
            assert_eq!(row.hits, 2);
            drop(store);
            assert!(!String::from_utf8_lossy(&s.scrollback.lock().unwrap()).contains("]6973;"));
            let _ = s.killer.lock().unwrap().kill();
            sessions.remove(&id);
            eprintln!("PASS {prog}");
        }
    }
}
