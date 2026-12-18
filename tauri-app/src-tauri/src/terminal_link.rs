use crate::platform;
use std::path::Path;

fn safe_name(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    // Windows may have an interpreter as the default "open" verb for scripts.
    const BLOCKED: &str = "exe msi com scr bat cmd ps1 vbs vbe wsf wsh jse hta lnk url scf reg cpl msc pif appref-ms desktop app command workflow webloc jar appimage action automator pkg";
    const SCRIPTS: &str = "js py pyw pl rb sh bash zsh fish php lua tcl vba vbs wsc wsf ps1xml ps2 psc1 psc2 chm gadget inf ins isp msp mst sct diagcab";
    !(BLOCKED.split_whitespace().any(|x| x == ext)
        || cfg!(windows) && SCRIPTS.split_whitespace().any(|x| x == ext))
}

fn local_path(input: &str, cwd: Option<&Path>) -> Option<std::path::PathBuf> {
    if input.is_empty() || input.len() > 8192 || input.chars().any(char::is_control) {
        return None;
    }
    // Do not probe UNC shares, device names, alternate streams or other URI schemes.
    if input.starts_with(['/', '\\']) && input[1..].starts_with(['/', '\\'])
        || input.contains(':')
            && !(cfg!(windows)
                && Path::new(input).is_absolute()
                && input.as_bytes().get(1) == Some(&b':')
                && !input[2..].contains(':'))
    {
        return None;
    }
    let path = if input == "~" {
        platform::home_dir()
    } else if let Some(rest) = input
        .strip_prefix("~/")
        .or_else(|| input.strip_prefix("~\\"))
    {
        if rest.starts_with(['/', '\\']) {
            return None;
        }
        platform::home_dir().join(rest)
    } else if Path::new(input).is_absolute() {
        input.into()
    } else {
        cwd?.join(input)
    };
    if !path.is_absolute() || path.to_string_lossy().starts_with(r"\\") {
        return None;
    }
    Some(path)
}

// A single non-recursive read per command. Never send file contents or run
// shell text to expand arguments. A partial snapshot is safe: unmatched
// output stays plain text.
#[derive(serde::Serialize)]
pub struct Listing {
    directory: String,
    entries: Vec<(String, bool)>,
}

fn snapshot(path: &Path) -> Option<Listing> {
    let mut entries = Vec::new();
    let mut size = 0;
    let directory = path
        .components()
        .collect::<std::path::PathBuf>()
        .to_str()?
        .to_owned();
    for entry in path.read_dir().ok()?.take(12000).flatten() {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if name.chars().any(char::is_control) || name.trim() != name {
            continue;
        }
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if !(kind.is_dir() || kind.is_file() || kind.is_symlink()) {
            continue;
        }
        size += name.len();
        if size > 512 * 1024 {
            break;
        }
        entries.push((
            name,
            kind.is_dir() || (kind.is_symlink() && entry.path().is_dir()),
        ));
    }
    Some(Listing { directory, entries })
}

#[tauri::command]
pub async fn terminal_listing(
    state: tauri::State<'_, crate::AppState>,
    session_id: String,
    directory: String,
    prompt_dir: Option<String>,
) -> Result<Option<Listing>, String> {
    let session = state.sessions.get(&session_id).ok_or("session closed")?;
    tauri::async_runtime::spawn_blocking(move || {
        let program = platform::file_stem(&session.launch[0]);
        if matches!(program.as_str(), "ssh" | "wsl") || session.flags.snapshot().alt_screen {
            return None;
        }
        // Set-Location need not update the PowerShell process directory.
        let prompt = prompt_dir
            .as_deref()
            .filter(|_| matches!(program.as_str(), "pwsh" | "powershell"))
            .and_then(|s| local_path(s, None));
        let cwd = prompt.or_else(|| session.live_cwd().map(Into::into));
        let directory = platform::native_listing_path(&program, directory);
        let mut path = local_path(&directory, cwd.as_deref())?;
        if path.is_file() {
            path.pop();
        }
        snapshot(&path)
    })
    .await
    .map_err(|e| e.to_string())
}

fn resolve(input: &str, cwd: Option<&Path>) -> Option<String> {
    if input.is_empty() || input.len() > 8192 || input.chars().any(char::is_control) {
        return None;
    }
    if input
        .get(..7)
        .is_some_and(|s| s.eq_ignore_ascii_case("http://"))
        || input
            .get(..8)
            .is_some_and(|s| s.eq_ignore_ascii_case("https://"))
    {
        let url = tauri::Url::parse(input).ok()?;
        return (url.has_host() && url.username().is_empty() && url.password().is_none())
            .then(|| url.to_string());
    }
    let path = local_path(input, cwd)?;
    let real = path.canonicalize().ok()?;
    if cfg!(windows) && real.to_str()?.starts_with(r"\\?\UNC\") {
        return None;
    }
    let meta = real.metadata().ok()?;
    if !safe_name(&real)
        || !safe_name(&path)
        || !(meta.is_dir() || meta.is_file() && !platform::executable_file(&meta))
    {
        return None;
    }
    // Windows canonical paths use the extended prefix which ShellExecute cannot open.
    let name = real.to_str()?;
    let name = if cfg!(windows) {
        name.strip_prefix(r"\\?\")?
    } else {
        name
    };
    Path::new(name).is_absolute().then(|| name.to_owned())
}

#[tauri::command]
pub async fn open_terminal_link(
    state: tauri::State<'_, crate::AppState>,
    session_id: String,
    target: String,
    open_files: Option<bool>,
    open_folders: Option<bool>,
) -> Result<(), String> {
    let pid = state.sessions.get(&session_id).ok_or("session closed")?.pid;
    tauri::async_runtime::spawn_blocking(move || {
        let cwd = (!target.contains("://") && Path::new(&target).is_relative())
            .then(|| platform::process_cwd(pid))
            .flatten();
        let dest = resolve(&target, cwd.as_deref().map(Path::new)).ok_or("invalid target")?;
        if Path::new(&dest).is_absolute() {
            let enabled = if Path::new(&dest).is_dir() {
                open_folders
            } else {
                open_files
            };
            if enabled == Some(false) {
                return Ok(());
            }
        }
        platform::open_default(&dest)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snapshot_uses_the_listed_directory_without_recursing() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("目录 1");
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("Makefile"), "").unwrap();
        std::fs::write(dir.join("src").join("hidden.rs"), "").unwrap();
        let target = local_path("目录 1", Some(temp.path())).unwrap();
        let listing = snapshot(&target).unwrap();
        assert_eq!(Path::new(&listing.directory), dir);
        assert_eq!(listing.entries.len(), 2);
        assert!(listing.entries.contains(&("src".into(), true)));
        assert!(listing.entries.contains(&("Makefile".into(), false)));
        for path in ["//server/files", r"\\server\share", "file:///tmp", "a\nb"] {
            assert!(local_path(path, Some(temp.path())).is_none());
        }
    }

    #[test]
    fn destinations() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["中文 file.txt", "run.CmD", "fake.lnk", "boot.desktop"] {
            std::fs::write(dir.path().join(name), "test").unwrap();
        }
        let check = |s| resolve(s, Some(dir.path()));
        assert!(check("./中文 file.txt").is_some());
        #[cfg(unix)]
        {
            use std::os::unix::fs::{symlink, PermissionsExt};
            let program = dir.path().join("program");
            std::fs::write(&program, "test").unwrap();
            std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
            symlink(program, dir.path().join("alias.txt")).unwrap();
            assert!(check("alias.txt").is_none());
        }
        assert!(check(dir.path().to_str().unwrap()).is_some());
        assert!(check("https://example.com/a?b=c&d=e").is_some());
        for s in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "https://fake@target.com",
            "run.CmD",
            "boot.desktop",
            "fake.lnk",
            "missing",
            "//server/share",
            "abc\0xyz",
        ] {
            assert!(check(s).is_none(), "{s}");
        }
    }
}
