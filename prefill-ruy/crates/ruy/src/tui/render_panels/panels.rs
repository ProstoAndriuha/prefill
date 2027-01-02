use super::*;

pub(super) const MAX_APPROVAL_PREVIEW_LINES: usize = 10;

pub(super) const MAX_COMPOSER_VISIBLE_LINES: usize = 6;

/// Computes the approval panel height for a given inner width (header + preview lines + action bar).
pub(in super::super) fn approval_height(approval: &PendingApproval, width: u16) -> u16 {
    let inner_w = width.saturating_sub(4).max(16) as usize;
    let preview_rows = wrap_plain_lines(&approval.preview, inner_w)
        .len()
        .clamp(1, MAX_APPROVAL_PREVIEW_LINES);
    (preview_rows + 2) as u16
}

/// Computes the composer height for soft-wrapped input lines (clamped to 1..=6 + 2 padding rows).
pub(in super::super) fn composer_height(input: &str, width: u16) -> u16 {
    let inner_w = width.saturating_sub(5).max(8) as usize;
    let rows = if input.is_empty() {
        1
    } else {
        wrap_input_rows(input, inner_w).len()
    };
    (rows.clamp(1, MAX_COMPOSER_VISIBLE_LINES) + 2) as u16
}

/// Floating `/` command autocomplete rendered above the composer without shifting layout.
pub(in super::super) fn render_command_popup(
    frame: &mut Frame<'_>,
    area: Rect,
    matches: &[&SlashCommand],
    selected: usize,
    hit_map: &mut HitMap,
) {
    let t = active_theme();
    frame.render_widget(Clear, area);
    hit_map.popup_rect = Some(area);
    let chosen = selected.min(matches.len().saturating_sub(1));
    let mut lines = vec![Line::from(vec![
        Span::styled("│ ", Style::new().fg(t.border_active).bg(t.bg_surface)),
        Span::styled("commands", t.bold_primary().bg(t.bg_surface)),
        Span::styled(
            "  ↑↓ select · Tab complete · Click/Enter run",
            t.dim_style().bg(t.bg_surface),
        ),
    ])];

    for (i, cmd) in matches.iter().take(7).enumerate() {
        let row_rect = Rect::new(area.x, area.y.saturating_add(i as u16 + 1), area.width, 1);
        hit_map.push(row_rect, HitTarget::CommandPopupItem(i));
        let is_sel = i == chosen;
        let bg = if is_sel { t.bg_select } else { t.bg_surface };
        let marker = if is_sel { "▸ " } else { "  " };
        lines.push(Line::from(vec![
            Span::styled("│ ", Style::new().fg(t.border_active).bg(bg)),
            Span::styled(marker, Style::new().fg(t.accent).bg(bg)),
            Span::styled(
                format!("{:<24}", cmd.usage),
                Style::new()
                    .fg(t.text_primary)
                    .bg(bg)
                    .add_modifier(Modifier::BOLD),
            ),
            Span::styled(cmd.description, t.secondary_style().bg(bg)),
        ]));
    }
    frame.render_widget(
        Paragraph::new(lines).style(Style::new().bg(t.bg_surface)),
        area,
    );
}

/// Quiet left-accented queue tray rendered above the composer when follow-ups are queued.
pub(in super::super) fn render_queue_tray(frame: &mut Frame<'_>, area: Rect, app: &AppState) {
    let t = active_theme();
    let mut lines = vec![Line::from(vec![
        Span::styled("│ ", Style::new().fg(t.border_busy).bg(t.bg_card)),
        Span::styled(
            format!("queued ({})", app.queue.len()),
            Style::new()
                .fg(t.accent)
                .bg(t.bg_card)
                .add_modifier(Modifier::BOLD),
        ),
        Span::styled("  Alt+↑ edit · /queue clear", t.dim_style().bg(t.bg_card)),
    ])];

    for (i, item) in app.queue.iter().take(3).enumerate() {
        let preview = item.lines().next().unwrap_or("");
        lines.push(Line::from(vec![
            Span::styled("│ ", Style::new().fg(t.border_busy).bg(t.bg_card)),
            Span::styled(
                format!(" {} ", i + 1),
                Style::new().fg(t.accent).bg(t.bg_pill),
            ),
            Span::styled(format!(" {preview}"), t.secondary_style().bg(t.bg_card)),
        ]));
    }
    frame.render_widget(
        Paragraph::new(lines).style(Style::new().bg(t.bg_card)),
        area,
    );
}

/// Multi-line left-accented approval panel for Write / Destructive tool calls.
pub(in super::super) fn render_approval(
    frame: &mut Frame<'_>,
    area: Rect,
    approval: &PendingApproval,
    hit_map: &mut HitMap,
) {
    let t = active_theme();
    let (badge, color) = match approval.risk {
        RiskLevel::Destructive => ("DESTRUCTIVE", t.status_err),
        RiskLevel::Write => ("WRITE", t.status_warn),
        RiskLevel::ReadOnly => ("READ", t.border_active),
    };
    let inner_w = area.width.saturating_sub(4).max(16) as usize;
    let wrapped = wrap_plain_lines(&approval.preview, inner_w);
    let truncated = wrapped.len() > MAX_APPROVAL_PREVIEW_LINES;

    let mut lines = vec![Line::from(vec![
        Span::styled("│ ", Style::new().fg(color).bg(t.bg_surface)),
        Span::styled(
            format!(" {badge} "),
            Style::new()
                .fg(t.contrast_fg())
                .bg(color)
                .add_modifier(Modifier::BOLD),
        ),
        Span::styled(
            format!("  {}", approval.name),
            t.bold_primary().bg(t.bg_surface),
        ),
    ])];

    for (idx, row) in wrapped
        .into_iter()
        .take(MAX_APPROVAL_PREVIEW_LINES)
        .enumerate()
    {
        let text = if truncated && idx + 1 == MAX_APPROVAL_PREVIEW_LINES {
            format!("{row} …")
        } else {
            row
        };
        let style = if text.starts_with('+') && !text.starts_with("+++") {
            Style::new().fg(t.status_ok).bg(t.bg_surface)
        } else if text.starts_with('-') && !text.starts_with("---") {
            Style::new().fg(t.status_err).bg(t.bg_surface)
        } else {
            t.secondary_style().bg(t.bg_surface)
        };
        lines.push(Line::from(vec![
            Span::styled("│   ", Style::new().fg(color).bg(t.bg_surface)),
            Span::styled(text, style),
        ]));
    }

    let action_y = area.y.saturating_add(lines.len() as u16);
    let mut action_row = vec![Span::styled(
        "│   ",
        Style::new().fg(color).bg(t.bg_surface),
    )];
    let mut x = area.x.saturating_add(4);
    for (k, label, target) in [
        ("y", "Approve", HitTarget::ApprovalApprove),
        ("a", "Always", HitTarget::ApprovalAlways),
        ("n", "Deny", HitTarget::ApprovalDeny),
        ("Esc", "Cancel", HitTarget::ApprovalCancel),
    ] {
        let spans = keycap(k, label);
        let w: u16 = spans.iter().map(|s| s.width() as u16).sum();
        hit_map.push(Rect::new(x, action_y, w, 1), target);
        x = x.saturating_add(w);
        action_row.extend(spans);
    }
    lines.push(Line::from(action_row));
    frame.render_widget(
        Paragraph::new(lines).style(Style::new().bg(t.bg_surface)),
        area,
    );
}
