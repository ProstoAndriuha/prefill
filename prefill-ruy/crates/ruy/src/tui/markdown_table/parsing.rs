use super::*;

pub(super) fn split_table_cells(line: &str) -> Vec<String> {
    let trimmed = line.trim();
    let inner = trimmed
        .strip_prefix('|')
        .unwrap_or(trimmed)
        .strip_suffix('|')
        .unwrap_or_else(|| trimmed.strip_prefix('|').unwrap_or(trimmed));
    inner.split('|').map(|c| c.trim().to_string()).collect()
}

pub(super) fn parse_alignments(sep_line: &str) -> Vec<Align> {
    split_table_cells(sep_line)
        .into_iter()
        .map(|c| {
            let s = c.trim();
            let left = s.starts_with(':');
            let right = s.ends_with(':');
            match (left, right) {
                (true, true) => Align::Center,
                (false, true) => Align::Right,
                _ => Align::Left,
            }
        })
        .collect()
}

pub(super) fn format_rule_row(widths: &[usize], sep_style: Style) -> Line<'static> {
    let mut spans = Vec::new();
    for (idx, &w) in widths.iter().enumerate() {
        if idx > 0 {
            spans.push(Span::styled("─┼─", sep_style));
        }
        spans.push(Span::styled("─".repeat(w), sep_style));
    }
    Line::from(spans)
}
