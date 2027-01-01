use super::*;

pub(in super::super) fn render_mode_modal(
    frame: &mut Frame<'_>,
    query: &str,
    selected: usize,
    active: PermissionMode,
    hit_map: &mut HitMap,
) {
    let list = filtered_modes(query);
    let rows: Vec<(&str, &str, bool)> = list
        .iter()
        .map(|o| (o.name, o.description, o.mode == active))
        .collect();
    render_option_modal(
        frame,
        "MODE",
        query,
        "Pick agent mode (plan / ask / build / auto)…",
        selected,
        &rows,
        hit_map,
    );
}

pub(in super::super) fn render_reasoning_modal(
    frame: &mut Frame<'_>,
    query: &str,
    selected: usize,
    active: ReasoningEffort,
    hit_map: &mut HitMap,
) {
    let list = filtered_reasonings(query);
    let rows: Vec<(&str, &str, bool)> = list
        .iter()
        .map(|o| (o.name, o.description, o.effort == active))
        .collect();
    render_option_modal(
        frame,
        "REASONING / THINKING",
        query,
        "Pick reasoning effort (off / low / medium / high)…",
        selected,
        &rows,
        hit_map,
    );
}

pub(super) fn render_option_modal(
    frame: &mut Frame<'_>,
    title: &'static str,
    query: &str,
    placeholder: &'static str,
    selected: usize,
    rows: &[(&str, &str, bool)],
    hit_map: &mut HitMap,
) {
    let t = active_theme();
    let w = 72u16.min(frame.area().width.saturating_sub(4));
    let mut lines = modal_search_header(title, query, placeholder, t.border_active, w);
    if rows.is_empty() {
        lines.push(Line::from(vec![
            rail(t.border_active, t.bg_surface),
            Span::styled("  No matching option", t.dim_style().bg(t.bg_surface)),
        ]));
    } else {
        for (i, &(name, desc, is_active)) in rows.iter().enumerate() {
            let bg = if i == selected {
                t.bg_select
            } else {
                t.bg_surface
            };
            let marker = if i == selected { "▸ " } else { "  " };
            let badge = if is_active { " ✓" } else { "" };
            lines.push(Line::from(vec![
                rail(t.border_active, bg),
                Span::styled(marker, Style::new().fg(t.accent).bg(bg)),
                Span::styled(
                    format!("{name:<8}"),
                    Style::new()
                        .fg(t.text_primary)
                        .bg(bg)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::styled(desc.to_string(), t.secondary_style().bg(bg)),
                Span::styled(badge, Style::new().fg(t.status_ok).bg(bg)),
            ]));
        }
    }
    lines.push(modal_footer(
        t.border_active,
        &[("↑↓", "move"), ("Enter", "select"), ("Esc", "close")],
    ));
    render_list_box(
        frame,
        w,
        rows.len().max(1) as u16 + 5,
        rows.len(),
        lines,
        hit_map,
    );
}

pub(in super::super) fn render_skills_modal(
    frame: &mut Frame<'_>,
    query: &str,
    selected: usize,
    skills: &[SkillMeta],
    hit_map: &mut HitMap,
) {
    let t = active_theme();
    let list = filtered_skills(query, skills);
    let w = 72u16.min(frame.area().width.saturating_sub(4));
    let mut lines = modal_search_header(
        "SKILLS",
        query,
        "Filter discovered SKILL.md skills…",
        t.border_active,
        w,
    );
    if list.is_empty() {
        lines.push(Line::from(vec![
            rail(t.border_active, t.bg_surface),
            Span::styled("  No matching skills", t.dim_style().bg(t.bg_surface)),
        ]));
    } else {
        for (i, s) in list.iter().take(10).enumerate() {
            let bg = if i == selected {
                t.bg_select
            } else {
                t.bg_surface
            };
            let marker = if i == selected { "▸ " } else { "  " };
            lines.push(Line::from(vec![
                rail(t.border_active, bg),
                Span::styled(marker, Style::new().fg(t.accent).bg(bg)),
                Span::styled(
                    format!("{:<20}", s.name),
                    Style::new()
                        .fg(t.text_primary)
                        .bg(bg)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::styled(s.description.clone(), t.secondary_style().bg(bg)),
            ]));
        }
    }
    lines.push(modal_footer(
        t.border_active,
        &[("↑↓", "move"), ("Enter", "load skill"), ("Esc", "close")],
    ));
    render_list_box(
        frame,
        w,
        list.len().clamp(1, 10) as u16 + 5,
        list.len().min(10),
        lines,
        hit_map,
    );
}
