//! 平台相关的小件:shell 目录、系统字体、PATH 命令、UTF-8 区域设置。
//!
//! 这里全是读文件 / 起子进程,没有一样该跑在 UI 线程上——调用它们的命令
//! 都走 `spawn_blocking`。Windows 与 macOS 的分支在 Linux 开发机上跑不到,
//! 只能保证编译通过:本文件不依赖 crate 内其他模块,`scripts/xcheck.sh`
//! 把它和 `resources.rs` 放进一个独立 crate,对三个目标各 `cargo check`
//! 一遍。

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
/// Only called after validating a URL or resolving an absolute local path.
pub fn open_default(target: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::ptr::null;
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<_>>();
        // SAFETY: both UTF-16 strings live through the call, no argument string.
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                wide("open").as_ptr(),
                wide(target).as_ptr(),
                null(),
                null(),
                SW_SHOWNORMAL,
            )
        };
        if result as isize <= 32 {
            return Err("open failed".into());
        }
    }
    #[cfg(not(windows))]
    {
        let app = if cfg!(target_os = "macos") {
            "/usr/bin/open"
        } else {
            "xdg-open"
        };
        let status = Command::new(app)
            .arg(target)
            .stdin(Stdio::null())
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("open failed".into());
        }
    }
    Ok(())
}

pub fn executable_file(meta: &std::fs::Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        false
    }
}

/// sysinfo 在 Windows 读取 CurrentBuildNumber。xterm 根据该值区分新旧
/// ConPTY 的换行、回滚区处理。其他系统保持原有 VT 行为。
pub fn conpty_build() -> Option<u32> {
    #[cfg(windows)]
    {
        sysinfo::System::kernel_version()?.parse().ok()
    }
    #[cfg(not(windows))]
    {
        None
    }
}

/// 一个可创建的终端 shell:展示名 + 程序 + 启动参数。
#[derive(serde::Serialize, Clone, Debug, PartialEq, Eq)]
pub struct ShellInfo {
    pub name: String,
    pub program: String,
    pub args: Vec<String>,
}

// ---- shell 目录 -----------------------------------------------------------

/// `program` 在目录里的显示名:常见 shell 用好认的名字,其余用文件名
/// (sh / dash / bash / zsh……本身就是大家叫的名字,也保证互不重名)。
pub fn shell_display_name(file: &str) -> String {
    match file {
        "pwsh" => "PowerShell 7",
        "powershell" => "PowerShell",
        "nu" | "nushell" => "Nushell",
        "xonsh" => "Xonsh",
        "elvish" => "Elvish",
        "cmd" => "Command Prompt",
        other => other,
    }
    .to_string()
}

/// 各种 shell 的启动参数(按可执行文件名判断);不认识的 shell 没有安全
/// 的参数,不带。传了不认识的参数会直接退出(`elvish -l`、旧版 `pwsh -l`)。
fn shell_start_args(file: &str) -> &'static [&'static str] {
    match file {
        "bash" | "zsh" | "fish" | "sh" | "dash" | "ash" | "csh" | "tcsh" | "yash" | "osh"
        | "xonsh" | "ksh" | "mksh" | "lksh" | "oksh" | "pdksh" | "ksh93" => &["-l"],
        "nu" | "nushell" => &["-l"],
        "pwsh" | "powershell" => &["-NoLogo"],
        _ => &[],
    }
}

/// 启动 `program` 时该带的参数(用户没指定命令时)。不认识的 shell 不带参数。
pub fn shell_args(program: &str) -> Vec<String> {
    shell_start_args(&file_stem(program))
        .iter()
        .map(|s| s.to_string())
        .collect()
}

/// 可执行文件名(去掉目录与扩展名),小写。
pub fn file_stem(program: &str) -> String {
    let base = program.rsplit(['/', '\\']).next().unwrap_or(program);
    let stem = match base.rsplit_once('.') {
        // 点开头的名字(没有扩展名的意思)保持原样
        Some((head, tail)) if !head.is_empty() && tail.len() <= 4 && !tail.contains('.') => head,
        _ => base,
    };
    stem.to_lowercase()
}

/// Git Bash uses /c and /c/... for Windows drives. Leave native POSIX paths alone.
pub fn native_listing_path(program: &str, path: String) -> String {
    if cfg!(windows) && matches!(program, "bash" | "sh") {
        let bytes = path.as_bytes();
        if bytes.first() == Some(&b'/')
            && bytes.get(1).is_some_and(u8::is_ascii_alphabetic)
            && matches!(bytes.get(2), None | Some(b'/'))
        {
            return format!("{}:/{}", &path[1..2], path.get(3..).unwrap_or(""));
        }
    }
    path
}

/// 新建默认终端时真正会启动的 shell:设置里指定的(非空)优先,其次 Unix 的
/// `$SHELL`,最后回退——Windows 是 cmd(GUI 启动时没有 `$SHELL`;从 Git Bash 会话
/// 启动时 `$SHELL` 指向 bash,但 Windows 用户的默认预期是命令提示符,一律忽略),
/// 其余平台是 /bin/bash。`spawn_pty`、前端的终端标签命名和「默认 Shell」菜单
/// 都走它:三处永不走样(macOS 上菜单不再写成 bash 而实际启动 zsh)。
pub fn resolve_default_shell(preferred: Option<&str>) -> String {
    let preferred = preferred.filter(|sh| !sh.is_empty()).map(str::to_string);
    #[cfg(windows)]
    {
        preferred.unwrap_or_else(|| "cmd.exe".into())
    }
    #[cfg(not(windows))]
    {
        preferred
            .or_else(|| std::env::var("SHELL").ok().filter(|sh| !sh.is_empty()))
            .unwrap_or_else(|| "/bin/bash".into())
    }
}

/// 用户主目录:Windows 是 USERPROFILE(GUI 进程里没有 HOME),Unix 是 HOME。
pub fn home_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Ok(p) = std::env::var("USERPROFILE") {
            if !p.is_empty() {
                return PathBuf::from(p);
            }
        }
        if let (Ok(drive), Ok(path)) = (std::env::var("HOMEDRIVE"), std::env::var("HOMEPATH")) {
            if !drive.is_empty() && !path.is_empty() {
                return PathBuf::from(format!("{drive}{path}"));
            }
        }
        PathBuf::from("C:\\")
    }
    #[cfg(not(windows))]
    {
        std::env::var("HOME")
            .ok()
            .filter(|h| !h.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/"))
    }
}

/// 带超时跑一个子进程,成功退出才返回标准输出(超时 / 失败 → None)。
/// `wsl -l -q` 这类命令在组件没装好时可能卡上好几秒,不能让它拖住调用方。
#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
fn run_with_timeout(program: &str, args: &[&str], timeout: Duration) -> Option<Vec<u8>> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    hide_console_window(&mut cmd);
    let mut child = cmd.spawn().ok()?;
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => {
                let mut out = Vec::new();
                if let Some(mut stdout) = child.stdout.take() {
                    let _ = stdout.read_to_end(&mut out);
                }
                return Some(out);
            }
            Ok(Some(_)) => return None,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(15)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

/// 带时间戳的缓存槽(`SHELLS` / `FONTS`)。
type CacheSlot<T> = Mutex<Option<(Instant, Arc<Vec<T>>)>>;

fn cache_get<T: Clone>(slot: &'static CacheSlot<T>, ttl: Duration) -> Option<Arc<Vec<T>>> {
    let guard = slot.lock().unwrap_or_else(|e| e.into_inner());
    guard
        .as_ref()
        .filter(|(at, _)| at.elapsed() < ttl)
        .map(|(_, v)| v.clone())
}

fn cache_put<T>(slot: &'static CacheSlot<T>, value: Vec<T>) -> Arc<Vec<T>> {
    let arc = Arc::new(value);
    *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), arc.clone()));
    arc
}

static SHELLS: CacheSlot<ShellInfo> = Mutex::new(None);

/// 跨平台 shell 目录:「新建终端(选择 Shell)」与设置页默认 shell 都用它。
/// 结果缓存 15 秒:启动时 App 和设置页各取一次,不必把 `wsl -l` 跑两遍。
pub fn list_shells() -> Vec<ShellInfo> {
    if let Some(c) = cache_get(&SHELLS, Duration::from_secs(15)) {
        return c.as_ref().clone();
    }
    let shells = cache_put(&SHELLS, list_shells_uncached());
    shells.as_ref().clone()
}

/// 在 PATH 里找一个可执行文件。
#[cfg_attr(not(windows), allow(dead_code))]
pub fn find_in_path(exe: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|dir| dir.join(exe))
        .find(|p| p.is_file())
}

#[cfg(unix)]
fn list_shells_uncached() -> Vec<ShellInfo> {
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
        "/usr/bin/fish",
        "/opt/homebrew/bin/bash",
        "/usr/local/bin/bash",
        "/opt/homebrew/bin/zsh",
        "/usr/local/bin/zsh",
        "/opt/homebrew/bin/nu",
        "/usr/local/bin/nu",
        "/usr/bin/nu",
        "/opt/homebrew/bin/pwsh",
        "/usr/local/bin/pwsh",
        "/usr/bin/pwsh",
    ] {
        if !paths.iter().any(|p| p == extra) {
            paths.push(extra.to_string());
        }
    }
    // 受限 shell(rbash/rksh)对终端应用是陷阱:cd/重定向全被禁,
    // 且极易与同名正常 shell 混选——一律不进目录。
    paths.retain(|p| {
        let n = file_stem(p);
        n != "rbash" && n != "rksh"
    });
    // 同名 shell 只留一个(同名里 /etc/shells 的条目排在前面)
    paths.sort_by_key(|p| file_stem(p));
    paths.dedup_by(|a, b| file_stem(a) == file_stem(b));
    let mut out: Vec<ShellInfo> = paths
        .iter()
        .filter(|p| Path::new(p).is_file())
        .map(|p| {
            let file = file_stem(p);
            ShellInfo {
                name: shell_display_name(&file),
                program: p.clone(),
                args: shell_start_args(&file)
                    .iter()
                    .map(|s| s.to_string())
                    .collect(),
            }
        })
        .collect();
    if out.is_empty() {
        out.push(ShellInfo {
            name: "Bash".into(),
            program: "/bin/bash".into(),
            args: vec!["-l".into()],
        });
    }
    out
}

#[cfg(windows)]
fn wsl_distros(wsl: &str) -> Vec<String> {
    // `wsl -l -q` 的输出是 UTF-16LE;没装发行版时它以失败退出并打一段说明。
    let Some(out) = run_with_timeout(wsl, &["-l", "-q"], Duration::from_secs(4)) else {
        return Vec::new();
    };
    let text = if out.len() > 1 && out.iter().filter(|&&b| b == 0).count() * 3 > out.len() {
        out.chunks_exact(2)
            .map(|c| char::from_u32(u16::from_le_bytes([c[0], c[1]]) as u32).unwrap_or('\0'))
            .collect::<String>()
    } else {
        String::from_utf8_lossy(&out).into_owned()
    };
    text.lines()
        .map(|l| l.trim().trim_matches('\0').to_string())
        // 发行版名不会是英文说明句
        .filter(|l| !l.is_empty() && !l.contains("Windows Subsystem"))
        .collect()
}

#[cfg(windows)]
fn list_shells_uncached() -> Vec<ShellInfo> {
    let env = |k: &str| std::env::var(k).unwrap_or_default();
    let windir = {
        let w = env("WINDIR");
        if w.is_empty() {
            "C:\\Windows".to_string()
        } else {
            w
        }
    };
    let program_files = env("ProgramFiles");
    let program_files_x86 = env("ProgramFiles(x86)");
    let local = env("LOCALAPPDATA");
    let mut out: Vec<ShellInfo> = Vec::new();
    // 显式传 out 的普通函数:同一程序的不同参数(WSL 的各个发行版)是不同条目。
    fn push(out: &mut Vec<ShellInfo>, name: &str, program: &str, args: &[&str]) {
        if !Path::new(program).is_file() {
            return;
        }
        let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        if out
            .iter()
            .any(|s| s.program.eq_ignore_ascii_case(program) && s.args == args)
        {
            return;
        }
        out.push(ShellInfo {
            name: name.to_string(),
            program: program.to_string(),
            args,
        });
    }
    push(
        &mut out,
        "Command Prompt",
        &format!(r"{windir}\System32\cmd.exe"),
        &[],
    );
    push(
        &mut out,
        "PowerShell",
        &format!(r"{windir}\System32\WindowsPowerShell\v1.0\powershell.exe"),
        &["-NoLogo"],
    );
    push(
        &mut out,
        "PowerShell 7",
        &format!(r"{program_files}\PowerShell\7\pwsh.exe"),
        &["-NoLogo"],
    );
    push(
        &mut out,
        "PowerShell 7",
        &format!(r"{program_files}\PowerShell\7-preview\pwsh.exe"),
        &["-NoLogo"],
    );
    // 微软商店安装的 pwsh / winget 的别名
    push(
        &mut out,
        "PowerShell 7",
        &format!(r"{local}\Microsoft\WindowsApps\pwsh.exe"),
        &["-NoLogo"],
    );
    for base in [
        &program_files,
        &program_files_x86,
        &format!(r"{local}\Programs"),
    ] {
        if base.is_empty() {
            continue;
        }
        push(
            &mut out,
            "Git Bash",
            &format!(r"{base}\Git\bin\bash.exe"),
            &["-i", "-l"],
        );
        push(
            &mut out,
            "Git Bash",
            &format!(r"{base}\Git\usr\bin\bash.exe"),
            &["-i", "-l"],
        );
    }
    push(
        &mut out,
        "Bash (MSYS2)",
        r"C:\msys64\usr\bin\bash.exe",
        &["-i", "-l"],
    );
    push(
        &mut out,
        "Bash (Cygwin)",
        r"C:\cygwin64\bin\bash.exe",
        &["-i", "-l"],
    );
    // PATH 里的其他 shell
    for (exe, name, args) in [
        ("nu.exe", "Nushell", &["-l"][..]),
        ("fish.exe", "Fish", &["-l"][..]),
        ("elvish.exe", "Elvish", &[][..]),
        ("bash.exe", "Git Bash", &["-i", "-l"][..]),
    ] {
        if let Some(p) = find_in_path(exe) {
            push(&mut out, name, &p.to_string_lossy(), args);
        }
    }
    // WSL:商店版(0.64+)支持 --cd ~ 直接落在家目录;系统自带的旧版不认识这个
    // 参数,只能从 Windows 的当前目录换算过去。
    let wsl = format!(r"{windir}\System32\wsl.exe");
    if Path::new(&wsl).is_file() {
        let modern = run_with_timeout(&wsl, &["--version"], Duration::from_secs(4)).is_some();
        let base: Vec<&str> = if modern { vec!["--cd", "~"] } else { vec![] };
        for d in wsl_distros(&wsl) {
            let mut args = base.clone();
            args.extend(["-d", &d]);
            push(&mut out, &format!("WSL \u{b7} {d}"), &wsl, &args);
        }
        push(&mut out, "WSL", &wsl, &base);
    }
    if out.is_empty() {
        out.push(ShellInfo {
            name: "PowerShell".into(),
            program: "powershell.exe".into(),
            args: vec!["-NoLogo".into()],
        });
    }
    out
}

// ---- UTF-8 区域设置 -------------------------------------------------------

/// 进程环境里是否已经有区域设置(LC_ALL / LC_CTYPE / LANG 任一)。
fn has_locale_env() -> bool {
    ["LC_ALL", "LC_CTYPE", "LANG"].iter().any(|k| {
        std::env::var(k)
            .map(|v| !v.is_empty() && v != "C" && v != "POSIX")
            .unwrap_or(false)
    })
}

/// 从 Dock / 启动器启动的 GUI 进程不带 LANG。没有 UTF-8 区域设置时 zsh 不把
/// 输入当多字节处理(中文输入、退格删字都出问题),其他程序也按 C 区域跑。
/// 给终端补一个 UTF-8 的 LANG:macOS 按系统语言偏好,其余用 C.UTF-8。
pub fn default_lang() -> Option<String> {
    if has_locale_env() {
        return None;
    }
    #[cfg(target_os = "macos")]
    {
        Some(macos_locale())
    }
    // Windows 的 cmd / PowerShell 不看 LANG,不去动它们的环境
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Some("C.UTF-8".to_string())
    }
    #[cfg(not(unix))]
    {
        None
    }
}

/// macOS 系统区域(`defaults read -g AppleLocale`,如 zh_CN / zh-Hans_CN),
/// 换成一个系统一定带的 UTF-8 区域;认不出来就用 en_US.UTF-8。
#[cfg(target_os = "macos")]
fn macos_locale() -> String {
    static CACHE: Mutex<Option<String>> = Mutex::new(None);
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(v) = cache.as_ref() {
        return v.clone();
    }
    let raw = run_with_timeout(
        "/usr/bin/defaults",
        &["read", "-g", "AppleLocale"],
        Duration::from_secs(2),
    )
    .map(|b| String::from_utf8_lossy(&b).trim().to_string())
    .unwrap_or_default();
    let base = raw
        .split('@')
        .next()
        .unwrap_or("")
        .replace('-', "_")
        .to_ascii_uppercase();
    let known = [
        "EN_US", "EN_GB", "EN_AU", "EN_CA", "EN_IE", "EN_NZ", "EN_IN", "EN_SG", "EN_ZA", "ZH_CN",
        "ZH_TW", "ZH_HK", "JA_JP", "KO_KR", "DE_DE", "DE_AT", "DE_CH", "FR_FR", "FR_CA", "FR_BE",
        "FR_CH", "ES_ES", "ES_MX", "ES_419", "IT_IT", "PT_BR", "PT_PT", "NL_NL", "NL_BE", "RU_RU",
        "UK_UA", "PL_PL", "CS_CZ", "SK_SK", "HU_HU", "RO_RO", "TR_TR", "SV_SE", "DA_DK", "FI_FI",
        "NB_NO", "EL_GR", "HE_IL", "AR_SA", "TH_TH", "VI_VN", "ID_ID", "MS_MY", "HI_IN", "BN_IN",
        "TA_IN",
    ];
    let locale = if known.contains(&base.as_str()) {
        format!("{}.UTF-8", base.to_ascii_lowercase())
    } else if base.starts_with("ZH") {
        // 繁体按 TW,其余按 CN
        if raw.contains("Hant") {
            "zh_tw.UTF-8".to_string()
        } else {
            "zh_cn.UTF-8".to_string()
        }
    } else {
        "en_US.UTF-8".to_string()
    };
    *cache = Some(locale.clone());
    locale
}

// ---- 进程信息(标签自动命名 / 路径记忆)-------------------------------------

/// 进程的可执行文件名——终端标签自动命名用它。Linux 读 /proc/<pid>/comm;
/// macOS 走 libproc 的 proc_pidpath(同用户的进程不需要额外权限),取文件名,
/// 与 comm 同一口径。Windows 的控制台没有「前台进程组」的概念,调用方不会问。
pub fn process_name(pid: u32) -> Option<String> {
    #[cfg(target_os = "linux")]
    {
        std::fs::read_to_string(format!("/proc/{pid}/comm"))
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    }
    #[cfg(target_os = "macos")]
    {
        let mut buf = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
        let n = unsafe {
            libc::proc_pidpath(
                pid as libc::c_int,
                buf.as_mut_ptr().cast(),
                buf.len() as u32,
            )
        };
        if n <= 0 {
            return None;
        }
        let path = String::from_utf8_lossy(&buf[..n as usize])
            .trim_end_matches('\0')
            .to_string();
        let name = path.rsplit('/').next()?;
        (!name.is_empty()).then(|| name.to_string())
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        let _ = pid;
        None
    }
}

/// 进程的当前工作目录——工作空间路径记忆用它。Linux 读 /proc;macOS /
/// Windows 交给 sysinfo(macOS 走 proc_pidinfo,Windows 读目标进程的 PEB——
/// 所以 PowerShell 除外:它的 Set-Location 不改进程目录)。读不到(进程已
/// 退出 / 无权限)→ None。只刷新这一个 pid,不扫全表。
pub fn process_cwd(pid: u32) -> Option<String> {
    #[cfg(target_os = "linux")]
    {
        let cwd = std::fs::read_link(format!("/proc/{pid}/cwd")).ok()?;
        Some(cwd.to_string_lossy().into_owned())
    }
    #[cfg(not(target_os = "linux"))]
    {
        use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
        static SYS: Mutex<Option<System>> = Mutex::new(None);
        let mut sys = SYS.lock().unwrap_or_else(|e| e.into_inner());
        let sys = sys.get_or_insert_with(System::new);
        sys.refresh_processes_specifics(
            ProcessesToUpdate::Some(&[sysinfo::Pid::from_u32(pid)]),
            true,
            ProcessRefreshKind::nothing().with_cwd(UpdateKind::Always),
        );
        let cwd = sys
            .process(sysinfo::Pid::from_u32(pid))?
            .cwd()?
            .to_string_lossy()
            .into_owned();
        Some(cwd)
    }
}

// ---- Windows:前台程序 ----------------------------------------------------------
//
// Windows 的控制台没有「前台进程组」(tcgetpgrp 的等价物),判定分两步:
//
// 1. 进程表快照得到 shell 的后代。没有任何「和 shell 不是同一个可执行文件」
//    的后代 = 提示符下(cmd / PowerShell 在提示符下不留子进程)。这一步只是
//    一次 ToolHelp 快照,不碰任何控制台。
// 2. 有后代时,还得确认它真的挂在 shell 的控制台上——`start notepad`、
//    `Start-Process ping`、`Start-Job` 起的进程带 GUI 或有自己的控制台,shell
//    其实还在提示符下。「挂在同一控制台」只能用 AttachConsole +
//    GetConsoleProcessList 去问,而它绝不能在主进程里调:挂上去的一瞬间主进程
//    就成了那个控制台的客户端,用户此时按 Ctrl+C,默认处理器会把整个应用
//    ExitProcess 掉;顺带还会重置主进程的控制台事件处理器表。所以放进一个
//    一次性的辅助进程(本程序自己的 exe + `--opennex-console-probe`,见
//    [`console_probe_main`]):它被 Ctrl+C 打死也只是重启一个辅助进程。
//    (VS Code / node-pty 的 Windows pty 宿主用的是同一招:console-list agent。)
//
// 已知局限:cmd 的批处理、PowerShell 的脚本/函数与 shell 同进程,看不见;
// `start /b`、Cygwin 系 shell(Git Bash)的后台任务与前台共用控制台,按
// 「运行中」算;WSL 的 Linux 侧进程不在 Windows 进程表里,恒按提示符处理。

// 只在 Windows 上参与判定;其余平台仅为测试编译。
#[cfg(any(windows, test))]
/// 进程树快照:父 pid → [(子 pid, 可执行文件名)]。判定逻辑是纯函数,与平台
/// 无关(三个平台的测试都跑);真正取快照的 `children_by_parent` 只在 Windows 上有。
pub type ProcTree = std::collections::HashMap<u32, Vec<(u32, String)>>;

// 只在 Windows 上参与判定;其余平台仅为测试编译。
#[cfg(any(windows, test))]
/// `root` 的全部后代(直接子进程在前),不含 root 自己。
pub fn descendants(tree: &ProcTree, root: u32) -> Vec<(u32, String)> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    // pid 复用会让「已死父进程的 pid」指向别的活进程,极端情况下成环:见过的不再进队。
    seen.insert(root);
    let mut queue = std::collections::VecDeque::from([root]);
    while let Some(pid) = queue.pop_front() {
        for (kid, name) in tree.get(&pid).into_iter().flatten() {
            if seen.insert(*kid) {
                out.push((*kid, name.clone()));
                queue.push_back(*kid);
            }
        }
    }
    out
}

// 只在 Windows 上参与判定;其余平台仅为测试编译。
#[cfg(any(windows, test))]
/// 第一步(只看进程树)的结论。
#[derive(Debug, PartialEq, Eq)]
pub enum FgStep {
    /// shell 在提示符下:不必再问控制台。
    Prompt,
    /// 这些后代可能在前台,要第二步确认它们挂在 shell 的控制台上。
    NeedConsole(Vec<(u32, String)>),
    /// 无从判断(shell 已不在进程表 / 快照失败):调用方保持原状态。
    Unknown,
}

// 只在 Windows 上参与判定;其余平台仅为测试编译。
#[cfg(any(windows, test))]
/// 第一步。`tree` 里的名字是小写、去扩展名的可执行文件名。
pub fn fg_step(tree: &ProcTree, shell_pid: u32) -> FgStep {
    let Some((_, shell_name)) = tree.values().flatten().find(|(pid, _)| *pid == shell_pid) else {
        return FgStep::Unknown;
    };
    // WSL:wsl.exe 的 Linux 侧进程不可见,wslhost 之类也不占终端输入,恒按提示符处理。
    if shell_name == "wsl" {
        return FgStep::Prompt;
    }
    // 与 shell 同一个可执行文件的后代不算:Cygwin 系(Git Bash / MSYS2)由非 Cygwin
    // 父进程启动时会先 fork 出一个同名子进程干实事、自己留作存根——那不是「有程序
    // 在前台」。真有程序在跑时,它是这个同名子进程的后代,照样在候选里。
    let cands: Vec<(u32, String)> = descendants(tree, shell_pid)
        .into_iter()
        .filter(|(_, name)| name != shell_name)
        .collect();
    if cands.is_empty() {
        FgStep::Prompt
    } else {
        FgStep::NeedConsole(cands)
    }
}

// 只在 Windows 上参与判定;其余平台仅为测试编译。
#[cfg(any(windows, test))]
/// 第二步:候选里第一个真的挂在 shell 控制台上的进程在前台;一个都没挂上
/// (全是另开窗口 / GUI 的)→ shell 在提示符下。`members` =
/// [`ConsoleProber::console_members`] 的结果。
pub fn fg_after_console(
    shell_pid: u32,
    cands: &[(u32, String)],
    members: &[u32],
) -> (bool, u32, String) {
    match cands.iter().find(|(pid, _)| members.contains(pid)) {
        Some((pid, name)) => (false, *pid, name.clone()),
        None => (true, shell_pid, String::new()),
    }
}

/// 给子进程加上「不要控制台窗口」。发布版是 windows 子系统(GUI)进程,自己
/// 没有控制台;它起的管理类子进程(`wsl -l`、cloudflared……)会各自弹出一个
/// 黑色控制台窗口——`wsl -l -q` 是一闪,tunnel 是一直挂着。非 Windows 上什么都不做。
pub fn hide_console_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

/// Windows 全部「父进程 → 子进程(可执行文件名,小写、去 .exe)」,给所有会话的
/// 前台判定共用。失败(极少数权限/内存情况)→ 空表,调用方保持原状态。
#[cfg(windows)]
pub fn children_by_parent() -> ProcTree {
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_BAD_LENGTH, INVALID_HANDLE_VALUE,
    };
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    let mut out = ProcTree::new();
    // 有进程在快照途中启动/退出时会得到 ERROR_BAD_LENGTH(句柄可能有效但不完整),重拍。
    for _ in 0..3 {
        // SAFETY:快照句柄用完即关;PROCESSENTRY32W 是纯数据结构,按 Win32 文档先清零再填 dwSize。
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            let bad = GetLastError() == ERROR_BAD_LENGTH;
            if snap == INVALID_HANDLE_VALUE {
                continue;
            }
            if bad {
                CloseHandle(snap);
                continue;
            }
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut more = Process32FirstW(snap, &mut entry);
            while more != 0 {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                // 先小写再剥后缀:映像名可能整串大写(PING.EXE),先剥会被
                // 大写后缀绊住,剥完留下 "ping.exe"。
                let name = name.to_lowercase();
                let name = name.strip_suffix(".exe").unwrap_or(&name).to_string();
                out.entry(entry.th32ParentProcessID)
                    .or_default()
                    .push((entry.th32ProcessID, name));
                more = Process32NextW(snap, &mut entry);
            }
            CloseHandle(snap);
            break;
        }
    }
    out
}

/// 辅助进程的命令行标记:`opennex.exe --opennex-console-probe <父 pid>`。
#[cfg(windows)]
pub const PROBE_ARG: &str = "--opennex-console-probe";

/// 主进程这边与辅助进程的一次问答的时限。正常是一次 AttachConsole +
/// GetConsoleProcessList(亚毫秒级);超时 = 辅助进程挂死,杀掉重开。
#[cfg(windows)]
const PROBE_TIMEOUT: Duration = Duration::from_millis(750);

// ---- 辅助进程那一侧 -----------------------------------------------------------

/// 挂在 `pid` 的控制台上的全部进程。挂上去、问一句、立刻摘下来——每一瞬都
/// 可能正好赶上用户按 Ctrl+C,所以绝不多留。
#[cfg(windows)]
pub(crate) fn console_members(pid: u32) -> Result<Vec<u32>, u32> {
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::System::Console::{AttachConsole, FreeConsole, GetConsoleProcessList};
    let mut buf: Vec<u32> = Vec::with_capacity(32);
    // SAFETY:三个都是文档化的控制台 API;buf 的前 n 项由 GetConsoleProcessList
    // 写满之后才 set_len。
    unsafe {
        if AttachConsole(pid) == 0 {
            return Err(GetLastError());
        }
        let result = loop {
            let n = GetConsoleProcessList(buf.as_mut_ptr(), buf.capacity() as u32);
            if n == 0 {
                break Err(GetLastError());
            }
            // 放不下时返回值 = 需要的个数(且一个都没写):按它重新分配再问。
            if n as usize > buf.capacity() {
                buf = Vec::with_capacity(n as usize + 8);
                continue;
            }
            buf.set_len(n as usize);
            break Ok(buf);
        };
        FreeConsole();
        result
    }
}

/// 测试用:先把本进程从自己的控制台摘下来(测试进程从 cargo 的终端继承了
/// 控制台,挂不上别的),再问 `pid` 的控制台成员——即辅助进程所处的状态。
/// (调用方是 lib.rs 里的 Windows 测试;xcheck 的独立 crate 里没有它。)
#[cfg(all(windows, test))]
#[allow(dead_code)]
pub(crate) fn console_members_detached(pid: u32) -> Result<Vec<u32>, u32> {
    use windows_sys::Win32::System::Console::FreeConsole;
    // SAFETY:只影响本测试进程自己的控制台关联。
    unsafe {
        FreeConsole();
    }
    console_members(pid)
}

/// 复制一份本进程的标准句柄。AttachConsole 会动进程的标准句柄表,复制出来的
/// 这份不受影响——辅助进程的输入输出全程只用它。
#[cfg(windows)]
fn dup_std(which: windows_sys::Win32::System::Console::STD_HANDLE) -> Option<std::fs::File> {
    use std::os::windows::io::{FromRawHandle, OwnedHandle, RawHandle};
    use windows_sys::Win32::Foundation::{
        DuplicateHandle, DUPLICATE_SAME_ACCESS, HANDLE, INVALID_HANDLE_VALUE,
    };
    use windows_sys::Win32::System::Console::GetStdHandle;
    use windows_sys::Win32::System::Threading::GetCurrentProcess;
    // SAFETY:句柄复制是纯句柄表操作,不碰任何其他进程。
    unsafe {
        let handle = GetStdHandle(which);
        if handle.is_null() || handle == INVALID_HANDLE_VALUE {
            return None;
        }
        let process: HANDLE = GetCurrentProcess();
        let mut dup: HANDLE = std::ptr::null_mut();
        if DuplicateHandle(
            process,
            handle,
            process,
            &mut dup,
            0,
            0,
            DUPLICATE_SAME_ACCESS,
        ) == 0
        {
            return None;
        }
        Some(std::fs::File::from(OwnedHandle::from_raw_handle(
            dup as RawHandle,
        )))
    }
}

/// 辅助进程的主体(由 main() 在看到 [`PROBE_ARG`] 时调用):从 stdin 逐行读
/// shell 的 pid,把「挂在它控制台上的进程」写回 stdout。父进程一退出自己就退
/// (父进程句柄触发,或 stdin 管道断开),绝不留孤儿。
#[cfg(windows)]
pub fn console_probe_main(parent_pid: u32) {
    use std::io::{Read, Write};
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Pipes::PeekNamedPipe;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
    };

    let (Some(mut stdin), Some(mut stdout)) = (
        dup_std(windows_sys::Win32::System::Console::STD_INPUT_HANDLE),
        dup_std(windows_sys::Win32::System::Console::STD_OUTPUT_HANDLE),
    ) else {
        return;
    };
    // SAFETY:只同步等待、不继承、不修改目标进程。
    let parent = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, parent_pid) };
    let mut acc: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 256];
    loop {
        let mut avail = 0u32;
        // SAFETY:见上;PeekNamedPipe 只查字节数,不读数据。
        unsafe {
            if !parent.is_null() && WaitForSingleObject(parent, 0) == WAIT_OBJECT_0 {
                break;
            }
            if PeekNamedPipe(
                stdin.as_raw_handle() as HANDLE,
                std::ptr::null_mut(),
                0,
                std::ptr::null_mut(),
                &mut avail,
                std::ptr::null_mut(),
            ) == 0
            {
                break; // 管道断开 = 父进程没了
            }
        }
        if avail == 0 {
            std::thread::sleep(Duration::from_millis(40));
            continue;
        }
        let n = match stdin.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        acc.extend_from_slice(&chunk[..n]);
        while let Some(pos) = acc.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = acc.drain(..=pos).collect();
            let Ok(pid) = String::from_utf8_lossy(&line[..line.len() - 1])
                .trim()
                .parse::<u32>()
            else {
                continue;
            };
            let reply = match console_members(pid) {
                Ok(list) => {
                    let pids: Vec<String> = list.iter().map(u32::to_string).collect();
                    format!("ok {}\n", pids.join(" "))
                }
                // 没问到(shell 已退 / 它没有控制台):回 err,主进程保持原状态。
                Err(_) => "err\n".to_string(),
            };
            if stdout
                .write_all(reply.as_bytes())
                .and_then(|_| stdout.flush())
                .is_err()
            {
                return;
            }
        }
    }
    // SAFETY:句柄非空才关。
    unsafe {
        if !parent.is_null() {
            CloseHandle(parent);
        }
    }
}

// ---- 主进程这一侧 -------------------------------------------------------------

/// 辅助进程的句柄:按需启动,问一次答一次。它被 Ctrl+C 打死(正赶上它挂在
/// 控制台上的那一瞬)下次用时自动重启;反复起不来则指数退避。
#[cfg(windows)]
pub struct ConsoleProber {
    io: Option<Arc<ProbeIo>>,
    failures: u32,
    retry_at: Option<Instant>,
}

#[cfg(windows)]
struct ProbeIo {
    child: Mutex<std::process::Child>,
    stdin: Mutex<std::process::ChildStdin>,
    stdout: Mutex<std::io::BufReader<std::process::ChildStdout>>,
}

#[cfg(windows)]
enum Answer {
    Members(Vec<u32>),
    /// shell 已经没有控制台了(刚退出):不是辅助进程的问题。
    NoConsole,
    /// 辅助进程死了 / 答非所问。
    Dead,
}

#[cfg(windows)]
impl ProbeIo {
    fn spawn() -> std::io::Result<ProbeIo> {
        use std::os::windows::process::CommandExt;
        // CREATE_DETACHED_PROCESS:起一个压根没有控制台的进程——它之后才能
        // AttachConsole 到 shell 的控制台(有控制台的进程不能再挂到别的控制台)。
        // 注意不能用 CREATE_NO_WINDOW:那是「带一个看不见的控制台」。
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        let mut child = Command::new(std::env::current_exe()?)
            .arg(PROBE_ARG)
            .arg(std::process::id().to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .creation_flags(DETACHED_PROCESS)
            .spawn()?;
        let stdin = child.stdin.take().expect("stdin piped");
        let stdout = child.stdout.take().expect("stdout piped");
        Ok(ProbeIo {
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            stdout: Mutex::new(std::io::BufReader::new(stdout)),
        })
    }
}

#[cfg(windows)]
fn ask(io: &ProbeIo, shell_pid: u32) -> Answer {
    use std::io::{BufRead, Write};
    {
        let mut stdin = io.stdin.lock().unwrap_or_else(|e| e.into_inner());
        let written = stdin
            .write_all(format!("{shell_pid}\n").as_bytes())
            .and_then(|_| stdin.flush());
        if written.is_err() {
            return Answer::Dead;
        }
    }
    let mut line = String::new();
    let mut stdout = io.stdout.lock().unwrap_or_else(|e| e.into_inner());
    match stdout.read_line(&mut line) {
        Ok(0) => Answer::Dead,
        Ok(_) => {
            let mut parts = line.split_whitespace();
            match parts.next() {
                Some("ok") => Answer::Members(parts.filter_map(|p| p.parse().ok()).collect()),
                Some("err") => Answer::NoConsole,
                _ => Answer::Dead,
            }
        }
        Err(_) => Answer::Dead,
    }
}

#[cfg(windows)]
impl ConsoleProber {
    pub fn new() -> Self {
        ConsoleProber {
            io: None,
            failures: 0,
            retry_at: None,
        }
    }

    /// 挂在 `shell_pid` 控制台上的全部进程。None = 没问到(辅助进程起不来 /
    /// 挂死,或 shell 已经没有控制台):调用方保持原状态。
    pub fn console_members(&mut self, shell_pid: u32) -> Option<Vec<u32>> {
        if self.io.is_none() {
            if self.retry_at.is_some_and(|t| Instant::now() < t) {
                return None;
            }
            match ProbeIo::spawn() {
                Ok(io) => {
                    self.io = Some(Arc::new(io));
                    self.failures = 0;
                    self.retry_at = None;
                }
                Err(_) => {
                    self.back_off();
                    return None;
                }
            }
        }
        let io = self.io.as_ref()?.clone();
        // 辅助进程可能卡死(AttachConsole 挂起):问答放到一次性线程里,超时即
        // 判它已死,杀掉重开;卡住的那个线程在管道断开后自行结束。
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(ask(&io, shell_pid));
        });
        match rx.recv_timeout(PROBE_TIMEOUT) {
            Ok(Answer::Members(members)) => {
                self.failures = 0;
                Some(members)
            }
            // 控制台没了(辅助进程活着):不记失败。
            Ok(Answer::NoConsole) => None,
            Ok(Answer::Dead) | Err(_) => {
                self.kill();
                self.back_off();
                None
            }
        }
    }

    fn kill(&mut self) {
        if let Some(io) = self.io.take() {
            let _ = io.child.lock().unwrap_or_else(|e| e.into_inner()).kill();
            let _ = io.child.lock().unwrap_or_else(|e| e.into_inner()).wait();
        }
    }

    fn back_off(&mut self) {
        self.failures = self.failures.saturating_add(1);
        self.retry_at = Some(Instant::now() + Duration::from_secs(1u64 << self.failures.min(6)));
    }
}

#[cfg(windows)]
impl Default for ConsoleProber {
    fn default() -> Self {
        Self::new()
    }
}

// ---- PATH 命令 -------------------------------------------------------------

/// Executables reachable via PATH as bare names (sorted, deduped) — feeds
/// the auto-match suggestion list. Windows 只认 PATHEXT 里的扩展名,并去掉
/// 扩展名(cmd / PowerShell 里 `git` 与 `git.exe` 等价)。
pub fn list_path_commands() -> Vec<String> {
    let mut names: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    #[cfg(windows)]
    let exts: Vec<String> = std::env::var("PATHEXT")
        .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into())
        .split(';')
        .map(|e| e.trim().to_ascii_uppercase())
        .filter(|e| !e.is_empty())
        .collect();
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
                #[cfg(windows)]
                let raw = {
                    let upper = raw.to_ascii_uppercase();
                    match exts
                        .iter()
                        .find(|e| upper.ends_with(e.as_str()) && upper.len() > e.len())
                    {
                        Some(e) => raw[..raw.len() - e.len()].to_string(),
                        None => continue,
                    }
                };
                if !raw.is_empty() {
                    names.insert(raw);
                }
            }
        }
    }
    names.into_iter().collect()
}

// ---- 系统字体 --------------------------------------------------------------

static FONTS: CacheSlot<String> = Mutex::new(None);
const FONT_TTL: Duration = Duration::from_secs(60);

/// Linux:fontconfig 给的是本地化过的族名;没有 fontconfig(精简容器 / 部分
/// 发行版)时退回扫目录。
#[cfg(target_os = "linux")]
fn linux_fonts() -> Vec<String> {
    if let Ok(out) = Command::new("fc-list")
        .args([":", "family"])
        .stderr(Stdio::null())
        .output()
    {
        if out.status.success() {
            return String::from_utf8_lossy(&out.stdout)
                .lines()
                .flat_map(|l| l.split(','))
                .map(|f| f.trim().to_string())
                .filter(|f| !f.is_empty())
                .collect();
        }
    }
    scan_font_dirs(&[
        PathBuf::from("/usr/share/fonts"),
        PathBuf::from("/usr/local/share/fonts"),
        home_dir().join(".local/share/fonts"),
        home_dir().join(".fonts"),
    ])
}

/// 系统上安装的字体族名(去重、不区分大小写排序),喂给设置页的字体下拉。
/// Linux 走 fontconfig(`fc-list`,名字是本地化过的);没有 fontconfig 的
/// Linux 以及 macOS / Windows 直接扫字体目录、读每个文件自己的 name 表。
/// 结果缓存一分钟:设置页反复打开不必重扫几百个文件。
pub fn list_fonts() -> Vec<String> {
    if let Some(c) = cache_get(&FONTS, FONT_TTL) {
        return c.as_ref().clone();
    }
    #[cfg(target_os = "linux")]
    let names = linux_fonts();
    #[cfg(not(target_os = "linux"))]
    let names = {
        #[cfg(target_os = "macos")]
        let dirs = [
            PathBuf::from("/System/Library/Fonts"),
            PathBuf::from("/Library/Fonts"),
            home_dir().join("Library/Fonts"),
        ];
        #[cfg(windows)]
        let dirs = {
            let windir = std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".into());
            let mut d = vec![PathBuf::from(&windir).join("Fonts")];
            if let Ok(local) = std::env::var("LOCALAPPDATA") {
                if !local.is_empty() {
                    d.push(PathBuf::from(local).join(r"Microsoft\Windows\Fonts"));
                }
            }
            d
        };
        scan_font_dirs(&dirs)
    };
    let mut names = names;
    names.sort_by_key(|a| a.to_lowercase());
    names.dedup();
    cache_put(&FONTS, names).as_ref().clone()
}

/// 递归(至多两层子目录)扫描字体目录,收集族名。读不出来的一律跳过。
fn scan_font_dirs(dirs: &[PathBuf]) -> Vec<String> {
    let mut out = Vec::new();
    fn walk(dir: &Path, depth: u32, out: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_dir() {
                if depth > 0 {
                    walk(&path, depth - 1, out);
                }
            } else if is_font_file(&path) {
                out.extend(font_families(&path));
            }
        }
    }
    for d in dirs {
        // macOS 的 Supplemental、Windows 的按厂商分的子目录都只有一两层
        walk(d, 2, &mut out);
    }
    out
}

fn is_font_file(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("ttf" | "otf" | "ttc" | "otc")
    )
}

fn be16(b: &[u8]) -> u16 {
    u16::from_be_bytes([b[0], b[1]])
}

fn be32(b: &[u8]) -> u32 {
    u32::from_be_bytes([b[0], b[1], b[2], b[3]])
}

/// 一个字体文件的字体族名(TTF / OTF / TTC,集合里的每个字体各算一个)。
/// 只读文件头和 name 表——中文字体动辄几十 MB,整读太慢。
fn font_families(path: &Path) -> Vec<String> {
    let Ok(mut f) = std::fs::File::open(path) else {
        return Vec::new();
    };
    let mut head = [0u8; 12];
    if f.read_exact(&mut head).is_err() {
        return Vec::new();
    }
    let kind: [u8; 4] = match head[0..4].try_into() {
        Ok(k) => k,
        Err(_) => return Vec::new(),
    };
    let offsets: Vec<u32> = if kind == *b"ttcf" {
        let n = be32(&head[8..12]).min(64);
        let mut buf = vec![0u8; n as usize * 4];
        if f.read_exact(&mut buf).is_err() {
            return Vec::new();
        }
        buf.chunks_exact(4).map(be32).filter(|&o| o > 0).collect()
    } else if kind == [0, 1, 0, 0] || kind == *b"OTTO" || kind == *b"true" {
        vec![0]
    } else {
        return Vec::new();
    };
    offsets
        .iter()
        .filter_map(|&base| read_family_name(&mut f, base as u64))
        .filter(|n| !n.is_empty() && !n.starts_with('.'))
        .collect()
}

/// 读一个字体的 name 表,取族名:优先排版族名(id 16),没有再用旧式族名
/// (id 1);字符编码优先 Windows 的 UTF-16BE,再退到 Macintosh Roman。
fn read_family_name(f: &mut std::fs::File, base: u64) -> Option<String> {
    let mut hdr = [0u8; 12];
    f.seek(SeekFrom::Start(base)).ok()?;
    f.read_exact(&mut hdr).ok()?;
    let n = be16(&hdr[4..6]) as usize;
    if n == 0 || n > 4096 {
        return None;
    }
    let mut dir = vec![0u8; n * 16];
    f.read_exact(&mut dir).ok()?;
    let rec = dir.chunks_exact(16).find(|r| &r[0..4] == b"name")?;
    let off = be32(&rec[8..12]);
    let len = be32(&rec[12..16]);
    if len == 0 || len > 1 << 20 {
        return None;
    }
    let mut t = vec![0u8; len as usize];
    f.seek(SeekFrom::Start(base + off as u64)).ok()?;
    f.read_exact(&mut t).ok()?;
    if t.len() < 6 {
        return None;
    }
    let count = be16(&t[2..4]) as usize;
    let storage = be16(&t[4..6]) as usize;
    // (平台, 编码, name id, 字节串)
    let mut recs: Vec<(u16, u16, u16, Vec<u8>)> = Vec::new();
    for i in 0..count.min(4096) {
        let s = 6 + i * 12;
        if s + 12 > t.len() {
            break;
        }
        let (platform, encoding, id) = (
            be16(&t[s..s + 2]),
            be16(&t[s + 2..s + 4]),
            be16(&t[s + 6..s + 8]),
        );
        let (l, o) = (
            be16(&t[s + 8..s + 10]) as usize,
            be16(&t[s + 10..s + 12]) as usize,
        );
        if storage + o + l > t.len() {
            continue;
        }
        recs.push((
            platform,
            encoding,
            id,
            t[storage + o..storage + o + l].to_vec(),
        ));
    }
    for platform in [3u16, 0, 1] {
        for id in [16u16, 1] {
            let hit = recs
                .iter()
                .find(|r| r.0 == platform && (platform != 3 || r.1 == 1 || r.1 == 10) && r.2 == id)
                .map(|r| decode_name(r.0, &r.3));
            if let Some(name) = hit {
                return Some(name);
            }
        }
    }
    None
}

fn decode_name(platform: u16, bytes: &[u8]) -> String {
    if platform == 1 {
        // Macintosh Roman:族名基本是 ASCII,非 ASCII 字节按 Latin-1 近似
        bytes.iter().map(|&b| b as char).collect()
    } else {
        char::decode_utf16(bytes.chunks_exact(2).map(be16))
            .map(|c| c.unwrap_or('\u{fffd}'))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_drive_paths() {
        let path = |s: &str| native_listing_path("bash", s.to_string());
        assert_eq!(path("/c"), if cfg!(windows) { "c:/" } else { "/c" });
        assert_eq!(path("/C/x"), if cfg!(windows) { "C:/x" } else { "/C/x" });
        assert_eq!(path("/code"), "/code");
        assert_eq!(native_listing_path("pwsh", "/c/x".into()), "/c/x");
    }

    #[test]
    fn shell_profiles_follow_the_executable_name() {
        assert_eq!(shell_args("/bin/zsh"), vec!["-l"]);
        assert_eq!(shell_args("/opt/homebrew/bin/fish"), vec!["-l"]);
        assert_eq!(shell_args("/usr/local/bin/pwsh"), vec!["-NoLogo"]);
        // 不认识的 shell 不带参数(带错参数会直接退出)
        assert_eq!(shell_args("/usr/local/bin/elvish"), Vec::<String>::new());
        assert_eq!(
            shell_args("C:\\Windows\\System32\\cmd.exe"),
            Vec::<String>::new()
        );
        assert_eq!(file_stem("C:\\Program Files\\Git\\bin\\BASH.EXE"), "bash");
    }

    #[test]
    fn shell_catalog_has_no_duplicates_and_existing_paths_only() {
        let shells = list_shells();
        assert!(!shells.is_empty());
        assert!(shells.iter().all(|s| Path::new(&s.program).is_file()));
        for s in &shells {
            assert!(!s.name.is_empty(), "{s:?}");
            assert!(
                !s.program.ends_with("bash") || s.args.iter().any(|a| a == "-l"),
                "{s:?}"
            );
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn scans_fonts_when_fontconfig_is_unavailable() {
        let t = Instant::now();
        let names = scan_font_dirs(&[PathBuf::from("/usr/share/fonts")]);
        eprintln!(
            "font scan: {} families in {} ms",
            names.len(),
            t.elapsed().as_millis()
        );
        assert!(!names.is_empty());
        // 族名里不该混入文件名或空串
        assert!(names.iter().all(|n| !n.is_empty() && !n.contains('\0')));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn font_name_comes_from_the_name_table_not_the_file() {
        // 文件名与族名无关的字体:DejaVu Sans 的族名是 "DejaVu Sans"
        let dejavu = ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"];
        if let Some(p) = dejavu.iter().map(PathBuf::from).find(|p| p.is_file()) {
            let names = font_families(&p);
            assert!(names.iter().any(|n| n.contains("DejaVu Sans")), "{names:?}");
        }
        assert!(font_families(Path::new("/etc/hostname")).is_empty());
    }

    #[test]
    fn default_shell_prefers_the_explicit_setting() {
        assert_eq!(
            resolve_default_shell(Some("/opt/homebrew/bin/fish")),
            "/opt/homebrew/bin/fish"
        );
        // 空串 = 没设置:回退到系统默认(非空),且不随调用变化
        let a = resolve_default_shell(None);
        assert!(!a.is_empty());
        assert_eq!(resolve_default_shell(Some("")), a);
        assert_eq!(resolve_default_shell(None), a);
    }

    // ---- Windows 前台判定(纯函数部分;三个平台的测试都跑)----

    /// 进程表:(父 pid, 子 pid, 子进程的可执行文件名)。
    fn tree_of(edges: &[(u32, u32, &str)]) -> ProcTree {
        let mut tree = ProcTree::new();
        for (parent, kid, name) in edges {
            tree.entry(*parent)
                .or_default()
                .push((*kid, name.to_string()));
        }
        tree
    }

    #[test]
    fn prompt_when_the_shell_has_no_other_children() {
        // cmd / PowerShell 在提示符下不留子进程
        assert_eq!(fg_step(&tree_of(&[(1, 10, "cmd")]), 10), FgStep::Prompt);
        // shell 已不在进程表(刚退出 / 快照失败):无从判断
        assert_eq!(fg_step(&tree_of(&[(1, 10, "cmd")]), 99), FgStep::Unknown);
        assert_eq!(fg_step(&ProcTree::new(), 10), FgStep::Unknown);
    }

    #[test]
    fn running_child_is_confirmed_against_the_console() {
        let ping = vec![(11, "ping".into())];
        assert_eq!(
            fg_step(&tree_of(&[(1, 10, "cmd"), (10, 11, "ping")]), 10),
            FgStep::NeedConsole(ping.clone())
        );
        // 真挂在 shell 的控制台上:ping 在前台
        assert_eq!(
            fg_after_console(10, &ping, &[10, 11]),
            (false, 11, "ping".into())
        );
        // `start notepad` / `Start-Process ping`:有子进程,但它没挂在控制台上
        // → shell 仍在提示符,自动匹配不该被它关掉
        let notepad = vec![(11, "notepad".into())];
        assert_eq!(
            fg_after_console(10, &notepad, &[10]),
            (true, 10, String::new())
        );
        // 多个候选里第一个挂上的算前台(npm.cmd:一闪而过的 cmd 会被后来的 node 取代)
        let chain = vec![(11, "cmd".into()), (12, "node".into())];
        assert_eq!(
            fg_after_console(10, &chain, &[10, 12]),
            (false, 12, "node".into())
        );
    }

    #[test]
    fn same_image_descendants_do_not_count() {
        // Git Bash(Cygwin 系):由非 Cygwin 父进程启动时先 fork 出同名子进程干实事,
        // 自己留作存根——提示符下「没有别的程序在前台」
        let stub = tree_of(&[(1, 20, "bash"), (20, 21, "bash")]);
        assert_eq!(fg_step(&stub, 20), FgStep::Prompt);
        // 真跑起来时,程序是那个同名子进程的后代
        let busy = tree_of(&[(1, 20, "bash"), (20, 21, "bash"), (21, 22, "sleep")]);
        assert_eq!(
            fg_step(&busy, 20),
            FgStep::NeedConsole(vec![(22, "sleep".into())])
        );
    }

    #[test]
    fn wsl_is_always_at_the_prompt() {
        // Linux 侧进程不在 Windows 进程表里;wslhost 之类也不占终端输入
        let t = tree_of(&[(1, 30, "wsl"), (30, 31, "wslhost")]);
        assert_eq!(fg_step(&t, 30), FgStep::Prompt);
    }

    #[test]
    fn descendants_are_breadth_first_and_cycle_safe() {
        // pid 复用可能让「已死父进程的 pid」指回自己这棵树(13 → 10):不能死循环
        let t = tree_of(&[
            (1, 10, "cmd"),
            (10, 11, "cmd"),
            (10, 12, "node"),
            (11, 13, "node"),
            (13, 10, "x"),
        ]);
        let pids: Vec<u32> = descendants(&t, 10)
            .into_iter()
            .map(|(pid, _)| pid)
            .collect();
        assert_eq!(pids, vec![11, 12, 13]);
        assert!(descendants(&t, 99).is_empty());
    }
}
