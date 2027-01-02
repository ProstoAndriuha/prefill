use super::*;

/// Calm borderless surface composer with soft-wrapping and cursor-following viewport.
pub(in super::super) fn render_composer(frame: &mut Frame<'_>, area: Rect, app: &AppState) {
    let t = active_theme();
    let rail_color = if app.pending_approval.is_some() {
        t.border_dim
    } else if app.is_busy() {
        if app.pending_steers > 0 {
            t.border_steer
        } else {
            t.border_busy
        }
    } else {
        t.border_active
    };
    let rail = Span::styled("│ ", Style::new().fg(rail_color).bg(t.bg_surface));
    let inner_w = area.width.saturating_sub(5).max(8) as usize;
    let visible_rows = area.height.saturating_sub(2).max(1) as usize;

    let mut lines = vec![Line::from(rail.clone())];
    if app.input.is_empty() {
        let placeholder = if app.is_busy() {
            "Queue next prompt (Enter) or steer active run (Alt+S)…"
        } else {
            "Ask anything, or press / for commands…"
        };
        lines.push(Line::from(vec![
            rail.clone(),
            Span::styled("› ", t.prompt_style().bg(t.bg_surface)),
            Span::styled("█", Style::new().fg(t.text_primary).bg(t.bg_surface)),
            Span::styled(format!(" {placeholder}"), t.dim_style().bg(t.bg_surface)),
        ]));
    } else {
        let (visual_lines, cursor_row) =
            build_wrapped_cursor_lines(&app.input, app.cursor, inner_w);
        let start_row = if cursor_row >= visible_rows {
            cursor_row + 1 - visible_rows
        } else {
            0
        };
        for line in visual_lines.into_iter().skip(start_row).take(visible_rows) {
            let mut spans = vec![rail.clone()];
            spans.extend(line.spans);
            lines.push(Line::from(spans));
        }
    }
    lines.push(Line::from(rail));

    frame.render_widget(
        Paragraph::new(lines).style(Style::new().bg(t.bg_surface)),
        area,
    );
}

/// Splits `input` into byte-range slices soft-wrapped to `width` characters.
pub(super) fn wrap_input_rows(input: &str, width: usize) -> Vec<(usize, usize, bool)> {
    let mut rows = Vec::new();
    let mut offset = 0usize;
    for (line_idx, part) in input.split('\n').enumerate() {
        let is_first_line = line_idx == 0;
        if part.is_empty() {
            rows.push((offset, offset, is_first_line));
            offset += 1;
            continue;
        }
        let mut chunk_start = 0usize;
        let mut chars_in_chunk = 0usize;
        for (byte_idx, _) in part.char_indices() {
            if chars_in_chunk >= width {
                rows.push((
                    offset + chunk_start,
                    offset + byte_idx,
                    is_first_line && chunk_start == 0,
                ));
                chunk_start = byte_idx;
                chars_in_chunk = 0;
            }
            chars_in_chunk += 1;
        }
        rows.push((
            offset + chunk_start,
            offset + part.len(),
            is_first_line && chunk_start == 0,
        ));
        offset += part.len() + 1;
    }
    rows
}

pub(super) fn build_wrapped_cursor_lines(
    input: &str,
    cursor: usize,
    width: usize,
) -> (Vec<Line<'static>>, usize) {
    let t = active_theme();
    let clamped = cursor.min(input.len());
    let rows = wrap_input_rows(input, width);
    let mut lines = Vec::with_capacity(rows.len());
    let mut cursor_row = rows.len().saturating_sub(1);
    let mut placed_cursor = false;

    for (row_idx, &(start, end, is_first)) in rows.iter().enumerate() {
        let prefix = if is_first { "› " } else { "  " };
        let slice = &input[start..end];
        let mut spans = vec![Span::styled(prefix, t.prompt_style().bg(t.bg_surface))];

        let next_start = rows.get(row_idx + 1).map(|r| r.0);
        let cursor_on_row = !placed_cursor
            && clamped >= start
            && (clamped < end || (clamped == end && next_start != Some(end)));

        if cursor_on_row {
            placed_cursor = true;
            cursor_row = row_idx;
            let rel = clamped - start;
            let before = &slice[..rel];
            let after = &slice[rel..];
            if !before.is_empty() {
                spans.push(Span::styled(
                    before.to_string(),
                    Style::new().fg(t.text_primary).bg(t.bg_surface),
                ));
            }
            let mut chars = after.chars();
            if let Some(ch) = chars.next() {
                spans.push(Span::styled(
                    ch.to_string(),
                    Style::new().fg(t.contrast_fg()).bg(t.text_primary),
                ));
                let rest = chars.as_str();
                if !rest.is_empty() {
                    spans.push(Span::styled(
                        rest.to_string(),
                        Style::new().fg(t.text_primary).bg(t.bg_surface),
                    ));
                }
            } else {
                spans.push(Span::styled(
                    "█",
                    Style::new().fg(t.text_primary).bg(t.bg_surface),
                ));
            }
        } else {
            spans.push(Span::styled(
                slice.to_string(),
                Style::new().fg(t.text_primary).bg(t.bg_surface),
            ));
        }

        lines.push(Line::from(spans));
    }

    (lines, cursor_row)
}
