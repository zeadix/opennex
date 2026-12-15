//! Cloudflare Quick Tunnel manager for WAN remote access — ported from
//! the egui build (remote v2.5): downloads the official `cloudflared`
//! binary into the app data dir on first use, spawns
//! `cloudflared tunnel --url http://127.0.0.1:{port}` and parses the
//! ephemeral `https://*.trycloudflare.com` URL from its output. No
//! account, no configuration; data transits Cloudflare's edge (TLS).

use std::io::{BufRead, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::Manager;

/// Status snapshot polled by the `tunnel_status` command.
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelStatus {
    /// idle | downloading | starting | ready | failed
    pub state: String,
    /// Download progress 0..=1 (downloading state).
    pub progress: f32,
    /// Public URL (ready state).
    pub url: Option<String>,
    /// Failure detail (failed state).
    pub error: Option<String>,
}

impl TunnelStatus {
    fn new(state: &str) -> Self {
        Self {
            state: state.into(),
            progress: 0.0,
            url: None,
            error: None,
        }
    }
}

struct Inner {
    status: Mutex<TunnelStatus>,
    child: Mutex<Option<Child>>,
}

static TUNNEL: Mutex<Option<Arc<Inner>>> = Mutex::new(None);

fn set_status(inner: &Inner, s: TunnelStatus) {
    let mut status = inner.status.lock().unwrap();
    if matches!(status.state.as_str(), "idle" | "failed")
        || (s.state == "ready" && status.state != "starting")
    {
        return;
    }
    *status = s;
}

/// Asset name for the current platform (GitHub releases "latest/download"
/// aliases are stable and version-free).
fn cloudflared_asset() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") => "cloudflared-linux-amd64",
        ("linux", "aarch64") => "cloudflared-linux-arm64",
        ("macos", "x86_64") => "cloudflared-macos-amd64.tgz",
        ("macos", "aarch64") => "cloudflared-macos-arm64.tgz",
        ("windows", _) => "cloudflared-windows-amd64.exe",
        _ => "cloudflared-linux-amd64",
    }
}

fn cloudflared_url() -> String {
    format!(
        "https://github.com/cloudflare/cloudflared/releases/latest/download/{}",
        cloudflared_asset()
    )
}

/// Final binary path in the app data dir.
fn cloudflared_path(data_dir: &Path) -> PathBuf {
    let name = if std::env::consts::OS == "windows" {
        "cloudflared.exe"
    } else {
        "cloudflared"
    };
    data_dir.join("tunnel").join(name)
}

/// Extract a tunnel URL from one cloudflared output line, if any.
pub fn parse_tunnel_url(line: &str) -> Option<String> {
    let marker = "https://";
    let start = line.find(marker)?;
    let rest = &line[start + marker.len()..];
    let host: String = rest
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '.')
        .collect();
    if host.ends_with(".trycloudflare.com") && host.len() > ".trycloudflare.com".len() + 2 {
        Some(format!("{marker}{host}"))
    } else {
        None
    }
}

/// Streaming download with progress updates into the shared status.
fn download_cloudflared(dest: &Path, inner: &Arc<Inner>) -> Result<(), String> {
    set_status(inner, TunnelStatus::new("downloading"));
    let resp = ureq::get(&cloudflared_url())
        .timeout(Duration::from_secs(600))
        .call()
        .map_err(|e| format!("download failed: {e}"))?;
    let total: u64 = resp
        .header("Content-Length")
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let mut reader = resp.into_reader();
    let mut file = std::fs::File::create(dest).map_err(|e| format!("create failed: {e}"))?;
    let mut buf = [0u8; 64 * 1024];
    let mut done: u64 = 0;
    loop {
        if inner.status.lock().unwrap().state == "idle" {
            return Err("cancelled".into());
        }
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("read failed: {e}"))?;
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n])
            .map_err(|e| format!("write failed: {e}"))?;
        done += n as u64;
        if total > 0 {
            set_status(
                inner,
                TunnelStatus {
                    state: "downloading".into(),
                    progress: (done as f32 / total as f32).min(1.0),
                    url: None,
                    error: None,
                },
            );
        }
    }
    // Sanity: cloudflared is ~20-60MB; anything tiny is an error page.
    if done < 5 * 1024 * 1024 {
        return Err("downloaded file too small - not a valid binary".into());
    }
    #[cfg(not(target_os = "windows"))]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = std::fs::metadata(dest)
            .map_err(|e| format!("stat failed: {e}"))?
            .permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(dest, perms).map_err(|e| format!("chmod failed: {e}"))?;
    }
    Ok(())
}

/// Start (or reuse) the quick tunnel pointing at the local remote
/// server. Heavy work runs on a worker thread; `tunnel_status` polls.
pub fn tunnel_start(app: tauri::AppHandle, token: String) -> Result<TunnelStatus, String> {
    let mut guard = TUNNEL.lock().unwrap();
    if let Some(inner) = guard.as_ref() {
        let st = inner.status.lock().unwrap().clone();
        // Active (or starting/downloading) — just report. A FAILED (or
        // stopped) handle must NOT block a retry: tear it down and fall
        // through to a fresh start.
        if st.state == "starting" || st.state == "downloading" || st.state == "ready" {
            return Ok(st);
        }
        if let Some(mut child) = inner.child.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        *guard = None;
    }
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("data dir: {e}"))?;
    let inner = Arc::new(Inner {
        status: Mutex::new(TunnelStatus::new("starting")),
        child: Mutex::new(None),
    });
    *guard = Some(inner.clone());
    drop(guard);

    let initial = inner.status.lock().unwrap().clone();
    std::thread::spawn(move || {
        let bin = cloudflared_path(&data_dir);
        if let Some(parent) = bin.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if !bin.is_file() {
            let tmp = bin.with_extension(format!("{}.part", uuid::Uuid::new_v4()));
            if let Err(e) = download_cloudflared(&tmp, &inner) {
                let _ = std::fs::remove_file(&tmp);
                set_status(
                    &inner,
                    TunnelStatus {
                        state: "failed".into(),
                        progress: 0.0,
                        url: None,
                        error: Some(e),
                    },
                );
                return;
            }
            let current = TUNNEL.lock().unwrap();
            if !current.as_ref().is_some_and(|c| Arc::ptr_eq(c, &inner)) {
                let _ = std::fs::remove_file(tmp);
                return;
            }
            #[cfg(not(target_os = "macos"))]
            if let Err(err) = std::fs::rename(&tmp, &bin) {
                let _ = std::fs::remove_file(tmp);
                set_status(
                    &inner,
                    TunnelStatus {
                        error: Some(err.to_string()),
                        ..TunnelStatus::new("failed")
                    },
                );
                return;
            }
            // The macOS release asset is a tar.gz — unpack it (the
            // archive contains the plain `cloudflared` binary).
            #[cfg(target_os = "macos")]
            {
                let dir = bin.parent().unwrap().to_path_buf();
                let ex = Command::new("tar")
                    .arg("-xzf")
                    .arg(&tmp)
                    .current_dir(&dir)
                    .status();
                let _ = std::fs::remove_file(tmp);
                match ex {
                    Ok(st) if st.success() => {}
                    Err(e) => {
                        set_status(
                            &inner,
                            TunnelStatus {
                                state: "failed".into(),
                                progress: 0.0,
                                url: None,
                                error: Some(format!("tar extract failed: {e}")),
                            },
                        );
                        return;
                    }
                    _ => {
                        set_status(
                            &inner,
                            TunnelStatus {
                                state: "failed".into(),
                                progress: 0.0,
                                url: None,
                                error: Some("tar extract failed".into()),
                            },
                        );
                        return;
                    }
                }
            }
        }
        let current = TUNNEL.lock().unwrap();
        if !current.as_ref().is_some_and(|c| Arc::ptr_eq(c, &inner)) {
            return;
        }
        set_status(&inner, TunnelStatus::new("starting"));
        let mut cmd = Command::new(&bin);
        cmd.arg("tunnel")
            .arg("--url")
            .arg(format!("http://127.0.0.1:{}", crate::ws_port_value()))
            // QUIC (UDP 7844) is routinely blocked by firewalls/carriers —
            // a dead connector shows up to visitors as Cloudflare error
            // 1033. http2 rides TCP 443 and is far more reliable.
            .arg("--protocol")
            .arg("http2")
            .arg("--no-autoupdate")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        // cloudflared 是控制台程序:GUI 进程直接起它会弹出一个一直挂着的黑色窗口。
        crate::platform::hide_console_window(&mut cmd);
        let child = cmd.spawn();
        let mut child = match child {
            Ok(c) => c,
            Err(e) => {
                set_status(
                    &inner,
                    TunnelStatus {
                        state: "failed".into(),
                        progress: 0.0,
                        url: None,
                        error: Some(format!("spawn cloudflared failed: {e}")),
                    },
                );
                return;
            }
        };
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        *inner.child.lock().unwrap() = Some(child);

        drop(current);
        // Process-exit watcher: if cloudflared dies (edge unreachable,
        // killed, crash) the URL is dead — surface it instead of leaving
        // a stale "ready" link that renders Cloudflare error 1033.
        {
            let inner = inner.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(2));
                let mut guard = inner.child.lock().unwrap();
                let Some(child) = guard.as_mut() else { return };
                match child.try_wait() {
                    Ok(Some(st)) => {
                        let cur = inner.status.lock().unwrap().clone();
                        if cur.state == "ready" || cur.state == "starting" {
                            set_status(
                                &inner,
                                TunnelStatus {
                                    state: "failed".into(),
                                    progress: 0.0,
                                    url: None,
                                    error: Some(format!(
                                        "cloudflared 进程已退出（{}）——通常是无法连接 Cloudflare 边缘节点，请检查网络后重试",
                                        st
                                    )),
                                },
                            );
                        }
                        return;
                    }
                    Ok(None) => {}
                    Err(_) => return,
                }
            });
        }

        // Either output stream carries the URL; first hit wins.
        let hits = Arc::new(Mutex::new(false));
        let mut readers: Vec<Box<dyn std::io::Read + Send>> = Vec::new();
        if let Some(out) = stdout {
            readers.push(Box::new(out));
        }
        if let Some(err) = stderr {
            readers.push(Box::new(err));
        }
        for r in readers {
            let inner = inner.clone();
            let hits = hits.clone();
            let token = token.clone();
            std::thread::spawn(move || {
                let reader = std::io::BufReader::new(r);
                // DRAIN until EOF — never stop reading (and never close
                // the pipe early): cloudflared logs continuously, and a
                // closed pipe kills it with SIGPIPE (signal 13).
                for line in reader.lines().map_while(Result::ok) {
                    if let Some(url) = parse_tunnel_url(&line) {
                        let mut hit = hits.lock().unwrap();
                        if !*hit {
                            *hit = true;
                            // The remote gate requires the access token.
                            set_status(
                                &inner,
                                TunnelStatus {
                                    state: "ready".into(),
                                    progress: 1.0,
                                    url: Some(format!("{}/remote?k={}", url, token)),
                                    error: None,
                                },
                            );
                        }
                    }
                }
            });
        }
        // Watchdog: if no URL within 90s, fail (the Ready write races
        // benignly; first terminal state wins).
        std::thread::sleep(Duration::from_secs(90));
        let mut child = inner.child.lock().unwrap();
        let mut st = inner.status.lock().unwrap();
        if st.state == "starting" {
            *st = TunnelStatus {
                error: Some("Timeout (90s)".into()),
                ..TunnelStatus::new("failed")
            };
            if let Some(mut c) = child.take() {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
    });

    Ok(initial)
}

/// Kill the cloudflared process (the public URL stops working).
pub fn tunnel_stop() -> Result<(), String> {
    let mut guard = TUNNEL.lock().unwrap();
    if let Some(inner) = guard.as_ref() {
        let mut handle = inner.child.lock().unwrap();
        *inner.status.lock().unwrap() = TunnelStatus::new("idle");
        if let Some(child) = handle.as_mut() {
            if child.try_wait().map_err(|e| e.to_string())?.is_none() {
                child.kill().map_err(|e| e.to_string())?;
                child.wait().map_err(|e| e.to_string())?;
            }
        }
    }
    *guard = None;
    Ok(())
}

/// Current tunnel status (polled ~1s by the frontend while active).
pub fn tunnel_status() -> TunnelStatus {
    if let Some(inner) = TUNNEL.lock().unwrap().as_ref() {
        return inner.status.lock().unwrap().clone();
    }
    TunnelStatus::new("idle")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tunnel_url_parsing_accepts_quick_tunnel_hosts() {
        assert_eq!(
            parse_tunnel_url("2026-08-31 INFO Your quick Tunnel has been created! Visit it at: https://random-words-here.trycloudflare.com"),
            Some("https://random-words-here.trycloudflare.com".to_string())
        );
    }

    #[test]
    fn tunnel_url_parsing_rejects_non_quick_hosts() {
        assert!(parse_tunnel_url("go to https://example.com now").is_none());
        assert!(parse_tunnel_url("no url here").is_none());
    }
}
