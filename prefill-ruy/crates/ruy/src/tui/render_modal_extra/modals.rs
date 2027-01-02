use super::*;

pub(in super::super) fn render_theme_modal(
    frame: &mut Frame<'_>,
    query: &str,
    selected: usize,
    hit_map: &mut HitMap,
) {
    let t = active_theme();
    let list = filtered_themes(query);
    let w = 64u16.min(frame.area().width.saturating_sub(4));
    let mut lines = modal_search_header(
        "THEMES",
        query,
        "Filter by name or 'light' / 'dark'…",
        t.border_active,
        w,
    );
    if list.is_empty() {
        lines.push(Line::from(vec![
            rail(t.border_active, t.bg_surface),
            Span::styled("  No matching themes", t.dim_style().bg(t.bg_surface)),
        ]));
    } else {
        for (i, theme) in list.iter().take(10).enumerate() {
            let bg = if i == selected {
                t.bg_select
            } else {
                t.bg_surface
            };
            let marker = if i == selected { "▸ " } else { "  " };
            let mode = if theme.is_light { "light" } else { "dark " };
            lines.push(Line::from(vec![
                rail(t.border_active, bg),
                Span::styled(marker, Style::new().fg(t.accent).bg(bg)),
                Span::styled(
                    format!("{:<20}", theme.label),
                    Style::new()
                        .fg(t.text_primary)
                        .bg(bg)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::styled(format!(" {mode}  "), t.dim_style().bg(bg)),
                Span::styled("■", Style::new().fg(theme.accent).bg(bg)),
                Span::styled("■", Style::new().fg(theme.status_ok).bg(bg)),
                Span::styled("■", Style::new().fg(theme.syn_keyword).bg(bg)),
                Span::styled("■", Style::new().fg(theme.syn_type).bg(bg)),
                Span::styled(format!("  {}", theme.name), t.dim_style().bg(bg)),
            ]));
        }
    }
    lines.push(modal_footer(
        t.border_active,
        &[("↑↓", "preview"), ("Enter", "save"), ("Esc", "revert")],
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

pub(in super::super) fn render_session_modal(
    frame: &mut Frame<'_>,
    query: &str,
    selected: usize,
    sessions: &[SessionSummary],
    hit_map: &mut HitMap,
) {
    let t = active_theme();
    let list = filtered_sessions(query, sessions);
    let w = 72u16.min(frame.area().width.saturating_sub(4));
    let mut lines = modal_search_header(
        "SESSIONS",
        query,
        "Filter by session ID, model, or workspace…",
        t.border_active,
        w,
    );
    if list.is_empty() {
        lines.push(Line::from(vec![
            rail(t.border_active, t.bg_surface),
            Span::styled("  No matching sessions", t.dim_style().bg(t.bg_surface)),
        ]));
    } else {
        for (i, s) in list.iter().take(10).enumerate() {
            let bg = if i == selected {
                t.bg_select
            } else {
                t.bg_surface
            };
            let marker = if i == selected { "▸ " } else { "  " };
            let ws = std::path::Path::new(&s.workspace)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(&s.workspace);
            lines.push(Line::from(vec![
                rail(t.border_active, bg),
                Span::styled(marker, Style::new().fg(t.accent).bg(bg)),
                Span::styled(
                    format!("{:<20}", s.id),
                    Style::new()
                        .fg(t.text_primary)
                        .bg(bg)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::styled(
                    format!("{:>3} msgs  ", s.message_count),
                    t.dim_style().bg(bg),
                ),
                Span::styled(format!("{:<20}", s.model), t.secondary_style().bg(bg)),
                Span::styled(format!(" {ws}"), t.dim_style().bg(bg)),
            ]));
        }
    }
    lines.push(modal_footer(
        t.border_active,
        &[("↑↓", "move"), ("Enter", "resume"), ("Esc", "close")],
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

pub(in super::super) fn render_key_modal(
    frame: &mut Frame<'_>,
    provider_name: &str,
    env_var: &str,
    value: &str,
    save_to_env: bool,
    hit_map: &mut HitMap,
) {
    let t = active_theme();
    let w = 64u16.min(frame.area().width.saturating_sub(4));
    let masked = if value.is_empty() {
        "Paste or type API key…".to_string()
    } else {
        "•".repeat(value.chars().count().min(36))
    };
    let mask_style = if value.is_empty() {
        t.dim_style().bg(t.bg_surface)
    } else {
        Style::new().fg(t.text_primary).bg(t.bg_surface)
    };
    let save_box = if save_to_env {
        "[✓] Save to ~/.config/ruy/.env (chmod 0600)"
    } else {
        "[ ] Session only (not written to disk)"
    };
    let lines = vec![
        Line::from(vec![
            rail(t.border_busy, t.bg_surface),
            Span::styled("API KEY", t.bold_primary().bg(t.bg_surface)),
            Span::raw("  "),
            Span::styled(
                format!(" {provider_name} "),
                Style::new().fg(t.text_primary).bg(t.bg_pill),
            ),
            Span::styled(format!("  {env_var}"), t.dim_style().bg(t.bg_surface)),
        ]),
        Line::from(rail(t.border_busy, t.bg_surface)),
        Line::from(vec![
            rail(t.border_busy, t.bg_surface),
            Span::styled("› ", t.prompt_style().bg(t.bg_surface)),
            Span::styled(masked, mask_style),
            Span::styled("█", Style::new().fg(t.text_primary).bg(t.bg_surface)),
        ]),
        Line::from(vec![
            rail(t.border_busy, t.bg_surface),
            Span::styled(save_box, t.secondary_style().bg(t.bg_surface)),
        ]),
        Line::from(rail(t.border_busy, t.bg_surface)),
        modal_footer(
            t.border_busy,
            &[
                ("Enter", "activate"),
                ("Tab", "toggle save"),
                ("Esc", "cancel"),
            ],
        ),
    ];
    let area = render_box(frame, w, 7, lines);
    hit_map.modal_rect = Some(area);
}

pub(in super::super) fn render_rename_tab_modal(
    frame: &mut Frame<'_>,
    tab_idx: usize,
    value: &str,
    hit_map: &mut HitMap,
) {
    let t = active_theme();
    let w = 52u16.min(frame.area().width.saturating_sub(4));
    let display = if value.is_empty() {
        Span::styled("Type new tab name…", t.dim_style().bg(t.bg_surface))
    } else {
        Span::styled(value.to_string(), t.bold_primary().bg(t.bg_surface))
    };
    let lines = vec![
        Line::from(vec![
            rail(t.border_active, t.bg_surface),
            Span::styled(
                format!("RENAME TAB {}", tab_idx + 1),
                t.bold_primary().bg(t.bg_surface),
            ),
        ]),
        Line::from(rail(t.border_active, t.bg_surface)),
        Line::from(vec![
            rail(t.border_active, t.bg_surface),
            Span::styled("› ", t.prompt_style().bg(t.bg_surface)),
            display,
            Span::styled("█", Style::new().fg(t.text_primary).bg(t.bg_surface)),
        ]),
        Line::from(rail(t.border_active, t.bg_surface)),
        modal_footer(t.border_active, &[("Enter", "save"), ("Esc", "cancel")]),
    ];
    let area = render_box(frame, w, 6, lines);
    hit_map.modal_rect = Some(area);
}
