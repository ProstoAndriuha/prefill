use super::*;

pub(crate) fn parse_inline_spans(line: &str, base: Style) -> Vec<Span<'static>> {
    let t = active_theme();
    let inline_code_style = Style::new().fg(t.inline_code_fg).bg(t.bg_pill);
    let math_style = Style::new().fg(t.math_fg);
    let mut spans = Vec::new();
    let mut buf = String::new();
    let mut rest = line;
    let mut bold = false;
    let mut italic = false;

    while !rest.is_empty() {
        if let Some(after) = rest.strip_prefix('`')
            && let Some(end) = after.find('`')
        {
            flush_span(&mut spans, &mut buf, current_style(base, bold, italic));
            let code = &after[..end];
            let style = if bold {
                inline_code_style.add_modifier(Modifier::BOLD)
            } else {
                inline_code_style
            };
            spans.push(Span::styled(code.to_string(), style));
            rest = &after[end + 1..];
            continue;
        }

        // Inline LaTeX math: \(...\) or $...$ (ignoring currency like $100)
        if let Some((expr, next_rest)) = strip_inline_math(rest) {
            flush_span(&mut spans, &mut buf, current_style(base, bold, italic));
            spans.push(Span::styled(render_latex_math(expr), math_style));
            rest = next_rest;
            continue;
        }

        if let Some(after) = rest.strip_prefix("**")
            && (bold || after.contains("**"))
        {
            flush_span(&mut spans, &mut buf, current_style(base, bold, italic));
            bold = !bold;
            rest = after;
            continue;
        }

        if let Some(after) = rest.strip_prefix('*')
            && !after.starts_with('*')
            && (italic || after.contains('*'))
        {
            flush_span(&mut spans, &mut buf, current_style(base, bold, italic));
            italic = !italic;
            rest = after;
            continue;
        }

        let mut chars = rest.chars();
        if let Some(ch) = chars.next() {
            buf.push(ch);
            rest = chars.as_str();
        }
    }

    flush_span(&mut spans, &mut buf, current_style(base, bold, italic));
    if spans.is_empty() && !line.is_empty() {
        spans.push(Span::styled(line.to_string(), Style::new().fg(t.text_dim)));
    }
    spans
}

pub(super) fn strip_inline_math(rest: &str) -> Option<(&str, &str)> {
    if let Some(after) = rest.strip_prefix(r"\(")
        && let Some(end) = after.find(r"\)")
    {
        return Some((&after[..end], &after[end + 2..]));
    }
    if let Some(after) = rest.strip_prefix('$')
        && !after.starts_with('$')
        && !after.starts_with(' ')
        && let Some(end) = after.find('$')
        && end > 0
    {
        let inner = &after[..end];
        if !inner.ends_with(' ') {
            return Some((inner, &after[end + 1..]));
        }
    }
    None
}

pub(super) fn current_style(base: Style, bold: bool, italic: bool) -> Style {
    let mut style = base;
    if bold {
        style = style.add_modifier(Modifier::BOLD);
    }
    if italic {
        style = style.add_modifier(Modifier::ITALIC);
    }
    style
}

pub(super) fn flush_span(spans: &mut Vec<Span<'static>>, buf: &mut String, style: Style) {
    if !buf.is_empty() {
        spans.push(Span::styled(std::mem::take(buf), style));
    }
}
