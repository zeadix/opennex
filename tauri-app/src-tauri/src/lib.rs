//! OpenNex Tauri shell — PTY sessions + local WebSocket byte pump.
//!
//! Architecture (VS Code model): the frontend owns the VT parser and
//! renderer (xterm.js + WebGL addon). The Rust side only spawns PTYs
//! and pumps RAW bytes both ways over a localhost WebSocket — no VT
//! parsing here, minimal latency, no per-cell serialization.

mod activity;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Query, State};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::get;
use axum::Json;
use axum::Router;
use portable_pty::native_pty_system;
use portable_pty::{CommandBuilder, MasterPty, PtySize};
use serde_json::json;
use std::collections::HashMap;
use std::sync::atomic::AtomicU64;
use std::sync::OnceLock as StdOnceLock;
use std::sync::{Arc, Mutex, OnceLock};
use tokio::sync::mpsc;
static SYS: StdOnceLock<Mutex<sysinfo::System>> = StdOnceLock::new();

/// 终端的前台状态(后端权威)。
///
/// 「自动匹配 / 指令历史」只应在 shell 提示符下生效,而判断依据必须由
/// 后端持有:PTY 会话归后端所有,前端切换工作空间时会重建 xterm、只回放
/// 滚动缓冲尾部——程序跑久了,开头的备用屏幕切换序列早被挤出去,靠前端
/// 自己嗅探输出序列必然丢状态。前端每次挂载都从这里取当前值,变化时由
/// 后端推送(WebSocket 文本控制帧 `{"type":"ptyState",...}`)。
#[derive(Clone, PartialEq, Eq, Debug, serde::Serialize)]
pub struct PtyState {
    /// 备用屏幕(全屏 TUI:opencode / vim / htop…)是否激活
    pub alt_screen: bool,
    /// shell 自身是否在前台进程组(= 用户正对着 shell 提示符)。
    /// 有任何子进程占着前台(无论是否切屏:python REPL、claude 等)即为
    /// false。无法判定前台进程组的平台(Windows)恒为 true。
    pub shell_foreground: bool,
    /// 稳定前台程序名(标签自动命名用)。空串 = shell 在前台 / 程序尚
    /// 不够稳定(见 spawn_fg_poller 的 1.5s 窗口) / 平台不支持。
    #[serde(default)]
    pub fg_name: String,
}

impl PtyState {
    /// 自动匹配与指令历史只应在这个状态下生效。
    fn at_prompt(&self) -> bool {
        self.shell_foreground && !self.alt_screen
    }

    /// 发给前端的状态帧(WebSocket 文本帧)。
    fn frame(&self) -> String {
        json!({
            "type": "ptyState",
            "alt": self.alt_screen,
            "fgShell": self.shell_foreground,
            "atPrompt": self.at_prompt(),
            "fgName": self.fg_name,
        })
        .to_string()
    }
}

/// 会话前台状态的持有者。读取走无锁原子量(输入热路径要用),更新经
/// `update` 串行化——两个写者(输出泵、前台轮询)交错时推送的快照才一致。
struct PtyFlags {
    update: Mutex<()>,
    alt_screen: std::sync::atomic::AtomicBool,
    shell_fg: std::sync::atomic::AtomicBool,
    /// 稳定前台程序名(标签自动命名);空串 = 无。
    fg_name: Mutex<String>,
    /// 状态变化推给所有已连接的前端。
    tx: tokio::sync::broadcast::Sender<PtyState>,
}

impl Default for PtyFlags {
    fn default() -> Self {
        let (tx, _) = tokio::sync::broadcast::channel(16);
        Self {
            update: Mutex::new(()),
            alt_screen: std::sync::atomic::AtomicBool::new(false),
            shell_fg: std::sync::atomic::AtomicBool::new(true),
            fg_name: Mutex::new(String::new()),
            tx,
        }
    }
}

impl PtyFlags {
    fn new() -> Self {
        Self::default()
    }

    fn snapshot(&self) -> PtyState {
        use std::sync::atomic::Ordering::Relaxed;
        PtyState {
            alt_screen: self.alt_screen.load(Relaxed),
            shell_foreground: self.shell_fg.load(Relaxed),
            fg_name: self.fg_name.lock().unwrap().clone(),
        }
    }

    /// 是否正对着 shell 提示符(热路径:无锁读)。
    fn at_prompt(&self) -> bool {
        use std::sync::atomic::Ordering::Relaxed;
        self.shell_fg.load(Relaxed) && !self.alt_screen.load(Relaxed)
    }

    fn set_alt_screen(&self, v: bool) {
        use std::sync::atomic::Ordering::Relaxed;
        self.change(|f| f.alt_screen.store(v, Relaxed));
    }

    fn set_shell_fg(&self, v: bool) {
        use std::sync::atomic::Ordering::Relaxed;
        self.change(|f| f.shell_fg.store(v, Relaxed));
    }

    fn set_fg_name(&self, v: String) {
        self.change(|f| *f.fg_name.lock().unwrap() = v);
    }

    /// 串行化更新;状态确有变化时才推送。
    fn change(&self, apply: impl FnOnce(&Self)) {
        let _guard = self.update.lock().unwrap();
        let before = self.snapshot();
        apply(self);
        let after = self.snapshot();
        if after != before {
            let _ = self.tx.send(after);
        }
    }
}

/// 备用屏幕进/出的流式扫描器。
///
/// 只认真正的 DEC 私有模式切换——`CSI ? Ps h/l` 且 Ps 含 1049/1047/47:
/// - 与真实终端的词法规则一致:任何 ESC 都终止 OSC/DCS 等字符串,
///   所以「字符串里夹着一条切换序列」在真实终端里同样是切换——本扫描器
///   与前端 xterm 的判定因此总是一致;
/// - 解析状态跨读取块保留,序列被拆在两块里也能识别;
/// - 一条序列带多个参数(`CSI ?1000;1006;1049h`)同样识别;
/// - 按数值比对参数,`1047` 不会被当成 `47`。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Scan {
    Ground,
    Escape,
    Intermediate,
    Csi,
}

#[derive(Debug)]
struct AltScreenScanner {
    state: Scan,
    /// CSI 序列已收集的参数/中间字节(有界,超长即截断)
    csi: Vec<u8>,
}

impl Default for AltScreenScanner {
    fn default() -> Self {
        Self {
            state: Scan::Ground,
            csi: Vec::new(),
        }
    }
}

impl AltScreenScanner {
    fn new() -> Self {
        Self::default()
    }

    /// 喂入一块输出;返回这一块里最后一次备用屏幕切换(进入 = true)。
    fn feed(&mut self, bytes: &[u8]) -> Option<bool> {
        let mut last = None;
        for &b in bytes {
            if let Some(v) = self.byte(b) {
                last = Some(v);
            }
        }
        last
    }

    fn byte(&mut self, b: u8) -> Option<bool> {
        use Scan::*;
        match self.state {
            Ground => {
                if b == 0x1b {
                    self.state = Escape;
                }
            }
            Escape => match b {
                b'[' => {
                    self.state = Csi;
                    self.csi.clear();
                }
                0x20..=0x2f => self.state = Intermediate,
                0x1b => {}
                // C0 控制字符在序列内执行,不打断序列
                0x00..=0x1f => {}
                // 其余(含 ST 的 `\`):分发后回到地面态
                _ => self.state = Ground,
            },
            Intermediate => match b {
                0x20..=0x2f => {}
                0x1b => self.state = Escape,
                _ => self.state = Ground,
            },
            Csi => match b {
                0x40..=0x7e => {
                    self.state = Ground;
                    return self.csi_switch(b);
                }
                0x1b => self.state = Escape,
                0x20..=0x3f => {
                    if self.csi.len() < 64 {
                        self.csi.push(b);
                    }
                }
                // C0 控制字符在序列内执行,不打断序列
                _ => {}
            },
        }
        None
    }

    /// CSI 序列收尾:`?` 开头、final 为 h/l、参数含 1049/1047/47 才算切换。
    fn csi_switch(&self, final_byte: u8) -> Option<bool> {
        if !matches!(final_byte, b'h' | b'l') {
            return None;
        }
        let params = self.csi.strip_prefix(b"?")?;
        let mut value: u32 = 0;
        let mut in_number = false;
        for &b in params {
            if b.is_ascii_digit() {
                value = (value * 10 + u32::from(b - b'0')).min(1_000_000);
                in_number = true;
            } else {
                if in_number && matches!(value, 1049 | 1047 | 47) {
                    return Some(final_byte == b'h');
                }
                value = 0;
                in_number = false;
            }
        }
        if in_number && matches!(value, 1049 | 1047 | 47) {
            return Some(final_byte == b'h');
        }
        None
    }
}

/// One live PTY session. The reader pump runs ONCE per session and
/// fans output out through `bcast`; `scrollback` replays to every new
/// attach. Sessions are DETACH-SAFE: a closed WebSocket (workspace
/// switch, layout change) keeps the shell running — only `close_session`
/// (tab close) ends it. `master` is kept for resizes; `kill` breaks the
/// blocking read loop on shutdown.
struct PtySession {
    /// Immutable owner: reattaching must never move a session between workspaces.
    workspace_id: u64,
    /// 本终端的稳定 id —— 历史指令按它键控(输出泵在锁外用它记录)。
    id: String,
    /// 子进程退出码(waiter 线程写入;pump 持有同一 Arc 读取,
    /// 本字段本体在结构体上无读——消除 dead_code 误报)
    #[allow(dead_code)]
    exit_status: Arc<Mutex<Option<String>>>,
    /// 前台状态(见 [`PtyState`]):输出泵写备用屏幕标志,前台轮询写
    /// shell 是否在前台;输入路径无锁读,变化时推给已连接的前端。
    flags: Arc<PtyFlags>,
    writer: Mutex<Box<dyn std::io::Write + Send>>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    killer: Mutex<Box<dyn portable_pty::ChildKiller + Send + Sync>>,
    kill: Arc<Mutex<bool>>,
    /// Shell child pid — root of this terminal's process tree for the
    /// resource monitor.
    pid: u32,
    /// Output fan-out; each attached WebSocket holds a Subscriber.
    bcast: tokio::sync::broadcast::Sender<Vec<u8>>,
    /// Capped tail of raw output bytes, replayed on (re)attach.
    scrollback: Arc<Mutex<Vec<u8>>>,
    /// Zero until the first submitted input; startup output never arms
    /// activity. Once armed, command output refreshes the activity clock.
    last_activity_ms: Arc<AtomicU64>,
}

/// Scrollback kept per session for reattach replay (~512KB of raw VT
/// bytes is plenty to rebuild the visible screen).
const SCROLLBACK_CAP: usize = 512 * 1024;

#[derive(Default)]
struct SessionMap {
    inner: Mutex<HashMap<String, Arc<PtySession>>>,
    order: Mutex<Vec<(String, String)>>, // (id, display name), insertion order
}

impl SessionMap {
    fn insert_named(&self, id: String, name: String, s: PtySession) {
        self.order.lock().unwrap().push((id.clone(), name));
        self.inner.lock().unwrap().insert(id, Arc::new(s));
    }
    /// Live sessions (id + display name) in insertion order — feeds the
    /// remote page's session picker.
    fn names(&self) -> Vec<serde_json::Value> {
        self.order
            .lock()
            .unwrap()
            .iter()
            .map(|(id, name)| json!({ "id": id, "name": name }))
            .collect()
    }
    fn get(&self, id: &str) -> Option<Arc<PtySession>> {
        self.inner.lock().unwrap().get(id).cloned()
    }
    fn remove(&self, id: &str) {
        self.inner.lock().unwrap().remove(id);
        self.order.lock().unwrap().retain(|(x, _)| x != id);
    }
}

struct AppState {
    sessions: Arc<SessionMap>,
}

static WS_PORT: OnceLock<u16> = OnceLock::new();

/// Random gate for the remote-control endpoints: the WS server must bind
/// 0.0.0.0 for LAN/WAN access, so every session-driving request must
/// carry this token (?k=...) from the QR'd URL.
static REMOTE_TOKEN: OnceLock<String> = OnceLock::new();
fn remote_token() -> &'static str {
    REMOTE_TOKEN.get().map(|s| s.as_str()).unwrap_or("")
}

/// Local remote-server port for the tunnel module (0 until the server
/// is up — callers treat that as "not ready").
pub fn ws_port_value() -> u16 {
    WS_PORT.get().copied().unwrap_or(0)
}

pub mod tunnel;

/// Remote-control page assets, embedded at compile time (zero network
/// dependencies at runtime — mirrors the egui build's approach).
const REMOTE_HTML: &[u8] = include_bytes!("../remote/remote.html");
const REMOTE_XTERM_JS: &[u8] = include_bytes!("../remote/xterm.js");
const REMOTE_XTERM_CSS: &[u8] = include_bytes!("../remote/xterm.css");
const REMOTE_FIT_JS: &[u8] = include_bytes!("../remote/fit.js");

/// Best-effort LAN IPv4 (UDP connect trick — no packets actually sent).
fn lan_ipv4() -> Option<String> {
    let s = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("8.8.8.8:80").ok()?;
    Some(s.local_addr().ok()?.ip().to_string())
}

/// Input history is deduplicated, ranked and capped within each workspace.
const HISTORY_CAP_DEFAULT: usize = 500;

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct HistEntry {
    id: u64,
    cmd: String,
    hits: u32,
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct WorkspaceHistory {
    entries: Vec<HistEntry>,
    cap: usize,
}

impl Default for WorkspaceHistory {
    fn default() -> Self {
        Self {
            entries: Vec::new(),
            cap: HISTORY_CAP_DEFAULT,
        }
    }
}

#[derive(Clone, Default, serde::Serialize, serde::Deserialize)]
struct HistoryStore {
    /// 历史按【终端】隔离:键 = session id(前端稳定的槽位号),
    /// 每个终端自己的历史;关闭终端即删除该键。
    sessions: HashMap<String, WorkspaceHistory>,
    next_id: u64,
}

/// 新终端历史的默认容量;设置里改容量 → 应用到全局默认与全部现有终端。
static HISTORY_CAP: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(HISTORY_CAP_DEFAULT);
fn history_cap() -> usize {
    HISTORY_CAP.load(std::sync::atomic::Ordering::Relaxed)
}

/// 历史指令落盘路径(setup 时解析;测试环境未设置 → 持久化 no-op)。
static HISTORY_PATH: OnceLock<std::path::PathBuf> = OnceLock::new();

static PERSIST_SERIAL: Mutex<()> = Mutex::new(());

/// 历史指令写盘:临时文件 + rename 原子替换。
/// 【在后台线程执行】——序列化+写盘曾在输入回车路径上同步执行,
/// 磁盘繁忙时每次回车加重数十毫秒延迟。调用方只付一次快照 clone。
fn persist_history_snapshot(store: &HistoryStore) {
    let Some(path) = HISTORY_PATH.get() else { return };
    let snapshot = store.clone();
    let path = path.clone();
    std::thread::spawn(move || {
        let _serial = PERSIST_SERIAL.lock().unwrap();
        if let Ok(json) = serde_json::to_string(&snapshot) {
            let tmp = path.with_extension("json.tmp");
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        }
    });
}

/// 退出前的同步落盘(兜底最后几条,避免后台线程被退出打断)。
fn persist_history_now() {
    let Some(path) = HISTORY_PATH.get() else { return };
    let json = {
        let store = history().lock().unwrap();
        match serde_json::to_string(&*store) {
            Ok(j) => j,
            Err(_) => return,
        }
    };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, json).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
    }
}

/// 启动时恢复历史指令(setup 调用一次)。
fn load_history_from_disk() {
    let Some(path) = HISTORY_PATH.get() else { return };
    let Ok(raw) = std::fs::read_to_string(path) else { return };
    if let Ok(mut store) = serde_json::from_str::<HistoryStore>(&raw) {
        for h in store.sessions.values_mut() {
            h.cap = h.cap.clamp(10, 10_000);
            h.entries.truncate(h.cap);
        }
        *history().lock().unwrap() = store;
    }
}

impl HistoryStore {
    fn record(&mut self, session_id: &str, line: String) {
        let hist = self.sessions.entry(session_id.to_string()).or_default();
        hist.cap = history_cap();
        let entry = if let Some(pos) = hist.entries.iter().position(|e| e.cmd == line) {
            let mut entry = hist.entries.remove(pos);
            entry.hits = entry.hits.saturating_add(1);
            entry
        } else {
            self.next_id += 1;
            HistEntry {
                id: self.next_id,
                cmd: line,
                hits: 1,
            }
        };
        hist.entries.insert(0, entry);
        hist.entries.truncate(hist.cap);
        persist_history_snapshot(self);
    }

    fn get(&self, session_id: &str) -> &[HistEntry] {
        self.sessions
            .get(session_id)
            .map(|h| h.entries.as_slice())
            .unwrap_or(&[])
    }

    fn delete(&mut self, session_id: &str, id: u64) -> bool {
        let Some(hist) = self.sessions.get_mut(session_id) else {
            return false;
        };
        let before = hist.entries.len();
        hist.entries.retain(|e| e.id != id);
        let changed = hist.entries.len() != before;
        if changed {
            persist_history_snapshot(self);
        }
        changed
    }

    /// 全局容量:设置默认值并应用到全部现有终端(容量是全局设置,
    /// 历史本身按终端隔离)。
    fn set_cap(&mut self, cap: usize) {
        HISTORY_CAP.store(cap.clamp(10, 10_000), std::sync::atomic::Ordering::Relaxed);
        let cap = history_cap();
        for hist in self.sessions.values_mut() {
            hist.cap = cap;
            hist.entries.truncate(hist.cap);
        }
        persist_history_snapshot(self);
    }

    /// 关闭终端 = 该终端的历史一并删除(用户语义)。
    fn remove_session(&mut self, session_id: &str) {
        if self.sessions.remove(session_id).is_some() {
            persist_history_snapshot(self);
        }
    }

    fn clear(&mut self, session_id: &str) {
        if let Some(hist) = self.sessions.get_mut(session_id) {
            hist.entries.clear(); // Keep this terminal's configured capacity.
            persist_history_snapshot(self);
        }
    }
}

static HISTORY: OnceLock<Mutex<HistoryStore>> = OnceLock::new();
fn history() -> &'static Mutex<HistoryStore> {
    HISTORY.get_or_init(|| Mutex::new(HistoryStore::default()))
}

struct LineBuf {
    bytes: Vec<u8>,
}
impl LineBuf {
    fn new() -> Self {
        Self { bytes: Vec::new() }
    }
    /// 备用屏幕期间丢弃累积(那期间的回车不是 shell 指令)
    fn clear(&mut self) {
        self.bytes.clear();
    }
    /// Feed raw input bytes; returns completed lines (utf8-lossy, trimmed).
    fn feed(&mut self, input: &[u8]) -> Vec<String> {
        let mut lines = Vec::new();
        for &b in input {
            match b {
                b'\r' | b'\n' => {
                    if !self.bytes.is_empty() {
                        let line = String::from_utf8_lossy(&self.bytes).trim().to_string();
                        self.bytes.clear();
                        if !line.is_empty() {
                            lines.push(line);
                        }
                    }
                }
                0x7f | 0x08 => {
                    self.bytes.pop();
                }
                0x03 | 0x04 => {
                    self.bytes.clear();
                }
                0x1b => self.bytes.clear(),
                b if b < 0x20 => {}
                _ => self.bytes.push(b),
            }
        }
        lines
    }
}

fn record_line(session_id: &str, line: String) {
    history().lock().unwrap().record(session_id, line);
}

fn spawn_pty(
    session_id: String,
    workspace_id: u64,
    display_name: String,
    sessions: Arc<SessionMap>,
    cols: u16,
    rows: u16,
    command: Option<Vec<String>>,
    shell: Option<String>,
    cwd: Option<String>,
) -> Result<(), String> {
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("openpty: {e}"))?;
    // Cross-platform default shell: $SHELL on Unix; cmd on Windows
    // (Windows 用户的默认预期是命令提示符,且 GUI 启动时 $SHELL 未设,
    // 若从 git-bash 会话启动则 $SHELL 会指向 bash——Windows 上一律
    // 忽略 $SHELL,避免误选)。
    #[cfg(windows)]
    const FALLBACK_SHELL: &str = "cmd.exe";
    #[cfg(not(windows))]
    const FALLBACK_SHELL: &str = "/bin/bash";
    #[cfg(windows)]
    let default_shell = shell
        .clone()
        .filter(|sh| !sh.is_empty())
        .unwrap_or_else(|| FALLBACK_SHELL.into());
    #[cfg(not(windows))]
    let default_shell = shell
        .clone()
        .filter(|sh| !sh.is_empty())
        .or_else(|| std::env::var("SHELL").ok())
        .filter(|sh| !sh.is_empty())
        .unwrap_or_else(|| FALLBACK_SHELL.into());
    let mut cmd = match &command {
        Some(args) if !args.is_empty() => CommandBuilder::new(&args[0]),
        _ => CommandBuilder::new(default_shell),
    };
    if let Some(args) = &command {
        for a in args.iter().skip(1) {
            cmd.arg(a);
        }
    } else {
        // Login shell flag is a Unix convention.
        #[cfg(not(windows))]
        cmd.arg("-l");
    }
    // Restored per-terminal working directory (workspace path memory);
    // silently fall back to HOME when the dir no longer exists.
    if let Some(dir) = cwd.as_deref() {
        if std::path::Path::new(dir).is_dir() {
            cmd.cwd(dir);
        } else {
            cmd.cwd(std::env::var("HOME").unwrap_or_else(|_| "/".into()));
        }
    } else {
        cmd.cwd(std::env::var("HOME").unwrap_or_else(|_| "/".into()));
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("spawn: {e}"))?;
    // Killer first (child is moved into the waiter thread below);
    // pump_reader's EOF sentinel already notifies the frontend on exit.
    let killer = child.clone_killer();
    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("clone reader: {e}"))?;

    let last_activity_ms = Arc::new(AtomicU64::new(0));
    let (bcast, _) = tokio::sync::broadcast::channel::<Vec<u8>>(256);
    let scrollback: Arc<Mutex<Vec<u8>>> = Arc::new(Mutex::new(Vec::with_capacity(64 * 1024)));
    let child_pid = child.process_id().unwrap_or(0);
    let exit_status: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let flags = Arc::new(PtyFlags::new());
    sessions.insert_named(
        session_id.clone(),
        display_name,
        PtySession {
            workspace_id,
            id: session_id.clone(),
            exit_status: exit_status.clone(),
            flags: flags.clone(),
            writer: Mutex::new(
                pair.master
                    .take_writer()
                    .map_err(|e| format!("writer: {e}"))?,
            ),
            master: Mutex::new(pair.master),
            killer: Mutex::new(killer),
            kill: Arc::new(Mutex::new(false)),
            pid: child_pid,
            bcast,
            scrollback: scrollback.clone(),
            last_activity_ms,
        },
    );
    // Output pump: exactly ONE per session, started at spawn — attached
    // sockets come and go, the shell (and this pump) keeps running.
    let s = sessions.get(&session_id).expect("just inserted");
    let st_ref = exit_status.clone();
    std::thread::spawn(move || {
        pump_reader(
            flags.clone(),
            exit_status.clone(),
            reader,
            s.bcast.clone(),
            scrollback,
            s.kill.clone(),
            s.last_activity_ms.clone(),
        );
    });
    // Waiter thread: reap the child on exit and record its status
    // (exit code / signal) for the EOF sentinel.
    std::thread::spawn(move || {
        let st = child.wait();
        // portable_pty 的 signal 字段私有:非成功一律报 exit_code
        *st_ref.lock().unwrap() = Some(match &st {
            Ok(s) if s.success() => "exit 0".to_string(),
            Ok(s) => format!("exit {}", s.exit_code()),
            Err(e) => format!("wait-error {e}"),
        });
    });
    Ok(())
}

/// Unix:shell 自身是否在前台进程组。shell 是会话首进程(pgid == pid),
/// `tcgetpgrp(pty) == pid` ⇔ 没有任何子进程占着前台 ⇔ 用户正对着提示符。
/// 取不到(进程已退出 / tty 已释放)时返回 None,调用方保持原值。
#[cfg(unix)]
fn shell_in_foreground(session: &PtySession) -> Option<bool> {
    let master = session.master.lock().unwrap();
    master.process_group_leader().map(|pg| pg as u32 == session.pid)
}

/// 前台进程组轮询(Unix):每 100ms 问一次内核「谁在前台」,变化即推送。
/// 前台切换发生在 shell 内部,没有事件可订阅;每个会话每次只是一次
/// 廉价 syscall。它让「不切备用屏幕的子程序」(python / node REPL、
/// claude 之类内联 TUI)也能被识别——这类程序不会发 1049 序列。
///
/// 同时维护「稳定前台程序名」(标签自动命名):同一程序在前台持续 ≥1.5s
/// 才发布其 comm 名——`ls` / `git status` 这类瞬时命令不再让标签名闪烁;
/// shell 回到前台立即清空(恢复目录名/用户改过的名字)。已发布的程序
/// (如长期运行的 vim)保持名字,不因循环重复发布。
#[cfg(unix)]
fn spawn_fg_poller(sessions: Arc<SessionMap>) {
    use std::collections::HashMap;
    use std::time::{Duration, Instant};
    const STABLE_WINDOW: Duration = Duration::from_millis(1500);
    struct Track {
        pid: u32,
        since: Instant,
    }
    std::thread::spawn(move || {
        // session_id → 当前观察的前台程序(pid + 开始时刻)
        let mut tracks: HashMap<u32, Track> = HashMap::new();
        // session_id → 已发布(程序 pid, 名字);名字空 = shell 在前台
        let mut published: HashMap<u32, (u32, String)> = HashMap::new();
        loop {
            std::thread::sleep(Duration::from_millis(100));
            let live: Vec<Arc<PtySession>> = {
                let inner = sessions.inner.lock().unwrap();
                inner.values().cloned().collect()
            };
            let live_ids: Vec<u32> = live.iter().map(|s| s.pid).collect();
            for session in live {
                let sid = session.pid;
                if let Some(fg) = shell_in_foreground(&session) {
                    session.flags.set_shell_fg(fg);
                }
                let leader = fg_leader_pid(&session);
                match leader {
                    // shell 自己占前台(或取不到):清掉程序名
                    Some(pid) if pid == sid => {
                        tracks.remove(&sid);
                        if published.get(&sid).map_or(false, |(_, n)| !n.is_empty()) {
                            published.insert(sid, (sid, String::new()));
                            session.flags.set_fg_name(String::new());
                        }
                    }
                    Some(pid) => {
                        let now = Instant::now();
                        match tracks.get(&sid) {
                            Some(t) if t.pid == pid => {
                                let stable = now.duration_since(t.since) >= STABLE_WINDOW;
                                let is_new = published
                                    .get(&sid)
                                    .map_or(true, |(ppid, _)| *ppid != pid);
                                if stable && is_new {
                                    if let Some(name) = fg_program_name(pid) {
                                        published.insert(sid, (pid, name.clone()));
                                        session.flags.set_fg_name(name);
                                    }
                                }
                            }
                            _ => {
                                tracks.insert(sid, Track { pid, since: now });
                            }
                        }
                    }
                    None => {
                        // 前台进程组取不到(进程退出瞬间):视为 shell 回前台
                        tracks.remove(&sid);
                    }
                }
            }
            // 会话已关闭的,清掉跟踪记录防泄漏
            tracks.retain(|sid, _| live_ids.contains(sid));
            published.retain(|sid, _| live_ids.contains(sid));
        }
    });
}

/// 前台进程组 leader 的 pid(无 tty 控制权时 None)。
#[cfg(unix)]
fn fg_leader_pid(session: &PtySession) -> Option<u32> {
    let master = session.master.lock().unwrap();
    master.process_group_leader().map(|pg| pg as u32)
}

/// 前台程序的显示名:Linux 直接读 /proc/<pid>/comm(无额外进程);
/// 其他平台暂不支持(返回 None,前端保持现有标签名)。
#[cfg(target_os = "linux")]
fn fg_program_name(pid: u32) -> Option<String> {
    std::fs::read_to_string(format!("/proc/{pid}/comm"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

#[cfg(not(target_os = "linux"))]
fn fg_program_name(_pid: u32) -> Option<String> {
    None
}

/// Blocking PTY -> broadcast pump, run once per session on a worker
/// thread. Every chunk appends to the scrollback tail and fans out to
/// all currently-attached WebSockets.
fn pump_reader(
    flags: Arc<PtyFlags>,
    exit_status: Arc<Mutex<Option<String>>>,
    mut reader: Box<dyn std::io::Read + Send>,
    bcast: tokio::sync::broadcast::Sender<Vec<u8>>,
    scrollback: Arc<Mutex<Vec<u8>>>,
    kill: Arc<Mutex<bool>>,
    activity: Arc<AtomicU64>,
) {
    let mut buf = [0u8; 65536];
    let mut scanner = AltScreenScanner::new();
    loop {
        if *kill.lock().unwrap() {
            break;
        }
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                activity::record_output(&activity, unix_ms());
                let chunk = buf[..n].to_vec();
                // 备用屏幕进/出(1049/1047/47):流式扫描,状态跨块保留
                if let Some(v) = scanner.feed(&chunk) {
                    flags.set_alt_screen(v);
                }
                {
                    let mut sb = scrollback.lock().unwrap();
                    sb.extend_from_slice(&chunk);
                    let len = sb.len();
                    if len > SCROLLBACK_CAP {
                        sb.drain(..len - SCROLLBACK_CAP);
                    }
                }
                if bcast.send(chunk).is_err() {
                    // No attach right now — keep reading, the session
                    // stays alive and scrollback accumulates.
                }
            }
            Err(_) => break,
        }
    }
    // Session ended: a sentinel lets the frontend print the exit state.
    // 等待 waiter 写入退出状态(最多 500ms),把真实退出码带给前端
    let mut waited = 0;
    loop {
        if waited >= 500 { break; }
        if exit_status.lock().unwrap().is_some() { break; }
        std::thread::sleep(std::time::Duration::from_millis(50));
        waited += 50;
    }
    let status = exit_status.lock().unwrap().clone().unwrap_or_else(|| "closed".into());
    let sentinel = format!("\x1b]777;session-exit;{}\x07", status);
    let _ = bcast.send(sentinel.into_bytes());
}

#[cfg(test)]
mod startup_activity_tests {
    use super::*;
    use std::sync::atomic::Ordering;

    #[test]
    fn prompt_is_delivered_without_marking_startup_busy() {
        let prompt = b"user@host:~/project$ ";
        let activity = Arc::new(AtomicU64::new(0));
        let scrollback = Arc::new(Mutex::new(Vec::new()));
        let exit_status: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
        let (sender, mut receiver) = tokio::sync::broadcast::channel(8);
        pump_reader(
            Arc::new(PtyFlags::new()),
            exit_status.clone(),
            Box::new(std::io::Cursor::new(prompt.to_vec())),
            sender,
            scrollback.clone(),
            Arc::new(Mutex::new(false)),
            activity.clone(),
        );
        assert_eq!(activity.load(Ordering::Relaxed), 0);
        assert_eq!(*scrollback.lock().unwrap(), prompt);
        assert_eq!(receiver.try_recv().unwrap(), prompt);
    }
}

async fn session_ws(mut socket: WebSocket, sessions: Arc<SessionMap>, sid: String) {
    let Some(session) = sessions.get(&sid) else {
        let _ = socket
            .send(Message::Text(
                "{\"t\":\"error\",\"msg\":\"no session\"}".into(),
            ))
            .await;
        return;
    };
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Vec<u8>>();
    let line_buf = Arc::new(Mutex::new(LineBuf::new()));
    // 前台状态订阅:先订阅、后发当前快照——期间的变化会经订阅送达,
    // 重复的帧是幂等的,两次之间的变化不会漏。
    let mut state_rx = session.flags.tx.subscribe();

    // 先发当前前台状态(前端据此决定自动匹配是否可用),再回放滚动缓冲。
    let _ = socket
        .send(Message::Text(session.flags.snapshot().frame().into()))
        .await;
    // (Re)attach: replay the scrollback tail, then bridge live output.
    // Subscribe WHILE holding the scrollback lock — the pump appends
    // under that same lock before broadcasting, so snapshot + live
    // stream have neither a gap nor an overlap.
    {
        let sb = session.scrollback.lock().unwrap();
        let mut rx = session.bcast.subscribe();
        let _ = out_tx.send(sb.clone());
        drop(sb);
        let tx = out_tx.clone();
        tokio::task::spawn(async move {
            loop {
                match rx.recv().await {
                    Ok(chunk) => {
                        if tx.send(chunk).is_err() {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
        });
    }

    // select: PTY output -> socket ; socket messages -> PTY.
    loop {
        tokio::select! {
            msg = out_rx.recv() => {
                match msg {
                    Some(bytes) => {
                        // Coalesce bursts: drain everything already queued
                        // (bounded at 256KB) into ONE websocket frame. This
                        // cuts frame counts dramatically on high-throughput
                        // output without adding any waiting delay.
                        let mut batch = bytes;
                        while batch.len() < 256 * 1024 {
                            match out_rx.try_recv() {
                                Ok(more) => batch.extend_from_slice(&more),
                                Err(_) => break,
                            }
                        }
                        if socket.send(Message::Binary(batch.into())).await.is_err() {
                            break;
                        }
                    }
                    None => break,
                }
            }
            st = state_rx.recv() => {
                let st = match st {
                    Ok(st) => st,
                    // 订阅方落后丢帧:补发当前快照即可
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => session.flags.snapshot(),
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => continue,
                };
                if socket.send(Message::Text(st.frame().into())).await.is_err() {
                    break;
                }
            }
            maybe_msg = socket.recv() => {
                match maybe_msg {
                    Some(Ok(Message::Text(text))) => {
                        // Control messages: {"type":"resize","cols":N,"rows":N}
                        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
                            if v["type"] == "resize" {
                                let cols = v["cols"].as_u64().unwrap_or(80) as u16;
                                let rows = v["rows"].as_u64().unwrap_or(24) as u16;
                                let _ = session.master.lock().unwrap().resize(PtySize {
                                    rows, cols, pixel_width: 0, pixel_height: 0,
                                });
                            }
                        }
                    }
                    Some(Ok(Message::Binary(bytes))) => {
                        // Only a CONFIRMED line counts as activity for the
                        // busy indicator: typing alone (chars flowing into
                        // readline) is not "busy" until Enter commits it.
                        // 0x03 (^C) / 0x04 (^D) also commit/interrupt.
                        if bytes.contains(&b'\r')
                            || bytes.contains(&b'\n')
                            || bytes.contains(&0x03)
                            || bytes.contains(&0x04)
                        {
                            session
                                .last_activity_ms
                                .store(unix_ms(), std::sync::atomic::Ordering::Relaxed);
                        }
                        // 只在 shell 提示符下记录指令:全屏 TUI 里的对话、
                        // 子程序(REPL 等)里的输入都不是 shell 指令——不进
                        // 历史,也不累积行缓冲。记录发生在写给 PTY 之前,
                        // 所以「启动子程序的那一行」仍按提示符状态记录。
                        if session.flags.at_prompt() {
                            for line in line_buf.lock().unwrap().feed(&bytes) {
                                record_line(&session.id, line);
                            }
                        } else {
                            line_buf.lock().unwrap().clear();
                        }
                        if session.writer.lock().unwrap().write_all(&bytes).is_err() {
                            break;
                        }
                        let _ = session.writer.lock().unwrap().flush();
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    _ => {}
                }
            }
        }
    }
    // Detach ONLY: the WebSocket going away (workspace switch, layout
    // drag, floating-window focus changes that remount panes) must NOT
    // end the session — the shell keeps running and its scrollback
    // accumulates for the next attach. Ending a session is explicit:
    // the frontend calls close_session when its tab is closed.
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    Query(q): Query<HashMap<String, String>>,
    ConnectInfo(addr): ConnectInfo<std::net::SocketAddr>,
    State(sessions): State<Arc<SessionMap>>,
) -> axum::response::Response {
    // Loopback (the app itself) is trusted; remote clients need the token.
    let loopback = addr.ip().is_loopback();
    if !loopback && q.get("k").map(|x| x.as_str()) != Some(remote_token()) {
        return axum::http::StatusCode::UNAUTHORIZED.into_response();
    }
    match q.get("session") {
        Some(sid) => {
            let sid = sid.clone();
            ws.on_upgrade(move |socket| session_ws(socket, sessions, sid))
        }
        None => axum::http::StatusCode::NOT_FOUND.into_response(),
    }
}

/// Bare tunnel URL (/) → the remote page, preserving the access token.
async fn root_redirect(Query(q): Query<HashMap<String, String>>) -> Response {
    let k = q.get("k").map(|s| s.as_str()).unwrap_or("");
    axum::response::Redirect::to(&format!("/remote?k={}", k)).into_response()
}

fn serve_bytes(bytes: &'static [u8], content_type: &'static str) -> Response {
    (
        [(axum::http::header::CONTENT_TYPE, content_type)],
        bytes.to_vec(),
    )
        .into_response()
}

async fn remote_sessions(
    Query(q): Query<HashMap<String, String>>,
    State(sessions): State<Arc<SessionMap>>,
) -> Response {
    if q.get("k").map(|x| x.as_str()) != Some(remote_token()) {
        return axum::http::StatusCode::UNAUTHORIZED.into_response();
    }
    let names = sessions.names();
    Json(json!({ "sessions": names })).into_response()
}

async fn spawn_ws_server(sessions: Arc<SessionMap>) {
    let listener = tokio::net::TcpListener::bind("0.0.0.0:0")
        .await
        .expect("bind 127.0.0.1");
    let port = listener.local_addr().unwrap().port();
    let _ = WS_PORT.set(port);
    let app = Router::new()
        .route("/", get(root_redirect))
        .route("/ws", get(ws_handler))
        .route(
            "/remote",
            get(|| async {
                Html(String::from_utf8_lossy(REMOTE_HTML).into_owned()).into_response()
            }),
        )
        .route(
            "/remote/xterm.js",
            get(|| async { serve_bytes(REMOTE_XTERM_JS, "application/javascript") }),
        )
        .route(
            "/remote/xterm.css",
            get(|| async { serve_bytes(REMOTE_XTERM_CSS, "text/css") }),
        )
        .route(
            "/remote/fit.js",
            get(|| async { serve_bytes(REMOTE_FIT_JS, "application/javascript") }),
        )
        .route("/remote/sessions", get(remote_sessions))
        .with_state(sessions);

    // 手动 accept loop:对每个连接关闭 Nagle(TCP_NODELAY)。
    // WS 是请求-响应式小包流,Nagle + 客户端延迟 ACK 会让连打时的
    // 回显叠加最高 40ms 延迟(真实终端的标准做法就是关它)。
    use hyper_util::rt::TokioExecutor;
    use tower::util::ServiceExt;
    loop {
        let (tcp, remote_addr) = match listener.accept().await {
            Ok(x) => x,
            Err(e) => {
                eprintln!("ws accept: {e}");
                continue;
            }
        };
        let _ = tcp.set_nodelay(true);
        let app = app.clone();
        tokio::spawn(async move {
            use hyper_util::rt::TokioIo;
            let io = TokioIo::new(tcp);
            let svc = hyper::service::service_fn(move |mut req: hyper::http::Request<hyper::body::Incoming>| {
                let app = app.clone();
                async move {
                    // 手动 serve 时不自动注入 ConnectInfo——按 axum 的
                    // 连接信息扩展键补上(WebSocketUpgrade 依赖它)
                    req.extensions_mut().insert(axum::extract::ConnectInfo(remote_addr));
                    let (parts, body) = req.into_parts();
                    let req = axum::extract::Request::from_parts(parts, axum::body::Body::new(body));
                    app.clone()
                        .oneshot(req)
                        .await
                        .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))
                }
            });
            if let Err(e) = hyper_util::server::conn::auto::Builder::new(TokioExecutor::new())
                .serve_connection_with_upgrades(io, svc)
                .await
            {
                eprintln!("ws conn: {e}");
            }
        });
    }

}

/// Block briefly until the WS server thread has bound its port (a
/// terminal created in the first milliseconds of app startup would
/// otherwise receive wsPort=0 and connect to nothing).
fn wait_ws_port() -> u16 {
    for _ in 0..100 {
        if let Some(p) = WS_PORT.get() {
            return *p;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    WS_PORT.get().copied().unwrap_or(0)
}

#[tauri::command]
fn start_terminal(
    state: tauri::State<AppState>,
    cols: u16,
    rows: u16,
    command: Option<Vec<String>>,
    shell: Option<String>,
    name: Option<String>,
    session_id: Option<String>,
    cwd: Option<String>,
    workspace_id: u64,
) -> Result<serde_json::Value, String> {
    let session_id = session_id.unwrap_or_else(|| uuid::Uuid::new_v4().simple().to_string());
    let display_name = name.unwrap_or_else(|| "bash".into());
    // Reattach path: the session already exists (workspace switch
    // remounted the pane) — keep the running shell, just hand back the
    // WS port; the socket replays scrollback into the fresh xterm.
    // Ownership is verified so a stale config can never reattach a
    // terminal into (and record history under) the wrong workspace.
    if let Some(existing) = state.sessions.get(&session_id) {
        if existing.workspace_id != workspace_id {
            return Err(format!(
                "session {session_id} belongs to workspace {}, not {workspace_id}",
                existing.workspace_id
            ));
        }
        let ws_port = wait_ws_port();
        return Ok(json!({ "session": session_id, "wsPort": ws_port, "name": display_name }));
    }
    spawn_pty(
        session_id.clone(),
        workspace_id,
        display_name.clone(),
        state.sessions.clone(),
        cols,
        rows,
        command,
        shell,
        cwd,
    )?;
    let ws_port = wait_ws_port();
    Ok(json!({ "session": session_id, "wsPort": ws_port, "name": display_name }))
}

/// Explicitly end a session (its terminal tab was closed). Detached
/// sessions are otherwise kept alive for reattach.
#[tauri::command]
fn close_session(state: tauri::State<AppState>, session_id: String) -> Result<(), String> {
    if let Some(s) = state.sessions.get(&session_id) {
        *s.kill.lock().unwrap() = true;
        let _ = s.killer.lock().unwrap().kill();
    }
    state.sessions.remove(&session_id);
    // 关闭终端 = 该终端的历史一并删除(每终端一份历史)。
    history().lock().unwrap().remove_session(&session_id);
    Ok(())
}

/// The session shell's current working directory (/proc pid cwd) —
/// feeds the workspace path memory (per-terminal cwd restore).
#[tauri::command]
fn session_cwd(state: tauri::State<AppState>, session_id: String) -> Option<String> {
    let s = state.sessions.get(&session_id)?;
    let cwd = std::fs::read_link(format!("/proc/{}/cwd", s.pid)).ok()?;
    Some(cwd.to_string_lossy().into_owned())
}

/// Locally installed font families (fontconfig) — feeds the WYSIWYG
/// font pickers so users can pick ANY font on this machine.
#[tauri::command]
fn list_fonts() -> Vec<String> {
    let Ok(out) = std::process::Command::new("fc-list")
        .args([":", "family"])
        .output()
    else {
        return Vec::new();
    };
    let mut names: Vec<String> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .flat_map(|l| l.split(','))
        .map(|f| f.trim().to_string())
        .filter(|f| !f.is_empty())
        .collect();
    names.sort_by_key(|a| a.to_lowercase());
    names.dedup();
    names
}

/// Executables reachable via PATH as bare names (sorted, deduped) —
/// feeds the auto-match suggestion list (port of egui's completion.rs).
#[tauri::command]
fn list_path_commands() -> Vec<String> {
    let mut names: std::collections::HashSet<String> = std::collections::HashSet::new();
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            let Ok(entries) = std::fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let Ok(ft) = entry.file_type() else { continue };
                if !ft.is_file() {
                    continue;
                }
                let raw = entry.file_name().to_string_lossy().into_owned();
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let executable = entry
                        .metadata()
                        .map(|m| m.permissions().mode() & 0o111 != 0)
                        .unwrap_or(false);
                    if !executable {
                        continue;
                    }
                }
                if !raw.is_empty() {
                    names.insert(raw);
                }
            }
        }
    }
    let mut sorted: Vec<String> = names.into_iter().collect();
    sorted.sort();
    sorted
}

/// Remote-control endpoint info for the in-app QR view.
#[tauri::command]
fn remote_info() -> serde_json::Value {
    let port = WS_PORT.get().copied().unwrap_or(0);
    let ip = lan_ipv4().unwrap_or_else(|| "127.0.0.1".into());
    json!({
        "url": format!("http://{ip}:{port}/remote?k={}", remote_token()),
        "lanIp": ip,
        "port": port
    })
}

/// PSS (proportional set size) from smaps_rollup: shared pages count
/// fractionally per process, so summing a process tree reports the
/// REAL total instead of multiplying shared libraries/WebViews (RSS
/// summed a WebKit multi-process app to absurd numbers). Falls back to
/// sysinfo RSS where the file is unavailable (non-Linux).
#[cfg(target_os = "linux")]
fn proc_mem_bytes(pid: u32) -> Option<u64> {
    let content = std::fs::read_to_string(format!("/proc/{pid}/smaps_rollup")).ok()?;
    let line = content
        .lines()
        .find(|l| l.starts_with("ProportionalSetSize:"))?;
    let kb: u64 = line["ProportionalSetSize:".len()..]
        .trim()
        .split_whitespace()
        .next()?
        .parse()
        .ok()?;
    Some(kb * 1024)
}

#[cfg(not(target_os = "linux"))]
fn proc_mem_bytes(_pid: u32) -> Option<u64> {
    None
}

/// CPU% + RSS aggregated over each root's whole process tree (egui
/// proc_stats parity). Shells are our children, so the app tree covers
/// every terminal plus the UI/webview.
fn tree_agg(
    sys: &sysinfo::System,
    roots: &[u32],
    children: &std::collections::HashMap<u32, Vec<u32>>,
) -> (f32, u64) {
    use std::collections::{HashSet, VecDeque};
    let mut cpu = 0f32;
    let mut mem = 0u64;
    let mut seen = HashSet::new();
    let mut q: VecDeque<u32> = roots.iter().copied().collect();
    while let Some(pid) = q.pop_front() {
        if !seen.insert(pid) {
            continue;
        }
        if let Some(p) = sys.process(sysinfo::Pid::from_u32(pid)) {
            cpu += p.cpu_usage();
            mem += proc_mem_bytes(pid).unwrap_or_else(|| p.memory());
        }
        if let Some(kids) = children.get(&pid) {
            for k in kids {
                q.push_back(*k);
            }
        }
    }
    (cpu, mem)
}

/// Three-level resource sampling for the 系统资源 panel: focused
/// terminal, active workspace, and GLOBAL = every terminal across all
/// workspaces (sum of each session's shell tree). The UI itself
/// (opennex-tauri + WebKit processes + tunnels) is deliberately NOT
/// counted — its footprint dwarfs the shells' and the panel's promise
/// is "terminal usage", not "whole app" (let alone whole machine).
/// `focused`/`workspace` carry SESSION SLOT ids (the
/// frontend's term-N numbers) which map to the session shell pids here
/// — raw pids from the frontend would be meaningless (and dangerous:
/// slot 1 is init). CPU% is normalized to the machine's core count so
/// a tree of busy processes reads as its share of the whole machine
/// instead of a sum that exceeds 100. The SYS snapshot persists
/// between polls (frontend polls every 2s) so the deltas are real.
#[tauri::command]
fn resource_stats(
    state: tauri::State<AppState>,
    focused: Vec<String>,
    workspace: Vec<String>,
) -> serde_json::Value {
    let Some(sys_mutex) = SYS.get() else {
        return json!({ "focused": null, "workspace": null, "app": null });
    };
    let roots_of = |slots: &[String]| -> Vec<u32> {
        slots
            .iter()
            .filter_map(|sid| state.sessions.get(sid))
            .map(|s| s.pid)
            .filter(|&p| p != 0)
            .collect()
    };
    let f_roots = roots_of(&focused);
    let w_roots = roots_of(&workspace);
    let mut sys = sys_mutex.lock().unwrap();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let cores = sys.cpus().len().max(1) as f32;
    let mut children: std::collections::HashMap<u32, Vec<u32>> = std::collections::HashMap::new();
    for (pid, proc_) in sys.processes() {
        if let Some(ppid) = proc_.parent() {
            children
                .entry(ppid.as_u32())
                .or_default()
                .push(pid.as_u32());
        }
    }
    let tree = |roots: &[u32]| -> (f32, u64) {
        let (cpu, mem) = tree_agg(&sys, roots, &children);
        (cpu / cores, mem)
    };
    let f = tree(&f_roots);
    let w = tree(&w_roots);
    // 全局 = 所有工作空间所有终端的合计(每个会话的 shell 树求和,
    // 互不重叠)。不含 opennex 自身/WebView/隧道——UI 体积远大于
    // shell,计入会让"全局"虚高且偏离"终端占用"的语义。
    let all_roots: Vec<u32> = state
        .sessions
        .inner
        .lock()
        .unwrap()
        .values()
        .map(|s| s.pid)
        .filter(|&p| p != 0)
        .collect();
    let app = tree(&all_roots);
    json!({
        "focused": { "cpu": f.0, "mem": f.1 },
        "workspace": { "cpu": w.0, "mem": w.1 },
        "app": { "cpu": app.0, "mem": app.1 },
    })
}

/// System stats for the monitor page (CPU% + memory), via sysinfo.
#[tauri::command]
async fn system_stats(state: tauri::State<'_, AppState>) -> Result<serde_json::Value, String> {
    let sessions = state.sessions.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(sys_mutex) = SYS.get() else {
            return Err("sys not initialized".into());
        };
        let mut sys = sys_mutex.lock().unwrap();
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        let cpu = sys.global_cpu_usage();
        let mem_used = sys.used_memory();
        let mem_total = sys.total_memory();
        let session_count = sessions.inner.lock().unwrap().len();
        Ok(json!({
            "cpuPct": cpu,
            "memUsedGb": mem_used as f64 / 1024.0 / 1024.0 / 1024.0,
            "memTotalGb": mem_total as f64 / 1024.0 / 1024.0 / 1024.0,
            "sessions": session_count,
        }))
    })
    .await
    .map_err(|e| format!("task failed: {e}"))?
}

/// 一个可创建的终端 shell:展示名 + 程序 + 启动参数。
#[derive(serde::Serialize, Clone)]
struct ShellInfo {
    name: String,
    program: String,
    args: Vec<String>,
}

fn shell_info(name: &str, program: &str, args: &[&str]) -> Option<ShellInfo> {
    if std::path::Path::new(program).exists() {
        Some(ShellInfo {
            name: name.to_string(),
            program: program.to_string(),
            args: args.iter().map(|a| a.to_string()).collect(),
        })
    } else {
        None
    }
}

/// 跨平台 shell 目录:「新建终端(选择 Shell)」与设置页默认 shell 都用
/// 它。Windows 上 /etc/shells 不存在,按已知位置 + PATH 探测
/// cmd / PowerShell 5 / PowerShell 7 / Git Bash / WSL(含发行版枚举);
/// Unix 读 /etc/shells 并补充常见手动安装位置。登录参数只给 Unix。
#[tauri::command]
fn list_shells() -> Vec<ShellInfo> {
    #[cfg(windows)]
    {
        let mut out: Vec<ShellInfo> = Vec::new();
        // 显式传 out 的普通函数(非闭包):避免闭包长期可变借用,让
        // 后面的 WSL 发行版循环直接操作 out(此前借用引发 E0499/E0502)。
        fn push_shell(out: &mut Vec<ShellInfo>, name: &str, program: &str, args: &[&str]) {
            if let Some(info) = shell_info(name, program, args) {
                if !out.iter().any(|s| s.program.eq_ignore_ascii_case(&info.program)) {
                    out.push(info);
                }
            }
        }
        let local = std::env::var("LOCALAPPDATA").unwrap_or_default();
        let local_git = format!(r"{}\Programs\Git\bin\bash.exe", local);
        push_shell(&mut out, "Command Prompt", r"C:\Windows\System32\cmd.exe", &[]);
        push_shell(&mut out, "PowerShell", r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe", &[]);
        push_shell(&mut out, "PowerShell 7", r"C:\Program Files\PowerShell\7\pwsh.exe", &[]);
        push_shell(&mut out, "Git Bash", r"C:\Program Files\Git\bin\bash.exe", &["-i", "-l"]);
        push_shell(&mut out, "Git Bash", r"C:\Program Files (x86)\Git\bin\bash.exe", &["-i", "-l"]);
        push_shell(&mut out, "Git Bash", &local_git, &["-i", "-l"]);
        push_shell(&mut out, "WSL", r"C:\Windows\System32\wsl.exe", &[]);
        // WSL 发行版枚举(尽力而为):wsl -l -q 输出 UTF-16LE。
        let distros = std::process::Command::new(r"C:\Windows\System32\wsl.exe")
            .arg("-l")
            .arg("-q")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| {
                let utf16: String = o
                    .stdout
                    .chunks_exact(2)
                    .map(|c| char::from_u32(u16::from_le_bytes([c[0], c[1]]) as u32).unwrap_or('\0'))
                    .collect();
                let text = if utf16.contains('\0') || utf16.lines().all(|l| l.trim().is_empty()) {
                    String::from_utf8_lossy(&o.stdout).into_owned()
                } else {
                    utf16
                };
                text.lines()
                    .map(|l| l.trim().trim_matches('\0').to_string())
                    .filter(|l| !l.is_empty())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        for d in distros {
            let name = format!("WSL \u{b7} {d}");
            push_shell(&mut out, &name, r"C:\Windows\System32\wsl.exe", &["-d", &d]);
        }
        if out.is_empty() {
            push_shell(&mut out, "PowerShell", "powershell.exe", &[]);
        }
        out
    }
    #[cfg(not(windows))]
    {
        let mut paths: Vec<String> = std::fs::read_to_string("/etc/shells")
            .unwrap_or_default()
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty() && !l.starts_with('#'))
            .map(|l| l.to_string())
            .collect();
        // 手动安装的 shell 常不在 /etc/shells 里(macOS Homebrew 等)
        for extra in [
            "/opt/homebrew/bin/fish",
            "/usr/local/bin/fish",
            "/usr/local/bin/bash",
            "/usr/local/bin/zsh",
            "/usr/bin/fish",
        ] {
            if !paths.iter().any(|p| p == extra) {
                paths.push(extra.to_string());
            }
        }
        // 受限 shell(rbash/rksh)对终端应用是陷阱:cd/重定向全被禁,
        // 且极易与同名正常 shell 混选——一律不进目录。
        paths.retain(|p| {
            let n = p.rsplit('/').next().unwrap_or(p);
            n != "rbash" && n != "rksh"
        });
        // 同名 shell 只留一个(/bin 与 /usr/bin 重复;排序保证 /bin 优先)
        paths.sort_by_key(|p| p.rsplit('/').next().unwrap_or(p).to_string());
        paths.dedup_by(|a, b| {
            a.rsplit('/').next().unwrap_or(a) == b.rsplit('/').next().unwrap_or(b)
        });
        let mut out: Vec<ShellInfo> = paths
            .iter()
            .filter_map(|p| shell_info(p.rsplit('/').next().unwrap_or(p), p, &["-l"]))
            .collect();
        if out.is_empty() {
            out.push(ShellInfo {
                name: "bash".into(),
                program: "/bin/bash".into(),
                args: vec!["-l".into()],
            });
        }
        out
    }
}

#[tauri::command]
fn ws_port() -> u16 {
    WS_PORT.get().copied().unwrap_or(0)
}

#[tauri::command]
fn get_history(session_id: String) -> Vec<serde_json::Value> {
    history()
        .lock()
        .unwrap()
        .get(&session_id)
        .iter()
        .map(|e| json!({ "id": e.id, "cmd": e.cmd, "hits": e.hits }))
        .collect()
}

/// Delete only a record belonging to the requested workspace.
#[tauri::command]
fn delete_history(session_id: String, id: u64) -> bool {
    history().lock().unwrap().delete(&session_id, id)
}

fn unix_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Per-session last-activity timestamps for the workspace busy indicator.
#[tauri::command]
fn session_activities(state: tauri::State<AppState>) -> serde_json::Value {
    let sessions = state.sessions.inner.lock().unwrap();
    let mut out = serde_json::Map::new();
    for (id, s) in sessions.iter() {
        out.insert(
            id.clone(),
            json!(s
                .last_activity_ms
                .load(std::sync::atomic::Ordering::Relaxed)),
        );
    }
    json!(out)
}

#[tauri::command]
fn set_history_cap(cap: usize) {
    history().lock().unwrap().set_cap(cap);
}

#[tauri::command]
fn clear_history(session_id: String) {
    history().lock().unwrap().clear(&session_id);
}

#[derive(serde::Deserialize)]
struct ChatMsg {
    role: String,
    content: String,
}

#[derive(serde::Deserialize)]
struct LatestManifest {
    version: String,
    #[serde(default)]
    changes: Vec<String>,
    #[serde(default)]
    changes_en: Vec<String>,
    /// Legacy free-form git log, kept for old manifests — per-line
    /// fallback when the structured `changes` array is absent.
    #[serde(default)]
    changelog: Option<String>,
    #[serde(default)]
    history: Vec<HistoryEntry>,
}

#[derive(serde::Deserialize)]
struct HistoryEntry {
    version: String,
    #[serde(default)]
    changes: Vec<String>,
    #[serde(default)]
    changes_en: Vec<String>,
    #[serde(default)]
    changelog: Option<String>,
}

/// Why the fetched manifest can never become an installable update: the
/// public channel serves the egui app — none of its packages run in
/// this Tauri shell, so it is surfaced as read-only info only.
const UPDATE_UNAVAILABLE_REASON: &str = "This update channel only publishes egui packages; there is no Tauri-compatible build available for automatic installation.";

/// Strict `x.y.z` version parse — no lenient partial parsing (the old
/// `filter_map` silently accepted garbage like "1.2.foo.4").
fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    fn component(s: &str) -> Option<u64> {
        if s.is_empty()
            || !s.bytes().all(|b| b.is_ascii_digit())
            || (s.len() > 1 && s.starts_with('0'))
        {
            return None;
        }
        s.parse().ok()
    }
    let mut parts = v.split('.');
    let major = component(parts.next()?)?;
    let minor = component(parts.next()?)?;
    let patch = component(parts.next()?)?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

/// Exact version identity for top-level / history lookups.
fn same_version(a: &str, b: &str) -> bool {
    a == b
}

/// Release notes (zh, en) with the legacy per-line changelog fallback.
/// Only real manifest content is ever returned — nothing is synthesized.
fn notes_from(
    changes: &[String],
    changes_en: &[String],
    changelog: Option<&str>,
) -> (Vec<String>, Vec<String>) {
    if changes.is_empty() {
        let lines: Vec<String> = changelog
            .map(|cl| {
                cl.lines()
                    .map(str::trim)
                    .filter(|l| !l.is_empty())
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        if !lines.is_empty() {
            return (lines, changes_en.to_vec());
        }
    }
    (changes.to_vec(), changes_en.to_vec())
}

/// Notes for the RUNNING version: exact match against the manifest top
/// level or its `history` entries. No match -> empty (never the latest
/// release's notes).
fn current_notes(m: &LatestManifest, current: &str) -> (Vec<String>, Vec<String>) {
    if same_version(&m.version, current) {
        return notes_from(&m.changes, &m.changes_en, m.changelog.as_deref());
    }
    if let Some(h) = m.history.iter().find(|h| same_version(&h.version, current)) {
        return notes_from(&h.changes, &h.changes_en, h.changelog.as_deref());
    }
    (Vec::new(), Vec::new())
}

/// Pure payload builder for `check_update`. The manifest belongs to the
/// egui release channel, which ships NO Tauri packages — so a newer
/// release is REPORTED (inheriting the egui version logic) but is never
/// installable from here.
fn build_update_payload(m: &LatestManifest, current: &str) -> Result<serde_json::Value, String> {
    if parse_version(&m.version).is_none() {
        return Err(format!(
            "update manifest rejected: invalid version {:?}",
            m.version
        ));
    }
    let (changes, changes_en) = notes_from(&m.changes, &m.changes_en, m.changelog.as_deref());
    let (current_changes, current_changes_en) = current_notes(m, current);
    // 继承 egui 的版本比较逻辑：通道上出现更新的版本就如实上报
    // （UI 据此显示「发现新版本」），但 canInstall 恒为 false ——
    // egui 通道不提供 Tauri 安装包。
    let update_available = match (parse_version(current), parse_version(&m.version)) {
        (Some(c), Some(l)) => l > c,
        _ => false,
    };
    Ok(json!({
        "updateAvailable": update_available,
        "canInstall": false,
        "channel": "egui",
        "latest": m.version,
        "current": current,
        "changes": changes,
        "changesEn": changes_en,
        "currentChanges": current_changes,
        "currentChangesEn": current_changes_en,
        "unavailableReason": UPDATE_UNAVAILABLE_REASON,
    }))
}

/// Real product version of this Tauri shell — sourced from
/// `tauri.conf.json` (kept in lockstep with the product release line).
#[tauri::command]
fn get_app_info(app: tauri::AppHandle) -> serde_json::Value {
    json!({ "current": app.package_info().version.to_string() })
}

/// Update check: fetch the public (egui-channel) manifest and surface it
/// as informational metadata. `canInstall` stays false — no download or
/// install path exists for these packages in the Tauri app.
#[tauri::command]
async fn check_update() -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let resp = ureq::get("https://opennex.download.zeadix.com/latest.json")
            .timeout(std::time::Duration::from_secs(15))
            .call()
            .map_err(|e| format!("request failed: {e}"))?;
        let m: LatestManifest = resp.into_json().map_err(|e| format!("parse failed: {e}"))?;
        build_update_payload(&m, env!("CARGO_PKG_VERSION"))
    })
    .await
    .map_err(|e| format!("task failed: {e}"))?
}

#[tauri::command]
async fn ai_chat(
    base_url: String,
    api_key: String,
    model: String,
    messages: Vec<ChatMsg>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let url = format!("{}/chat/completions", base_url.trim_end_matches('/'));
        let body = json!({
            "model": model,
            "messages": messages
                .iter()
                .map(|m| json!({"role": m.role, "content": m.content}))
                .collect::<Vec<_>>(),
        });
        let mut req = ureq::post(&url)
            .set("Content-Type", "application/json")
            .timeout(std::time::Duration::from_secs(120));
        if !api_key.is_empty() {
            req = req.set("Authorization", &format!("Bearer {api_key}"));
        }
        let resp = req
            .send_json(body)
            .map_err(|e| format!("request failed: {e}"))?;
        let v: serde_json::Value = resp.into_json().map_err(|e| format!("parse failed: {e}"))?;
        v["choices"][0]["message"]["content"]
            .as_str()
            .map(|s| s.to_string())
            .ok_or_else(|| "empty response".into())
    })
    .await
    .map_err(|e| format!("task failed: {e}"))?
}

/// 拉取 OpenAI 兼容接口的模型列表（/models），供 AI 助手一键获取。
#[tauri::command]
async fn ai_models(base_url: String, api_key: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let url = format!("{}/models", base_url.trim_end_matches('/'));
        let mut req = ureq::get(&url)
            .timeout(std::time::Duration::from_secs(15));
        if !api_key.is_empty() {
            req = req.set("Authorization", &format!("Bearer {api_key}"));
        }
        let resp = req.call().map_err(|e| format!("request failed: {e}"))?;
        let v: serde_json::Value = resp.into_json().map_err(|e| format!("parse failed: {e}"))?;
        let arr = if v.is_array() {
            v
        } else {
            v.get("data")
                .cloned()
                .unwrap_or_else(|| v.get("models").cloned().unwrap_or(json!([])))
        };
        let mut out: Vec<String> = Vec::new();
        if let Some(list) = arr.as_array() {
            for it in list {
                let id = it
                    .get("id")
                    .and_then(|x| x.as_str())
                    .map(String::from)
                    .or_else(|| it.get("name").and_then(|x| x.as_str()).map(String::from));
                if let Some(id) = id {
                    if !id.is_empty() && !out.contains(&id) {
                        out.push(id);
                    }
                }
            }
        }
        Ok(out)
    })
    .await
    .map_err(|e| format!("task failed: {e}"))?
}

pub fn run() {
    let _ = SYS.set(Mutex::new(sysinfo::System::new()));
    let _ = REMOTE_TOKEN.set(uuid::Uuid::new_v4().simple().to_string());
    let sessions: Arc<SessionMap> = Arc::default();
    let state = AppState {
        sessions: sessions.clone(),
    };
    // Dedicated runtime thread for the WS server (Tauri manages its own).
    // (spawn_fg_poller 持有 sessions 的另一份 Arc,不随下面的 move 移走)
    #[cfg(unix)]
    spawn_fg_poller(sessions.clone());
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("tokio runtime");
        rt.block_on(spawn_ws_server(sessions));
    });

    use tauri::Manager;
tauri::Builder::default()
        .setup(|app| {
            // 历史指令持久化路径 + 启动恢复(退出不清空)
            let dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::path::PathBuf::from("."));
            let _ = std::fs::create_dir_all(&dir);
            let _ = HISTORY_PATH.set(dir.join("history.json"));
            load_history_from_disk();
            Ok(())
        })
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            start_terminal,
            close_session,
            session_cwd,
            ws_port,
            list_shells,
            list_path_commands,
            list_fonts,
            remote_info,
            get_history,
            delete_history,
            get_app_info,
            ai_chat,
            ai_models,
            check_update,
            system_stats,
            resource_stats,
            session_activities,
            set_history_cap,
            clear_history,
            tunnel::tunnel_start,
            tunnel::tunnel_stop,
            tunnel::tunnel_status
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, event| {
            if let tauri::RunEvent::Exit = event {
                persist_history_now();
            }
        });
}

#[cfg(test)]
mod workspace_history_tests {
    use super::{list_shells, HistoryStore};

    /// Unix shell 检测探针(--nocapture 查看输出)
    #[test]
    fn shells_detected_on_unix() {
        let shells = list_shells();
        for s in &shells {
            println!("{} -> {} {:?}", s.name, s.program, s.args);
        }
        assert!(!shells.is_empty(), "至少检测到一个 shell");
        assert!(shells.iter().all(|s| std::path::Path::new(&s.program).exists()));
    }

    #[test]
    fn records_hits_and_mutations_are_terminal_local() {
        let mut store = HistoryStore::default();
        store.record("s1", "pwd".into());
        store.record("s2", "pwd".into());
        store.record("s1", "pwd".into());
        assert_eq!(store.get("s1")[0].hits, 2);
        assert_eq!(store.get("s2")[0].hits, 1);
        let id = store.get("s1")[0].id;
        // 一个终端删不到另一个终端的条目
        assert!(!store.delete("s2", id));
        assert!(store.delete("s1", id));
        assert_eq!(store.get("s2").len(), 1);
        store.set_cap(10); // 全局容量:应用到所有终端 + 后续新终端
        for i in 0..20 {
            store.record("s1", format!("cmd {i}"));
        }
        assert_eq!(store.get("s1").len(), 10);
        assert_eq!(store.get("s2").len(), 1);
        store.clear("s1");
        assert!(store.get("s1").is_empty());
        // 关闭终端 = 整份历史删除
        store.remove_session("s2");
        assert!(store.get("s2").is_empty());
    }
}

#[cfg(test)]
mod update_metadata_tests {
    use super::{build_update_payload, parse_version, same_version, LatestManifest};

    fn manifest(version: &str) -> LatestManifest {
        LatestManifest {
            version: version.into(),
            changes: vec!["新增: egui 新功能".into()],
            changes_en: vec!["Add: egui feature".into()],
            changelog: Some("feat: legacy line\nfix: another legacy line".into()),
            history: vec![
                history_entry("0.2.0", vec!["新增: 历史版说明"], vec!["Add: history note"]),
                history_entry("0.1.9", vec![], vec![]),
            ],
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn history_entry(
        version: &str,
        changes: Vec<&str>,
        changes_en: Vec<&str>,
    ) -> super::HistoryEntry {
        super::HistoryEntry {
            version: version.into(),
            changes: changes.into_iter().map(String::from).collect(),
            changes_en: changes_en.into_iter().map(String::from).collect(),
            changelog: None,
        }
    }

    #[test]
    fn manifest_version_must_be_strict_x_y_z() {
        assert_eq!(parse_version("0.2.0"), Some((0, 2, 0)));
        assert_eq!(parse_version("1.23.456"), Some((1, 23, 456)));
        assert_eq!(parse_version("0.0.1"), Some((0, 0, 1)));
        assert_eq!(parse_version("0.2"), None);
        assert_eq!(parse_version("0.2.0.1"), None);
        assert_eq!(parse_version("0.2.foo"), None);
        assert_eq!(parse_version(""), None);
        assert_eq!(parse_version(" 0.2.0"), None);
        assert_eq!(parse_version("0.2.0 "), None);
        assert_eq!(parse_version("+1.0.0"), None);
        assert_eq!(parse_version("-1.0.0"), None);
        assert_eq!(parse_version("０.２.０"), None);
        assert_eq!(parse_version("abc"), None);
        assert_eq!(parse_version("999999999999999999999999.0.0"), None);
    }

    #[test]
    fn version_match_is_exact_not_prefix() {
        assert!(same_version("0.2.0", "0.2.0"));
        assert!(!same_version("0.2.0", "v0.2.0"));
        assert!(!same_version(" 0.2.0 ", "0.2.0"));
        assert!(!same_version("0.2.0", "0.2"));
        assert!(!same_version("0.2.0", "0.2.1"));
        assert!(!same_version("0.2.0", "0.2.0-beta"));
    }

    #[test]
    fn payload_is_never_an_installable_tauri_update() {
        // 继承 egui 版本逻辑：更新版本如实上报，但永远不可从此安装。
        let payload = build_update_payload(&manifest("999.0.0"), "0.1.0").unwrap();
        assert_eq!(payload["updateAvailable"], true);
        assert_eq!(payload["canInstall"], false);
        assert_eq!(payload["channel"], "egui");
        assert_eq!(payload["latest"], "999.0.0");
        assert_eq!(payload["current"], "0.1.0");
        let reason = payload["unavailableReason"].as_str().unwrap();
        assert!(
            reason.contains("egui"),
            "reason must explain the egui channel: {reason}"
        );
        // 已是最新（或更新）时不再提示有新版本。
        let same = build_update_payload(&manifest("0.1.0"), "0.1.0").unwrap();
        assert_eq!(same["updateAvailable"], false);
        let older = build_update_payload(&manifest("0.1.0"), "0.2.0").unwrap();
        assert_eq!(older["updateAvailable"], false);
    }

    #[test]
    fn invalid_manifest_version_is_rejected() {
        for bad in ["latest", "0.2", "1.2.3.4", "", "x.y.z"] {
            let err = build_update_payload(&manifest(bad), "0.1.0").unwrap_err();
            assert!(
                err.contains(bad),
                "error should name the bad version {bad:?}: {err}"
            );
        }
    }

    #[test]
    fn latest_notes_come_from_changes_array() {
        let payload = build_update_payload(&manifest("999.0.0"), "0.1.0").unwrap();
        assert_eq!(payload["changes"][0], "新增: egui 新功能");
        assert_eq!(payload["changesEn"][0], "Add: egui feature");
    }

    #[test]
    fn legacy_changelog_falls_back_per_line_with_en() {
        let mut m = manifest("999.0.0");
        m.changes.clear();
        m.changes_en = vec!["Fix: english hotfix".into()];
        let payload = build_update_payload(&m, "0.1.0").unwrap();
        let changes: Vec<String> = serde_json::from_value(payload["changes"].clone()).unwrap();
        assert_eq!(
            changes,
            vec!["feat: legacy line", "fix: another legacy line"]
        );
        // English notes from the manifest survive the changelog fallback.
        let en: Vec<String> = serde_json::from_value(payload["changesEn"].clone()).unwrap();
        assert_eq!(en, vec!["Fix: english hotfix"]);
    }

    #[test]
    fn missing_english_notes_yield_empty_array_not_chinese_copy() {
        let mut m = manifest("999.0.0");
        m.changes_en.clear();
        let payload = build_update_payload(&m, "0.1.0").unwrap();
        let en: Vec<String> = serde_json::from_value(payload["changesEn"].clone()).unwrap();
        assert!(en.is_empty(), "must not fabricate English from Chinese");
        assert_eq!(payload["changes"][0], "新增: egui 新功能");
    }

    #[test]
    fn empty_notes_stay_empty_no_synthetic_log() {
        let mut m = manifest("999.0.0");
        m.changes.clear();
        m.changes_en.clear();
        m.changelog = None;
        let payload = build_update_payload(&m, "0.1.0").unwrap();
        assert_eq!(payload["changes"].as_array().unwrap().len(), 0);
        assert_eq!(payload["changesEn"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn current_changes_match_top_level_exactly() {
        let m = manifest("0.1.0");
        let payload = build_update_payload(&m, "0.1.0").unwrap();
        assert_eq!(payload["currentChanges"][0], "新增: egui 新功能");
        assert_eq!(payload["currentChangesEn"][0], "Add: egui feature");
    }

    #[test]
    fn current_changes_match_history_entry() {
        let m = manifest("999.0.0");
        let payload = build_update_payload(&m, "0.2.0").unwrap();
        assert_eq!(payload["currentChanges"][0], "新增: 历史版说明");
        assert_eq!(payload["currentChangesEn"][0], "Add: history note");
    }

    #[test]
    fn unmatched_current_never_reuses_latest_notes() {
        let m = manifest("999.0.0");
        for current in ["0.5.0", "0.1.9", "10.0.0"] {
            let payload = build_update_payload(&m, current).unwrap();
            assert!(
                payload["currentChanges"].as_array().unwrap().is_empty(),
                "current {current} must not inherit latest notes"
            );
            assert!(
                payload["currentChangesEn"].as_array().unwrap().is_empty(),
                "current {current} must not inherit latest English notes"
            );
        }
    }

    #[test]
    fn history_entry_with_empty_notes_falls_back_to_its_own_changelog_only() {
        let mut m = manifest("999.0.0");
        // 0.1.9 has empty changes; give IT a changelog — top-level notes
        // must not leak into the current-version slot.
        m.history[1].changelog = Some("fix: 0.1.9 hotfix".into());
        let payload = build_update_payload(&m, "0.1.9").unwrap();
        let changes: Vec<String> =
            serde_json::from_value(payload["currentChanges"].clone()).unwrap();
        assert_eq!(changes, vec!["fix: 0.1.9 hotfix"]);
    }

    // get_app_info 现从 tauri.conf.json 读取版本（经 AppHandle），
    // 无法在单元测试中构造 AppHandle —— 版本一致性由
    // tauri.conf.json 与 Cargo.toml 同步为 0.1.55 保证。
}

#[cfg(test)]
mod pty_state_tests {
    use super::*;

    /// 备用屏幕扫描:各种形态、跨块拆分、字符串内的同形字节。
    #[test]
    fn alt_screen_scanner_recognizes_real_switches_only() {
        let scan = |bytes: &[u8]| AltScreenScanner::new().feed(bytes);
        // 三种模式号,进出
        for seq in ["\x1b[?1049h", "\x1b[?1047h", "\x1b[?47h"] {
            assert_eq!(scan(seq.as_bytes()), Some(true), "{seq:?}");
        }
        for seq in ["\x1b[?1049l", "\x1b[?1047l", "\x1b[?47l"] {
            assert_eq!(scan(seq.as_bytes()), Some(false), "{seq:?}");
        }
        // 一条序列带多个参数(opencode 等合并下发)
        assert_eq!(scan(b"\x1b[?1000;1002;1006;1049h"), Some(true));
        assert_eq!(scan(b"\x1b[?2004;1049l"), Some(false));
        // 按数值比对:1047 不是 47,带前导/后缀数字的也不是
        assert_eq!(scan(b"\x1b[?471h"), None);
        assert_eq!(scan(b"\x1b[?1049"), None); // 没收尾
        // 非私有、非 h/l、查询形式(DECRQM)都不算切换
        assert_eq!(scan(b"\x1b[1049h"), None);
        assert_eq!(scan(b"\x1b[?1049$p"), None);
        assert_eq!(scan(b"\x1b[?1049;1$y"), None);
        assert_eq!(scan(b"\x1b[>1049h"), None);
        // 光标保存/恢复(1048)不是备用屏幕
        assert_eq!(scan(b"\x1b[?1048h\x1b[?1048l"), None);
        // OSC 标题里的普通文本不干扰;字符串结束(BEL / ST)后紧跟的切换能识别
        assert_eq!(scan(b"\x1b]0;vim is running\x07x"), None);
        assert_eq!(scan(b"\x1b]0;title\x07\x1b[?1049h"), Some(true));
        assert_eq!(scan(b"\x1b]0;title\x1b\\\x1b[?1049h"), Some(true));
        // 与真实终端词法一致:字符串里出现裸 ESC 即终止字符串,其后的
        // 切换序列照样生效(前端 xterm 也是这么判的,两边必须一致)
        assert_eq!(scan(b"\x1b]0;title \x1b[?1049h"), Some(true));
        // ST 本身(ESC \\)、两字节/带中间字节的序列不会把状态带偏
        assert_eq!(scan(b"\x1b\\\x1b(B\x1b#8\x1b[?25lplain [?1049h text"), None);
        // 序列里的 C0 控制字符不打断解析
        assert_eq!(scan(b"\x1b[?10\x0049h"), Some(true));
    }

    /// 序列被拆在两次读取之间:解析状态必须跨块保留。
    #[test]
    fn alt_screen_scanner_survives_chunk_boundaries() {
        let seq: &[u8] = b"junk\x1b[?1000;1049hmid\x1b[?1049ltail";
        for split in 1..seq.len() {
            let mut sc = AltScreenScanner::new();
            let a = sc.feed(&seq[..split]);
            let b = sc.feed(&seq[split..]);
            // feed 只返回「本块内最后一次」切换:两次切换同落一块时只看到后
            // 一次。无论怎么拆,最后观察到的必须是「离开」。
            assert_eq!(b.or(a), Some(false), "split at {split}: {a:?} / {b:?}");
            // 进入不能被漏成「离开之后」
            assert_ne!((a, b), (Some(false), Some(true)), "split at {split}");
            assert_eq!(sc.feed(b"\x1b[?1049h"), Some(true), "split at {split}: 状态已错乱");
        }
        // 一个字节一块(最坏拆分)
        let mut sc = AltScreenScanner::new();
        let mut got = Vec::new();
        for &b in b"\x1b[?1049h\x1b[?1049l" {
            if let Some(v) = sc.feed(&[b]) {
                got.push(v);
            }
        }
        assert_eq!(got, vec![true, false]);
    }

    /// 状态帧内容与推送:只在变化时推,快照一致。
    #[test]
    fn flags_push_only_on_change_with_consistent_frames() {
        let flags = PtyFlags::new();
        let mut rx = flags.tx.subscribe();
        assert!(flags.at_prompt(), "初始 = 提示符");
        assert!(rx.try_recv().is_err(), "初始不推送");

        flags.set_alt_screen(true);
        let st = rx.try_recv().unwrap();
        assert!(st.alt_screen && !st.at_prompt());
        assert!(st.frame().contains("\"atPrompt\":false"));

        // 同值不重复推
        flags.set_alt_screen(true);
        assert!(rx.try_recv().is_err());

        flags.set_shell_fg(false);
        flags.set_shell_fg(true);
        // alt 仍为 true → 仍不是提示符
        assert!(!rx.try_recv().unwrap().shell_foreground);
        assert!(rx.try_recv().unwrap().shell_foreground);
        assert!(!flags.at_prompt());

        flags.set_alt_screen(false);
        assert!(rx.try_recv().unwrap().at_prompt());
        assert!(flags.at_prompt());
    }

    /// 真实 PTY:子进程在前台时 shell 不在前台,子进程退出后恢复。
    /// 覆盖 tcgetpgrp 判定本身(Linux / macOS)。
    #[cfg(unix)]
    #[test]
    fn shell_foreground_tracks_child_processes() {
        let sessions: Arc<SessionMap> = Arc::default();
        spawn_pty(
            "fg-test".into(),
            1,
            "sh".into(),
            sessions.clone(),
            120,
            40,
            Some(vec!["/bin/sh".into()]),
            None,
            None,
        )
        .expect("spawn sh");
        let session = sessions.get("fg-test").expect("session");
        // 交互式 sh 就绪、等待输入
        std::thread::sleep(std::time::Duration::from_millis(400));
        assert_eq!(shell_in_foreground(&session), Some(true), "提示符下 shell 应在前台");

        session
            .writer
            .lock()
            .unwrap()
            .write_all(b"sleep 1\n")
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(400));
        assert_eq!(shell_in_foreground(&session), Some(false), "sleep 运行期间 shell 不在前台");

        std::thread::sleep(std::time::Duration::from_millis(1200));
        assert_eq!(shell_in_foreground(&session), Some(true), "sleep 退出后 shell 回到前台");

        let _ = sessions.remove("fg-test");
        let _ = session.killer.lock().unwrap().kill();
    }

    use std::io::Write;
}

/// 真实后端端到端:PTY + 输出泵 + 前台轮询 + 真 WebSocket。前端(自动匹配/
/// 指令历史)依赖的状态帧协议在这里验证——前端测试用的是假后端,这一段
/// 保证真实后端发出来的帧与前端读取的字段、时序一致。
#[cfg(all(test, unix))]
mod ws_state_frame_tests {
    use super::*;
    use futures_util::{SinkExt, StreamExt};
    use tokio_tungstenite::tungstenite::Message;

    type Ws = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

    /// 读到满足条件的状态帧为止(跳过二进制输出帧),超时即失败。
    async fn wait_state(ws: &mut Ws, what: &str, ok: impl Fn(&serde_json::Value) -> bool) -> serde_json::Value {
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(8);
        loop {
            let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
            assert!(!remaining.is_zero(), "等待状态超时: {what}");
            let item = tokio::time::timeout(remaining, ws.next())
                .await
                .unwrap_or_else(|_| panic!("等待状态超时: {what}"));
            match item {
                Some(Ok(Message::Text(text))) => {
                    let v: serde_json::Value =
                        serde_json::from_str(text.as_str()).expect("状态帧是合法 JSON");
                    assert_eq!(v["type"], "ptyState", "文本帧只应是 ptyState: {v}");
                    if ok(&v) {
                        return v;
                    }
                }
                Some(Ok(Message::Binary(_))) => {}
                other => panic!("连接异常结束({what}): {other:?}"),
            }
        }
    }

    async fn send_line(ws: &mut Ws, line: &str) {
        ws.send(Message::Binary(format!("{line}\r").into_bytes().into())).await.unwrap();
    }

    #[test]
    fn ws_clients_receive_authoritative_pty_state() {
        let sessions: Arc<SessionMap> = Arc::default();
        spawn_fg_poller(sessions.clone());
        let rt = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("tokio runtime");
        rt.block_on(async {
            tokio::spawn(spawn_ws_server(sessions.clone()));
            let port = wait_ws_port();
            assert!(port != 0, "WS 服务器未就绪");
            spawn_pty(
                "ws-state".into(),
                1,
                "sh".into(),
                sessions.clone(),
                120,
                40,
                Some(vec!["/bin/sh".into()]),
                None,
                None,
            )
            .expect("spawn sh");
            let url = format!("ws://127.0.0.1:{port}/ws?session=ws-state");
            let (mut ws, _) = tokio_tungstenite::connect_async(url.clone()).await.expect("connect");

            // 1) 挂载后第一帧就是当前状态:提示符(自动匹配可用)
            let first = wait_state(&mut ws, "挂载状态", |_| true).await;
            assert_eq!(first["alt"], false);
            assert_eq!(first["fgShell"], true);
            assert_eq!(first["atPrompt"], true, "{first}");

            // 2) 启动子程序(不切备用屏幕)→ 不在提示符;3) 退出后恢复
            send_line(&mut ws, "sleep 2").await;
            let busy = wait_state(&mut ws, "子进程运行中", |v| v["fgShell"] == false).await;
            assert_eq!(busy["alt"], false, "sleep 不切备用屏幕");
            assert_eq!(busy["atPrompt"], false, "{busy}");
            let back = wait_state(&mut ws, "子进程退出后", |v| v["atPrompt"] == true).await;
            assert_eq!(back["alt"], false, "{back}");

            // 4) 备用屏幕进 / 出
            send_line(&mut ws, r"printf '\033[?1049h'").await;
            let alt = wait_state(&mut ws, "进入备用屏幕", |v| v["alt"] == true).await;
            assert_eq!(alt["atPrompt"], false, "{alt}");
            send_line(&mut ws, r"printf '\033[?1049l'").await;
            let normal = wait_state(&mut ws, "退出备用屏幕", |v| v["alt"] == false).await;
            assert_eq!(normal["atPrompt"], true, "{normal}");

            // 5) 终端重建(切换工作空间):新连接挂载时立刻拿到当前状态——
            //    即使此时滚动缓冲尾部已不含切换序列,状态也不丢
            send_line(&mut ws, r"printf '\033[?1049h'").await;
            wait_state(&mut ws, "重新进入备用屏幕", |v| v["alt"] == true).await;
            let (mut ws2, _) = tokio_tungstenite::connect_async(url).await.expect("reconnect");
            let reattached = wait_state(&mut ws2, "重新挂载的状态", |_| true).await;
            assert_eq!(reattached["alt"], true, "{reattached}");
            assert_eq!(reattached["atPrompt"], false, "{reattached}");

            let _ = sessions.remove("ws-state");
        });
    }
}
