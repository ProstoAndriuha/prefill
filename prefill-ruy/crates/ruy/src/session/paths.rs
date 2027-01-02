use super::*;

pub fn default_data_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share/ruy"))
}

pub fn default_sessions_dir() -> Option<PathBuf> {
    default_data_dir().map(|d| d.join("sessions"))
}

pub fn new_auto_session_path() -> Option<PathBuf> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQ: AtomicU64 = AtomicU64::new(1);

    let dir = default_sessions_dir()?;
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let pid = std::process::id();
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    Some(dir.join(format!("s-{secs}-{pid}-{seq}.jsonl")))
}

/// Lists saved sessions in `dir`, newest first.
pub fn list_sessions_in(dir: &Path) -> Vec<SessionSummary> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("jsonl"))
        .collect();
    files.sort_by(|a, b| b.file_name().cmp(&a.file_name()));

    files
        .into_iter()
        .take(25)
        .filter_map(|path| summarize_session(&path))
        .collect()
}

pub fn list_sessions() -> Vec<SessionSummary> {
    default_sessions_dir()
        .map(|d| list_sessions_in(&d))
        .unwrap_or_default()
}

pub fn latest_session_path() -> Option<PathBuf> {
    let sessions = list_sessions();
    sessions
        .iter()
        .find(|s| s.message_count > 0)
        .or_else(|| sessions.first())
        .map(|s| s.path.clone())
}

pub fn resolve_resume_path(id_or_path: &str) -> Result<PathBuf, String> {
    let direct = PathBuf::from(id_or_path);
    if direct.is_file() {
        return Ok(direct);
    }
    if let Some(dir) = default_sessions_dir() {
        let with_ext = dir.join(format!("{id_or_path}.jsonl"));
        if with_ext.is_file() {
            return Ok(with_ext);
        }
        let exact = dir.join(id_or_path);
        if exact.is_file() {
            return Ok(exact);
        }
        for s in list_sessions_in(&dir) {
            if s.id.starts_with(id_or_path) {
                return Ok(s.path);
            }
        }
    }
    Err(format!("saved session '{id_or_path}' not found"))
}

pub(super) fn summarize_session(path: &Path) -> Option<SessionSummary> {
    let records = SessionStore::load(path).ok()?;
    let id = path.file_stem()?.to_str()?.to_string();
    let mut model = String::new();
    let mut workspace = String::new();
    let mut message_count = 0usize;
    for r in records {
        match r {
            SessionRecord::Header {
                model: m,
                workspace: w,
                ..
            } => {
                model = m;
                workspace = w;
            }
            SessionRecord::Message { .. } => message_count += 1,
            SessionRecord::Metrics { .. } => {}
        }
    }
    Some(SessionSummary {
        id,
        path: path.to_path_buf(),
        model,
        workspace,
        message_count,
    })
}
