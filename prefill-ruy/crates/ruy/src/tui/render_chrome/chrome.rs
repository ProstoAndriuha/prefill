use super::*;

/// Renders a unified browser/OpenCode-style top tab strip + matching active-tab underline row.
/// Uses strictly width-1 glyphs so terminals never auto-scroll or misalign mouse coordinates.
pub(in super::super) fn render_top_chrome(
    frame: &mut Frame<'_>,
    tab_area: Rect,
    underline_area: Rect,
    app: &AppState,
    hit_map: &mut HitMap,
) {
    let t = active_theme();
    let rail_bg = t.bg_surface;
    let total_w = tab_area.width as usize;

    // Build right-side cluster: " 0% · 0 tok · $0.00  [ Sessions ]"
    let ratio = if app.context_limit == 0 {
        0.0
    } else {
        app.total_usage.total() as f64 / app.context_limit as f64
    };
    let pct_style = if ratio >= 0.85 {
        Style::new().fg(t.status_err).bg(rail_bg)
    } else if ratio >= 0.70 {
        Style::new().fg(t.status_warn).bg(rail_bg)
    } else {
        Style::new().fg(t.text_dim).bg(rail_bg)
    };
    let tok = format_tokens(app.total_usage.total());
    let cost = format_cost(estimate_cost_usd(&app.model, app.total_usage));
    let pct_txt = format!("{:>2.0}%", (ratio * 100.0).min(100.0));
    let meta_txt = format!(" · {tok} tok · {cost} ");
    let sessions_txt = " Sessions ";
    let right_w = pct_txt.chars().count() + meta_txt.chars().count() + sessions_txt.len() + 1;
    let tabs_budget = total_w.saturating_sub(right_w + 1);

    let mut spans: Vec<Span<'static>> = Vec::new();
    let mut used = 0usize;
    let mut active_span_range: Option<(usize, usize)> = None;

    if app.tab_badges.is_empty() {
        let brand = format!(" ruy · {} ", app.workspace_name);
        used = brand.chars().count().min(tabs_budget);
        let clipped: String = brand.chars().take(used).collect();
        spans.push(Span::styled(
            clipped,
            Style::new()
                .fg(t.text_primary)
                .bg(t.bg_canvas)
                .add_modifier(Modifier::BOLD),
        ));
        active_span_range = Some((0, used));
    } else {
        let multi = app.tab_badges.len() > 1;
        for (idx, badge) in app.tab_badges.iter().enumerate() {
            let (bg, fg, modf) = if badge.active {
                (t.bg_canvas, t.text_primary, Modifier::BOLD)
            } else {
                (rail_bg, t.text_secondary, Modifier::empty())
            };
            let (dot, dot_fg) = if badge.needs_approval {
                ("!", t.status_err)
            } else if badge.busy {
                ("*", t.status_warn)
            } else if badge.active {
                ("*", t.accent)
            } else {
                (" ", t.text_dim)
            };
            let title: String = badge.title.chars().take(16).collect();
            let body_txt = format!(" {dot} {}: {title} ", badge.index);
            let close_txt = if multi { "x " } else { "" };
            let sep_w = usize::from(!badge.active);
            let tab_w = body_txt.chars().count() + close_txt.len();
            if used + tab_w + sep_w + 4 > tabs_budget {
                break;
            }

            let start_col = used;
            let body_w = body_txt.chars().count();
            let close_w = close_txt.len();

            hit_map.push(
                Rect::new(
                    tab_area.x.saturating_add(start_col as u16),
                    tab_area.y,
                    body_w as u16,
                    1,
                ),
                HitTarget::Tab(idx),
            );
            if close_w > 0 {
                hit_map.push(
                    Rect::new(
                        tab_area.x.saturating_add((start_col + body_w) as u16),
                        tab_area.y,
                        close_w as u16,
                        1,
                    ),
                    HitTarget::CloseTab(idx),
                );
            }

            spans.push(Span::styled(" ", Style::new().bg(bg)));
            spans.push(Span::styled(dot, Style::new().fg(dot_fg).bg(bg)));
            spans.push(Span::styled(
                format!(" {}: {title} ", badge.index),
                Style::new().fg(fg).bg(bg).add_modifier(modf),
            ));
            if close_w > 0 {
                spans.push(Span::styled(close_txt, Style::new().fg(t.text_dim).bg(bg)));
            }
            if badge.active {
                active_span_range = Some((start_col, start_col + tab_w));
            } else {
                spans.push(Span::styled("│", Style::new().fg(t.border_dim).bg(rail_bg)));
            }
            used += tab_w + sep_w;
        }

        let plus_txt = " + ";
        if used + plus_txt.len() <= tabs_budget {
            hit_map.push(
                Rect::new(
                    tab_area.x.saturating_add(used as u16),
                    tab_area.y,
                    plus_txt.len() as u16,
                    1,
                ),
                HitTarget::NewTab,
            );
            spans.push(Span::styled(
                plus_txt,
                Style::new()
                    .fg(t.accent)
                    .bg(rail_bg)
                    .add_modifier(Modifier::BOLD),
            ));
            used += plus_txt.len();
        }
    }

    let pad = total_w.saturating_sub(used + right_w);
    if pad > 0 {
        spans.push(Span::styled(" ".repeat(pad), Style::new().bg(rail_bg)));
    }
    if total_w >= right_w {
        let sessions_x = tab_area
            .x
            .saturating_add((total_w.saturating_sub(sessions_txt.len() + 1)) as u16);
        hit_map.push(
            Rect::new(sessions_x, tab_area.y, sessions_txt.len() as u16, 1),
            HitTarget::OpenSessions,
        );
        spans.push(Span::styled(pct_txt, pct_style));
        spans.push(Span::styled(
            meta_txt,
            Style::new().fg(t.text_dim).bg(rail_bg),
        ));
        spans.push(Span::styled(
            sessions_txt,
            Style::new().fg(t.text_primary).bg(t.bg_pill),
        ));
        spans.push(Span::styled(" ", Style::new().bg(rail_bg)));
    }

    frame.render_widget(
        Paragraph::new(Line::from(spans)).style(Style::new().bg(rail_bg)),
        tab_area,
    );

    // Draw the crisp underline row: accent line directly under the active tab, subtle hairline elsewhere.
    let mut u_spans = Vec::new();
    let uw = underline_area.width as usize;
    if let Some((a_start, a_end)) = active_span_range {
        let s = a_start.min(uw);
        let e = a_end.min(uw);
        if s > 0 {
            u_spans.push(Span::styled("─".repeat(s), Style::new().fg(t.border_dim)));
        }
        if e > s {
            u_spans.push(Span::styled("━".repeat(e - s), Style::new().fg(t.accent)));
        }
        if e < uw {
            u_spans.push(Span::styled(
                "─".repeat(uw - e),
                Style::new().fg(t.border_dim),
            ));
        }
    } else {
        u_spans.push(Span::styled("─".repeat(uw), Style::new().fg(t.border_dim)));
    }
    frame.render_widget(
        Paragraph::new(Line::from(u_spans)).style(Style::new().bg(t.bg_canvas)),
        underline_area,
    );
}
