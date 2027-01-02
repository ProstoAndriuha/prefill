use super::*;

pub(super) const MAX_HISTORY_ENTRIES: usize = 200;

/// One record written per line in an append-only JSONL session log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SessionRecord {
    Header {
        version: u32,
        model: String,
        workspace: String,
    },
    Message {
        message: Message,
    },
    Metrics {
        metrics: RunMetrics,
    },
}

/// Summary metadata for a saved session listed by `/sessions`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionSummary {
    pub id: String,
    pub path: PathBuf,
    pub model: String,
    pub workspace: String,
    pub message_count: usize,
}

/// Append-only JSONL persistence for conversation history and run metrics.
#[derive(Debug, Clone)]
pub struct SessionStore {
    pub(super) path: PathBuf,
}

impl SessionStore {
    /// Opens or creates a session log, creating parent directories if needed.
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        let path = path.as_ref().to_path_buf();
        if let Some(parent) = path.parent()
            && !parent.as_os_str().is_empty()
        {
            fs::create_dir_all(parent).map_err(|err| {
                format!(
                    "failed to create session directory {}: {err}",
                    parent.display()
                )
            })?;
        }
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .map_err(|err| format!("failed to open session file {}: {err}", path.display()))?;
        Ok(Self { path })
    }

    /// Appends one serialized `SessionRecord` line and flushes immediately.
    pub fn append(&self, record: &SessionRecord) -> Result<(), String> {
        let mut line = serde_json::to_string(record)
            .map_err(|err| format!("failed to serialize session record: {err}"))?;
        line.push('\n');

        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)
            .map_err(|err| format!("failed to open session file {}: {err}", self.path.display()))?;
        file.write_all(line.as_bytes()).map_err(|err| {
            format!(
                "failed to write session file {}: {err}",
                self.path.display()
            )
        })?;
        file.flush().map_err(|err| {
            format!(
                "failed to flush session file {}: {err}",
                self.path.display()
            )
        })?;
        Ok(())
    }

    /// Reads and parses all non-empty JSONL records from `path`.
    pub fn load(path: impl AsRef<Path>) -> Result<Vec<SessionRecord>, String> {
        let path = path.as_ref();
        let contents = fs::read_to_string(path)
            .map_err(|err| format!("failed to read session file {}: {err}", path.display()))?;

        let mut records = Vec::new();
        for (idx, line) in contents.lines().enumerate() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let record: SessionRecord = serde_json::from_str(trimmed).map_err(|err| {
                format!(
                    "invalid session record at {} line {}: {err}",
                    path.display(),
                    idx + 1
                )
            })?;
            records.push(record);
        }
        Ok(records)
    }

    /// Extracts all conversation messages from a saved session file.
    pub fn load_messages(path: impl AsRef<Path>) -> Result<Vec<Message>, String> {
        let records = Self::load(path)?;
        Ok(records
            .into_iter()
            .filter_map(|r| match r {
                SessionRecord::Message { message } => Some(message),
                _ => None,
            })
            .collect())
    }
}
