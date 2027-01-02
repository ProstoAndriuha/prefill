use super::*;

pub(super) struct LineSpan<'a> {
    pub(super) start: usize,
    pub(super) end_no_eol: usize,
    pub(super) end_with_eol: usize,
    pub(super) text: &'a str,
}

/// Replaces occurrences of `old_str` with `new_str` inside `path`.
/// When `replace_all` is false (default), requires a unique match (exact, then trimmed).
/// When `replace_all` is true, replaces every exact occurrence in the file.
pub fn edit_file(
    ws: &WorkspaceRoot,
    path: &str,
    old_str: &str,
    new_str: &str,
    replace_all: bool,
) -> Result<String, String> {
    if old_str.is_empty() {
        return Err("old_str cannot be empty".to_string());
    }

    let resolved = ws.resolve_existing(path)?;
    let content =
        fs::read_to_string(&resolved).map_err(|err| format!("cannot read '{path}': {err}"))?;

    // Pass 1: exact substring match.
    let exact_matches: Vec<usize> = content.match_indices(old_str).map(|(i, _)| i).collect();
    if replace_all && !exact_matches.is_empty() {
        let updated = content.replace(old_str, new_str);
        atomic_write(&resolved, &updated)?;
        return Ok(format!(
            "edited {path} (replaced {} occurrences)",
            exact_matches.len()
        ));
    }
    if exact_matches.len() == 1 {
        let idx = exact_matches[0];
        let line_no = line_number_at(&content, idx);
        let mut updated = String::with_capacity(content.len() - old_str.len() + new_str.len());
        updated.push_str(&content[..idx]);
        updated.push_str(new_str);
        updated.push_str(&content[idx + old_str.len()..]);
        atomic_write(&resolved, &updated)?;
        return Ok(format!("edited {path} (exact match at line {line_no})"));
    }
    if exact_matches.len() > 1 {
        let lines = exact_matches
            .iter()
            .map(|&idx| line_number_at(&content, idx).to_string())
            .collect::<Vec<_>>()
            .join(", ");
        return Err(format!(
            "old_str matches {count} locations in '{path}' (lines {lines}); provide more surrounding context",
            count = exact_matches.len()
        ));
    }

    // Pass 2: whitespace-trimmed line-block match.
    let spans = split_line_spans(&content);
    let old_lines: Vec<&str> = old_str.lines().map(str::trim).collect();
    if !old_lines.is_empty() && old_lines.len() <= spans.len() {
        let trimmed_matches = find_trimmed_matches(&spans, &old_lines);
        if trimmed_matches.len() == 1 {
            let start_idx = trimmed_matches[0];
            let end_idx = start_idx + old_lines.len() - 1;
            let start_byte = spans[start_idx].start;
            let end_byte = if old_str.ends_with('\n') {
                spans[end_idx].end_with_eol
            } else {
                spans[end_idx].end_no_eol
            };
            let mut updated =
                String::with_capacity(content.len() - (end_byte - start_byte) + new_str.len());
            updated.push_str(&content[..start_byte]);
            updated.push_str(new_str);
            updated.push_str(&content[end_byte..]);
            atomic_write(&resolved, &updated)?;
            return Ok(format!(
                "edited {path} (trimmed match at line {})",
                start_idx + 1
            ));
        }
        if trimmed_matches.len() > 1 {
            let lines = trimmed_matches
                .iter()
                .map(|&idx| (idx + 1).to_string())
                .collect::<Vec<_>>()
                .join(", ");
            return Err(format!(
                "old_str matches {count} locations in '{path}' after trimming whitespace (lines {lines}); provide more surrounding context",
                count = trimmed_matches.len()
            ));
        }
    }

    // Pass 3: no match — return closest nearby context lines.
    Err(format_no_match_error(path, old_str, &spans))
}
