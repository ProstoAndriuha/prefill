use super::*;

/// Interactive status footer with strictly clamped width and clickable model/reasoning/mode/palette controls.
pub(in super::super) fn render_footer(
    frame: &mut Frame<'_>,
    area: Rect,
    app: &AppState,
    hit_map: &mut HitMap,
) {
    let t = active_theme();
    let spin = pixel_spinner(app.tick);
    let elapsed = app
        .run_started_at
        .map(|s| format!(" {}", format_duration(s.elapsed().as_millis() as u64)))
        .unwrap_or_default();

    let (glyph, label, glyph_color) = match app.agent_state {
        AgentState::Idle => ("•", "ready".to_string(), t.status_ok),
        AgentState::Streaming => (spin, format!("streaming{elapsed}"), t.status_warn),
        AgentState::AwaitingApproval => (spin, format!("approval{elapsed}"), t.status_err),
        AgentState::RunningTools => (spin, format!("tools{elapsed}"), t.accent),
        AgentState::Compacting => (spin, format!("compacting{elapsed}"), t.border_dim),
        AgentState::Failed => ("x", "error".to_string(), t.status_err),
    };

    let reasoning = match app.reasoning {
        ReasoningEffort::Off => "off",
        ReasoningEffort::Low => "low",
        ReasoningEffort::Medium => "med",
        ReasoningEffort::High => "high",
    };
    let mode = app.permission_mode.label();

    let (right_txt, right_style, right_target) = if let Some((toast, _)) = &app.toast {
        (toast.clone(), Style::new().fg(t.accent), None)
    } else if !app.auto_scroll {
        (
            "scrolled · ^G bottom".to_string(),
            Style::new().fg(t.accent),
            Some(HitTarget::ScrollBottom),
        )
    } else if app.is_busy() {
        (
            "Enter queue · Alt+S steer · Esc stop".to_string(),
            t.dim_style(),
            None,
        )
    } else {
        (
            "^P palette".to_string(),
            t.dim_style(),
            Some(HitTarget::FooterPalette),
        )
    };

    // Leave 1 cell margin on the bottom-right so terminals never auto-scroll on last row.
    let usable_w = (area.width as usize).saturating_sub(1);
    let right_w = right_txt.chars().count();
    let left_budget = usable_w.saturating_sub(right_w + 2);

    let mut spans: Vec<Span<'static>> = Vec::new();
    let mut used = 0usize;

    let mut push_part = |txt: String, style: Style, target: Option<HitTarget>| {
        let w = txt.chars().count();
        if used + w > left_budget {
            return;
        }
        if let Some(tg) = target {
            hit_map.push(
                Rect::new(area.x.saturating_add(used as u16), area.y, w as u16, 1),
                tg,
            );
        }
        spans.push(Span::styled(txt, style));
        used += w;
    };

    push_part(glyph.to_string(), Style::new().fg(glyph_color), None);
    push_part(format!(" {label}"), t.secondary_style(), None);
    push_part(" · ".to_string(), t.dim_style(), None);
    push_part(
        format!("{} ({})", app.model, app.provider),
        t.secondary_style(),
        Some(HitTarget::FooterModel),
    );
    push_part(" · ".to_string(), t.dim_style(), None);
    push_part(
        format!("reason:{reasoning}"),
        t.dim_style(),
        Some(HitTarget::FooterReasoning),
    );
    push_part(" · ".to_string(), t.dim_style(), None);
    push_part(
        format!("mode:{mode}"),
        Style::new().fg(t.accent),
        Some(HitTarget::FooterMode),
    );
    if let Some(web) = &app.web_provider {
        push_part(format!(" · {web}"), t.dim_style(), None);
    }

    let pad = usable_w.saturating_sub(used + right_w);
    if pad > 0 {
        spans.push(Span::raw(" ".repeat(pad)));
    }
    if usable_w >= right_w {
        if let Some(tg) = right_target {
            let rx = area
                .x
                .saturating_add(usable_w.saturating_sub(right_w) as u16);
            hit_map.push(Rect::new(rx, area.y, right_w as u16, 1), tg);
        }
        spans.push(Span::styled(right_txt, right_style));
    }

    frame.render_widget(
        Paragraph::new(Line::from(spans)).style(Style::new().bg(t.bg_canvas)),
        area,
    );
}
