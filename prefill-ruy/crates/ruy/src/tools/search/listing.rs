use super::*;

/// Lists directory contents inside `ws`, sorted, skipping build/VCS dirs, capped at 200 entries.
pub fn list_dir(
    ws: &WorkspaceRoot,
    path: Option<&str>,
    depth: Option<usize>,
) -> Result<String, String> {
    let raw = path.unwrap_or(".");
    let resolved = ws.resolve_existing(raw)?;
    if !resolved.is_dir() {
        return Err(format!("'{raw}' is not a directory"));
    }
    let max_depth = depth.unwrap_or(DEFAULT_DIR_DEPTH).clamp(1, MAX_DIR_DEPTH);
    let mut lines = Vec::new();
    let truncated = walk_list(&resolved, 0, max_depth, &mut lines)?;
    if lines.is_empty() {
        return Ok("(empty directory)".to_string());
    }
    let mut out = lines.join("\n");
    if truncated {
        out.push_str(&format!("\n... (truncated at {MAX_DIR_ENTRIES} entries)"));
    }
    Ok(out)
}

pub(super) fn walk_list(
    dir: &Path,
    level: usize,
    max_depth: usize,
    lines: &mut Vec<String>,
) -> Result<bool, String> {
    let indent = "  ".repeat(level);
    for entry in sorted_entries(dir)? {
        if lines.len() >= MAX_DIR_ENTRIES {
            return Ok(true);
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if SKIP_DIRS.contains(&name.as_str()) {
            continue;
        }
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_dir() {
            lines.push(format!("{indent}{name}/"));
            if level + 1 < max_depth && walk_list(&entry.path(), level + 1, max_depth, lines)? {
                return Ok(true);
            }
        } else {
            lines.push(format!("{indent}{name}"));
        }
    }
    Ok(false)
}

pub(super) fn sorted_entries(dir: &Path) -> Result<Vec<fs::DirEntry>, String> {
    let rd = fs::read_dir(dir).map_err(|e| format!("cannot read '{}': {e}", dir.display()))?;
    let mut entries = rd
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("error reading '{}': {e}", dir.display()))?;
    entries.sort_by_key(|e| e.file_name());
    Ok(entries)
}

pub(super) fn matches_glob(rel_path: &str, file_name: &str, glob: &str) -> bool {
    let pat = glob.strip_prefix("**/").unwrap_or(glob);
    let cand = if pat.contains('/') {
        rel_path
    } else {
        file_name
    };
    let (p, t) = (pat.as_bytes(), cand.as_bytes());
    let (mut pi, mut ti, mut star, mut m) = (0usize, 0usize, None, 0usize);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == b'?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == b'*' {
            star = Some(pi);
            m = ti;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            m += 1;
            ti = m;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == b'*' {
        pi += 1;
    }
    pi == p.len()
}
