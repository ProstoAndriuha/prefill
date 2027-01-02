use super::*;

pub(in super::super) fn rail(color: Color, bg: Color) -> Span<'static> {
    Span::styled("│ ", Style::new().fg(color).bg(bg))
}

pub(in super::super) fn modal_search_header(
    title: &'static str,
    query: &str,
    placeholder: &'static str,
    color: Color,
    width: u16,
) -> Vec<Line<'static>> {
    let t = active_theme();
    let input_span = if query.is_empty() {
        Span::styled(placeholder, t.dim_style().bg(t.bg_surface))
    } else {
        Span::styled(query.to_string(), t.bold_primary().bg(t.bg_surface))
    };
    let rule_w = width.saturating_sub(4) as usize;
    vec![
        Line::from(vec![
            rail(color, t.bg_surface),
            Span::styled(title, t.bold_primary().bg(t.bg_surface)),
        ]),
        Line::from(vec![
            rail(color, t.bg_surface),
            Span::styled("› ", t.prompt_style().bg(t.bg_surface)),
            input_span,
            Span::styled("█", Style::new().fg(t.text_primary).bg(t.bg_surface)),
        ]),
        Line::from(vec![
            rail(color, t.bg_surface),
            Span::styled(
                "─".repeat(rule_w),
                Style::new().fg(t.border_dim).bg(t.bg_surface),
            ),
        ]),
    ]
}

pub(in super::super) fn modal_footer(
    color: Color,
    hints: &[(&'static str, &'static str)],
) -> Line<'static> {
    let t = active_theme();
    let mut spans = vec![rail(color, t.bg_surface)];
    for &(k, label) in hints {
        spans.extend(keycap(k, label));
    }
    Line::from(spans)
}

pub(in super::super) fn render_list_box(
    frame: &mut Frame<'_>,
    width: u16,
    desired_h: u16,
    item_count: usize,
    lines: Vec<Line<'static>>,
    hit_map: &mut HitMap,
) {
    let area = render_box(frame, width, desired_h, lines);
    hit_map.modal_rect = Some(area);
    // Search header occupies 3 rows (title, query, divider); items start at y + 3.
    for i in 0..item_count {
        let y = area.y.saturating_add(3 + i as u16);
        if y < area.y.saturating_add(area.height) {
            hit_map.push(Rect::new(area.x, y, area.width, 1), HitTarget::ModalItem(i));
        }
    }
}

pub(in super::super) fn render_box(
    frame: &mut Frame<'_>,
    width: u16,
    desired_h: u16,
    lines: Vec<Line<'static>>,
) -> Rect {
    let t = active_theme();
    let h = desired_h.min(frame.area().height.saturating_sub(2));
    let area = centered_rect(frame.area(), width, h);
    frame.render_widget(Clear, area);
    frame.render_widget(
        Paragraph::new(lines).style(Style::new().bg(t.bg_surface)),
        area,
    );
    area
}

pub(super) fn centered_rect(area: Rect, width: u16, height: u16) -> Rect {
    let x = area.x + area.width.saturating_sub(width) / 2;
    let y = area.y + area.height.saturating_sub(height) / 2;
    Rect::new(x, y, width.min(area.width), height.min(area.height))
}
