use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::{Value, json};

#[cfg(unix)]
#[path = "terminal_pty.rs"]
mod pty;
#[cfg(unix)]
use pty::Pty;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Params {
    session_id: String,
    cols: Option<u16>,
    rows: Option<u16>,
    cursor: Option<u64>,
    data: Option<String>,
}

struct Session {
    #[cfg(unix)]
    pty: Arc<Pty>,
    touched: Instant,
}

type Key = (PathBuf, String);
type Registry = Mutex<HashMap<Key, Session>>;
static SESSIONS: OnceLock<Registry> = OnceLock::new();

fn registry() -> &'static Registry {
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn valid_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}

fn dimensions(params: &Params) -> Result<(u16, u16), String> {
    match (params.cols, params.rows) {
        (Some(cols @ 2..=500), Some(rows @ 1..=200)) => Ok((cols, rows)),
        _ => Err("invalid terminal dimensions".into()),
    }
}

pub fn reap() {
    if let Ok(mut sessions) = registry().lock() {
        sessions.retain(|_, session| session.touched.elapsed() < Duration::from_secs(1800));
    }
}

pub async fn handle(workspace: &Path, method: &str, params: &Value) -> Result<Value, String> {
    let workspace = workspace.to_path_buf();
    let method = method.to_owned();
    let params = params.clone();
    tokio::task::spawn_blocking(move || dispatch(&workspace, &method, params))
        .await
        .map_err(|e| e.to_string())?
}

fn dispatch(workspace: &Path, method: &str, params: Value) -> Result<Value, String> {
    let params: Params = serde_json::from_value(params).map_err(|e| e.to_string())?;
    if !valid_id(&params.session_id) {
        return Err("invalid terminal session".into());
    }
    let workspace = workspace.canonicalize().map_err(|e| e.to_string())?;
    if !workspace.is_dir() {
        return Err("workspace is not a directory".into());
    }
    #[cfg(unix)]
    {
        let key = (workspace.clone(), params.session_id.clone());
        let mut sessions = registry().lock().map_err(|e| e.to_string())?;
        if method == "terminal.open" {
            let (cols, rows) = dimensions(&params)?;
            if !sessions.contains_key(&key) {
                if sessions
                    .keys()
                    .filter(|(path, _)| path == &workspace)
                    .count()
                    >= 8
                {
                    return Err("terminal session limit reached".into());
                }
                let pty = Arc::new(Pty::spawn(&workspace, cols, rows)?);
                sessions.insert(
                    key,
                    Session {
                        pty,
                        touched: Instant::now(),
                    },
                );
            }
            return Ok(json!({"ok": true}));
        }
        if method == "terminal.close" {
            sessions.remove(&key);
            return Ok(json!({"ok": true}));
        }
        let session = sessions.get_mut(&key).ok_or("terminal session not found")?;
        session.touched = Instant::now();
        let pty = Arc::clone(&session.pty);
        drop(sessions);
        match method {
            "terminal.touch" => Ok(json!({"ok": true})),
            "terminal.read" => {
                let (bytes, start, gap, closed) =
                    pty.read(params.cursor.ok_or("missing cursor")?)?;
                Ok(
                    json!({"data": STANDARD.encode(&bytes), "cursor": start + bytes.len() as u64, "gap": gap, "closed": closed}),
                )
            }
            "terminal.write" => {
                let data = params.data.ok_or("missing input")?;
                if data.len() > 5464 {
                    return Err("terminal input too large".into());
                }
                let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
                if bytes.len() > 4096 {
                    return Err("terminal input too large".into());
                }
                pty.write(&bytes)?;
                Ok(json!({"ok": true}))
            }
            "terminal.resize" => {
                let (cols, rows) = dimensions(&params)?;
                pty.resize(cols, rows)?;
                Ok(json!({"ok": true}))
            }
            _ => Err("unknown terminal method".into()),
        }
    }
    #[cfg(not(unix))]
    {
        let _ = (workspace, method, params);
        Err("interactive terminals require a Unix runner".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_session_ids_and_dimensions() {
        assert!(valid_id("12345678-1234-1234-1234-123456789abc"));
        assert!(!valid_id("../../etc/passwd"));
        let params = Params {
            session_id: String::new(),
            cols: Some(501),
            rows: Some(20),
            cursor: None,
            data: None,
        };
        assert!(dimensions(&params).is_err());
    }
}
