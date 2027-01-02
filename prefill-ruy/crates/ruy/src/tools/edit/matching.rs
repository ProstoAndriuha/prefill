use super::*;

pub(super) fn line_number_at(content: &str, byte_idx: usize) -> usize {
    content[..byte_idx].bytes().filter(|&b| b == b'\n').count() + 1
}

pub(super) fn split_line_spans(content: &str) -> Vec<LineSpan<'_>> {
    let mut spans = Vec::new();
    let bytes = content.as_bytes();
    let mut start = 0;

    while start < bytes.len() {
        let rel_nl = bytes[start..].iter().position(|&b| b == b'\n');
        match rel_nl {
            Some(pos) => {
                let nl = start + pos;
                let end_no_eol = if nl > start && bytes[nl - 1] == b'\r' {
                    nl - 1
                } else {
                    nl
                };
                spans.push(LineSpan {
                    start,
                    end_no_eol,
                    end_with_eol: nl + 1,
                    text: &content[start..end_no_eol],
                });
                start = nl + 1;
            }
            None => {
                spans.push(LineSpan {
                    start,
                    end_no_eol: bytes.len(),
                    end_with_eol: bytes.len(),
                    text: &content[start..],
                });
                break;
            }
        }
    }

    spans
}

pub(super) fn find_trimmed_matches(spans: &[LineSpan<'_>], old_lines: &[&str]) -> Vec<usize> {
    let mut matches = Vec::new();
    let window = old_lines.len();
    for start in 0..=spans.len() - window {
        let all_match = spans[start..start + window]
            .iter()
            .zip(old_lines.iter())
            .all(|(span, needle)| span.text.trim() == *needle);
        if all_match {
            matches.push(start);
        }
    }
    matches
}

pub(super) fn format_no_match_error(path: &str, old_str: &str, spans: &[LineSpan<'_>]) -> String {
    let needle = old_str
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or_else(|| old_str.trim());

    if spans.is_empty() {
        return format!("old_str not found in '{path}' (file is empty)");
    }

    let best = find_closest_line(spans, needle);
    match best {
        Some(idx) => {
            let from = idx.saturating_sub(2);
            let to = (idx + 3).min(spans.len());
            let mut msg = format!(
                "old_str not found in '{path}'. Closest lines around line {}:\n",
                idx + 1
            );
            for (i, span) in spans[from..to].iter().enumerate() {
                if i > 0 {
                    msg.push('\n');
                }
                msg.push_str(&format!("{:>4} | {}", from + i + 1, span.text));
            }
            msg
        }
        None => format!(
            "old_str not found in '{path}' ({} lines); read the file to check exact contents",
            spans.len()
        ),
    }
}

pub(super) fn find_closest_line(spans: &[LineSpan<'_>], needle: &str) -> Option<usize> {
    let needle_lc = needle.to_ascii_lowercase();
    let tokens: Vec<String> = needle_lc
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .filter(|t| t.len() >= 2)
        .map(str::to_string)
        .collect();

    let mut best_idx = None;
    let mut best_score = 0usize;

    for (idx, span) in spans.iter().enumerate() {
        let candidate = span.text.trim().to_ascii_lowercase();
        if candidate.is_empty() {
            continue;
        }
        let mut score = 0usize;
        if !needle_lc.is_empty()
            && (candidate.contains(&needle_lc) || needle_lc.contains(&candidate))
        {
            score += 5;
        }
        for tok in &tokens {
            if candidate.contains(tok) {
                score += 2;
            }
        }
        if score > best_score {
            best_score = score;
            best_idx = Some(idx);
        }
    }

    best_idx
}
