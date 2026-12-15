// 远程共享仅在用户显式启动后有效。桌面重连使用独立凭证，
// 不依据回环地址推断访问者身份（隧道代理也来自回环地址）。
use super::{lan_ipv4, tunnel, ws_port_value, AppState, SessionMap};
use serde_json::{json, Value};
use std::sync::{Mutex, OnceLock};
use tokio::sync::watch;

static LOCAL: OnceLock<String> = OnceLock::new();
pub fn desktop_key() -> &'static str {
    LOCAL.get_or_init(new_key)
}
fn new_key() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

struct Share {
    token: String,
    workspace: u64,
    slots: Vec<String>,
    readonly: bool,
    wan: bool,
    lifetime: watch::Sender<()>,
}
impl Share {
    fn accepts(&self, key: &str, sid: Option<&str>) -> bool {
        self.token == key && sid.map_or(true, |id| self.slots.iter().any(|s| s == id))
    }
}
static CURRENT: Mutex<Option<Share>> = Mutex::new(None);

pub fn authorize(key: &str, sid: &str) -> Option<(bool, watch::Receiver<()>)> {
    let guard = CURRENT.lock().unwrap();
    let s = guard.as_ref()?;
    s.accepts(key, Some(sid))
        .then(|| (s.readonly, s.lifetime.subscribe()))
}

pub fn sessions(key: &str, map: &SessionMap) -> Option<Value> {
    let guard = CURRENT.lock().unwrap();
    let s = guard.as_ref()?;
    if !s.accepts(key, None) {
        return None;
    }
    let names: Vec<_> = map
        .names()
        .into_iter()
        .filter(|v| s.accepts(key, v["id"].as_str()))
        .collect();
    Some(json!({"sessions":names,"readonly":s.readonly}))
}

fn snapshot(current: Option<&Share>) -> Value {
    let port = ws_port_value();
    let ip = lan_ipv4().filter(|ip| !ip.starts_with("127."));
    let Some(s) = current else {
        return json!({"state":"idle","lanIp":ip,"port":port});
    };
    let mut status = if s.wan {
        json!(tunnel::tunnel_status())
    } else if let Some(host) = &ip {
        json!({"state":"ready","url":format!("http://{host}:{port}/remote?k={}",s.token)})
    } else {
        json!({"state":"offline"})
    };
    status["lanIp"] = json!(ip);
    status["port"] = json!(port);
    status["mode"] = json!(if s.wan { "wan" } else { "lan" });
    status["readonly"] = json!(s.readonly);
    status["workspace"] = json!(s.workspace);
    status["slots"] = json!(s.slots);
    status["connections"] = json!(s.lifetime.receiver_count());
    status
}

#[tauri::command]
pub fn remote_info() -> Value {
    snapshot(CURRENT.lock().unwrap().as_ref())
}

#[tauri::command]
pub fn remote_start(
    app: tauri::AppHandle,
    state: tauri::State<AppState>,
    workspace: u64,
    slots: Vec<String>,
    readonly: bool,
    wan: bool,
) -> Result<Value, String> {
    let mut guard = CURRENT.lock().unwrap();
    if guard.is_some() || ws_port_value() == 0 || slots.is_empty() {
        return Err("Unavailable".into());
    }
    for id in &slots {
        if !state.sessions.get(id).is_some_and(|session| {
            session.workspace_id == workspace && session.exit_status.lock().unwrap().is_none()
        }) {
            return Err("Session unavailable".into());
        }
    }
    let token = new_key();
    if wan {
        tunnel::tunnel_start(app, token.clone())?;
    } else if lan_ipv4().map_or(true, |ip| ip.starts_with("127.")) {
        return Err("LAN unavailable".into());
    }
    *guard = Some(Share {
        token,
        workspace,
        slots,
        readonly,
        wan,
        lifetime: watch::channel(()).0,
    });
    Ok(snapshot(guard.as_ref()))
}

#[tauri::command]
pub fn remote_stop() -> Result<(), String> {
    let mut guard = CURRENT.lock().unwrap();
    // Drop sender first: active mobile sockets are revoked even if stopping the proxy fails.
    guard.take();
    tunnel::tunnel_stop()
}

pub fn end_if_shared(sid: &str) {
    let mut guard = CURRENT.lock().unwrap();
    if guard
        .as_ref()
        .is_some_and(|s| s.slots.iter().any(|id| id == sid))
    {
        guard.take();
        let _ = tunnel::tunnel_stop();
    }
}

#[cfg(all(test, unix))]
pub fn test_grant(id: &str, readonly: bool) -> String {
    let token = new_key();
    *CURRENT.lock().unwrap() = Some(Share {
        token: token.clone(),
        workspace: 1,
        slots: vec![id.into()],
        readonly,
        wan: false,
        lifetime: watch::channel(()).0,
    });
    token
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn grant_is_scoped_and_dropping_it_revokes_subscribers() {
        let grant = Share {
            token: new_key(),
            slots: vec!["2".into()],
            workspace: 1,
            wan: false,
            readonly: true,
            lifetime: watch::channel(()).0,
        };
        assert!(grant.accepts(&grant.token, Some("2")));
        assert!(!grant.accepts(&grant.token, Some("1")));
        assert!(!grant.accepts(desktop_key(), None));
        assert!(!grant.accepts("", None));
        let rx = grant.lifetime.subscribe();
        assert_eq!(grant.lifetime.receiver_count(), 1);
        drop(grant);
        assert!(rx.has_changed().is_err());
    }
}
