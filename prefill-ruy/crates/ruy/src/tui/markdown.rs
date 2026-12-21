use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};

const CODE_BG: Color = Color::Indexed(235);
const CODE_BORDER_FG: Color = Color::Indexed(238);
const CODE_LINENO_FG: Color = Color::Indexed(241);
const CODE_COMMENT_FG: Color = Color::Indexed(244);
const CODE_FG: Color = Color::Indexed(252);
const KEYWORD_FG: Color = Color::Indexed(176);
const CODE_FUNC_FG: Color = Color::LightBlue;
const CODE_MACRO_FG: Color = Color::Cyan;
const CODE_ATTR_FG: Color = Color::Yellow;
const INLINE_CODE_FG: Color = Color::Indexed(216);
const INLINE_CODE_BG: Color = Color::Indexed(236);
const QUOTE_BAR_FG: Color = Color::Indexed(141);
const SUB_BULLET_FG: Color = Color::Indexed(37);
const TABLE_BORDER_FG: Color = Color::Indexed(240);
const MAX_H1_UNDERLINE: usize = 48;
const HR_WIDTH: usize = 40;
#[allow(dead_code)]
const DEFAULT_RENDER_WIDTH: usize = 100;
const MIN_TABLE_COL_WIDTH: usize = 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CodeLang {
    Rust,
    JsTs,
    Python,
    Json,
    Toml,
    Shell,
    Go,
    C,
    Yaml,
    Sql,
    Css,
    Html,
    Plain,
}

impl CodeLang {
    fn from_tag(tag: &str) -> Self {
        match tag.trim().to_ascii_lowercase().as_str() {
            "rust" | "rs" => Self::Rust,
            "ts" | "tsx" | "js" | "jsx" | "typescript" | "javascript" => Self::JsTs,
            "py" | "python" => Self::Python,
            "json" | "jsonc" => Self::Json,
            "toml" => Self::Toml,
            "sh" | "bash" | "zsh" | "shell" => Self::Shell,
            "go" | "golang" => Self::Go,
            "c" | "cpp" | "cc" | "cxx" | "h" | "hpp" | "hxx" => Self::C,
            "yaml" | "yml" => Self::Yaml,
            "sql" => Self::Sql,
            "css" | "scss" | "sass" => Self::Css,
            "html" | "htm" | "xml" | "svg" => Self::Html,
            _ => Self::Plain,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TableAlign {
    Left,
    Center,
    Right,
}

/// Renders Markdown into styled ratatui lines using a default viewport width.
///
/// Designed to be streaming-safe: unclosed code fences, backticks, `**`, `*`,
/// `~~`, links, or partial tables never panic and always produce clean output.
#[allow(dead_code)]
pub fn render_markdown(text: &str) -> Vec<Line<'static>> {
    render_markdown_with_width(text, DEFAULT_RENDER_WIDTH)
}

/// Renders Markdown into styled ratatui lines constrained to `max_width` display columns.
///
/// Tables wrap cell contents cleanly inside rounded box borders so lines stay within
/// `max_width`, and horizontal rules / code block bars scale down to fit narrow viewports.
pub fn render_markdown_with_width(text: &str, max_width: usize) -> Vec<Line<'static>> {
    let raw_lines: Vec<&str> = text.split('\n').collect();
    let mut lines: Vec<Line<'static>> = Vec::new();
    let mut i = 0usize;

    while i < raw_lines.len() {
        let raw_line = raw_lines[i];
        let trimmed_start = raw_line.trim_start();

        if let Some(after_fence) = trimmed_start.strip_prefix("```") {
            let lang_tag = after_fence.split_whitespace().next().unwrap_or("");
            let label = if lang_tag.is_empty() {
                "code"
            } else {
                lang_tag
            };
            let lang = CodeLang::from_tag(lang_tag);
            let mut code_lines: Vec<&str> = Vec::new();
            let mut closed = false;
            let mut j = i + 1;
            while j < raw_lines.len() {
                let candidate = raw_lines[j];
                if is_closing_fence(candidate.trim_start()) {
                    closed = true;
                    j += 1;
                    break;
                }
                code_lines.push(candidate);
                j += 1;
            }
            lines.extend(render_code_block(label, lang, &code_lines, closed, max_width));
            i = j;
            continue;
        }

        // Contiguous pipe tables: header row + separator row (+ 0 or more body rows).
        if i + 1 < raw_lines.len()
            && is_table_row(raw_line)
            && let Some(alignments) = parse_table_separator(raw_lines[i + 1])
        {
            let header_cells = split_table_row(raw_line);
            if alignments.len() == header_cells.len() {
                let mut body_rows: Vec<Vec<String>> = Vec::new();
                let mut j = i + 2;
                while j < raw_lines.len() && is_table_row(raw_lines[j]) {
                    body_rows.push(split_table_row(raw_lines[j]));
                    j += 1;
                }
                lines.extend(render_table(
                    &header_cells,
                    &alignments,
                    &body_rows,
                    max_width,
                ));
                i = j;
                continue;
            }
        }

        if is_horizontal_rule(trimmed_start) {
            let hr_width = HR_WIDTH.min(max_width.max(1));
            lines.push(Line::from(Span::styled(
                "─".repeat(hr_width),
                Style::default().fg(Color::DarkGray),
            )));
        } else if let Some(rest) = trimmed_start.strip_prefix("#### ") {
            let style = Style::default()
                .fg(Color::LightBlue)
                .add_modifier(Modifier::BOLD);
            lines.push(Line::from(parse_inline_with_base(rest, style)));
        } else if let Some(rest) = trimmed_start.strip_prefix("### ") {
            let style = Style::default()
                .fg(Color::Yellow)
                .add_modifier(Modifier::BOLD);
            lines.push(Line::from(parse_inline_with_base(rest, style)));
        } else if let Some(rest) = trimmed_start.strip_prefix("## ") {
            let style = Style::default()
                .fg(Color::White)
                .add_modifier(Modifier::BOLD);
            let mut spans = vec![Span::styled("▍ ", Style::default().fg(Color::Cyan))];
            spans.extend(parse_inline_with_base(rest, style));
            lines.push(Line::from(spans));
        } else if let Some(rest) = trimmed_start.strip_prefix("# ") {
            let style = Style::default()
                .fg(Color::Cyan)
                .add_modifier(Modifier::BOLD);
            let heading_spans = parse_inline_with_base(rest, style);
            let max_underline = MAX_H1_UNDERLINE.min(max_width.max(1));
            let heading_len = spans_display_width(&heading_spans).clamp(1, max_underline);
            lines.push(Line::from(heading_spans));
            lines.push(Line::from(Span::styled(
                "━".repeat(heading_len),
                Style::default()
                    .fg(Color::Cyan)
                    .add_modifier(Modifier::DIM),
            )));
        } else if let Some(rest) = strip_blockquote_prefix(trimmed_start) {
            let mut spans = vec![Span::styled("┃ ", Style::default().fg(QUOTE_BAR_FG))];
            spans.extend(parse_inline_with_base(
                rest,
                Style::default().add_modifier(Modifier::ITALIC),
            ));
            lines.push(Line::from(spans));
        } else if let Some((indent, checked, rest)) = strip_task_prefix(raw_line) {
            let mut spans = vec![Span::raw(indent.to_string())];
            if checked {
                spans.push(Span::styled("☑ ", Style::default().fg(Color::Green)));
                spans.extend(parse_inline_with_base(
                    rest,
                    Style::default()
                        .fg(Color::DarkGray)
                        .add_modifier(Modifier::CROSSED_OUT),
                ));
            } else {
                spans.push(Span::styled("☐ ", Style::default().fg(Color::Cyan)));
                spans.extend(parse_inline(rest));
            }
            lines.push(Line::from(spans));
        } else if let Some((indent, rest)) = strip_bullet_prefix(raw_line) {
            let level = indent_level(indent);
            let (bullet, bullet_color) = match level {
                0 => ("• ", Color::Cyan),
                1 => ("◦ ", SUB_BULLET_FG),
                _ => ("▪ ", SUB_BULLET_FG),
            };
            let mut spans = vec![
                Span::raw(indent.to_string()),
                Span::styled(bullet, Style::default().fg(bullet_color)),
            ];
            spans.extend(parse_inline(rest));
            lines.push(Line::from(spans));
        } else if let Some((indent, marker, rest)) = strip_numbered_prefix(raw_line) {
            let mut spans = vec![
                Span::raw(indent.to_string()),
                Span::styled(
                    format!("{marker} "),
                    Style::default()
                        .fg(Color::Cyan)
                        .add_modifier(Modifier::BOLD),
                ),
            ];
            spans.extend(parse_inline(rest));
            lines.push(Line::from(spans));
        } else {
            lines.push(Line::from(parse_inline(raw_line)));
        }

        i += 1;
    }

    lines
}

fn render_code_block(
    label: &str,
    lang: CodeLang,
    code_lines: &[&str],
    closed: bool,
    max_width: usize,
) -> Vec<Line<'static>> {
    let block_width = max_width.max(12);
    let num_digits = code_lines.len().max(1).to_string().len().max(2);
    // Row layout: "│" (1) + " " (1) + lineno (num_digits) + " │ " (3)
    //           + code_content (code_content_width) + " " (1) + "│" (1)
    let overhead = num_digits + 7;
    let code_content_width = block_width.saturating_sub(overhead).max(1);
    let padded_content_width = block_width.saturating_sub(num_digits + 6);

    let border_style = Style::default().fg(CODE_BORDER_FG).bg(CODE_BG);
    let lineno_style = Style::default().fg(CODE_LINENO_FG).bg(CODE_BG);
    let pad_style = Style::default().bg(CODE_BG);

    let mut out = Vec::with_capacity(code_lines.len() + usize::from(closed) + 1);
    out.push(render_code_top_bar(label, block_width));

    let empty_gutter = " ".repeat(num_digits);
    for (idx, raw_line) in code_lines.iter().enumerate() {
        let normalized = raw_line.trim_end_matches('\r').replace('\t', "    ");
        let highlighted = highlight_code_spans(&normalized, lang);
        let wrapped = wrap_code_spans(&highlighted, code_content_width);
        let line_no = idx + 1;

        for (sub_idx, sub_spans) in wrapped.into_iter().enumerate() {
            let gutter_text = if sub_idx == 0 {
                format!(" {line_no:>num_digits$} ")
            } else {
                format!(" {empty_gutter} ")
            };
            let content_w = spans_display_width(&sub_spans);
            let right_pad = padded_content_width.saturating_sub(content_w);

            let mut spans = Vec::with_capacity(sub_spans.len() + 5);
            spans.push(Span::styled("│", border_style));
            spans.push(Span::styled(gutter_text, lineno_style));
            spans.push(Span::styled("│ ", border_style));
            spans.extend(sub_spans);
            if right_pad > 0 {
                spans.push(Span::styled(" ".repeat(right_pad), pad_style));
            }
            spans.push(Span::styled("│", border_style));
            out.push(Line::from(spans));
        }
    }

    if closed {
        out.push(render_code_bottom_bar(block_width));
    }

    out
}

fn truncate_with_ellipsis(s: &str, max_width: usize) -> String {
    if str_display_width(s) <= max_width {
        return s.to_string();
    }
    if max_width == 0 {
        return String::new();
    }
    if max_width == 1 {
        return "…".to_string();
    }
    let target = max_width - 1;
    let mut out = String::new();
    let mut width = 0usize;
    for ch in s.chars() {
        let ch_w = char_display_width(ch);
        if width + ch_w > target {
            break;
        }
        out.push(ch);
        width += ch_w;
    }
    out.push('…');
    out
}

fn render_code_top_bar(label: &str, block_width: usize) -> Line<'static> {
    let prefix = "╭─ ";
    let suffix_char = "╮";
    let border_style = Style::default().fg(CODE_BORDER_FG);
    let label_style = Style::default()
        .fg(Color::Cyan)
        .add_modifier(Modifier::BOLD);

    // Reserve: "╭─ " (3) + " " (1) + "─" (1) + "╮" (1) = 6 columns minimum.
    let max_label_width = block_width.saturating_sub(6);
    let display_label = truncate_with_ellipsis(label, max_label_width);
    let used = 3 + str_display_width(&display_label) + 1 + 1;
    let dashes = block_width.saturating_sub(used);

    Line::from(vec![
        Span::styled(prefix, border_style),
        Span::styled(display_label, label_style),
        Span::styled(format!(" {}{suffix_char}", "─".repeat(dashes)), border_style),
    ])
}

fn render_code_bottom_bar(block_width: usize) -> Line<'static> {
    let dashes = block_width.saturating_sub(2);
    Line::from(Span::styled(
        format!("╰{}╯", "─".repeat(dashes)),
        Style::default().fg(CODE_BORDER_FG),
    ))
}

fn is_closing_fence(trimmed_start: &str) -> bool {
    trimmed_start
        .strip_prefix("```")
        .is_some_and(|rest| rest.trim().is_empty())
}

fn is_horizontal_rule(trimmed: &str) -> bool {
    let trimmed = trimmed.trim_end();
    if trimmed.is_empty() {
        return false;
    }
    let mut marker: Option<char> = None;
    let mut count = 0usize;
    for ch in trimmed.chars() {
        if ch == ' ' || ch == '\t' {
            continue;
        }
        if matches!(ch, '-' | '*' | '_') {
            if let Some(m) = marker {
                if m != ch {
                    return false;
                }
            } else {
                marker = Some(ch);
            }
            count += 1;
        } else {
            return false;
        }
    }
    count >= 3
}

fn is_table_row(line: &str) -> bool {
    let trimmed = line.trim();
    !trimmed.is_empty() && trimmed.contains('|')
}

fn split_table_row(line: &str) -> Vec<String> {
    let mut trimmed = line.trim();
    if let Some(rest) = trimmed.strip_prefix('|') {
        trimmed = rest;
    }
    if trimmed.ends_with('|') && !trimmed.ends_with("\\|") {
        trimmed = &trimmed[..trimmed.len() - 1];
    }

    let mut cells = Vec::new();
    let mut current = String::new();
    let mut chars = trimmed.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\\' && chars.peek() == Some(&'|') {
            current.push('|');
            let _ = chars.next();
        } else if ch == '|' {
            cells.push(current.trim().to_string());
            current.clear();
        } else {
            current.push(ch);
        }
    }
    cells.push(current.trim().to_string());
    cells
}

fn parse_table_separator(line: &str) -> Option<Vec<TableAlign>> {
    if !is_table_row(line) {
        return None;
    }
    let cells = split_table_row(line);
    if cells.is_empty() {
        return None;
    }
    let mut alignments = Vec::with_capacity(cells.len());
    for cell in cells {
        if cell.is_empty() {
            return None;
        }
        let left_colon = cell.starts_with(':');
        let right_colon = cell.ends_with(':');
        let inner = cell
            .strip_prefix(':')
            .unwrap_or(&cell)
            .strip_suffix(':')
            .unwrap_or(cell.strip_prefix(':').unwrap_or(&cell));
        if inner.is_empty() || !inner.chars().all(|c| c == '-') {
            return None;
        }
        let align = match (left_colon, right_colon) {
            (true, true) => TableAlign::Center,
            (false, true) => TableAlign::Right,
            _ => TableAlign::Left,
        };
        alignments.push(align);
    }
    Some(alignments)
}

fn render_table(
    header_cells: &[String],
    alignments: &[TableAlign],
    body_rows: &[Vec<String>],
    max_width: usize,
) -> Vec<Line<'static>> {
    let col_count = header_cells
        .len()
        .max(alignments.len())
        .max(body_rows.iter().map(Vec::len).max().unwrap_or(0))
        .max(1);

    let border_style = Style::default().fg(TABLE_BORDER_FG);
    let header_style = Style::default()
        .fg(Color::Cyan)
        .add_modifier(Modifier::BOLD);

    let mut rendered_header: Vec<Vec<Span<'static>>> = Vec::with_capacity(col_count);
    let mut col_widths = vec![1usize; col_count];

    for (c, width) in col_widths.iter_mut().enumerate().take(col_count) {
        let cell = header_cells.get(c).map(String::as_str).unwrap_or("");
        let spans = parse_inline_with_options(cell, header_style, false);
        *width = (*width).max(spans_display_width(&spans));
        rendered_header.push(spans);
    }

    let mut rendered_body: Vec<Vec<Vec<Span<'static>>>> = Vec::with_capacity(body_rows.len());
    for row in body_rows {
        let mut rendered_row = Vec::with_capacity(col_count);
        for (c, width) in col_widths.iter_mut().enumerate().take(col_count) {
            let cell = row.get(c).map(String::as_str).unwrap_or("");
            let spans = parse_inline_with_options(cell, Style::default(), false);
            *width = (*width).max(spans_display_width(&spans));
            rendered_row.push(spans);
        }
        rendered_body.push(rendered_row);
    }

    // Clamp column widths so total rendered line width (overhead + sum(col_widths)) <= max_width.
    let overhead = 3 * col_count + 1;
    let available_content_width = max_width.saturating_sub(overhead);
    let mut total_width: usize = col_widths.iter().sum();
    if total_width > available_content_width {
        let min_w = if available_content_width >= col_count {
            MIN_TABLE_COL_WIDTH.min(available_content_width / col_count)
        } else {
            1
        };
        while total_width > available_content_width {
            let Some((widest_idx, &widest)) = col_widths
                .iter()
                .enumerate()
                .max_by_key(|&(_, w)| *w)
            else {
                break;
            };
            if widest <= min_w {
                break;
            }
            col_widths[widest_idx] -= 1;
            total_width -= 1;
        }
    }

    let wrapped_header: Vec<Vec<Vec<Span<'static>>>> = rendered_header
        .into_iter()
        .enumerate()
        .map(|(c, spans)| wrap_spans(&spans, col_widths[c]))
        .collect();

    let wrapped_body: Vec<Vec<Vec<Vec<Span<'static>>>>> = rendered_body
        .into_iter()
        .map(|row| {
            row.into_iter()
                .enumerate()
                .map(|(c, spans)| wrap_spans(&spans, col_widths[c]))
                .collect()
        })
        .collect();

    let any_body_multiline = wrapped_body
        .iter()
        .any(|row| row.iter().map(Vec::len).max().unwrap_or(1) > 1);

    let make_border = |left: &str, mid: &str, right: &str| -> Line<'static> {
        let mut buf = String::from(left);
        for (c, &w) in col_widths.iter().enumerate() {
            if c > 0 {
                buf.push_str(mid);
            }
            buf.push_str(&"─".repeat(w + 2));
        }
        buf.push_str(right);
        Line::from(Span::styled(buf, border_style))
    };

    let push_wrapped_row = |out: &mut Vec<Line<'static>>, row: &[Vec<Vec<Span<'static>>>]| {
        let row_height = row.iter().map(Vec::len).max().unwrap_or(1).max(1);
        for sub_line in 0..row_height {
            let mut spans: Vec<Span<'static>> = Vec::new();
            spans.push(Span::styled("│", border_style));
            for (c, cell_lines) in row.iter().enumerate() {
                let w = col_widths[c];
                let cell_spans = cell_lines.get(sub_line).map(Vec::as_slice).unwrap_or(&[]);
                let cell_w = spans_display_width(cell_spans);
                let pad = w.saturating_sub(cell_w);
                let align = alignments.get(c).copied().unwrap_or(TableAlign::Left);
                let (left_pad, right_pad) = match align {
                    TableAlign::Left => (0, pad),
                    TableAlign::Right => (pad, 0),
                    TableAlign::Center => (pad / 2, pad - pad / 2),
                };
                spans.push(Span::raw(" ".repeat(1 + left_pad)));
                spans.extend(cell_spans.iter().cloned());
                spans.push(Span::raw(" ".repeat(right_pad + 1)));
                spans.push(Span::styled("│", border_style));
            }
            out.push(Line::from(spans));
        }
    };

    let mut out = Vec::with_capacity(wrapped_body.len() + 4);
    out.push(make_border("╭", "┬", "╮"));
    push_wrapped_row(&mut out, &wrapped_header);
    out.push(make_border("├", "┼", "┤"));
    for (row_idx, row) in wrapped_body.iter().enumerate() {
        if any_body_multiline && row_idx > 0 {
            out.push(make_border("├", "┼", "┤"));
        }
        push_wrapped_row(&mut out, row);
    }
    out.push(make_border("╰", "┴", "╯"));
    out
}

fn str_display_width(s: &str) -> usize {
    Span::raw(s).width()
}

fn char_display_width(ch: char) -> usize {
    let mut buf = [0u8; 4];
    let s: &str = ch.encode_utf8(&mut buf);
    Span::raw(s).width()
}

fn spans_display_width(spans: &[Span<'_>]) -> usize {
    spans.iter().map(Span::width).sum()
}

enum WrapUnit {
    Word(Vec<(char, Style)>),
    Space(Vec<(char, Style)>),
}

fn push_styled_char(line: &mut Vec<Span<'static>>, ch: char, style: Style) {
    if let Some(last) = line.last_mut()
        && last.style == style
    {
        last.content.to_mut().push(ch);
        return;
    }
    line.push(Span::styled(ch.to_string(), style));
}

fn unit_display_width(chars: &[(char, Style)]) -> usize {
    chars.iter().map(|&(ch, _)| char_display_width(ch)).sum()
}

fn wrap_spans(spans: &[Span<'static>], max_width: usize) -> Vec<Vec<Span<'static>>> {
    if max_width == 0 {
        return vec![spans.to_vec()];
    }

    let mut units: Vec<WrapUnit> = Vec::new();
    let mut cur_word: Vec<(char, Style)> = Vec::new();
    let mut cur_space: Vec<(char, Style)> = Vec::new();

    for span in spans {
        for ch in span.content.chars() {
            if ch.is_whitespace() {
                if !cur_word.is_empty() {
                    units.push(WrapUnit::Word(std::mem::take(&mut cur_word)));
                }
                cur_space.push((ch, span.style));
            } else {
                if !cur_space.is_empty() {
                    units.push(WrapUnit::Space(std::mem::take(&mut cur_space)));
                }
                cur_word.push((ch, span.style));
            }
        }
    }
    if !cur_word.is_empty() {
        units.push(WrapUnit::Word(cur_word));
    } else if !cur_space.is_empty() {
        units.push(WrapUnit::Space(cur_space));
    }

    let mut lines: Vec<Vec<Span<'static>>> = Vec::new();
    let mut current_line: Vec<Span<'static>> = Vec::new();
    let mut current_width = 0usize;
    let mut pending_space: Vec<(char, Style)> = Vec::new();

    for unit in units {
        match unit {
            WrapUnit::Space(ws) => {
                if current_width > 0 {
                    pending_space.extend(ws);
                }
            }
            WrapUnit::Word(word) => {
                let word_w = unit_display_width(&word);
                let space_w = unit_display_width(&pending_space);

                if current_width > 0 && current_width + space_w + word_w <= max_width {
                    for (ch, style) in pending_space.drain(..) {
                        push_styled_char(&mut current_line, ch, style);
                    }
                    current_width += space_w;
                    for (ch, style) in word {
                        push_styled_char(&mut current_line, ch, style);
                    }
                    current_width += word_w;
                } else if current_width == 0 && word_w <= max_width {
                    pending_space.clear();
                    for (ch, style) in word {
                        push_styled_char(&mut current_line, ch, style);
                    }
                    current_width = word_w;
                } else {
                    if current_width > 0 {
                        lines.push(std::mem::take(&mut current_line));
                        current_width = 0;
                    }
                    pending_space.clear();
                    if word_w <= max_width {
                        for (ch, style) in word {
                            push_styled_char(&mut current_line, ch, style);
                        }
                        current_width = word_w;
                    } else {
                        for (ch, style) in word {
                            let ch_w = char_display_width(ch);
                            if current_width > 0 && current_width + ch_w > max_width {
                                lines.push(std::mem::take(&mut current_line));
                                current_width = 0;
                            }
                            push_styled_char(&mut current_line, ch, style);
                            current_width += ch_w;
                        }
                    }
                }
            }
        }
    }

    if !current_line.is_empty() || lines.is_empty() {
        lines.push(current_line);
    }

    lines
}

fn wrap_code_spans(spans: &[Span<'static>], max_width: usize) -> Vec<Vec<Span<'static>>> {
    if max_width == 0 {
        return vec![spans.to_vec()];
    }

    let mut units: Vec<WrapUnit> = Vec::new();
    let mut cur_word: Vec<(char, Style)> = Vec::new();
    let mut cur_space: Vec<(char, Style)> = Vec::new();

    for span in spans {
        for ch in span.content.chars() {
            if ch.is_whitespace() {
                if !cur_word.is_empty() {
                    units.push(WrapUnit::Word(std::mem::take(&mut cur_word)));
                }
                cur_space.push((ch, span.style));
            } else {
                if !cur_space.is_empty() {
                    units.push(WrapUnit::Space(std::mem::take(&mut cur_space)));
                }
                cur_word.push((ch, span.style));
            }
        }
    }
    if !cur_word.is_empty() {
        units.push(WrapUnit::Word(cur_word));
    } else if !cur_space.is_empty() {
        units.push(WrapUnit::Space(cur_space));
    }

    if units.is_empty() {
        return vec![Vec::new()];
    }

    let mut lines: Vec<Vec<Span<'static>>> = Vec::new();
    let mut current_line: Vec<Span<'static>> = Vec::new();
    let mut current_width = 0usize;
    let mut pending_space: Vec<(char, Style)> = Vec::new();
    let mut is_leading = true;

    for unit in units {
        match unit {
            WrapUnit::Space(ws) => {
                if is_leading && current_width == 0 {
                    for (ch, style) in ws {
                        let ch_w = char_display_width(ch);
                        if current_width > 0 && current_width + ch_w > max_width {
                            lines.push(std::mem::take(&mut current_line));
                            current_width = 0;
                        }
                        push_styled_char(&mut current_line, ch, style);
                        current_width += ch_w;
                    }
                } else if current_width > 0 {
                    pending_space.extend(ws);
                }
            }
            WrapUnit::Word(word) => {
                is_leading = false;
                let word_w = unit_display_width(&word);
                let space_w = unit_display_width(&pending_space);

                if current_width > 0 && current_width + space_w + word_w <= max_width {
                    for (ch, style) in pending_space.drain(..) {
                        push_styled_char(&mut current_line, ch, style);
                    }
                    current_width += space_w;
                    for (ch, style) in word {
                        push_styled_char(&mut current_line, ch, style);
                    }
                    current_width += word_w;
                } else if current_width == 0 && word_w <= max_width {
                    pending_space.clear();
                    for (ch, style) in word {
                        push_styled_char(&mut current_line, ch, style);
                    }
                    current_width = word_w;
                } else {
                    if current_width > 0 {
                        lines.push(std::mem::take(&mut current_line));
                        current_width = 0;
                    }
                    pending_space.clear();
                    if word_w <= max_width {
                        for (ch, style) in word {
                            push_styled_char(&mut current_line, ch, style);
                        }
                        current_width = word_w;
                    } else {
                        for (ch, style) in word {
                            let ch_w = char_display_width(ch);
                            if current_width > 0 && current_width + ch_w > max_width {
                                lines.push(std::mem::take(&mut current_line));
                                current_width = 0;
                            }
                            push_styled_char(&mut current_line, ch, style);
                            current_width += ch_w;
                        }
                    }
                }
            }
        }
    }

    if !current_line.is_empty() || lines.is_empty() {
        lines.push(current_line);
    }

    lines
}

fn strip_blockquote_prefix(trimmed_start: &str) -> Option<&str> {
    if let Some(after) = trimmed_start.strip_prefix("> ") {
        Some(after)
    } else if trimmed_start == ">" {
        Some("")
    } else {
        None
    }
}

fn strip_task_prefix(line: &str) -> Option<(&str, bool, &str)> {
    let indent_len = line.len() - line.trim_start().len();
    let indent = &line[..indent_len];
    let rest = &line[indent_len..];
    let after_bullet = rest
        .strip_prefix("- ")
        .or_else(|| rest.strip_prefix("* "))
        .or_else(|| rest.strip_prefix("+ "))?;
    if let Some(item) = after_bullet
        .strip_prefix("[x] ")
        .or_else(|| after_bullet.strip_prefix("[X] "))
    {
        Some((indent, true, item))
    } else if let Some(item) = after_bullet.strip_prefix("[ ] ") {
        Some((indent, false, item))
    } else {
        None
    }
}

fn strip_bullet_prefix(line: &str) -> Option<(&str, &str)> {
    let indent_len = line.len() - line.trim_start().len();
    let indent = &line[..indent_len];
    let rest = &line[indent_len..];
    rest.strip_prefix("- ")
        .or_else(|| rest.strip_prefix("* "))
        .or_else(|| rest.strip_prefix("+ "))
        .map(|after| (indent, after))
}

fn indent_level(indent: &str) -> usize {
    let spaces: usize = indent
        .chars()
        .map(|ch| if ch == '\t' { 2 } else { 1 })
        .sum();
    spaces / 2
}

fn strip_numbered_prefix(line: &str) -> Option<(&str, &str, &str)> {
    let indent_len = line.len() - line.trim_start().len();
    let indent = &line[..indent_len];
    let rest = &line[indent_len..];
    let digit_end = rest
        .char_indices()
        .take_while(|(_, ch)| ch.is_ascii_digit())
        .last()
        .map(|(idx, ch)| idx + ch.len_utf8())?;
    let after_digits = &rest[digit_end..];
    let after_marker = after_digits.strip_prefix(". ")?;
    let marker = &rest[..digit_end + 1];
    Some((indent, marker, after_marker))
}

fn parse_inline(text: &str) -> Vec<Span<'static>> {
    parse_inline_with_base(text, Style::default())
}

fn parse_inline_with_base(text: &str, base: Style) -> Vec<Span<'static>> {
    parse_inline_with_options(text, base, true)
}

fn parse_inline_with_options(
    text: &str,
    base: Style,
    pad_inline_code: bool,
) -> Vec<Span<'static>> {
    let mut spans: Vec<Span<'static>> = Vec::new();
    let mut buf = String::new();
    let mut idx = 0usize;
    let bytes = text.as_bytes();

    let flush = |buf: &mut String, spans: &mut Vec<Span<'static>>| {
        if !buf.is_empty() {
            spans.push(Span::styled(std::mem::take(buf), base));
        }
    };

    while idx < bytes.len() {
        let rest = &text[idx..];

        // Inline code pill: `...`
        if let Some(after_tick) = rest.strip_prefix('`') {
            if let Some(close_rel) = after_tick.find('`') {
                let code_content = &after_tick[..close_rel];
                if !code_content.is_empty() {
                    flush(&mut buf, &mut spans);
                    let style = base.fg(INLINE_CODE_FG).bg(INLINE_CODE_BG);
                    let content = if pad_inline_code {
                        format!(" {code_content} ")
                    } else {
                        code_content.to_string()
                    };
                    spans.push(Span::styled(content, style));
                    idx += 1 + close_rel + 1;
                    continue;
                }
                buf.push_str("``");
                idx += 2;
                continue;
            }
            buf.push('`');
            idx += 1;
            continue;
        }

        // Markdown link: [label](url)
        if rest.starts_with('[')
            && let Some((label, url, consumed)) = parse_link(rest)
        {
            flush(&mut buf, &mut spans);
            let link_style = base.fg(Color::Cyan).add_modifier(Modifier::UNDERLINED);
            let url_style = base.fg(Color::DarkGray);
            spans.push(Span::styled(label.to_string(), link_style));
            spans.push(Span::styled(format!(" ({url})"), url_style));
            idx += consumed;
            continue;
        }

        // Bold + Italic: ***...***
        if let Some(after_stars) = rest.strip_prefix("***") {
            if let Some(close_rel) = after_stars.find("***") {
                let content = &after_stars[..close_rel];
                if !content.is_empty() {
                    flush(&mut buf, &mut spans);
                    let fg = base.fg.unwrap_or(Color::White);
                    let style = base.fg(fg).add_modifier(Modifier::BOLD | Modifier::ITALIC);
                    spans.extend(parse_inline_with_options(content, style, pad_inline_code));
                    idx += 3 + close_rel + 3;
                    continue;
                }
            }
            buf.push_str("***");
            idx += 3;
            continue;
        }

        // Bold: **...**
        if let Some(after_stars) = rest.strip_prefix("**") {
            if let Some(close_rel) = after_stars.find("**") {
                let bold_content = &after_stars[..close_rel];
                if !bold_content.is_empty() {
                    flush(&mut buf, &mut spans);
                    let fg = base.fg.unwrap_or(Color::White);
                    let style = base.fg(fg).add_modifier(Modifier::BOLD);
                    spans.extend(parse_inline_with_options(
                        bold_content,
                        style,
                        pad_inline_code,
                    ));
                    idx += 2 + close_rel + 2;
                    continue;
                }
            }
            buf.push_str("**");
            idx += 2;
            continue;
        }

        // Strikethrough: ~~...~~
        if let Some(after_tilde) = rest.strip_prefix("~~") {
            if let Some(close_rel) = after_tilde.find("~~") {
                let content = &after_tilde[..close_rel];
                if !content.is_empty() {
                    flush(&mut buf, &mut spans);
                    let style = base.fg(Color::DarkGray).add_modifier(Modifier::CROSSED_OUT);
                    spans.extend(parse_inline_with_options(content, style, pad_inline_code));
                    idx += 2 + close_rel + 2;
                    continue;
                }
            }
            buf.push_str("~~");
            idx += 2;
            continue;
        }

        // Italic: *...*
        if let Some(after_star) = rest.strip_prefix('*') {
            if let Some(close_rel) = after_star.find('*') {
                let italic_content = &after_star[..close_rel];
                if !italic_content.is_empty() {
                    flush(&mut buf, &mut spans);
                    let style = base.add_modifier(Modifier::ITALIC);
                    spans.extend(parse_inline_with_options(
                        italic_content,
                        style,
                        pad_inline_code,
                    ));
                    idx += 1 + close_rel + 1;
                    continue;
                }
            }
            buf.push('*');
            idx += 1;
            continue;
        }

        let Some(ch) = rest.chars().next() else {
            break;
        };
        buf.push(ch);
        idx += ch.len_utf8();
    }

    flush(&mut buf, &mut spans);
    spans
}

fn parse_link(rest: &str) -> Option<(&str, &str, usize)> {
    let after_open = rest.strip_prefix('[')?;
    let label_end = after_open.find(']')?;
    let label = &after_open[..label_end];
    if label.is_empty() {
        return None;
    }
    let after_bracket = &after_open[label_end + 1..];
    let after_paren = after_bracket.strip_prefix('(')?;
    let mut depth = 1usize;
    let mut url_end = None;
    for (i, ch) in after_paren.char_indices() {
        match ch {
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 {
                    url_end = Some(i);
                    break;
                }
            }
            _ => {}
        }
    }
    let url_end = url_end?;
    let url = &after_paren[..url_end];
    if url.is_empty() {
        return None;
    }
    // '[' + label + ']' + '(' + url + ')'
    let consumed = 1 + label_end + 1 + 1 + url_end + 1;
    Some((label, url, consumed))
}

fn highlight_code_spans(line: &str, lang: CodeLang) -> Vec<Span<'static>> {
    let default_style = Style::default().fg(CODE_FG).bg(CODE_BG);
    if lang == CodeLang::Plain {
        return vec![Span::styled(line.to_string(), default_style)];
    }

    let comment_style = Style::default()
        .fg(CODE_COMMENT_FG)
        .bg(CODE_BG)
        .add_modifier(Modifier::ITALIC);
    let string_style = Style::default().fg(Color::Green).bg(CODE_BG);
    let number_style = Style::default().fg(Color::Yellow).bg(CODE_BG);
    let keyword_style = Style::default()
        .fg(KEYWORD_FG)
        .bg(CODE_BG)
        .add_modifier(Modifier::BOLD);
    let type_style = Style::default().fg(Color::Cyan).bg(CODE_BG);
    let key_style = Style::default().fg(Color::Yellow).bg(CODE_BG);
    let func_style = Style::default().fg(CODE_FUNC_FG).bg(CODE_BG);
    let macro_style = Style::default().fg(CODE_MACRO_FG).bg(CODE_BG);
    let attr_style = Style::default()
        .fg(CODE_ATTR_FG)
        .bg(CODE_BG)
        .add_modifier(Modifier::DIM);

    let mut spans: Vec<Span<'static>> = Vec::new();
    let mut idx = 0usize;

    while idx < line.len() {
        let rest = &line[idx..];

        // HTML/XML comments
        if lang == CodeLang::Html && rest.starts_with("<!--") {
            let end_rel = scan_html_comment(rest);
            spans.push(Span::styled(rest[..end_rel].to_string(), comment_style));
            idx += end_rel;
            continue;
        }

        // Block comments (single-line scan)
        if matches!(
            lang,
            CodeLang::Rust | CodeLang::JsTs | CodeLang::Go | CodeLang::C | CodeLang::Css | CodeLang::Json
        ) && rest.starts_with("/*")
        {
            let end_rel = scan_block_comment(rest);
            spans.push(Span::styled(rest[..end_rel].to_string(), comment_style));
            idx += end_rel;
            continue;
        }

        // Line comments
        if matches!(
            lang,
            CodeLang::Rust | CodeLang::JsTs | CodeLang::Go | CodeLang::C | CodeLang::Json
        ) && rest.starts_with("//")
        {
            spans.push(Span::styled(rest.to_string(), comment_style));
            break;
        }
        if lang == CodeLang::Sql && rest.starts_with("--") {
            spans.push(Span::styled(rest.to_string(), comment_style));
            break;
        }

        // Rust attributes: #[...] or #![...]
        if lang == CodeLang::Rust && (rest.starts_with("#[") || rest.starts_with("#![")) {
            let end_rel = scan_rust_attribute(rest);
            spans.push(Span::styled(rest[..end_rel].to_string(), attr_style));
            idx += end_rel;
            continue;
        }

        // Hash comments
        if matches!(
            lang,
            CodeLang::Python | CodeLang::Toml | CodeLang::Shell | CodeLang::Yaml
        ) && rest.starts_with('#')
        {
            spans.push(Span::styled(rest.to_string(), comment_style));
            break;
        }

        // C/C++ preprocessor directives (#include, #define, ...)
        if lang == CodeLang::C && rest.starts_with('#') {
            let after_hash = &rest[1..];
            let trimmed_rel = after_hash.len() - after_hash.trim_start().len();
            let ident_end = scan_ident(&after_hash[trimmed_rel..]);
            if ident_end > 0 {
                let end_rel = 1 + trimmed_rel + ident_end;
                spans.push(Span::styled(rest[..end_rel].to_string(), attr_style));
                idx += end_rel;
                continue;
            }
        }

        // CSS hex color literals (#fff, #1a2b3c)
        if lang == CodeLang::Css
            && rest.starts_with('#')
            && let Some(end_rel) = scan_hex_color(rest)
        {
            spans.push(Span::styled(rest[..end_rel].to_string(), number_style));
            idx += end_rel;
            continue;
        }

        // Decorators (@dec) and CSS at-rules (@media)
        if rest.starts_with('@')
            && matches!(lang, CodeLang::Python | CodeLang::JsTs | CodeLang::Css)
            && is_number_boundary(line, idx)
        {
            let ident_end = scan_ident(&rest[1..]);
            if ident_end > 0 {
                let end_rel = 1 + ident_end;
                let style = if lang == CodeLang::Css {
                    keyword_style
                } else {
                    attr_style
                };
                spans.push(Span::styled(rest[..end_rel].to_string(), style));
                idx += end_rel;
                continue;
            }
        }

        // HTML/XML opening and closing tag names
        if lang == CodeLang::Html && rest.starts_with('<') {
            let prefix_len = if rest.starts_with("</") || rest.starts_with("<!") {
                2
            } else {
                1
            };
            let after = &rest[prefix_len..];
            let tag_end = scan_html_tag_name(after);
            if tag_end > 0 {
                spans.push(Span::styled(rest[..prefix_len].to_string(), default_style));
                spans.push(Span::styled(
                    after[..tag_end].to_string(),
                    keyword_style,
                ));
                idx += prefix_len + tag_end;
                continue;
            }
        }

        let Some(ch) = rest.chars().next() else {
            break;
        };

        // Rust char literal (skip lifetimes like 'a so they don't consume the line)
        if lang == CodeLang::Rust
            && ch == '\''
            && let Some(end_rel) = scan_rust_char_literal(rest)
        {
            spans.push(Span::styled(rest[..end_rel].to_string(), string_style));
            idx += end_rel;
            continue;
        }

        // Quoted strings ("...", '...' where applicable, and `...` for JS/TS/Go)
        if ch == '"'
            || (ch == '\''
                && matches!(
                    lang,
                    CodeLang::JsTs
                        | CodeLang::Python
                        | CodeLang::Toml
                        | CodeLang::Shell
                        | CodeLang::Go
                        | CodeLang::C
                        | CodeLang::Yaml
                        | CodeLang::Sql
                        | CodeLang::Css
                        | CodeLang::Html
                ))
            || (ch == '`' && matches!(lang, CodeLang::JsTs | CodeLang::Go))
        {
            let end_rel = scan_quoted_string(rest, ch);
            let literal = &rest[..end_rel];
            let style = if lang == CodeLang::Json && ch == '"' {
                let after = rest[end_rel..].trim_start();
                if after.starts_with(':') {
                    key_style
                } else {
                    string_style
                }
            } else {
                string_style
            };
            spans.push(Span::styled(literal.to_string(), style));
            idx += end_rel;
            continue;
        }

        // Numbers
        if ch.is_ascii_digit() && is_number_boundary(line, idx) {
            let end_rel = scan_number(rest);
            spans.push(Span::styled(rest[..end_rel].to_string(), number_style));
            idx += end_rel;
            continue;
        }

        // Identifiers / keywords / macros / types / keys / function calls
        if ch.is_ascii_alphabetic() || ch == '_' {
            let end_rel = scan_ident(rest);
            let ident = &rest[..end_rel];
            let raw_after = &rest[end_rel..];
            let after = raw_after.trim_start();

            if lang == CodeLang::Rust
                && raw_after.starts_with('!')
                && !raw_after[1..].starts_with('=')
            {
                spans.push(Span::styled(rest[..end_rel + 1].to_string(), macro_style));
                idx += end_rel + 1;
                continue;
            }

            let is_yaml_key = lang == CodeLang::Yaml
                && after.starts_with(':')
                && (after.len() == 1 || after.as_bytes()[1].is_ascii_whitespace());

            let style = if is_keyword(lang, ident) {
                keyword_style
            } else if is_yaml_key
                || ((lang == CodeLang::Toml || lang == CodeLang::Html) && after.starts_with('='))
            {
                key_style
            } else if lang == CodeLang::Css && after.starts_with(':') {
                func_style
            } else if is_builtin_type_ident(lang, ident) {
                type_style
            } else if after.starts_with('(') {
                func_style
            } else if is_uppercase_type_ident(lang, ident) {
                type_style
            } else {
                default_style
            };
            spans.push(Span::styled(ident.to_string(), style));
            idx += end_rel;
            continue;
        }

        // Accumulate plain punctuation/whitespace
        let start = idx;
        idx += ch.len_utf8();
        while idx < line.len() {
            let next_rest = &line[idx..];
            if is_code_token_start(next_rest, lang) {
                break;
            }
            let Some(next_ch) = next_rest.chars().next() else {
                break;
            };
            idx += next_ch.len_utf8();
        }
        spans.push(Span::styled(line[start..idx].to_string(), default_style));
    }

    spans
}

fn is_code_token_start(rest: &str, lang: CodeLang) -> bool {
    if lang == CodeLang::Html && (rest.starts_with("<!--") || rest.starts_with('<')) {
        return true;
    }
    if matches!(
        lang,
        CodeLang::Rust | CodeLang::JsTs | CodeLang::Go | CodeLang::C | CodeLang::Css | CodeLang::Json
    ) && rest.starts_with("/*")
    {
        return true;
    }
    if matches!(
        lang,
        CodeLang::Rust | CodeLang::JsTs | CodeLang::Go | CodeLang::C | CodeLang::Json
    ) && rest.starts_with("//")
    {
        return true;
    }
    if lang == CodeLang::Sql && rest.starts_with("--") {
        return true;
    }
    if lang == CodeLang::Rust && (rest.starts_with("#[") || rest.starts_with("#![")) {
        return true;
    }
    if matches!(
        lang,
        CodeLang::Python | CodeLang::Toml | CodeLang::Shell | CodeLang::Yaml | CodeLang::C | CodeLang::Css
    ) && rest.starts_with('#')
    {
        return true;
    }
    if matches!(lang, CodeLang::Python | CodeLang::JsTs | CodeLang::Css) && rest.starts_with('@') {
        return true;
    }
    let Some(next_ch) = rest.chars().next() else {
        return false;
    };
    next_ch == '"'
        || (next_ch == '\''
            && matches!(
                lang,
                CodeLang::Rust
                    | CodeLang::JsTs
                    | CodeLang::Python
                    | CodeLang::Toml
                    | CodeLang::Shell
                    | CodeLang::Go
                    | CodeLang::C
                    | CodeLang::Yaml
                    | CodeLang::Sql
                    | CodeLang::Css
                    | CodeLang::Html
            ))
        || (next_ch == '`' && matches!(lang, CodeLang::JsTs | CodeLang::Go))
        || next_ch.is_ascii_digit()
        || next_ch.is_ascii_alphabetic()
        || next_ch == '_'
}

fn scan_block_comment(s: &str) -> usize {
    if let Some(close) = s[2..].find("*/") {
        2 + close + 2
    } else {
        s.len()
    }
}

fn scan_html_comment(s: &str) -> usize {
    if let Some(close) = s[4..].find("-->") {
        4 + close + 3
    } else {
        s.len()
    }
}

fn scan_rust_attribute(s: &str) -> usize {
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;
    for (idx, ch) in s.char_indices() {
        if in_string {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        match ch {
            '"' => in_string = true,
            '[' => depth += 1,
            ']' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return idx + ch.len_utf8();
                }
            }
            _ => {}
        }
    }
    s.len()
}

fn scan_hex_color(s: &str) -> Option<usize> {
    let after = s.strip_prefix('#')?;
    let len = after
        .chars()
        .take_while(|ch| ch.is_ascii_hexdigit())
        .count();
    if matches!(len, 3 | 4 | 6 | 8) {
        Some(1 + len)
    } else {
        None
    }
}

fn scan_html_tag_name(s: &str) -> usize {
    let mut end = 0usize;
    for (idx, ch) in s.char_indices() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | ':') {
            end = idx + ch.len_utf8();
        } else {
            break;
        }
    }
    end
}

fn scan_rust_char_literal(s: &str) -> Option<usize> {
    let mut chars = s.char_indices();
    let (_, open) = chars.next()?;
    if open != '\'' {
        return None;
    }
    let (_, first) = chars.next()?;
    if first == '\\' {
        let _ = chars.next()?;
        let (close_idx, close) = chars.next()?;
        if close == '\'' {
            return Some(close_idx + close.len_utf8());
        }
        None
    } else {
        let (close_idx, close) = chars.next()?;
        if close == '\'' {
            return Some(close_idx + close.len_utf8());
        }
        None
    }
}

fn scan_quoted_string(s: &str, quote: char) -> usize {
    let mut escaped = false;
    let mut chars = s.char_indices();
    let _ = chars.next(); // skip opening quote
    for (idx, ch) in chars {
        if escaped {
            escaped = false;
            continue;
        }
        if ch == '\\' {
            escaped = true;
            continue;
        }
        if ch == quote {
            return idx + ch.len_utf8();
        }
    }
    s.len()
}

fn is_number_boundary(line: &str, idx: usize) -> bool {
    if idx == 0 {
        return true;
    }
    line[..idx]
        .chars()
        .next_back()
        .is_none_or(|prev| !prev.is_ascii_alphanumeric() && prev != '_')
}

fn scan_number(s: &str) -> usize {
    let mut end = 0usize;
    for (idx, ch) in s.char_indices() {
        if ch.is_ascii_alphanumeric() || ch == '.' || ch == '_' {
            end = idx + ch.len_utf8();
        } else {
            break;
        }
    }
    end
}

fn scan_ident(s: &str) -> usize {
    let mut end = 0usize;
    for (idx, ch) in s.char_indices() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            end = idx + ch.len_utf8();
        } else {
            break;
        }
    }
    end
}

fn is_builtin_type_ident(lang: CodeLang, ident: &str) -> bool {
    if !matches!(
        lang,
        CodeLang::Rust | CodeLang::JsTs | CodeLang::Python | CodeLang::Go | CodeLang::C
    ) {
        return false;
    }
    matches!(
        ident,
        "String"
            | "str"
            | "Option"
            | "Result"
            | "Vec"
            | "HashMap"
            | "HashSet"
            | "Box"
            | "Arc"
            | "Rc"
            | "Self"
            | "usize"
            | "isize"
            | "u8"
            | "u16"
            | "u32"
            | "u64"
            | "i8"
            | "i16"
            | "i32"
            | "i64"
            | "f32"
            | "f64"
            | "bool"
            | "Promise"
            | "Array"
            | "Record"
            | "Map"
            | "Set"
            | "dict"
            | "list"
            | "tuple"
            | "int"
            | "float"
            | "string"
            | "byte"
            | "rune"
            | "error"
            | "any"
            | "int8"
            | "int16"
            | "int32"
            | "int64"
            | "uint"
            | "uint8"
            | "uint16"
            | "uint32"
            | "uint64"
            | "float32"
            | "float64"
            | "char"
            | "double"
            | "void"
            | "size_t"
            | "ssize_t"
            | "int32_t"
            | "uint32_t"
            | "int64_t"
            | "uint64_t"
    )
}

fn is_uppercase_type_ident(lang: CodeLang, ident: &str) -> bool {
    matches!(
        lang,
        CodeLang::Rust | CodeLang::JsTs | CodeLang::Python | CodeLang::Go | CodeLang::C
    ) && ident
        .chars()
        .next()
        .is_some_and(|ch| ch.is_ascii_uppercase())
}

fn is_keyword(lang: CodeLang, ident: &str) -> bool {
    match lang {
        CodeLang::Rust => matches!(
            ident,
            "fn" | "let"
                | "mut"
                | "pub"
                | "struct"
                | "enum"
                | "impl"
                | "trait"
                | "use"
                | "mod"
                | "match"
                | "if"
                | "else"
                | "for"
                | "while"
                | "loop"
                | "return"
                | "async"
                | "await"
                | "where"
                | "const"
                | "static"
                | "type"
                | "ref"
                | "move"
                | "in"
                | "as"
                | "crate"
                | "self"
                | "super"
                | "true"
                | "false"
        ),
        CodeLang::JsTs => matches!(
            ident,
            "function"
                | "const"
                | "let"
                | "var"
                | "return"
                | "if"
                | "else"
                | "for"
                | "while"
                | "switch"
                | "case"
                | "break"
                | "import"
                | "export"
                | "from"
                | "default"
                | "class"
                | "interface"
                | "type"
                | "async"
                | "await"
                | "try"
                | "catch"
                | "throw"
                | "new"
                | "true"
                | "false"
                | "null"
                | "undefined"
        ),
        CodeLang::Python => matches!(
            ident,
            "def" | "class"
                | "return"
                | "if"
                | "elif"
                | "else"
                | "for"
                | "while"
                | "in"
                | "import"
                | "from"
                | "as"
                | "try"
                | "except"
                | "finally"
                | "with"
                | "pass"
                | "async"
                | "await"
                | "lambda"
                | "True"
                | "False"
                | "None"
                | "and"
                | "or"
                | "not"
        ),
        CodeLang::Json => matches!(ident, "true" | "false" | "null"),
        CodeLang::Toml => matches!(ident, "true" | "false"),
        CodeLang::Yaml => matches!(ident, "true" | "false" | "null" | "yes" | "no" | "on" | "off"),
        CodeLang::Shell => matches!(
            ident,
            "if" | "then"
                | "else"
                | "elif"
                | "fi"
                | "for"
                | "do"
                | "done"
                | "while"
                | "case"
                | "esac"
                | "function"
                | "export"
                | "local"
                | "return"
                | "exit"
                | "echo"
                | "cd"
                | "true"
                | "false"
        ),
        CodeLang::Go => matches!(
            ident,
            "package"
                | "import"
                | "func"
                | "return"
                | "var"
                | "const"
                | "type"
                | "struct"
                | "interface"
                | "map"
                | "chan"
                | "go"
                | "defer"
                | "select"
                | "if"
                | "else"
                | "for"
                | "range"
                | "switch"
                | "case"
                | "default"
                | "break"
                | "continue"
                | "fallthrough"
                | "true"
                | "false"
                | "nil"
        ),
        CodeLang::C => matches!(
            ident,
            "if" | "else"
                | "for"
                | "while"
                | "do"
                | "switch"
                | "case"
                | "default"
                | "break"
                | "continue"
                | "return"
                | "struct"
                | "union"
                | "enum"
                | "typedef"
                | "class"
                | "namespace"
                | "template"
                | "typename"
                | "public"
                | "private"
                | "protected"
                | "virtual"
                | "override"
                | "const"
                | "static"
                | "extern"
                | "inline"
                | "auto"
                | "sizeof"
                | "new"
                | "delete"
                | "true"
                | "false"
                | "nullptr"
                | "NULL"
        ),
        CodeLang::Sql => {
            let lower = ident.to_ascii_lowercase();
            matches!(
                lower.as_str(),
                "select"
                    | "from"
                    | "where"
                    | "join"
                    | "inner"
                    | "left"
                    | "right"
                    | "outer"
                    | "on"
                    | "and"
                    | "or"
                    | "not"
                    | "in"
                    | "is"
                    | "null"
                    | "as"
                    | "order"
                    | "by"
                    | "group"
                    | "having"
                    | "limit"
                    | "offset"
                    | "insert"
                    | "into"
                    | "values"
                    | "update"
                    | "set"
                    | "delete"
                    | "create"
                    | "table"
                    | "drop"
                    | "alter"
                    | "index"
                    | "primary"
                    | "key"
                    | "distinct"
                    | "union"
                    | "case"
                    | "when"
                    | "then"
                    | "else"
                    | "end"
                    | "true"
                    | "false"
            )
        }
        CodeLang::Css => matches!(ident, "important" | "none" | "auto" | "inherit" | "initial"),
        CodeLang::Html | CodeLang::Plain => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line_text(line: &Line<'_>) -> String {
        line.spans.iter().map(|s| s.content.as_ref()).collect()
    }

    #[test]
    fn renders_headings_with_styles_and_h1_underline() {
        let md = "# Title\n## Subtitle\n### Section\n#### Detail";
        let lines = render_markdown(md);
        assert_eq!(lines.len(), 5);

        assert_eq!(line_text(&lines[0]), "Title");
        assert_eq!(lines[0].spans[0].style.fg, Some(Color::Cyan));
        assert!(lines[0].spans[0].style.add_modifier.contains(Modifier::BOLD));
        assert_eq!(line_text(&lines[1]), "━━━━━");

        assert_eq!(line_text(&lines[2]), "▍ Subtitle");
        assert_eq!(lines[2].spans[0].style.fg, Some(Color::Cyan));
        assert_eq!(lines[2].spans[1].style.fg, Some(Color::White));
        assert!(lines[2].spans[1].style.add_modifier.contains(Modifier::BOLD));

        assert_eq!(line_text(&lines[3]), "Section");
        assert_eq!(lines[3].spans[0].style.fg, Some(Color::Yellow));
        assert!(lines[3].spans[0].style.add_modifier.contains(Modifier::BOLD));

        assert_eq!(line_text(&lines[4]), "Detail");
        assert_eq!(lines[4].spans[0].style.fg, Some(Color::LightBlue));
        assert!(lines[4].spans[0].style.add_modifier.contains(Modifier::BOLD));

        // H1 underline is capped at 48 chars.
        let long_h1 = format!("# {}", "A".repeat(80));
        let long_lines = render_markdown(&long_h1);
        assert_eq!(line_text(&long_lines[1]).chars().count(), 48);
    }

    #[test]
    fn renders_markdown_tables_with_box_drawing() {
        let md = "| Name | Score | Status |\n| :--- | :---: | ---: |\n| Alice | 95 | `ok` |\n| Bob | 7 | café |";
        let lines = render_markdown(md);
        assert_eq!(lines.len(), 6);

        assert_eq!(line_text(&lines[0]), "╭───────┬───────┬────────╮");
        assert_eq!(line_text(&lines[1]), "│ Name  │ Score │ Status │");
        assert_eq!(line_text(&lines[2]), "├───────┼───────┼────────┤");
        // Inline code pills inside table cells omit extra padding spaces.
        assert_eq!(line_text(&lines[3]), "│ Alice │  95   │     ok │");
        assert_eq!(line_text(&lines[4]), "│ Bob   │   7   │   café │");
        assert_eq!(line_text(&lines[5]), "╰───────┴───────┴────────╯");

        assert_eq!(lines[0].spans[0].style.fg, Some(TABLE_BORDER_FG));
        assert_eq!(lines[2].spans[0].style.fg, Some(TABLE_BORDER_FG));
        // Header cells are bold cyan.
        assert!(lines[1]
            .spans
            .iter()
            .any(|s| s.content == "Name"
                && s.style.fg == Some(Color::Cyan)
                && s.style.add_modifier.contains(Modifier::BOLD)));
        // Inline code inside table cell keeps its styling without extra spaces.
        assert!(lines[3].spans.iter().any(|s| {
            s.content == "ok"
                && s.style.fg == Some(INLINE_CODE_FG)
                && s.style.bg == Some(INLINE_CODE_BG)
        }));
    }

    #[test]
    fn wraps_wide_table_strictly_within_max_width_and_aligns_borders() {
        let md = "\
| Component | Description | Notes |
| --- | --- | --- |
| Parser | Handles streaming tokens and markdown tables cleanly across frames | Uses zero-copy slicing where possible |
| Renderer | Formats styled ratatui lines strictly inside viewport width | SuperLongUnbrokenIdentifierNameForHardWrapCheck |";
        let max_width = 50;
        let lines = render_markdown_with_width(md, max_width);
        assert!(lines.len() > 6, "expected wrapped multi-line rows");

        let border_positions = |text: &str| -> Vec<usize> {
            let mut pos = Vec::new();
            let mut col = 0usize;
            for ch in text.chars() {
                if matches!(ch, '│' | '╭' | '┬' | '╮' | '├' | '┼' | '┤' | '╰' | '┴' | '╯') {
                    pos.push(col);
                }
                col += char_display_width(ch);
            }
            pos
        };

        let expected_borders = border_positions(&line_text(&lines[0]));
        assert_eq!(expected_borders.len(), 4);

        for line in &lines {
            let text = line_text(line);
            let width = line.width();
            assert!(
                width <= max_width,
                "line exceeded max_width ({width} > {max_width}): {text:?}"
            );
            assert_eq!(
                border_positions(&text),
                expected_borders,
                "misaligned borders on line: {text:?}"
            );
        }

        // First and last lines use rounded corners.
        assert!(line_text(&lines[0]).starts_with('╭'));
        assert!(line_text(&lines[0]).ends_with('╮'));
        assert!(line_text(lines.last().unwrap()).starts_with('╰'));
        assert!(line_text(lines.last().unwrap()).ends_with('╯'));

        // Divider separates wrapped body rows.
        assert!(lines.iter().skip(3).take(lines.len() - 4).any(|l| {
            let t = line_text(l);
            t.starts_with('├') && t.ends_with('┤')
        }));

        // All text from the long unbroken token is preserved across wrapped lines in column 3.
        let col3_reconstructed: String = lines
            .iter()
            .filter_map(|l| {
                let t = line_text(l);
                t.split('│').nth(3).map(|cell| cell.trim().to_string())
            })
            .collect();
        assert!(col3_reconstructed.contains("SuperLongUnbrokenIdentifierNameForHardWrapCheck"));
    }

    #[test]
    fn wrapped_table_cells_preserve_inline_styles_and_exact_widths() {
        let md = "\
| Key | Detail |
| --- | --- |
| `cfg` | Contains **bold phrase**, *italic words*, `inline_code`, and [docs](https://example.com) |";
        let max_width = 40;
        let lines = render_markdown_with_width(md, max_width);

        for line in &lines {
            assert!(
                line.width() <= max_width,
                "line width {} exceeded {}: {:?}",
                line.width(),
                max_width,
                line_text(line)
            );
        }

        let all_spans: Vec<&Span<'_>> = lines.iter().flat_map(|l| l.spans.iter()).collect();
        assert!(all_spans.iter().any(|s| {
            s.content.contains("bold")
                && s.style.fg == Some(Color::White)
                && s.style.add_modifier.contains(Modifier::BOLD)
        }));
        assert!(all_spans.iter().any(|s| {
            s.content.contains("italic") && s.style.add_modifier.contains(Modifier::ITALIC)
        }));
        assert!(all_spans.iter().any(|s| {
            s.content == "inline_code"
                && s.style.fg == Some(INLINE_CODE_FG)
                && s.style.bg == Some(INLINE_CODE_BG)
        }));
        assert!(all_spans.iter().any(|s| {
            s.content == "cfg"
                && s.style.fg == Some(INLINE_CODE_FG)
                && s.style.bg == Some(INLINE_CODE_BG)
        }));
        assert!(all_spans.iter().any(|s| {
            s.content == "docs"
                && s.style.fg == Some(Color::Cyan)
                && s.style.add_modifier.contains(Modifier::UNDERLINED)
        }));
    }

    #[test]
    fn scales_horizontal_rules_and_code_bars_to_max_width() {
        let md = "---\n```rust\nlet x = 1;\n```\n```super_long_language_identifier_name\nx\n```";
        let max_width = 24;
        let lines = render_markdown_with_width(md, max_width);

        assert_eq!(line_text(&lines[0]).chars().count(), 24);
        assert_eq!(lines[1].width(), 24);
        assert!(line_text(&lines[1]).starts_with("╭─ rust "));
        assert!(line_text(&lines[1]).ends_with('╮'));
        assert_eq!(lines[2].width(), 24);
        assert_eq!(lines[3].width(), 24);
        assert!(line_text(&lines[3]).starts_with("╰─"));
        assert!(line_text(&lines[3]).ends_with('╯'));
        // Overlong language label is truncated cleanly to fit exact width with rounded border.
        assert_eq!(lines[4].width(), 24);
        assert!(line_text(&lines[4]).starts_with("╭─ super_long_"));
        assert!(line_text(&lines[4]).ends_with("… ─╮"));
        assert_eq!(lines[5].width(), 24);
        assert_eq!(lines[6].width(), 24);
        assert!(line_text(&lines[6]).ends_with('╯'));
    }

    #[test]
    fn renders_blockquotes_and_horizontal_rules() {
        let md = "> Quoted **important** note\n---\n***\n___\n- - -";
        let lines = render_markdown(md);
        assert_eq!(lines.len(), 5);

        assert_eq!(line_text(&lines[0]), "┃ Quoted important note");
        assert_eq!(lines[0].spans[0].style.fg, Some(QUOTE_BAR_FG));
        assert!(lines[0].spans[1].style.add_modifier.contains(Modifier::ITALIC));
        assert!(lines[0]
            .spans
            .iter()
            .any(|s| s.content == "important"
                && s.style.add_modifier.contains(Modifier::BOLD)
                && s.style.add_modifier.contains(Modifier::ITALIC)));

        let expected_hr = "─".repeat(40);
        for line in &lines[1..] {
            assert_eq!(line_text(line), expected_hr);
            assert_eq!(line.spans[0].style.fg, Some(Color::DarkGray));
        }
    }

    #[test]
    fn renders_task_lists_and_nested_lists() {
        let md = "- [x] Done task\n* [ ] Open task\n- top\n  - nested\n    + deeper\n1. first\n  2. second";
        let lines = render_markdown(md);
        assert_eq!(lines.len(), 7);

        assert_eq!(line_text(&lines[0]), "☑ Done task");
        assert_eq!(lines[0].spans[1].style.fg, Some(Color::Green));
        assert!(lines[0].spans[2]
            .style
            .add_modifier
            .contains(Modifier::CROSSED_OUT));

        assert_eq!(line_text(&lines[1]), "☐ Open task");
        assert_eq!(lines[1].spans[1].style.fg, Some(Color::Cyan));

        assert_eq!(line_text(&lines[2]), "• top");
        assert_eq!(lines[2].spans[1].style.fg, Some(Color::Cyan));

        assert_eq!(line_text(&lines[3]), "  ◦ nested");
        assert_eq!(lines[3].spans[1].style.fg, Some(SUB_BULLET_FG));

        assert_eq!(line_text(&lines[4]), "    ▪ deeper");
        assert_eq!(lines[4].spans[1].style.fg, Some(SUB_BULLET_FG));

        assert_eq!(line_text(&lines[5]), "1. first");
        assert!(lines[5].spans[1].style.add_modifier.contains(Modifier::BOLD));
        assert_eq!(line_text(&lines[6]), "  2. second");
    }

    #[test]
    fn renders_rich_inline_styles_links_strikethrough_and_code_pill() {
        let md = "Use `cargo test` with ***both***, **bold**, *italic*, ~~old~~, and [ruy](https://example.com/a_(b)).";
        let lines = render_markdown(md);
        assert_eq!(lines.len(), 1);
        let spans = &lines[0].spans;

        assert!(spans.iter().any(|s| {
            s.content == " cargo test "
                && s.style.fg == Some(INLINE_CODE_FG)
                && s.style.bg == Some(INLINE_CODE_BG)
        }));
        assert!(spans.iter().any(|s| {
            s.content == "both"
                && s.style.fg == Some(Color::White)
                && s.style.add_modifier.contains(Modifier::BOLD)
                && s.style.add_modifier.contains(Modifier::ITALIC)
        }));
        assert!(spans.iter().any(|s| {
            s.content == "bold"
                && s.style.fg == Some(Color::White)
                && s.style.add_modifier.contains(Modifier::BOLD)
        }));
        assert!(spans
            .iter()
            .any(|s| s.content == "italic" && s.style.add_modifier.contains(Modifier::ITALIC)));
        assert!(spans.iter().any(|s| {
            s.content == "old"
                && s.style.fg == Some(Color::DarkGray)
                && s.style.add_modifier.contains(Modifier::CROSSED_OUT)
        }));
        assert!(spans.iter().any(|s| {
            s.content == "ruy"
                && s.style.fg == Some(Color::Cyan)
                && s.style.add_modifier.contains(Modifier::UNDERLINED)
        }));
        assert!(spans.iter().any(|s| {
            s.content == " (https://example.com/a_(b))" && s.style.fg == Some(Color::DarkGray)
        }));
    }

    #[test]
    fn highlights_fenced_rust_and_json_blocks_with_borders() {
        let md = "```rust\nfn main() -> Result<(), String> {\n    // greet\n    let c: char = 'x';\n    let s: &'a str = \"hi\";\n    let n = 42;\n    Ok(())\n}\n```\n```json\n{\"ok\": true, \"count\": 3}\n```";
        let lines = render_markdown(md);

        assert!(line_text(&lines[0]).starts_with("╭─ rust ─"));
        assert!(line_text(&lines[0]).ends_with('╮'));
        assert!(lines[0]
            .spans
            .iter()
            .any(|s| s.content == "rust" && s.style.fg == Some(Color::Cyan)));

        assert_eq!(lines[1].spans[0].content, "│");
        assert_eq!(lines[1].spans[0].style.fg, Some(CODE_BORDER_FG));
        assert_eq!(lines[1].spans[0].style.bg, Some(CODE_BG));
        assert_eq!(lines[1].spans[1].content, "  1 ");
        assert_eq!(lines[1].spans[1].style.fg, Some(CODE_LINENO_FG));
        assert_eq!(lines[1].spans[1].style.bg, Some(CODE_BG));
        assert_eq!(lines[1].spans[2].content, "│ ");
        assert_eq!(lines[1].spans[2].style.fg, Some(CODE_BORDER_FG));
        assert_eq!(lines[1].spans[2].style.bg, Some(CODE_BG));
        assert_eq!(lines[1].spans.last().unwrap().content, "│");
        assert_eq!(lines[1].spans.last().unwrap().style.bg, Some(CODE_BG));
        assert!(lines[1]
            .spans
            .iter()
            .any(|s| s.content == "fn" && s.style.fg == Some(KEYWORD_FG)));
        assert!(lines[1]
            .spans
            .iter()
            .any(|s| s.content == "main" && s.style.fg == Some(CODE_FUNC_FG)));
        assert!(lines[1]
            .spans
            .iter()
            .any(|s| s.content == "Result" && s.style.fg == Some(Color::Cyan)));
        assert!(lines[1]
            .spans
            .iter()
            .any(|s| s.content == "String" && s.style.fg == Some(Color::Cyan)));
        assert!(lines[2]
            .spans
            .iter()
            .any(|s| s.content == "// greet"
                && s.style.fg == Some(CODE_COMMENT_FG)
                && s.style.add_modifier.contains(Modifier::ITALIC)));
        assert!(lines[3]
            .spans
            .iter()
            .any(|s| s.content == "'x'" && s.style.fg == Some(Color::Green)));
        // Lifetime `'a` must not swallow the string literal `"hi"`.
        assert!(lines[4]
            .spans
            .iter()
            .any(|s| s.content == "\"hi\"" && s.style.fg == Some(Color::Green)));
        assert!(lines[5]
            .spans
            .iter()
            .any(|s| s.content == "42" && s.style.fg == Some(Color::Yellow)));

        assert!(line_text(&lines[8]).starts_with("╰─"));
        assert!(line_text(&lines[8]).ends_with('╯'));

        assert!(line_text(&lines[9]).starts_with("╭─ json ─"));
        assert!(lines[10]
            .spans
            .iter()
            .any(|s| s.content == "\"ok\"" && s.style.fg == Some(Color::Yellow)));
        assert!(lines[10]
            .spans
            .iter()
            .any(|s| s.content == "true" && s.style.fg == Some(KEYWORD_FG)));
        assert!(lines[10]
            .spans
            .iter()
            .any(|s| s.content == "3" && s.style.fg == Some(Color::Yellow)));
    }

    #[test]
    fn code_block_is_uniform_rectangle_with_wrapped_continuations() {
        let md = "\
```rust
#[derive(Debug)]
fn compute_value() {
    let long_token = \"super_long_unbroken_identifier_for_wrapping_inside_code_card\";
    println!(\"done: {}\", long_token);
}
```";
        let max_width = 40;
        let lines = render_markdown_with_width(md, max_width);
        assert!(
            lines.len() > 7,
            "expected long code line to wrap into continuation rows"
        );

        for (i, line) in lines.iter().enumerate() {
            let text = line_text(line);
            assert_eq!(
                line.width(),
                max_width,
                "row {i} width mismatch ({} != {max_width}): {text:?}",
                line.width()
            );
            assert!(
                line.width() <= max_width,
                "row {i} exceeded max_width ({max_width}): {text:?}"
            );
        }

        // Top and bottom borders use rounded corners.
        assert!(line_text(&lines[0]).starts_with("╭─ rust ─"));
        assert!(line_text(&lines[0]).ends_with('╮'));
        assert!(line_text(lines.last().unwrap()).starts_with("╰─"));
        assert!(line_text(lines.last().unwrap()).ends_with('╯'));

        // Interior lines have left/right borders and solid CODE_BG fill across all spans.
        for line in &lines[1..lines.len() - 1] {
            let text = line_text(line);
            assert!(text.starts_with('│'));
            assert!(text.ends_with('│'));
            assert!(
                line.spans.iter().all(|s| s.style.bg == Some(CODE_BG)),
                "every span inside code row should carry CODE_BG: {text:?}"
            );
        }

        // Wrapped continuation row has a blank line-number gutter with divider.
        assert!(
            lines[1..lines.len() - 1]
                .iter()
                .any(|l| line_text(l).starts_with("│    │ ")),
            "expected blank continuation gutter"
        );

        // Indentation on the first visual line of `let long_token` is preserved.
        let let_line = lines
            .iter()
            .find(|l| line_text(l).contains("let long_token"))
            .expect("expected let long_token line");
        assert!(line_text(let_line).starts_with("│  3 │     let"));

        // Attribute and macro highlighting work.
        assert!(lines[1].spans.iter().any(|s| {
            s.content == "#[derive(Debug)]"
                && s.style.fg == Some(CODE_ATTR_FG)
                && s.style.add_modifier.contains(Modifier::DIM)
        }));
        assert!(lines.iter().flat_map(|l| l.spans.iter()).any(|s| {
            s.content == "println!" && s.style.fg == Some(CODE_MACRO_FG)
        }));
    }

    #[test]
    fn highlights_additional_languages_cleanly() {
        let md = "\
```go
func greet(name string) { // hi
    fmt.Println(name)
}
```
```sql
SELECT count(id) FROM users WHERE active = true; -- note
```
```yaml
server:
  port: 8080 # default
```
```c
#include <stdio.h>
int main() { return 0; }
```
```css
.card { color: #ff00aa; }
```
```html
<div class=\"box\">hello</div>
```";
        let lines = render_markdown_with_width(md, 70);
        for line in &lines {
            assert_eq!(line.width(), 70, "misaligned row: {:?}", line_text(line));
        }

        let all_spans: Vec<&Span<'_>> = lines.iter().flat_map(|l| l.spans.iter()).collect();
        // Go
        assert!(all_spans.iter().any(|s| s.content == "func" && s.style.fg == Some(KEYWORD_FG)));
        assert!(all_spans.iter().any(|s| s.content == "Println" && s.style.fg == Some(CODE_FUNC_FG)));
        assert!(all_spans.iter().any(|s| s.content == "// hi" && s.style.fg == Some(CODE_COMMENT_FG)));
        // SQL (case-insensitive keywords + -- comment)
        assert!(all_spans.iter().any(|s| s.content == "SELECT" && s.style.fg == Some(KEYWORD_FG)));
        assert!(all_spans.iter().any(|s| s.content == "count" && s.style.fg == Some(CODE_FUNC_FG)));
        assert!(all_spans.iter().any(|s| s.content == "-- note" && s.style.fg == Some(CODE_COMMENT_FG)));
        // YAML
        assert!(all_spans.iter().any(|s| s.content == "server" && s.style.fg == Some(Color::Yellow)));
        assert!(all_spans.iter().any(|s| s.content == "8080" && s.style.fg == Some(Color::Yellow)));
        // C
        assert!(all_spans.iter().any(|s| s.content == "#include" && s.style.fg == Some(CODE_ATTR_FG)));
        // CSS
        assert!(all_spans.iter().any(|s| s.content == "#ff00aa" && s.style.fg == Some(Color::Yellow)));
        // HTML
        assert!(all_spans.iter().any(|s| s.content == "div" && s.style.fg == Some(KEYWORD_FG)));
        assert!(all_spans.iter().any(|s| s.content == "class" && s.style.fg == Some(Color::Yellow)));
        assert!(all_spans.iter().any(|s| s.content == "\"box\"" && s.style.fg == Some(Color::Green)));
    }

    #[test]
    fn handles_unclosed_streaming_blocks_and_tokens() {
        let md = "Streaming **partial ~~strike [link](https://ex and `code\n| a | b |\n| --\n```rs\nlet x: Option<Self> = None;\n// still typing";
        let lines = render_markdown(md);
        // Unclosed streaming code block omits the bottom border.
        assert_eq!(lines.len(), 6);
        assert_eq!(
            line_text(&lines[0]),
            "Streaming **partial ~~strike [link](https://ex and `code"
        );
        assert_eq!(line_text(&lines[1]), "| a | b |");
        assert_eq!(line_text(&lines[2]), "| --");
        assert!(line_text(&lines[3]).starts_with("╭─ rs ─"));
        assert_eq!(lines[3].width(), DEFAULT_RENDER_WIDTH);
        assert_eq!(lines[4].width(), DEFAULT_RENDER_WIDTH);
        assert_eq!(lines[5].width(), DEFAULT_RENDER_WIDTH);
        assert!(lines[4]
            .spans
            .iter()
            .any(|s| s.content == "let" && s.style.fg == Some(KEYWORD_FG)));
        assert!(lines[4]
            .spans
            .iter()
            .any(|s| s.content == "Option" && s.style.fg == Some(Color::Cyan)));
        assert!(lines[4]
            .spans
            .iter()
            .any(|s| s.content == "Self" && s.style.fg == Some(Color::Cyan)));
        assert!(lines[5]
            .spans
            .iter()
            .any(|s| s.content == "// still typing" && s.style.fg == Some(CODE_COMMENT_FG)));
    }

    #[test]
    fn unknown_language_uses_plain_bordered_code_and_preserves_utf8() {
        let md = "```unknownlang\ncafé = 1\n```";
        let lines = render_markdown(md);
        assert!(line_text(&lines[0]).starts_with("╭─ unknownlang ─"));
        assert_eq!(lines[0].width(), DEFAULT_RENDER_WIDTH);
        assert!(line_text(&lines[1]).starts_with("│  1 │ café = 1"));
        assert!(line_text(&lines[1]).ends_with('│'));
        assert_eq!(lines[1].width(), DEFAULT_RENDER_WIDTH);
        assert_eq!(lines[1].spans[0].style.bg, Some(CODE_BG));
        assert_eq!(lines[1].spans[3].style.fg, Some(CODE_FG));
        assert!(line_text(&lines[2]).starts_with("╰─"));
        assert_eq!(lines[2].width(), DEFAULT_RENDER_WIDTH);
    }
}
