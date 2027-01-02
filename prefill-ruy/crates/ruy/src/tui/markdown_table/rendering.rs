use super::*;

#[derive(Clone, Copy)]
pub(super) enum Align {
    Left,
    Center,
    Right,
}

/// Returns `true` if `line` looks like a GFM table separator row (`| --- | :---: | ---: |`).
pub(crate) fn is_table_separator(line: &str) -> bool {
    let trimmed = line.trim();
    if !trimmed.contains('|') && !trimmed.contains('-') {
        return false;
    }
    let cells = split_table_cells(trimmed);
    !cells.is_empty()
        && cells.iter().all(|c| {
            let s = c.trim();
            !s.is_empty()
                && s.chars().all(|ch| ch == '-' || ch == ':' || ch == ' ')
                && s.contains('-')
        })
}

/// Returns `true` if `line` looks like a pipe-delimited table row.
pub(crate) fn is_table_row(line: &str) -> bool {
    let trimmed = line.trim();
    trimmed.contains('|') && split_table_cells(trimmed).len() >= 2
}

/// Renders a buffered GFM table fitted within `max_width` columns with clean cell wrapping.
pub(crate) fn render_table(raw_rows: &[&str], max_width: usize) -> Vec<Line<'static>> {
    if raw_rows.len() < 2 {
        return Vec::new();
    }
    let header = split_table_cells(raw_rows[0]);
    let aligns = parse_alignments(raw_rows[1]);
    let body: Vec<Vec<String>> = raw_rows[2..].iter().map(|r| split_table_cells(r)).collect();

    let cols = header
        .len()
        .max(aligns.len())
        .max(body.iter().map(Vec::len).max().unwrap_or(0));
    if cols == 0 {
        return Vec::new();
    }

    let t = active_theme();
    let header_style = t.bold_primary();
    let body_style = Style::new().fg(t.text_primary);
    let sep_style = Style::new().fg(t.border_dim);

    let header_plain: Vec<String> = (0..cols)
        .map(|c| {
            rendered_plain_text(
                header.get(c).map(String::as_str).unwrap_or(""),
                header_style,
            )
        })
        .collect();
    let body_plain: Vec<Vec<String>> = body
        .iter()
        .map(|row| {
            (0..cols)
                .map(|c| {
                    rendered_plain_text(row.get(c).map(String::as_str).unwrap_or(""), body_style)
                })
                .collect()
        })
        .collect();

    let mut widths = vec![1usize; cols];
    for (c, text) in header_plain.iter().enumerate() {
        widths[c] = widths[c].max(text.chars().count());
    }
    for row in &body_plain {
        for (c, text) in row.iter().enumerate() {
            widths[c] = widths[c].max(text.chars().count());
        }
    }
    fit_column_widths(&mut widths, max_width);

    let mut out = Vec::new();
    push_wrapped_row(
        &mut out,
        &header_plain,
        &widths,
        &aligns,
        header_style,
        sep_style,
    );
    out.push(format_rule_row(&widths, sep_style));
    for row in &body_plain {
        push_wrapped_row(&mut out, row, &widths, &aligns, body_style, sep_style);
    }
    out
}

pub(super) fn rendered_plain_text(raw: &str, style: Style) -> String {
    parse_inline_spans(raw, style)
        .into_iter()
        .map(|s| s.content.into_owned())
        .collect()
}

pub(super) fn fit_column_widths(widths: &mut [usize], max_width: usize) {
    let sep_total = widths.len().saturating_sub(1) * 3;
    let budget = max_width.saturating_sub(sep_total).max(widths.len() * 4);
    let mut total: usize = widths.iter().sum();
    while total > budget {
        let Some((idx, &widest)) = widths.iter().enumerate().max_by_key(|&(_, w)| *w) else {
            break;
        };
        if widest <= 4 {
            break;
        }
        widths[idx] -= 1;
        total -= 1;
    }
}

pub(super) fn push_wrapped_row(
    out: &mut Vec<Line<'static>>,
    cells: &[String],
    widths: &[usize],
    aligns: &[Align],
    style: Style,
    sep_style: Style,
) {
    let wrapped_cells: Vec<Vec<String>> = cells
        .iter()
        .enumerate()
        .map(|(idx, text)| wrap_cell(text, widths[idx]))
        .collect();
    let row_h = wrapped_cells.iter().map(Vec::len).max().unwrap_or(1);
    let last_col = cells.len().saturating_sub(1);

    for sub in 0..row_h {
        let mut spans = Vec::new();
        for (col, cell_lines) in wrapped_cells.iter().enumerate() {
            if col > 0 {
                spans.push(Span::styled(" │ ", sep_style));
            }
            let text = cell_lines.get(sub).map(String::as_str).unwrap_or("");
            let w = widths[col];
            let used = text.chars().count();
            let pad = w.saturating_sub(used);
            let align = aligns.get(col).copied().unwrap_or(Align::Left);
            let (left_pad, right_pad) = match align {
                Align::Left => (0, if col == last_col { 0 } else { pad }),
                Align::Right => (pad, 0),
                Align::Center => (pad / 2, if col == last_col { 0 } else { pad - pad / 2 }),
            };
            if left_pad > 0 {
                spans.push(Span::raw(" ".repeat(left_pad)));
            }
            if !text.is_empty() {
                spans.push(Span::styled(text.to_string(), style));
            }
            if right_pad > 0 {
                spans.push(Span::raw(" ".repeat(right_pad)));
            }
        }
        out.push(Line::from(spans));
    }
}

pub(super) fn wrap_cell(text: &str, width: usize) -> Vec<String> {
    let w = width.max(1);
    if text.is_empty() {
        return vec![String::new()];
    }
    let mut lines = Vec::new();
    let mut cur = String::new();
    let mut cur_len = 0usize;

    for word in text.split_whitespace() {
        let word_len = word.chars().count();
        if cur_len > 0 && cur_len + 1 + word_len <= w {
            cur.push(' ');
            cur.push_str(word);
            cur_len += 1 + word_len;
        } else {
            if cur_len > 0 {
                lines.push(std::mem::take(&mut cur));
                cur_len = 0;
            }
            if word_len <= w {
                cur.push_str(word);
                cur_len = word_len;
            } else {
                for ch in word.chars() {
                    if cur_len >= w {
                        lines.push(std::mem::take(&mut cur));
                        cur_len = 0;
                    }
                    cur.push(ch);
                    cur_len += 1;
                }
            }
        }
    }
    if !cur.is_empty() || lines.is_empty() {
        lines.push(cur);
    }
    lines
}
