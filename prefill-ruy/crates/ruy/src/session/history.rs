use super::*;

/// Loads persisted TUI prompt history from `~/.local/share/ruy/history.txt`.
pub fn load_prompt_history() -> Vec<String> {
    let Some(path) = default_data_dir().map(|d| d.join("history.txt")) else {
        return Vec::new();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    raw.lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| l.replace("\\n", "\n"))
        .collect()
}

/// Appends one prompt entry to `~/.local/share/ruy/history.txt`, keeping the newest entries.
pub fn append_prompt_history(entry: &str) {
    let Some(dir) = default_data_dir() else {
        return;
    };
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = dir.join("history.txt");
    let mut lines: Vec<String> = fs::read_to_string(&path)
        .unwrap_or_default()
        .lines()
        .map(str::to_string)
        .collect();
    let encoded = entry.replace('\n', "\\n");
    if lines.last().is_some_and(|l| l == &encoded) {
        return;
    }
    lines.push(encoded);
    if lines.len() > MAX_HISTORY_ENTRIES {
        let drop_n = lines.len() - MAX_HISTORY_ENTRIES;
        lines.drain(..drop_n);
    }
    let _ = fs::write(path, format!("{}\n", lines.join("\n")));
}
