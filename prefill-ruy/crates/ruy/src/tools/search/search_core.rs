use super::*;

pub(super) const DEFAULT_MAX_RESULTS: usize = 50;

pub(super) const MAX_SEARCH_RESULTS: usize = 200;

pub(super) const DEFAULT_DIR_DEPTH: usize = 2;

pub(super) const MAX_DIR_DEPTH: usize = 5;

pub(super) const MAX_DIR_ENTRIES: usize = 200;

pub(super) const SKIP_DIRS: &[&str] = &[".git", "target", "node_modules"];

/// Searches files under `path` (default `.`) using `rg`, falling back to a
/// pure-Rust recursive substring search if `rg` is not installed.
pub async fn search(
    ws: &WorkspaceRoot,
    pattern: &str,
    path: Option<&str>,
    glob: Option<&str>,
    max_results: Option<usize>,
) -> Result<String, String> {
    if pattern.is_empty() {
        return Err("search pattern cannot be empty".to_string());
    }
    let resolved = ws.resolve_existing(path.unwrap_or("."))?;
    let limit = max_results
        .unwrap_or(DEFAULT_MAX_RESULTS)
        .clamp(1, MAX_SEARCH_RESULTS);
    let rel_target = resolved
        .strip_prefix(ws.root())
        .ok()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));

    let mut cmd = Command::new("rg");
    cmd.current_dir(ws.root())
        .args(["--line-number", "--no-heading", "--color", "never"])
        .args(["--max-count", &limit.to_string()]);
    for skip in SKIP_DIRS {
        cmd.args(["--glob", &format!("!{skip}/**")]);
    }
    if let Some(g) = glob.map(str::trim).filter(|s| !s.is_empty()) {
        cmd.args(["--glob", g]);
    }
    cmd.args(["--", pattern])
        .arg(rel_target)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let output = match cmd.output().await {
        Ok(out) => out,
        Err(err) if err.kind() == ErrorKind::NotFound => {
            return search_fallback(ws, pattern, &resolved, glob, limit);
        }
        Err(err) => return Err(format!("failed to run rg: {err}")),
    };

    match output.status.code() {
        Some(0) => {
            let text = String::from_utf8_lossy(&output.stdout);
            let lines: Vec<&str> = text.lines().collect();
            let capped = lines.len() > limit;
            Ok(finish_matches(
                &lines[..lines.len().min(limit)],
                capped,
                limit,
            ))
        }
        Some(1) => Ok("no matches found".to_string()),
        _ => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let msg = stderr.trim();
            Err(if msg.is_empty() {
                format!("rg exited with status {}", output.status)
            } else {
                format!("rg failed: {msg}")
            })
        }
    }
}

pub(super) fn finish_matches(lines: &[impl AsRef<str>], truncated: bool, limit: usize) -> String {
    if lines.is_empty() {
        return "no matches found".to_string();
    }
    let mut out = lines
        .iter()
        .map(AsRef::as_ref)
        .collect::<Vec<_>>()
        .join("\n");
    if truncated {
        out.push_str(&format!("\n... (truncated at {limit} matches)"));
    }
    truncate_head_tail(&out, MAX_TOOL_OUTPUT_BYTES)
}
