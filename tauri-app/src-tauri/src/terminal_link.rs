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
) -> Result<(), String> {
    let pid = state.sessions.get(&session_id).ok_or("session closed")?.pid;
    tauri::async_runtime::spawn_blocking(move || {
        let cwd = (!target.contains("://") && Path::new(&target).is_relative())
            .then(|| platform::process_cwd(pid))
            .flatten();
        let dest = resolve(&target, cwd.as_deref().map(Path::new)).ok_or("invalid target")?;
        platform::open_default(&dest)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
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
