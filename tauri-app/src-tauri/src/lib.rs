//! OpenNex Tauri shell — PTY sessions + local WebSocket byte pump.
//!
//! Architecture (VS Code model): the frontend owns the VT parser and
//! renderer (xterm.js + WebGL addon). The Rust side only spawns PTYs
//! and pumps RAW bytes both ways over a localhost WebSocket — no VT
//! parsing here, minimal latency, no per-cell serialization.

mod activity;
mod command_result;
mod history_input;
mod platform;
mod resources;
mod terminal_link;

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
    pub grid: (u16, u16),
    /// shell 自身是否在前台(= 用户正对着 shell 提示符)。有任何子进程占着
    /// 前台(无论是否切屏:python REPL、claude 等)即为 false。Unix 问内核的
    /// 前台进程组;Windows 先看进程树、再由辅助进程确认该进程挂在 shell 的
    /// 控制台上(见 platform.rs「Windows:前台程序」)。WSL 的 Linux 侧进程
    /// 不可见,恒为 true。
    pub shell_foreground: bool,
    /// 稳定前台程序名(标签自动命名用)。空串 = shell 在前台 / 程序尚
    /// 不够稳定(见 spawn_fg_poller 的 1.5s 窗口)。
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
            "cols": self.grid.0,
            "rows": self.grid.1,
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
    grid: Mutex<(u16, u16)>,
    alt_screen: std::sync::atomic::AtomicBool,
    shell_fg: std::sync::atomic::AtomicBool,
    private_input: std::sync::atomic::AtomicBool,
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
            grid: Mutex::new((80, 24)),
            alt_screen: std::sync::atomic::AtomicBool::new(false),
            shell_fg: std::sync::atomic::AtomicBool::new(true),
            private_input: std::sync::atomic::AtomicBool::new(false),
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
            grid: *self.grid.lock().unwrap(),
            alt_screen: self.alt_screen.load(Relaxed),
            shell_foreground: self.shell_fg.load(Relaxed) && !self.private_input.load(Relaxed),
            fg_name: self.fg_name.lock().unwrap().clone(),
        }
    }

    /// 是否正对着 shell 提示符(热路径:无锁读)。
    fn at_prompt(&self) -> bool {
        use std::sync::atomic::Ordering::Relaxed;
        self.shell_fg.load(Relaxed)
            && !self.alt_screen.load(Relaxed)
            && !self.private_input.load(Relaxed)
    }

    fn set_grid(&self, cols: u16, rows: u16) {
        self.change(|f| *f.grid.lock().unwrap() = (cols, rows));
    }

    fn set_private_input(&self, v: bool) {
        use std::sync::atomic::Ordering::Relaxed;
        if self.private_input.load(Relaxed) != v {
            self.change(|f| f.private_input.store(v, Relaxed));
        }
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
                0x20..=0x3f if self.csi.len() < 64 => {
                    self.csi.push(b);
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
    // Actual startup profile, before hooks. Never replay foreground commands.
    launch: Vec<String>,
    start_dir: std::path::PathBuf,
    last_cwd: Mutex<Option<String>>,
    /// Immutable owner: reattaching must never move a session between workspaces.
    workspace_id: u64,
    /// 本终端的稳定 id —— 历史指令按它键控(输出泵在锁外用它记录)。
    id: String,
    /// 子进程结束后不再用可能被系统复用的 PID 查询工作目录。
    exit_status: Arc<Mutex<Option<String>>>,
    /// 前台状态(见 [`PtyState`]):输出泵写备用屏幕标志,前台轮询写
    /// shell 是否在前台;输入路径无锁读,变化时推给已连接的前端。
    flags: Arc<PtyFlags>,
    capture: Arc<command_result::Capture>,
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

mod sharing;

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
    #[serde(default)]
    used_at: u64,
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
static HISTORY_CAP: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(HISTORY_CAP_DEFAULT);
fn history_cap() -> usize {
    HISTORY_CAP.load(std::sync::atomic::Ordering::Relaxed)
}

/// 历史指令落盘路径(setup 时解析;测试环境未设置 → 持久化 no-op)。
static HISTORY_PATH: OnceLock<std::path::PathBuf> = OnceLock::new();

// 只排队一次唤醒。工作线程拿最新快照，所有写入遵循 history → PERSIST_SERIAL
// 的锁顺序，退出和显式删除也不会被早期快照覆盖。
static PERSIST_SERIAL: Mutex<()> = Mutex::new(());
static PERSIST_QUEUE: OnceLock<std::sync::mpsc::SyncSender<()>> = OnceLock::new();

fn write_history(store: &HistoryStore) -> Result<(), String> {
    let Some(path) = HISTORY_PATH.get() else {
        return Ok(());
    };
    write_history_file(path, store)
}

fn write_history_file(path: &std::path::Path, store: &HistoryStore) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let data = serde_json::to_vec(store).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, data)
        .and_then(|_| std::fs::rename(&tmp, path))
        .map_err(|e| e.to_string())
}

fn persist_history_snapshot() {
    if HISTORY_PATH.get().is_none() {
        return;
    }
    let tx = PERSIST_QUEUE.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        std::thread::spawn(move || {
            while rx.recv().is_ok() {
                persist_history_now();
            }
        });
        tx
    });
    let _ = tx.try_send(());
}

fn persist_history_now() {
    let store = history().lock().unwrap();
    let _serial = PERSIST_SERIAL.lock().unwrap();
    let snapshot = store.clone();
    drop(store);
    if let Err(err) = write_history(&snapshot) {
        eprintln!("history write failed: {err}");
    }
}

fn change_history(change: impl FnOnce(&mut HistoryStore) -> bool) -> Result<bool, String> {
    let mut store = history().lock().unwrap();
    let mut next = store.clone();
    if !change(&mut next) {
        return Ok(false);
    }
    let _serial = PERSIST_SERIAL.lock().unwrap();
    write_history(&next)?;
    *store = next;
    Ok(true)
}

// 常见凭据不进历史。前导空格允许用户主动跳过一行。
fn private_command(line: &str) -> bool {
    let lower = line.to_ascii_lowercase();
    let text = lower.as_str();
    line.starts_with(' ')
        || line.len() > 16384
        || [
            "password",
            "passwd",
            "passphrase",
            "secret",
            "token",
            "api_key",
            "apikey",
            "api-key",
            "authorization:",
            "bearer ",
            "private key",
            "access_key",
            "credential",
            "sshpass ",
            "ghp_",
            "github_pat_",
            "sk-live-",
            "sk-proj-",
            "akia",
            "xoxb-",
            "curl -u ",
            "docker login",
            "mysql -p",
            "redis-cli -a ",
            "pwd=",
        ]
        .iter()
        .any(|part| text.contains(part))
        || text.split_whitespace().any(|arg| {
            arg.split_once("://")
                .is_some_and(|(_, rest)| rest.split('/').next().unwrap_or("").contains('@'))
        })
}

/// 启动时恢复历史指令(setup 调用一次)。
fn load_history_from_disk() {
    let Some(path) = HISTORY_PATH.get() else {
        return;
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return;
    };
    if let Ok(mut store) = serde_json::from_str::<HistoryStore>(&raw) {
        for h in store.sessions.values_mut() {
            h.cap = h.cap.clamp(10, 10_000);
            h.entries.retain(|e| !private_command(&e.cmd));
            h.entries.truncate(h.cap);
        }
        *history().lock().unwrap() = store;
    }
}

impl HistoryStore {
    fn record(&mut self, session_id: &str, line: String) {
        if private_command(&line) {
            return;
        }
        let hist = self.sessions.entry(session_id.to_string()).or_default();
        hist.cap = history_cap();
        let mut entry = if let Some(pos) = hist.entries.iter().position(|e| e.cmd == line) {
            let mut entry = hist.entries.remove(pos);
            entry.hits = entry.hits.saturating_add(1);
            entry
        } else {
            self.next_id += 1;
            HistEntry {
                id: self.next_id,
                cmd: line,
                hits: 1,
                used_at: 0,
            }
        };
        entry.used_at = unix_ms();
        hist.entries.insert(0, entry);
        hist.entries.truncate(hist.cap);
        persist_history_snapshot();
    }

    fn get(&self, session_id: &str) -> &[HistEntry] {
        self.sessions
            .get(session_id)
            .map(|h| h.entries.as_slice())
            .unwrap_or(&[])
    }

    fn copy_session(&mut self, source: &str, target: &str) -> bool {
        if source == target || self.sessions.contains_key(target) {
            return false;
        }
        if let Some(mut snapshot) = self.sessions.get(source).cloned() {
            for entry in &mut snapshot.entries {
                self.next_id += 1;
                entry.id = self.next_id;
            }
            self.sessions.insert(target.to_owned(), snapshot);
            persist_history_snapshot();
        }
        true
    }

    fn delete(&mut self, session_id: &str, id: u64) -> bool {
        let Some(hist) = self.sessions.get_mut(session_id) else {
            return false;
        };
        let before = hist.entries.len();
        hist.entries.retain(|e| e.id != id);
        hist.entries.len() != before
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
        persist_history_snapshot();
    }

    /// 关闭终端 = 该终端的历史一并删除(用户语义)。
    fn remove_session(&mut self, session_id: &str) {
        if self.sessions.remove(session_id).is_some() {
            persist_history_snapshot();
        }
    }

    fn clear(&mut self, session_id: &str) {
        if let Some(hist) = self.sessions.get_mut(session_id) {
            hist.entries.clear();
        }
    }
}

static HISTORY: OnceLock<Mutex<HistoryStore>> = OnceLock::new();
fn history() -> &'static Mutex<HistoryStore> {
    HISTORY.get_or_init(|| Mutex::new(HistoryStore::default()))
}

fn record_line(session_id: &str, line: String, capture: &command_result::Capture) {
    if private_command(&line) {
        return;
    }
    history().lock().unwrap().record(session_id, line);
    capture.changed.send_replace(());
}

#[allow(clippy::too_many_arguments)]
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
    // Windows ConPTY uses signed 16-bit COORD. Never start a zero-size PTY.
    if !valid_grid(cols, rows) {
        return Err("invalid terminal size".into());
    }
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("openpty: {e}"))?;
    // 默认 shell 的解析规则只此一处(见 platform::resolve_default_shell)。
    let default_shell = platform::resolve_default_shell(shell.as_deref());
    let (program, args) = match command.as_deref() {
        Some([program, args @ ..]) => (program.as_str(), args.to_vec()),
        _ => (default_shell.as_str(), platform::shell_args(&default_shell)),
    };
    let mut cmd = CommandBuilder::new(program);
    // Launching from another terminal may export its dimensions. They take
    // precedence over the new PTY in some shells and full-screen programs.
    cmd.env_remove("COLUMNS");
    cmd.env_remove("LINES");
    for arg in &args {
        cmd.arg(arg);
    }
    let (capture, marker) = command_result::Capture::install(&mut cmd, program, &args);
    let capture = Arc::new(capture);
    // Restored per-terminal working directory (workspace path memory);
    // silently fall back to the user's home directory when the dir no longer
    // exists. (Windows 的 GUI 进程里没有 HOME:以前会落到盘符根目录。)
    let home = platform::home_dir();
    let start_dir = match cwd.as_deref() {
        Some(dir) if std::path::Path::new(dir).is_dir() => std::path::PathBuf::from(dir),
        _ => home,
    };
    cmd.cwd(&start_dir);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    // 从 Dock / 启动器启动时环境里没有 LANG:给终端补一个 UTF-8 区域设置,
    // 否则 zsh 不按多字节处理输入(中文输入、退格都出问题)。
    if let Some(lang) = platform::default_lang() {
        cmd.env("LANG", lang);
    }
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
    flags.set_grid(cols, rows);
    sessions.insert_named(
        session_id.clone(),
        display_name,
        PtySession {
            launch: std::iter::once(program.to_owned()).chain(args).collect(),
            start_dir,
            last_cwd: Mutex::new(None),
            workspace_id,
            id: session_id.clone(),
            exit_status: exit_status.clone(),
            flags: flags.clone(),
            capture: capture.clone(),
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
            PtyOutput {
                bcast: s.bcast.clone(),
                scrollback,
            },
            s.kill.clone(),
            s.last_activity_ms.clone(),
            Some((&s.id, &capture, marker)),
        );
    });
    // Waiter thread: reap the child on exit and record its status
    // (exit code / signal) for the EOF sentinel.
    std::thread::spawn(move || {
        let st = child.wait();
        sharing::end_if_shared(&session_id);
        // portable_pty 的 signal 字段私有:非成功一律报 exit_code
        *st_ref.lock().unwrap() = Some(match &st {
            Ok(s) if s.success() => "exit 0".to_string(),
            Ok(s) => format!("exit {}", s.exit_code()),
            Err(e) => format!("wait-error {e}"),
        });
    });
    Ok(())
}

/// 一次前台探测的结果。`shell_fg` / `leader` 为 None = 取不到,调用方保持原值。
struct FgProbe {
    shell_fg: Option<bool>,
    /// 前台进程的 pid(等于 shell 自己 = 提示符下)。
    leader: Option<u32>,
    /// 前台进程名(平台已经顺手拿到时;否则调用方用 process_name 去查)。
    name: Option<String>,
}

/// Unix:shell 自身是否在前台进程组。shell 是会话首进程(pgid == pid),
/// `tcgetpgrp(pty) == pid` ⇔ 没有任何子进程占着前台 ⇔ 用户正对着提示符。
#[cfg(unix)]
fn probe_foreground(session: &PtySession) -> FgProbe {
    let master = session.master.lock().unwrap_or_else(|e| e.into_inner());
    match master.process_group_leader() {
        Some(pg) => FgProbe {
            shell_fg: Some(pg as u32 == session.pid),
            leader: Some(pg as u32),
            name: None,
        },
        None => FgProbe {
            shell_fg: None,
            leader: None,
            name: None,
        },
    }
}

/// shell 自己是否在前台(测试用;即 probe_foreground 的 shell_fg)。
#[cfg(all(unix, test))]
fn shell_in_foreground(session: &PtySession) -> Option<bool> {
    probe_foreground(session).shell_fg
}

/// Windows:进程树筛出候选,再让辅助进程确认候选是否真的挂在 shell 的
/// 控制台上(两步的理由见 platform.rs「Windows:前台程序」)。
#[cfg(windows)]
fn probe_foreground(
    session: &PtySession,
    tree: &platform::ProcTree,
    prober: &mut platform::ConsoleProber,
) -> FgProbe {
    let unknown = || FgProbe {
        shell_fg: None,
        leader: None,
        name: None,
    };
    match platform::fg_step(tree, session.pid) {
        platform::FgStep::Unknown => unknown(),
        platform::FgStep::Prompt => FgProbe {
            shell_fg: Some(true),
            leader: Some(session.pid),
            name: None,
        },
        platform::FgStep::NeedConsole(cands) => match prober.console_members(session.pid) {
            None => unknown(),
            Some(members) => {
                let (fg, leader, name) = platform::fg_after_console(session.pid, &cands, &members);
                FgProbe {
                    shell_fg: Some(fg),
                    leader: Some(leader),
                    name: Some(name),
                }
            }
        },
    }
}

/// 前台轮询:定时问一次「谁在前台」,变化即推送。Unix 每 100ms 一次廉价的
/// tcgetpgrp 系统调用;Windows 每 200ms 拍一次进程表快照(所有会话共用),
/// 有候选进程时再问一次辅助进程。
/// 它让「不切备用屏幕的子程序」(python / node REPL、claude 之类内联 TUI)
/// 也能被识别——这类程序不会发 1049 序列。
///
/// 同时维护「稳定前台程序名」(标签自动命名):同一程序在前台持续 ≥1.5s
/// 才发布其程序名——`ls` / `git status` 这类瞬时命令不再让标签名闪烁;
/// shell 回到前台立即清空(恢复目录名/用户改过的名字)。已发布的程序
/// (如长期运行的 vim)保持名字,不因循环重复发布。
#[cfg(any(unix, windows))]
fn spawn_fg_poller(sessions: Arc<SessionMap>) {
    use std::time::{Duration, Instant};
    const STABLE_WINDOW: Duration = Duration::from_millis(1500);
    // 探测间隔。Windows 每次要拍进程表快照,放宽一倍——状态变化本身不急
    // (程序名要稳定 1.5s 才发布)。
    #[cfg(unix)]
    const TICK: Duration = Duration::from_millis(100);
    #[cfg(windows)]
    const TICK: Duration = Duration::from_millis(200);
    struct Track {
        pid: u32,
        since: Instant,
    }
    std::thread::spawn(move || {
        // session_id → 当前观察的前台程序(pid + 开始时刻)
        let mut tracks: HashMap<u32, Track> = HashMap::new();
        // session_id → 已发布(程序 pid, 名字);名字空 = shell 在前台
        let mut published: HashMap<u32, (u32, String)> = HashMap::new();
        // Windows:问控制台的辅助进程,按需启动、全程复用。
        #[cfg(windows)]
        let mut prober = platform::ConsoleProber::new();
        loop {
            std::thread::sleep(TICK);
            let live: Vec<Arc<PtySession>> = {
                let inner = sessions.inner.lock().unwrap_or_else(|e| e.into_inner());
                inner.values().cloned().collect()
            };
            // Windows:没有会话时不必拍进程表。
            #[cfg(windows)]
            let tree = if live.is_empty() {
                platform::ProcTree::default()
            } else {
                platform::children_by_parent()
            };
            let live_ids: Vec<u32> = live.iter().map(|s| s.pid).collect();
            for session in live {
                let sid = session.pid;
                #[cfg(unix)]
                let probe = probe_foreground(&session);
                #[cfg(windows)]
                let probe = probe_foreground(&session, &tree, &mut prober);
                if let Some(fg) = probe.shell_fg {
                    session.flags.set_shell_fg(fg);
                }
                match probe.leader {
                    // shell 自己占前台(或取不到):清掉程序名
                    Some(pid) if pid == sid => {
                        tracks.remove(&sid);
                        if published.get(&sid).is_some_and(|(_, n)| !n.is_empty()) {
                            published.insert(sid, (sid, String::new()));
                            session.flags.set_fg_name(String::new());
                        }
                    }
                    Some(pid) => {
                        let now = Instant::now();
                        match tracks.get(&sid) {
                            Some(t) if t.pid == pid => {
                                let stable = now.duration_since(t.since) >= STABLE_WINDOW;
                                let is_new =
                                    published.get(&sid).is_none_or(|(ppid, _)| *ppid != pid);
                                if stable && is_new {
                                    if session.capture.input.lock().unwrap().mark_running() {
                                        session.capture.changed.send_replace(());
                                    }
                                    let name =
                                        probe.name.clone().or_else(|| platform::process_name(pid));
                                    if let Some(name) = name {
                                        published.insert(sid, (pid, name.clone()));
                                        session.flags.set_fg_name(name);
                                    }
                                }
                            }
                            _ => {
                                session.capture.input.lock().unwrap().observe_foreground();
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

// 远程 SSH 的子进程对本地进程组不可见。只检查最后一行的有界尾部，
// 识别常见的口令提示。避免把输出内容写到日志或历史。
fn private_prompt(bytes: &[u8]) -> bool {
    let tail = &bytes[bytes.len().saturating_sub(256)..];
    let last = tail.rsplit(|&b| b == b'\n').next().unwrap_or_default();
    if !last.contains(&b':') && !last.contains(&0xef) {
        return false;
    }
    let lower = String::from_utf8_lossy(last).to_ascii_lowercase();
    let text = lower.trim_end();
    (text.ends_with(':') || text.ends_with('：'))
        && [
            "password",
            "passphrase",
            "verification code",
            "one-time code",
            "enter pin",
            "密码",
            "口令",
            "密碼",
            "验证码",
            "パスワード",
            "passwort",
            "mot de passe",
        ]
        .iter()
        .any(|key| text.contains(key))
}

struct PtyOutput {
    bcast: tokio::sync::broadcast::Sender<Vec<u8>>,
    scrollback: Arc<Mutex<Vec<u8>>>,
}

/// Blocking PTY -> broadcast pump, run once per session on a worker
/// thread. Every chunk appends to the scrollback tail and fans out to
/// all currently-attached WebSockets.
fn pump_reader(
    flags: Arc<PtyFlags>,
    exit_status: Arc<Mutex<Option<String>>>,
    mut reader: Box<dyn std::io::Read + Send>,
    PtyOutput { bcast, scrollback }: PtyOutput,
    kill: Arc<Mutex<bool>>,
    activity: Arc<AtomicU64>,
    mut completion: Option<(&str, &command_result::Capture, command_result::Marker)>,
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
                let chunk = if let Some((id, capture, marker)) = &mut completion {
                    marker.filter(&buf[..n], |status| {
                        let mut input = capture.input.lock().unwrap();
                        // The shell has returned even if the foreground poll
                        // still points at the previous process for another tick.
                        flags.set_shell_fg(true);
                        let visible = input.running().is_some();
                        if let Some(line) = input.finish(status) {
                            record_line(id, line, capture);
                        } else if visible {
                            capture.changed.send_replace(());
                        }
                    })
                } else {
                    buf[..n].to_vec()
                };
                if chunk.is_empty() {
                    continue;
                }

                // 备用屏幕进/出(1049/1047/47):流式扫描,状态跨块保留
                if let Some(v) = scanner.feed(&chunk) {
                    flags.set_alt_screen(v);
                }
                {
                    let mut sb = scrollback.lock().unwrap();
                    sb.extend_from_slice(&chunk);
                    flags.set_private_input(private_prompt(&sb));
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
    if let Some((_, capture, _)) = completion {
        let mut input = capture.input.lock().unwrap();
        let visible = input.running().is_some();
        input.close();
        if visible {
            capture.changed.send_replace(());
        }
    }
    // Session ended: a sentinel lets the frontend print the exit state.
    // 等待 waiter 写入退出状态(最多 500ms),把真实退出码带给前端
    let mut waited = 0;
    loop {
        if waited >= 500 {
            break;
        }
        if exit_status.lock().unwrap().is_some() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
        waited += 50;
    }
    let status = exit_status
        .lock()
        .unwrap()
        .clone()
        .unwrap_or_else(|| "closed".into());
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
            super::PtyOutput {
                bcast: sender,
                scrollback: scrollback.clone(),
            },
            Arc::new(Mutex::new(false)),
            activity.clone(),
            None,
        );
        assert_eq!(activity.load(Ordering::Relaxed), 0);
        assert_eq!(*scrollback.lock().unwrap(), prompt);
        assert_eq!(receiver.try_recv().unwrap(), prompt);
    }
}

enum Client {
    Desktop,
    Remote { readonly: bool },
}

impl PtySession {
    fn resize_grid(&self, cols: u16, rows: u16) -> bool {
        let master = self.master.lock().unwrap();
        let same = master
            .get_size()
            .is_ok_and(|s| (s.cols, s.rows) == (cols, rows));
        if !same
            && master
                .resize(PtySize {
                    rows,
                    cols,
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .is_err()
        {
            return false;
        }
        self.flags.set_grid(cols, rows);
        true
    }
}

fn valid_grid(cols: u16, rows: u16) -> bool {
    (2..=32767).contains(&cols) && (1..=32767).contains(&rows)
}

fn resize_request(text: &str) -> Option<(u16, u16)> {
    let v = serde_json::from_str::<serde_json::Value>(text).ok()?;
    if v["type"] != "resize" {
        return None;
    }
    let cols = u16::try_from(v["cols"].as_u64()?).ok()?;
    let rows = u16::try_from(v["rows"].as_u64()?).ok()?;
    valid_grid(cols, rows).then_some((cols, rows))
}

async fn session_ws(mut socket: WebSocket, sessions: Arc<SessionMap>, sid: String, client: Client) {
    let readonly = matches!(client, Client::Remote { readonly: true });
    let Some(session) = sessions.get(&sid) else {
        let _ = socket
            .send(Message::Text(
                "{\"t\":\"error\",\"msg\":\"no session\"}".into(),
            ))
            .await;
        return;
    };
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Vec<u8>>();
    let mut recorded = session.capture.changed.subscribe();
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
            Ok(()) = recorded.changed() => {
                if socket.send(Message::Text(r#"{"type":"historyRecorded"}"#.into())).await.is_err(){break;}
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
                        // A shared PTY has one grid. Phones mirror it, even when
                        // they have permission to type.
                        if !matches!(client, Client::Desktop) { continue; }
                        let Some((cols, rows)) = resize_request(&text) else { continue; };
                        if !session.resize_grid(cols, rows)
                            && socket.send(Message::Text(r#"{"type":"resizeFailed"}"#.into())).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Binary(bytes))) => {
                        if readonly {continue;}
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
                        // 多个连接共享同一条 PTY 的输入状态。先登记候选，再写入，
                        // 避免快速命令的结果先到。写入期间不持有输入锁。
                        let mut writer=session.writer.lock().unwrap();
                        session.capture.input.lock().unwrap().submit(&bytes,session.flags.at_prompt(),|line|{
                            record_line(&session.id,line,&session.capture);
                        });
                        if writer.write_all(&bytes).is_err() {
                            break;
                        }
                        let _ = writer.flush();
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
    let Some(sid) = q.get("session").cloned() else {
        return axum::http::StatusCode::NOT_FOUND.into_response();
    };
    if addr.ip().is_loopback()
        && q.get("desktop").map(String::as_str) == Some(sharing::desktop_key())
    {
        return ws.on_upgrade(move |socket| session_ws(socket, sessions, sid, Client::Desktop));
    }
    let Some((readonly, mut lifetime)) =
        sharing::authorize(q.get("k").map_or("", String::as_str), &sid)
    else {
        return axum::http::StatusCode::UNAUTHORIZED.into_response();
    };
    ws.on_upgrade(move |socket| async move {
        tokio::select! {
            biased;
            _=lifetime.changed()=>{},
            _=session_ws(socket,sessions,sid,Client::Remote { readonly })=>{},
        }
    })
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
    match sharing::sessions(q.get("k").map_or("", String::as_str), &sessions) {
        Some(value) => (
            [(axum::http::header::CACHE_CONTROL, "no-store")],
            Json(value),
        )
            .into_response(),
        None => axum::http::StatusCode::UNAUTHORIZED.into_response(),
    }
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
                (
                    [(axum::http::header::CACHE_CONTROL, "no-store")],
                    Html(String::from_utf8_lossy(REMOTE_HTML).into_owned()),
                )
                    .into_response()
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
            let svc = hyper::service::service_fn(
                move |mut req: hyper::http::Request<hyper::body::Incoming>| {
                    let app = app.clone();
                    async move {
                        // 手动 serve 时不自动注入 ConnectInfo——按 axum 的
                        // 连接信息扩展键补上(WebSocketUpgrade 依赖它)
                        req.extensions_mut()
                            .insert(axum::extract::ConnectInfo(remote_addr));
                        let (parts, body) = req.into_parts();
                        let req =
                            axum::extract::Request::from_parts(parts, axum::body::Body::new(body));
                        app.clone()
                            .oneshot(req)
                            .await
                            .map_err(std::io::Error::other)
                    }
                },
            );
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

/// 起一个终端(或在会话已存在时直接接回去)。开 PTY、fork 子进程、必要时等
/// WS 端口就绪都是阻塞操作——放到阻塞线程池,不占 UI 线程。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn start_terminal(
    state: tauri::State<'_, AppState>,
    cols: u16,
    rows: u16,
    command: Option<Vec<String>>,
    shell: Option<String>,
    name: Option<String>,
    session_id: Option<String>,
    cwd: Option<String>,
    workspace_id: u64,
) -> Result<serde_json::Value, String> {
    let sessions = state.sessions.clone();
    tauri::async_runtime::spawn_blocking(move || {
        start_terminal_blocking(
            &sessions,
            cols,
            rows,
            command,
            shell,
            name,
            session_id,
            cwd,
            workspace_id,
        )
    })
    .await
    .map_err(|e| format!("task failed: {e}"))?
}

#[allow(clippy::too_many_arguments)]
fn start_terminal_blocking(
    sessions: &Arc<SessionMap>,
    cols: u16,
    rows: u16,
    command: Option<Vec<String>>,
    shell: Option<String>,
    name: Option<String>,
    session_id: Option<String>,
    cwd: Option<String>,
    workspace_id: u64,
) -> Result<serde_json::Value, String> {
    let windows_build = platform::conpty_build();
    let session_id = session_id.unwrap_or_else(|| uuid::Uuid::new_v4().simple().to_string());
    let display_name = name.unwrap_or_else(|| "bash".into());
    // Reattach path: the session already exists (workspace switch
    // remounted the pane) — keep the running shell, just hand back the
    // WS port; the socket replays scrollback into the fresh xterm.
    // Ownership is verified so a stale config can never reattach a
    // terminal into (and record history under) the wrong workspace.
    // 真正启动的程序(可执行文件名)报回前端:终端标签名要反映实际启动的 shell,
    // 而前端新建标签时只知道「默认 shell」的解析结果,甚至只是按平台猜的。
    let shell_stem = platform::file_stem(
        command
            .as_ref()
            .and_then(|c| c.first())
            .map(String::as_str)
            .unwrap_or(&platform::resolve_default_shell(shell.as_deref())),
    );
    if let Some(existing) = sessions.get(&session_id) {
        if existing.workspace_id != workspace_id {
            return Err(format!(
                "session {session_id} belongs to workspace {}, not {workspace_id}",
                existing.workspace_id
            ));
        }
        let ws_port = wait_ws_port();
        return Ok(
            json!({ "session": session_id, "wsPort": ws_port, "desktopKey":sharing::desktop_key(), "name": display_name, "shell": shell_stem, "windowsBuild": windows_build }),
        );
    }
    spawn_pty(
        session_id.clone(),
        workspace_id,
        display_name.clone(),
        sessions.clone(),
        cols,
        rows,
        command,
        shell,
        cwd,
    )?;
    let ws_port = wait_ws_port();
    Ok(
        json!({ "session": session_id, "wsPort": ws_port, "desktopKey":sharing::desktop_key(), "name": display_name, "shell": shell_stem, "windowsBuild": windows_build }),
    )
}

/// Explicitly end a session (its terminal tab was closed). Detached
/// sessions are otherwise kept alive for reattach.
#[tauri::command]
fn close_session(state: tauri::State<AppState>, session_id: String) -> Result<(), String> {
    if let Some(s) = state.sessions.get(&session_id) {
        s.capture.input.lock().unwrap().close();
        *s.kill.lock().unwrap() = true;
        let _ = s.killer.lock().unwrap().kill();
    }
    sharing::end_if_shared(&session_id);
    state.sessions.remove(&session_id);
    // 关闭终端 = 该终端的历史一并删除(每终端一份历史)。
    history().lock().unwrap().remove_session(&session_id);
    Ok(())
}

impl PtySession {
    fn live_cwd(&self) -> Option<String> {
        if self.exit_status.lock().unwrap().is_some() {
            return None;
        }
        let dir = platform::process_cwd(self.pid)?;
        if !std::path::Path::new(&dir).is_dir() {
            return None;
        }
        *self.last_cwd.lock().unwrap() = Some(dir.clone());
        Some(dir)
    }

    fn remembered_cwd(&self) -> Option<String> {
        let last = self.last_cwd.lock().unwrap().clone();
        last.filter(|dir| std::path::Path::new(dir).is_dir())
            .or_else(|| {
                self.start_dir
                    .is_dir()
                    .then(|| self.start_dir.to_string_lossy().into_owned())
            })
    }
}

// Snapshot history before the new tab mounts. The source may still be waiting
// for its first layout, or the shell may have exited while the tab remains.
fn prepare_terminal_copy(
    sessions: &SessionMap,
    source: &str,
    target: &str,
    workspace_id: u64,
) -> Result<serde_json::Value, String> {
    let session = sessions.get(source);
    if session
        .as_ref()
        .is_some_and(|s| s.workspace_id != workspace_id)
    {
        return Err("workspace mismatch".into());
    }
    let live = session.as_ref().and_then(|s| s.live_cwd());
    let fallback = live.is_none();
    let cwd = live.or_else(|| session.as_ref().and_then(|s| s.remembered_cwd()));
    let command = session.as_ref().map(|s| &s.launch);

    // Saved layouts and history are persisted independently. Never overwrite
    // an existing history or attach a copy to another live terminal.
    let active = sessions.inner.lock().unwrap();
    if active
        .get(source)
        .is_some_and(|s| s.workspace_id != workspace_id)
    {
        return Err("workspace mismatch".into());
    }
    let mut store = history().lock().unwrap();
    if active.contains_key(target) || !store.copy_session(source, target) {
        let max = active
            .keys()
            .chain(store.sessions.keys())
            .filter_map(|key| key.parse::<u32>().ok())
            .max()
            .unwrap_or(0);
        return Ok(json!({"retryAfter": max}));
    }
    Ok(json!({"command": command, "cwd": cwd, "fallback": fallback}))
}

#[tauri::command]
async fn copy_terminal(
    state: tauri::State<'_, AppState>,
    source: String,
    target: String,
    workspace_id: u64,
) -> Result<serde_json::Value, String> {
    let sessions = state.sessions.clone();
    tauri::async_runtime::spawn_blocking(move || {
        prepare_terminal_copy(&sessions, &source, &target, workspace_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The session shell's current working directory (/proc pid cwd) —
/// feeds the workspace path memory (per-terminal cwd restore).
#[tauri::command]
async fn session_cwd(
    state: tauri::State<'_, AppState>,
    session_id: String,
) -> Result<Option<String>, String> {
    let sessions = state.sessions.clone();
    // 每个终端每 3 秒问一次:读别的进程的目录是阻塞的系统调用,别放在 UI 线程。
    tauri::async_runtime::spawn_blocking(move || {
        sessions
            .get(&session_id)
            .and_then(|s| s.live_cwd().or_else(|| s.remembered_cwd()))
    })
    .await
    .map_err(|e| format!("task failed: {e}"))
}

/// Keep native selection local to the desktop window. The webview receives
/// only paths explicitly picked by the user and never needs filesystem access.
#[tauri::command]
async fn pick_terminal_paths(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    session_id: String,
    folders: bool,
) -> Result<Vec<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let cwd = session_cwd(state, session_id).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = window.dialog().file().set_parent(&window);
        if let Some(dir) = cwd {
            dialog = dialog.set_directory(dir);
        }
        let paths = if folders {
            dialog.blocking_pick_folders()
        } else {
            dialog.blocking_pick_files()
        };
        paths
            .unwrap_or_default()
            .into_iter()
            .map(|file| {
                let path = file.into_path().map_err(|err| err.to_string())?;
                if !path.is_absolute() {
                    return Err("expected an absolute path".into());
                }
                path.into_os_string()
                    .into_string()
                    .map_err(|_| "invalid path encoding".into())
            })
            .collect()
    })
    .await
    .map_err(|err| err.to_string())?
}

/// Locally installed font families — feeds the WYSIWYG font pickers.
/// Linux 走 fontconfig,macOS / Windows 扫字体目录(见 platform::list_fonts);
/// 可能要读几百个文件,放在阻塞线程池里。
#[tauri::command]
async fn list_fonts() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(platform::list_fonts)
        .await
        .map_err(|e| format!("task failed: {e}"))
}

/// Executables reachable via PATH as bare names (sorted, deduped) —
/// feeds the auto-match suggestion list (port of egui's completion.rs).
#[tauri::command]
async fn list_path_commands() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(platform::list_path_commands)
        .await
        .map_err(|e| format!("task failed: {e}"))
}

/// Remote-control endpoint info for the in-app QR view.
/// Three-level resource sampling for the 系统资源 panel: focused
/// terminal, active workspace, and GLOBAL = every terminal across all
/// workspaces (sum of each session's shell tree). The UI itself
/// (opennex-tauri + WebKit processes + tunnels) is deliberately NOT
/// counted — its footprint dwarfs the shells' and the panel's promise
/// is "terminal usage", not "whole app" (let alone whole machine).
///
/// `focused`/`workspace` carry SESSION SLOT ids (the frontend's term-N
/// numbers) which map to the session shell pids here — raw pids from
/// the frontend would be meaningless (and dangerous: slot 1 is init).
/// The sampling itself runs on a dedicated thread (see `resources`):
/// this command only hands over the request and waits, so a pathological
/// process tree (a program forking thousands of short-lived children)
/// can never stall the UI thread again.
#[tauri::command]
async fn resource_stats(
    state: tauri::State<'_, AppState>,
    focused: Vec<String>,
    workspace: Vec<String>,
) -> Result<serde_json::Value, String> {
    let sessions = state.sessions.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // 槽位号 → shell pid(只在这一步短暂持锁,采样本身不碰会话表)。
        let inner = sessions.inner.lock().unwrap_or_else(|e| e.into_inner());
        let pids = |ids: &[String]| {
            ids.iter()
                .filter_map(|id| inner.get(id))
                .map(|s| s.pid)
                .filter(|&p| p != 0)
                .collect::<Vec<u32>>()
        };
        let all = inner.values().map(|s| s.pid).filter(|&p| p != 0).collect();
        resources::sample(pids(&focused), pids(&workspace), all)
    })
    .await
    .map_err(|e| format!("task failed: {e}"))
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

/// 跨平台 shell 目录:「新建终端(选择 Shell)」与设置页默认 shell 都用它。
/// Windows 上要跑 `wsl -l -q`(没装好时可能卡几秒),一律放阻塞线程池。
#[tauri::command]
async fn list_shells() -> Result<Vec<platform::ShellInfo>, String> {
    tauri::async_runtime::spawn_blocking(platform::list_shells)
        .await
        .map_err(|e| format!("task failed: {e}"))
}

#[tauri::command]
fn ws_port() -> u16 {
    WS_PORT.get().copied().unwrap_or(0)
}

#[tauri::command]
fn get_history(
    state: tauri::State<AppState>,
    session_id: String,
    include_running: Option<bool>,
) -> Vec<serde_json::Value> {
    let session = state.sessions.get(&session_id);
    let input = session
        .as_ref()
        .filter(|_| include_running == Some(true))
        .map(|s| s.capture.input.lock().unwrap());
    history_rows(&session_id, input.as_ref().and_then(|i| i.running()))
}

fn history_rows(session_id: &str, running: Option<(&str, u64)>) -> Vec<serde_json::Value> {
    let history = history().lock().unwrap();
    let entries = history.get(session_id);
    let mut rows = Vec::new();
    if let Some((cmd, since)) = running {
        let prev = entries.iter().find(|e| e.cmd == cmd);
        rows.push(json!({
            "id": prev.map_or(0, |e| e.id),
            "cmd": cmd,
            "hits": prev.map_or(0, |e| e.hits),
            "usedAt": since,
            "running": true
        }));
    }
    rows.extend(
        entries
            .iter()
            .filter(|e| running.is_none_or(|(cmd, _)| e.cmd != cmd))
            .filter(|e| e.used_at != 0 || !history_input::legacy_artifact(&e.cmd))
            .map(|e| json!({ "id": e.id, "cmd": e.cmd, "hits": e.hits, "usedAt": e.used_at })),
    );
    rows
}

/// Delete only a record belonging to the requested workspace.
#[tauri::command]
fn delete_history(session_id: String, id: u64) -> Result<bool, String> {
    change_history(|store| store.delete(&session_id, id))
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
fn clear_history(session_id: String) -> Result<(), String> {
    change_history(|store| {
        store.clear(&session_id);
        true
    })
    .map(|_| ())
}

#[tauri::command]
fn export_favorites(app: tauri::AppHandle, data: String) -> Result<String, String> {
    use tauri::Manager;
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    let path = dir.join(format!("OpenNex-favorites-{}.json", unix_ms()));
    write_favorites_file(&path, &data)?;
    Ok(path.display().to_string())
}

fn write_favorites_file(path: &std::path::Path, data: &str) -> Result<(), String> {
    use std::io::Write;
    if data.len() > 4_194_304 {
        return Err("size".into());
    }
    let payload: serde_json::Value = serde_json::from_str(data).map_err(|e| e.to_string())?;
    if payload["version"] != 1 || !payload["folders"].is_array() {
        return Err("format".into());
    }
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(|e| e.to_string())?;
    file.write_all(data.as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|e| e.to_string())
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
        let mut req = ureq::get(&url).timeout(std::time::Duration::from_secs(15));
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

/// 解析后的默认 shell(规则见 platform::resolve_default_shell):前端用它给
/// 新终端的标签命名、标出「默认 Shell」。
#[tauri::command]
async fn default_shell(shell: Option<String>) -> String {
    platform::resolve_default_shell(shell.as_deref())
}

/// main() 的第一件事:若是 Windows 前台探测的辅助进程(`--opennex-console-probe`,
/// 见 platform.rs),跑完它就直接退出,不启动应用。
pub fn run_if_probe_invocation() -> bool {
    #[cfg(windows)]
    {
        let mut args = std::env::args().skip(1);
        if args.next().as_deref() == Some(platform::PROBE_ARG) {
            if let Some(pid) = args.next().and_then(|a| a.parse().ok()) {
                platform::console_probe_main(pid);
            }
            return true;
        }
    }
    false
}

pub fn run() {
    let _ = SYS.set(Mutex::new(sysinfo::System::new()));
    let sessions: Arc<SessionMap> = Arc::default();
    let state = AppState {
        sessions: sessions.clone(),
    };
    // Dedicated runtime thread for the WS server (Tauri manages its own).
    // (spawn_fg_poller 持有 sessions 的另一份 Arc,不随下面的 move 移走)
    #[cfg(any(unix, windows))]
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
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            start_terminal,
            default_shell,
            close_session,
            session_cwd,
            pick_terminal_paths,
            copy_terminal,
            terminal_link::open_terminal_link,
            terminal_link::terminal_listing,
            ws_port,
            list_shells,
            list_path_commands,
            list_fonts,
            sharing::remote_info,
            sharing::remote_start,
            sharing::remote_stop,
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
            export_favorites,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, event| {
            if let tauri::RunEvent::Exit = event {
                let _ = sharing::remote_stop();
                persist_history_now();
            }
        });
}

#[cfg(test)]
mod workspace_history_tests {
    use super::{platform, HistoryStore};

    /// shell 目录探针(--nocapture 查看输出)
    #[test]
    fn shells_detected_on_unix() {
        let shells = platform::list_shells();
        for s in &shells {
            println!("{} -> {} {:?}", s.name, s.program, s.args);
        }
        assert!(!shells.is_empty(), "至少检测到一个 shell");
        assert!(shells
            .iter()
            .all(|s| std::path::Path::new(&s.program).exists()));
    }

    #[test]
    fn favorite_export_is_private_and_never_overwrites() {
        let path = std::env::temp_dir().join(format!("opennex-{}.json", uuid::Uuid::new_v4()));
        let json = r#"{"version":1,"folders":[{"name":"收藏","items":["pwd"]}]}"#;
        assert!(super::write_favorites_file(&path, "invalid").is_err());
        assert!(!path.exists());
        super::write_favorites_file(&path, json).unwrap();
        assert!(super::write_favorites_file(&path, r#"{"version":1,"folders":[]}"#).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), json);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&path).unwrap().permissions().mode() & 0o077,
                0
            );
        }
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn history_file_reopens_after_deleting_an_entry() {
        let path = std::env::temp_dir().join(format!("opennex-{}.json", uuid::Uuid::new_v4()));
        let mut store = HistoryStore::default();
        store.record("1", "pwd".into());
        store.record("2", "git status".into());
        super::write_history_file(&path, &store).unwrap();
        let id = store.get("1")[0].id;
        assert!(store.delete("1", id));
        super::write_history_file(&path, &store).unwrap();
        let restored: HistoryStore =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert!(restored.get("1").is_empty());
        assert_eq!(restored.get("2")[0].cmd, "git status");
        assert!(!path.with_extension("json.tmp").exists());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn password_prompts_pause_capture_and_suggestions() {
        let flags = super::PtyFlags::new();
        for prompt in [
            "me@dev's password: ",
            "请输入密码：",
            "Enter passphrase for key /example: ",
        ] {
            flags.set_private_input(super::private_prompt(prompt.as_bytes()));
            assert!(!flags.at_prompt());
            assert!(!flags.snapshot().at_prompt());
        }
        flags.set_private_input(super::private_prompt(b"password: \r\nready $ "));
        assert!(flags.at_prompt());
    }

    #[test]
    fn private_history_is_skipped_and_old_entries_still_load() {
        let mut store = HistoryStore::default();
        for cmd in [
            " export A=hidden",
            "curl -H 'Authorization: Bearer test'",
            "git clone https://a:b@host/path",
            "set API_KEY=x",
        ] {
            store.record("a", cmd.into());
        }
        assert!(store.get("a").is_empty());
        let old: super::HistEntry =
            serde_json::from_str(r#"{"cmd":"pwd","id":1,"hits":1}"#).unwrap();
        assert_eq!(old.used_at, 0);
    }

    #[test]
    fn copied_history_is_an_independent_snapshot() {
        let mut store = HistoryStore::default();
        for cmd in ["pwd", "ls", "ls", " hidden"] {
            store.record("a", cmd.into());
        }
        assert!(store.copy_session("a", "b"));
        assert!(!store.copy_session("a", "b"));
        assert!(!store.copy_session("a", "a"));
        let copy = store.get("b");
        assert_eq!(copy.len(), 2);
        assert_eq!((copy[0].cmd.as_str(), copy[0].hits), ("ls", 2));
        assert_eq!(copy[0].used_at, store.get("a")[0].used_at);
        assert_eq!(copy[1].cmd, "pwd");
        let id = copy[0].id;
        assert!(!store.delete("a", id));
        store.record("b", "ls".into());
        assert_eq!(store.get("a")[0].hits, 2);
        store.remove_session("a");
        assert_eq!(store.get("b")[0].hits, 3);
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
            assert_eq!(
                sc.feed(b"\x1b[?1049h"),
                Some(true),
                "split at {split}: 状态已错乱"
            );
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

    #[test]
    fn reject_invalid_grid_sizes() {
        for msg in [
            r#"{"type":"resize","cols":0,"rows":12}"#,
            r#"{"type":"resize","cols":80,"rows":65537}"#,
            r#"{"type":"resize","cols":120}"#,
            r#"{"type":"resize","cols":32768,"rows":20}"#,
        ] {
            assert_eq!(resize_request(msg), None);
        }
    }

    #[test]
    fn copy_before_shell_start_skips_occupied_history() {
        let sessions = SessionMap::default();
        let src = "copy-pending";
        let target = "copy-new";
        let occupied = "875431";
        {
            let mut store = history().lock().unwrap();
            store.record(src, "pwd".into());
            store.record(occupied, "ls".into());
        }
        let collision = prepare_terminal_copy(&sessions, src, occupied, 1).unwrap();
        assert!(collision["retryAfter"].as_u64().unwrap() >= 875431);
        let copy = prepare_terminal_copy(&sessions, src, target, 1).unwrap();
        assert_eq!(copy["fallback"], true);
        assert!(copy["command"].is_null());
        let mut store = history().lock().unwrap();
        assert_eq!(store.get(target)[0].cmd, "pwd");
        assert_eq!(store.get(occupied)[0].cmd, "ls");
        for id in [src, target, occupied] {
            store.remove_session(id);
        }
    }

    #[cfg(unix)]
    #[test]
    fn copy_uses_live_directory_and_original_shell() {
        let sessions: Arc<SessionMap> = Arc::default();
        let dir = tempfile::tempdir().unwrap();
        let inside = dir.path().join("copy dir");
        std::fs::create_dir(&inside).unwrap();
        let start = |id: &str, cwd: &str, command: Vec<String>| {
            spawn_pty(
                id.into(),
                33,
                "sh".into(),
                sessions.clone(),
                80,
                24,
                Some(command),
                None,
                Some(cwd.to_owned()),
            )
            .unwrap();
            sessions.get(id).unwrap()
        };
        let source = start(
            "copy-src",
            dir.path().to_str().unwrap(),
            vec!["/bin/sh".into(), "-i".into()],
        );
        source
            .writer
            .lock()
            .unwrap()
            .write_all(b"cd 'copy dir'\n")
            .unwrap();
        let expected = inside.canonicalize().unwrap();
        for _ in 0..100 {
            if platform::process_cwd(source.pid)
                .as_deref()
                .map(std::path::Path::new)
                == Some(&expected)
            {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(super::prepare_terminal_copy(&sessions, "copy-src", "copy-dst", 34).is_err());
        let info = super::prepare_terminal_copy(&sessions, "copy-src", "copy-dst", 33).unwrap();
        assert_eq!(info["command"], serde_json::json!(["/bin/sh", "-i"]));
        let dest = start(
            "copy-dst",
            info["cwd"].as_str().unwrap(),
            serde_json::from_value(info["command"].clone()).unwrap(),
        );
        assert_ne!(dest.pid, source.pid);
        assert_eq!(
            platform::process_cwd(dest.pid).as_deref(),
            expected.to_str()
        );
        let collision = prepare_terminal_copy(&sessions, "copy-src", "copy-dst", 33).unwrap();
        assert!(collision["retryAfter"].is_number());
        source.writer.lock().unwrap().write_all(b"exit\n").unwrap();
        for _ in 0..100 {
            if source.exit_status.lock().unwrap().is_some() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let after_exit = prepare_terminal_copy(&sessions, "copy-src", "copy-exited", 33).unwrap();
        assert_eq!(after_exit["fallback"], true);
        assert_eq!(after_exit["cwd"], info["cwd"]);
        assert_eq!(after_exit["command"], info["command"]);
        // Simulate removal of the last known directory without changing the running destination.
        *source.last_cwd.lock().unwrap() =
            Some(dir.path().join("deleted").to_string_lossy().into_owned());
        let stale = prepare_terminal_copy(&sessions, "copy-src", "copy-stale", 33).unwrap();
        assert_eq!(stale["cwd"].as_str(), dir.path().to_str());
        for id in ["copy-exited", "copy-stale"] {
            history().lock().unwrap().remove_session(id);
        }
        for session in [source, dest] {
            let _ = session.killer.lock().unwrap().kill();
            super::history().lock().unwrap().remove_session(&session.id);
        }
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
        assert_eq!(
            shell_in_foreground(&session),
            Some(true),
            "提示符下 shell 应在前台"
        );

        session
            .writer
            .lock()
            .unwrap()
            .write_all(b"sleep 1\n")
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(400));
        assert_eq!(
            shell_in_foreground(&session),
            Some(false),
            "sleep 运行期间 shell 不在前台"
        );

        std::thread::sleep(std::time::Duration::from_millis(1200));
        assert_eq!(
            shell_in_foreground(&session),
            Some(true),
            "sleep 退出后 shell 回到前台"
        );

        sessions.remove("fg-test");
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

    type Ws = tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >;

    /// 读到满足条件的状态帧为止(跳过二进制输出帧),超时即失败。
    async fn wait_state(
        ws: &mut Ws,
        what: &str,
        ok: impl Fn(&serde_json::Value) -> bool,
    ) -> serde_json::Value {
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
                    if v["type"] == "historyRecorded" {
                        continue;
                    }
                    assert_eq!(v["type"], "ptyState", "未知状态帧: {v}");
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
        ws.send(Message::Binary(format!("{line}\r").into_bytes().into()))
            .await
            .unwrap();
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
            let url = format!(
                "ws://127.0.0.1:{port}/ws?session=ws-state&desktop={}",
                crate::sharing::desktop_key()
            );
            let (mut ws, _) = tokio_tungstenite::connect_async(url.clone())
                .await
                .expect("connect");

            // 1) 挂载后第一帧就是当前状态:提示符(自动匹配可用)
            let first = wait_state(&mut ws, "挂载状态", |_| true).await;
            assert_eq!(first["alt"], false);
            assert_eq!(first["fgShell"], true);
            assert_eq!(first["atPrompt"], true, "{first}");

            assert_eq!(first["cols"], 120);
            assert_eq!(first["rows"], 40);
            ws.send(Message::Text(
                r#"{"type":"resize","cols":69,"rows":21}"#.into(),
            ))
            .await
            .unwrap();
            wait_state(&mut ws, "尺寸同步", |v| {
                v["cols"] == 69 && v["rows"] == 21
            })
            .await;
            let term = sessions.get("ws-state").unwrap();
            let size = term.master.lock().unwrap().get_size().unwrap();
            assert_eq!((size.cols, size.rows), (69, 21));

            // 手机只能订阅授权终端。只读连接不能写入，撤销时桌面仍在线。
            let key = crate::sharing::test_grant("ws-state", true);
            let shared = format!("ws://127.0.0.1:{port}/ws?session=ws-state&k={key}");
            let (mut phone, _) = tokio_tungstenite::connect_async(shared.clone())
                .await
                .unwrap();
            wait_state(&mut phone, "只读", |_| true).await;
            assert_eq!(crate::sharing::remote_info()["connections"], 1);
            send_line(&mut phone, "echo readonly-test").await;
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            let term = sessions.get("ws-state").unwrap();
            assert!(!String::from_utf8_lossy(&term.scrollback.lock().unwrap())
                .contains("readonly-test"));
            crate::sharing::remote_stop().unwrap();
            tokio::time::timeout(std::time::Duration::from_secs(2), async {
                while let Some(Ok(msg)) = phone.next().await {
                    if msg.is_close() {
                        break;
                    }
                }
            })
            .await
            .expect("停止后手机应断开");
            assert!(tokio_tungstenite::connect_async(shared).await.is_err());
            let key = crate::sharing::test_grant("ws-state", false);
            let (mut phone, _) = tokio_tungstenite::connect_async(format!(
                "ws://127.0.0.1:{port}/ws?session=ws-state&k={key}"
            ))
            .await
            .unwrap();
            let state = wait_state(&mut phone, "允许操作", |_| true).await;
            assert_eq!(state["cols"], 69);
            phone
                .send(Message::Text(
                    r#"{"type":"resize","cols":28,"rows":11}"#.into(),
                ))
                .await
                .unwrap();
            send_line(&mut phone, "echo shared-input").await;
            tokio::time::timeout(std::time::Duration::from_secs(2), async {
                loop {
                    if String::from_utf8_lossy(&term.scrollback.lock().unwrap())
                        .contains("shared-input")
                    {
                        break;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                }
            })
            .await
            .expect("允许操作时应收到输入");
            assert_eq!(term.master.lock().unwrap().get_size().unwrap().cols, 69);
            ws.send(Message::Text(
                r#"{"type":"resize","cols":110,"rows":25}"#.into(),
            ))
            .await
            .unwrap();
            wait_state(&mut phone, "手机跟随桌面尺寸", |v| {
                v["cols"] == 110 && v["rows"] == 25
            })
            .await;
            crate::sharing::remote_stop().unwrap();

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
            let (mut ws2, _) = tokio_tungstenite::connect_async(url)
                .await
                .expect("reconnect");
            let reattached = wait_state(&mut ws2, "重新挂载的状态", |_| true).await;
            assert_eq!(reattached["alt"], true, "{reattached}");
            assert_eq!(reattached["atPrompt"], false, "{reattached}");

            sessions.remove("ws-state");
        });
    }
}

/// Windows CI 专用:辅助进程依赖的两个 API(AttachConsole + GetConsoleProcessList)
/// 在 ConPTY 控制台上的真实行为。没有 Windows 开发机,这段只在 CI 的
/// windows-latest 上跑;它红了就说明前台探测的前提不成立,得回退成恒 true。
#[cfg(all(test, windows))]
mod windows_console_tests {
    use super::*;

    #[test]
    fn console_members_tracks_children_of_cmd() {
        use std::io::Write;
        let sessions: Arc<SessionMap> = Arc::default();
        spawn_pty(
            "fg-win-test".into(),
            1,
            "cmd".into(),
            sessions.clone(),
            120,
            40,
            Some(vec!["cmd.exe".into()]),
            None,
            None,
        )
        .expect("spawn cmd");
        let session = sessions.get("fg-win-test").expect("session");
        // 整条判定链(进程树 + 控制台成员),与轮询里走的一样
        let probe = || -> Option<(bool, String)> {
            let tree = platform::children_by_parent();
            match platform::fg_step(&tree, session.pid) {
                platform::FgStep::Unknown => None,
                platform::FgStep::Prompt => Some((true, String::new())),
                platform::FgStep::NeedConsole(cands) => {
                    platform::console_members_detached(session.pid)
                        .ok()
                        .map(|members| {
                            let (fg, _, name) =
                                platform::fg_after_console(session.pid, &cands, &members);
                            (fg, name)
                        })
                }
            }
        };
        let mut at_prompt = false;
        for _ in 0..50 {
            std::thread::sleep(std::time::Duration::from_millis(200));
            if probe() == Some((true, String::new())) {
                at_prompt = true;
                break;
            }
        }
        assert!(
            at_prompt,
            "提示符下 shell 应在前台:{:?}",
            platform::console_members_detached(session.pid)
        );

        session
            .writer
            .lock()
            .unwrap()
            .write_all(b"ping -n 60 127.0.0.1\r\n")
            .unwrap();
        let mut running = None;
        for _ in 0..50 {
            std::thread::sleep(std::time::Duration::from_millis(200));
            if let Some(state @ (false, _)) = probe() {
                running = Some(state);
                break;
            }
        }
        assert_eq!(
            running,
            Some((false, "ping".into())),
            "ping 运行期间 shell 不在前台"
        );

        // 收尾:整棵树杀掉(ping 自己会跑满 60 秒)
        let mut kill = std::process::Command::new("taskkill");
        kill.args(["/F", "/T", "/PID"]).arg(session.pid.to_string());
        platform::hide_console_window(&mut kill);
        let _ = kill.output();
        let _ = sessions.remove("fg-win-test");
        let _ = session.killer.lock().unwrap().kill();
    }
}
