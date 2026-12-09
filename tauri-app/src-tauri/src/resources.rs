//! 「系统资源」面板的进程采样。
//!
//! 采样全部跑在一条专用线程上;命令端(`resource_stats`)只投递请求、等结果。
//!
//! 这里曾经把整轮采样做成同步命令——Tauri 的同步命令跑在 UI 主线程上——
//! 并且每轮全量刷新系统所有进程、再对每个终端进程树里的每个 pid 读一次
//! `smaps_rollup`。opencode 这类会不停派生短命子进程的程序(分钟级
//! 1000+ 个,每个地址空间几十 GB)让一轮采样跑了好几秒,比前端的轮询间隔
//! 还长:主线程被永久占满,窗口「无响应」。现在的约束:
//!
//! - 同一时刻只有一轮采样;新请求直接替换还没开始处理的旧请求(只保留
//!   最新一条),慢的时候前端的后续轮询只是多几个等待者,不会叠加工作;
//! - Linux 自己扫 `/proc/<pid>/stat` 建父子表(约 10ms,不留文件描述符),
//!   只跟踪会话 shell 的后代,不再全量刷新所有进程;
//! - 内存用 PSS(共享页按比例分摊,求和才是真实总量),但每轮有耗时预算,
//!   预算外的进程沿用上一轮的值——进程树再大,一轮采样的耗时也有上界。

use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// 两次采样间隔超过它,上一轮留下的 CPU 累计值作废(面板关过再开)。
const STALE_AFTER: Duration = Duration::from_secs(10);
/// 命令端最多等这么久:采样线程万一出问题,调用方不会被挂死。
const WAIT_TIMEOUT: Duration = Duration::from_secs(30);

// ---- 平台层:一张「全体进程 → 父进程 / CPU / 内存」的表 --------------------

/// 一个进程在本轮采样里的增量数据。
struct Proc {
    ppid: u32,
    /// 进程启动时刻(/proc stat 的 starttime):同一 pid 被新进程复用时,据此
    /// 丢弃旧缓存。只有 Linux 的 PSS 缓存用到。
    #[cfg(target_os = "linux")]
    start: u64,
    /// 自上一次扫描以来消耗的 CPU,单核百分比(满核 = 100;多核机器上
    /// 一棵进程树的合计可以超过 100,汇总时再折算成整机占比)。
    cpu_pct: f64,
    /// 平台自带的廉价内存口径(RSS / 工作集),PSS 未知时的兜底。
    mem: u64,
    /// 已知的 PSS 字节数;None = 本轮没轮到读。
    pss: Option<u64>,
}

struct Table {
    procs: HashMap<u32, Proc>,
    ncpu: f64,
}

#[cfg(target_os = "linux")]
mod platform {
    use super::*;
    use std::io::Read;

    /// 一轮里 PSS 读取(最贵的一步:内核要遍历目标进程的页表)的时间预算。
    const PSS_BUDGET: Duration = Duration::from_millis(250);

    /// 上一次扫描留下的每进程累计值。
    #[derive(Clone, Copy)]
    struct Prev {
        ppid: u32,
        start: u64,
        cpu: u64,
        child_cpu: u64,
    }

    pub(super) struct Sampler {
        prev: HashMap<u32, Prev>,
        /// PSS 缓存:pid → (启动时刻, 字节数, 上次刷新时刻)。
        pss: HashMap<u32, (u64, u64, Instant)>,
        ticks_per_sec: f64,
        page_size: u64,
    }

    impl Sampler {
        pub(super) fn new() -> Sampler {
            let conf = |name: std::ffi::c_int, fallback: i64| {
                let v = unsafe { libc::sysconf(name) };
                if v > 0 {
                    v as f64
                } else {
                    fallback as f64
                }
            };
            Sampler {
                prev: HashMap::new(),
                pss: HashMap::new(),
                ticks_per_sec: conf(libc::_SC_CLK_TCK, 100),
                page_size: conf(libc::_SC_PAGESIZE, 4096) as u64,
            }
        }
    }

    /// 读一个 /proc 文件的开头(一次 read;std 的 read_to_string 会先用
    /// 32 字节的小缓冲探测,一个文件要好几次系统调用)。
    fn read_head(path: &str, want_marker: Option<&str>) -> Option<String> {
        let mut f = std::fs::File::open(path).ok()?;
        let mut text = String::new();
        let mut buf = [0u8; 4096];
        loop {
            let n = f.read(&mut buf).ok()?;
            if n == 0 {
                break;
            }
            text.push_str(&String::from_utf8_lossy(&buf[..n]));
            if want_marker.is_some_and(|m| text.contains(m)) {
                break;
            }
        }
        Some(text)
    }

    /// `/proc/<pid>/stat`:(ppid, 启动时刻 ticks, utime+stime, cutime+cstime,
    /// 僵尸?, RSS 页数)。comm 字段可能带空格和括号,从最后一个 `)` 之后取。
    pub(super) fn parse_stat(s: &str) -> Option<(u32, u64, u64, u64, bool, u64)> {
        let close = s.rfind(')')?;
        let f: Vec<&str> = s[close + 1..].split_whitespace().collect();
        if f.len() < 22 {
            return None;
        }
        let num = |i: usize| f[i].parse::<u64>().ok();
        let signed = |i: usize| f[i].parse::<i64>().ok().map(|v| v.max(0) as u64);
        Some((
            num(1)? as u32,
            num(19)?,
            num(11)? + num(12)?,
            signed(13)? + signed(14)?,
            f[0] == "Z",
            signed(21)?,
        ))
    }

    /// PSS 字节数;进程已退出或读不到 → None。
    fn pss_bytes(pid: u32) -> Option<u64> {
        let text = read_head(&format!("/proc/{pid}/smaps_rollup"), Some("Pss:"))?;
        let line = text.lines().find(|l| l.starts_with("Pss:"))?;
        let kb: u64 = line["Pss:".len()..]
            .split_whitespace()
            .next()?
            .parse()
            .ok()?;
        Some(kb * 1024)
    }

    impl Sampler {
        /// 扫一遍全体进程并算出每个进程自上次的 CPU 增量。
        pub(super) fn scan(&mut self, dt: Duration) -> Table {
            let mut raw: HashMap<u32, (u32, u64, u64, u64, bool, u64)> = HashMap::new();
            if let Ok(dir) = std::fs::read_dir("/proc") {
                for entry in dir.flatten() {
                    let name = entry.file_name();
                    let Some(pid) = name.to_str().and_then(|s| s.parse::<u32>().ok()) else {
                        continue;
                    };
                    if let Some(text) = read_head(&format!("/proc/{pid}/stat"), Some(")")) {
                        if let Some(v) = parse_stat(&text) {
                            raw.insert(pid, v);
                        }
                    }
                }
            }
            // 上轮还在、本轮已消失的进程:它们最后被统计过的 CPU(自身的 + 已并入
            // 它们的)。内核会把退出子进程的全部时间并入父进程的 cutime/cstime,
            // 汇总时把这部分从父进程的增量里扣掉,才不会在子进程退出的那一轮
            // 被重复计数。
            let mut dumped: HashMap<u32, u64> = HashMap::new();
            for (pid, p) in &self.prev {
                if !raw.contains_key(pid) {
                    *dumped.entry(p.ppid).or_default() += p.cpu + p.child_cpu;
                }
            }
            let secs = dt.as_secs_f64().max(0.001);
            let mut procs = HashMap::with_capacity(raw.len());
            let mut prev = HashMap::with_capacity(raw.len());
            for (pid, (ppid, start, cpu, child_cpu, zombie, rss)) in &raw {
                let mut ticks = 0f64;
                match self.prev.get(pid) {
                    // 同一 pid 被新进程复用(启动时刻不同)= 首次见到。
                    Some(p) if p.start == *start => {
                        let mut child = child_cpu.saturating_sub(p.child_cpu);
                        child = child.saturating_sub(dumped.get(pid).copied().unwrap_or(0));
                        ticks = (cpu.saturating_sub(p.cpu) + child) as f64;
                    }
                    // 整个生命周期都落在两次扫描之间、此刻已是僵尸:它的 CPU
                    // 马上会并入父进程(到时按「已统计过」扣掉),这里先记上。
                    _ if *zombie => ticks = (cpu + child_cpu) as f64,
                    _ => {}
                }
                prev.insert(
                    *pid,
                    Prev {
                        ppid: *ppid,
                        start: *start,
                        cpu: *cpu,
                        child_cpu: *child_cpu,
                    },
                );
                procs.insert(
                    *pid,
                    Proc {
                        ppid: *ppid,
                        start: *start,
                        cpu_pct: ticks / self.ticks_per_sec / secs * 100.0,
                        mem: rss * self.page_size,
                        pss: None,
                    },
                );
            }
            self.prev = prev;
            let ncpu = std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(1) as f64;
            Table { procs, ncpu }
        }

        /// 在耗时预算内刷新 `wanted` 里各进程的 PSS(没缓存的优先,其次最久
        /// 没刷新的),结果写回 `table`;预算用完后其余进程沿用缓存值。
        pub(super) fn refresh_pss(&mut self, table: &mut Table, wanted: &HashSet<u32>) {
            let now = Instant::now();
            let mut order: Vec<u32> = wanted
                .iter()
                .copied()
                .filter(|p| table.procs.contains_key(p))
                .collect();
            order.sort_by_key(|pid| {
                match self.pss.get(pid) {
                    // 换了进程(启动时刻不同)的旧缓存不算数。
                    Some((start, _, at))
                        if Some(*start) == table.procs.get(pid).map(|p| p.start) =>
                    {
                        (1u8, (now - *at).as_millis())
                    }
                    _ => (0, 0),
                }
            });
            let t0 = Instant::now();
            for (n, pid) in order.into_iter().enumerate() {
                if n > 0 && t0.elapsed() > PSS_BUDGET {
                    break;
                }
                match pss_bytes(pid) {
                    Some(bytes) => {
                        if let Some(start) = table.procs.get(&pid).map(|p| p.start) {
                            self.pss.insert(pid, (start, bytes, now));
                        }
                    }
                    None => {
                        self.pss.remove(&pid);
                    }
                }
            }
            self.pss.retain(|pid, (start, _, _)| {
                table.procs.get(pid).is_some_and(|p| p.start == *start)
            });
            for (pid, (_, bytes, _)) in &self.pss {
                if let Some(p) = table.procs.get_mut(pid) {
                    p.pss = Some(*bytes);
                }
            }
        }
    }
}

#[cfg(not(target_os = "linux"))]
mod platform {
    use super::*;
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};

    pub(super) struct Sampler {
        sys: System,
    }

    impl Sampler {
        pub(super) fn new() -> Sampler {
            Sampler { sys: System::new() }
        }

        /// 没有 /proc 的平台(macOS / Windows)交给 sysinfo 全量刷新——在这条
        /// 后台线程上每轮几十到一百多毫秒,不占主线程。内存取平台自带的
        /// 口径(常驻集 / 工作集);两轮采样之间就退出的短命子进程不计入。
        pub(super) fn scan(&mut self, _dt: Duration) -> Table {
            self.sys.refresh_processes_specifics(
                ProcessesToUpdate::All,
                true,
                ProcessRefreshKind::nothing().with_cpu().with_memory(),
            );
            let procs = self
                .sys
                .processes()
                .iter()
                .map(|(pid, p)| {
                    (
                        pid.as_u32(),
                        Proc {
                            ppid: p.parent().map(|x| x.as_u32()).unwrap_or(0),
                            cpu_pct: p.cpu_usage() as f64,
                            mem: p.memory(),
                            pss: None,
                        },
                    )
                })
                .collect();
            let ncpu = std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(1) as f64;
            Table { procs, ncpu }
        }

        pub(super) fn refresh_pss(&mut self, _table: &mut Table, _wanted: &HashSet<u32>) {}
    }
}

// ---- 通用部分:进程树与汇总 ------------------------------------------------

/// `roots` 及其全部后代。
fn descendants(table: &Table, roots: &[u32]) -> HashSet<u32> {
    let mut kids: HashMap<u32, Vec<u32>> = HashMap::new();
    for (pid, p) in &table.procs {
        // 父子环(极少数内核线程)靠下面的 seen 截断,这里先排除自环。
        if p.ppid != 0 && p.ppid != *pid {
            kids.entry(p.ppid).or_default().push(*pid);
        }
    }
    let mut seen: HashSet<u32> = HashSet::new();
    let mut queue: Vec<u32> = roots.to_vec();
    while let Some(pid) = queue.pop() {
        if !seen.insert(pid) {
            continue;
        }
        if let Some(k) = kids.get(&pid) {
            queue.extend(k.iter().copied());
        }
    }
    seen
}

/// 一棵进程树的合计:CPU 折算成整机占比(0–100),内存优先用 PSS。
fn aggregate(table: &Table, set: &HashSet<u32>) -> Value {
    let mut cpu = 0f64;
    let mut mem = 0u64;
    let mut procs = 0usize;
    for pid in set {
        if let Some(p) = table.procs.get(pid) {
            procs += 1;
            cpu += p.cpu_pct;
            mem += p.pss.unwrap_or(p.mem);
        }
    }
    json!({ "cpu": (cpu / table.ncpu).min(100.0), "mem": mem, "procs": procs })
}

// ---- 采样线程 + 请求合并 ---------------------------------------------------

struct Request {
    ticket: u64,
    focused: Vec<u32>,
    workspace: Vec<u32>,
    all: Vec<u32>,
}

struct Shared {
    /// 排队中的请求:只保留最新的一条。
    pending: Option<Request>,
    /// 最近一轮完成的采样所对应的请求号。
    done: u64,
    next_ticket: u64,
    last: Option<Value>,
}

struct Sampler {
    shared: Mutex<Shared>,
    cv: Condvar,
}

static SAMPLER: Sampler = Sampler {
    shared: Mutex::new(Shared {
        pending: None,
        done: 0,
        next_ticket: 1,
        last: None,
    }),
    cv: Condvar::new(),
};
static THREAD: OnceLock<std::thread::JoinHandle<()>> = OnceLock::new();

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    // 采样线程不会在持锁时 panic;真被毒化了也没必要把调用方一起拖垮。
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// 面板请求一次采样:投递请求,等「在本请求之后开始的那一轮」完成,返回
/// 结果。请求被更新的请求替换时,两者共用同一轮的结果。入参是各范围的
/// shell pid(调用方已把前端槽位号换算好):`focused` / `workspace` 为空时对应
/// 项返回 null。
pub fn sample(focused: Vec<u32>, workspace: Vec<u32>, all: Vec<u32>) -> Value {
    let empty = json!({ "focused": null, "workspace": null, "app": null });
    THREAD.get_or_init(|| {
        std::thread::Builder::new()
            .name("resource-sampler".into())
            .spawn(sampler_loop)
            .expect("spawn resource sampler")
    });
    let ticket = {
        let mut s = lock(&SAMPLER.shared);
        let t = s.next_ticket;
        s.next_ticket += 1;
        s.pending = Some(Request {
            ticket: t,
            focused,
            workspace,
            all,
        });
        SAMPLER.cv.notify_all();
        t
    };
    let deadline = Instant::now() + WAIT_TIMEOUT;
    let mut s = lock(&SAMPLER.shared);
    while s.done < ticket {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return s.last.clone().unwrap_or(empty);
        }
        let (guard, _) = SAMPLER
            .cv
            .wait_timeout(s, left)
            .unwrap_or_else(|e| e.into_inner());
        s = guard;
    }
    s.last.clone().unwrap_or(empty)
}

fn sampler_loop() {
    let mut plat = platform::Sampler::new();
    let mut last_at: Option<Instant> = None;
    loop {
        let req = {
            let mut s = lock(&SAMPLER.shared);
            loop {
                if let Some(r) = s.pending.take() {
                    break r;
                }
                s = SAMPLER.cv.wait(s).unwrap_or_else(|e| e.into_inner());
            }
        };
        let now = Instant::now();
        // 没有可比的上一轮(刚启动 / 面板关过):先取一次基准,隔一小会儿再取
        // 一次算增量,第一帧就是真实读数而不是 0。
        let dt = match last_at {
            Some(t) if now.duration_since(t) <= STALE_AFTER => now.duration_since(t),
            _ => {
                plat.scan(Duration::from_millis(1));
                std::thread::sleep(Duration::from_millis(250));
                Duration::from_millis(250)
            }
        };
        let mut table = plat.scan(dt);
        let f = descendants(&table, &req.focused);
        let w = descendants(&table, &req.workspace);
        let a = descendants(&table, &req.all);
        let mut wanted: HashSet<u32> = HashSet::new();
        wanted.extend(&a);
        wanted.extend(&f);
        wanted.extend(&w);
        plat.refresh_pss(&mut table, &wanted);
        let scope = |roots: &[u32], set: &HashSet<u32>| {
            if roots.is_empty() {
                Value::Null
            } else {
                aggregate(&table, set)
            }
        };
        let value = json!({
            "focused": scope(&req.focused, &f),
            "workspace": scope(&req.workspace, &w),
            "app": scope(&req.all, &a),
        });
        last_at = Some(Instant::now());
        let mut s = lock(&SAMPLER.shared);
        s.last = Some(value);
        s.done = req.ticket;
        SAMPLER.cv.notify_all();
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::platform::{parse_stat, Sampler};
    use super::sample;
    use std::time::{Duration, Instant};

    #[test]
    fn stat_fields_come_after_the_last_paren() {
        // comm 带空格与括号;字段顺序见 proc(5)。
        let s = "4242 (a weird ) name) S 1 4242 4242 0 -1 4194304 10 0 0 0 7 3 5 1 20 3 1 0 98765 123456 250";
        assert_eq!(parse_stat(s), Some((1, 98765, 10, 6, false, 250)));
        let z = "7 (x) Z 99 7 7 0 -1 0 0 0 0 0 4 0 0 0 20 1 1 0 5 0 0";
        assert_eq!(parse_stat(z), Some((99, 5, 4, 0, true, 0)));
        assert_eq!(parse_stat("garbage"), None);
    }

    #[test]
    fn scan_sees_this_test_process_and_counts_its_cpu() {
        let mut s = Sampler::new();
        s.scan(Duration::from_millis(1));
        // 自己烧一点 CPU 时间,下一个采样周期里本进程应被计入。
        let t = Instant::now();
        while t.elapsed() < Duration::from_millis(300) {
            std::hint::black_box((0..200_000u64).sum::<u64>());
        }
        let table = s.scan(Duration::from_millis(300));
        let me = std::process::id();
        let p = table.procs.get(&me).expect("test process is in the table");
        assert!(p.cpu_pct > 10.0, "cpu_pct={}", p.cpu_pct);
        assert!(p.mem > 0);
        // 这棵树(测试进程 + 它的子线程/子进程)至少包含它自己。
        let set = super::descendants(&table, &[me]);
        assert!(set.contains(&me));
    }

    /// 子进程模式:造出几万个互不相连的小映射(每次映射两页、放掉其中一页,
    /// 内核就没法把它们合并成一个),smaps_rollup 的遍历因此变慢——opencode
    /// 这类进程读一次要几十毫秒,就是这种形态。只在父测试用环境变量点名时干活。
    #[test]
    fn heavy_child() {
        if std::env::var("OPENNEX_TEST_HEAVY_CHILD").is_err() {
            return;
        }
        const N: usize = 30_000;
        let mut keep = Vec::with_capacity(N);
        unsafe {
            for _ in 0..N {
                let p = libc::mmap(
                    std::ptr::null_mut(),
                    2 * 4096,
                    libc::PROT_READ | libc::PROT_WRITE,
                    libc::MAP_PRIVATE | libc::MAP_ANONYMOUS,
                    -1,
                    0,
                );
                assert_ne!(p, libc::MAP_FAILED);
                assert_eq!(libc::munmap((p as usize + 4096) as *mut _, 4096), 0);
                keep.push(p);
            }
        }
        eprintln!("heavy-child-ready");
        std::thread::sleep(Duration::from_secs(60));
        for p in keep {
            unsafe {
                libc::munmap(p, 4096);
            }
        }
    }

    fn spawn_test_child(env: &str) -> std::process::Child {
        std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "resources::tests::heavy_child", "--nocapture"])
            .env(env, "1")
            .stderr(std::process::Stdio::piped())
            .spawn()
            .expect("spawn test child")
    }

    /// 回归 v0.1.76 的卡死:进程树里有很多「读一次内存就很慢」的进程时,一轮
    /// 采样必须仍然有界——PSS 读取有预算,超出的沿用缓存,绝不无限等。
    #[test]
    fn sample_stays_bounded_with_many_slow_processes() {
        let mut heavy = Vec::new();
        for _ in 0..20 {
            let mut c = spawn_test_child("OPENNEX_TEST_HEAVY_CHILD");
            let mut line = String::new();
            use std::io::BufRead;
            let stderr = c.stderr.take().unwrap();
            let mut reader = std::io::BufReader::new(stderr);
            // 最多等 20 秒:子进程造完映射才打印就绪
            let deadline = Instant::now() + Duration::from_secs(20);
            while !line.contains("heavy-child-ready") {
                assert!(
                    Instant::now() < deadline,
                    "heavy child never became ready: {line}"
                );
                line.clear();
                if reader.read_line(&mut line).unwrap_or(0) == 0 {
                    panic!("heavy child exited early");
                }
            }
            heavy.push(c);
        }
        let pids: Vec<u32> = heavy.iter().map(|c| c.id()).collect();
        let mut worst = Duration::ZERO;
        for _ in 0..4 {
            let t = Instant::now();
            let v = sample(pids.clone(), pids.clone(), pids.clone());
            let took = t.elapsed();
            worst = worst.max(took);
            assert_eq!(v["focused"]["procs"], 20, "{v}");
            assert_eq!(v["app"]["procs"], 20, "{v}");
            assert!(took < Duration::from_secs(2), "sample took {took:?}");
        }
        eprintln!("sample with 20 slow processes: worst {worst:?}");
        for c in heavy.iter_mut() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }

    /// 进程风暴:进程树在两次采样之间不停派生又退出短命子进程(opencode 的
    /// 行为)。采样不能 panic、不能卡住,数值保持有限。
    #[test]
    fn sample_survives_a_fork_storm() {
        let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let stop2 = stop.clone();
        let me = std::process::id();
        let storm = std::thread::spawn(move || {
            while !stop2.load(std::sync::atomic::Ordering::Relaxed) {
                let _ = std::process::Command::new("true").status();
            }
        });
        for _ in 0..3 {
            let t = Instant::now();
            let v = sample([me].to_vec(), [me].to_vec(), [me].to_vec());
            assert!(t.elapsed() < Duration::from_secs(2));
            let cpu = v["focused"]["cpu"].as_f64().unwrap();
            assert!((0.0..=100.0).contains(&cpu), "{v}");
        }
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
        storm.join().unwrap();
    }
}
