use super::*;

pub(super) struct SearchState<'a> {
    pub(super) root: &'a Path,
    pub(super) pattern: &'a str,
    pub(super) glob: Option<&'a str>,
    pub(super) limit: usize,
    pub(super) matches: Vec<String>,
    pub(super) truncated: bool,
}

/// Pure-Rust recursive substring search used when `rg` is unavailable.
pub(crate) fn search_fallback(
    ws: &WorkspaceRoot,
    pattern: &str,
    target: &Path,
    glob: Option<&str>,
    max_results: usize,
) -> Result<String, String> {
    let mut state = SearchState {
        root: ws.root(),
        pattern,
        glob: glob.map(str::trim).filter(|s| !s.is_empty()),
        limit: max_results.clamp(1, MAX_SEARCH_RESULTS),
        matches: Vec::new(),
        truncated: false,
    };
    walk_search(target, &mut state)?;
    Ok(finish_matches(&state.matches, state.truncated, state.limit))
}

pub(super) fn walk_search(current: &Path, state: &mut SearchState<'_>) -> Result<(), String> {
    if state.truncated {
        return Ok(());
    }
    if current.is_file() {
        search_file(current, state);
        return Ok(());
    }
    for entry in sorted_entries(current)? {
        if state.truncated {
            break;
        }
        let name = entry.file_name();
        if SKIP_DIRS.contains(&name.to_string_lossy().as_ref()) {
            continue;
        }
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_dir() {
            walk_search(&entry.path(), state)?;
        } else if ft.is_file() {
            search_file(&entry.path(), state);
        }
    }
    Ok(())
}

pub(super) fn search_file(file: &Path, state: &mut SearchState<'_>) {
    let rel = file
        .strip_prefix(state.root)
        .unwrap_or(file)
        .to_string_lossy()
        .replace('\\', "/");
    let fname = file
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if let Some(g) = state.glob
        && !matches_glob(&rel, &fname, g)
    {
        return;
    }
    if is_binary_file(file).unwrap_or(true) {
        return;
    }
    let Ok(content) = fs::read_to_string(file) else {
        return;
    };
    for (idx, line) in content.lines().enumerate() {
        if line.contains(state.pattern) {
            if state.matches.len() >= state.limit {
                state.truncated = true;
                return;
            }
            state.matches.push(format!("{rel}:{}:{line}", idx + 1));
        }
    }
}
