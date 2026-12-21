use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CodeLang {
    Rust,
    JsTs,
    Python,
    Json,
    Toml,
    Shell,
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
            _ => Self::Plain,
        }
    }
}

/// Renders Markdown into styled ratatui lines.
///
/// Designed to be streaming-safe: unclosed code fences, backticks, `**`, or `*`
/// never panic and always produce clean, readable output.
pub fn render_markdown(text: &str) -> Vec<Line<'static>> {
    let mut lines: Vec<Line<'static>> = Vec::new();
    let mut code_lang: Option<CodeLang> = None;

    for raw_line in text.split('\n') {
        let trimmed_start = raw_line.trim_start();

        if let Some(lang) = code_lang {
            if is_closing_fence(trimmed_start) {
                lines.push(Line::from(Span::styled(
                    "────────────",
                    Style::default().fg(Color::DarkGray),
                )));
                code_lang = None;
            } else {
                lines.push(highlight_code_line(raw_line, lang));
            }
            continue;
        }

        if let Some(after_fence) = trimmed_start.strip_prefix("```") {
            let lang_tag = after_fence.split_whitespace().next().unwrap_or("");
            let label = if lang_tag.is_empty() {
                "code"
            } else {
                lang_tag
            };
            lines.push(Line::from(Span::styled(
                format!("── {label} ──"),
                Style::default()
                    .fg(Color::Cyan)
                    .add_modifier(Modifier::BOLD),
            )));
            code_lang = Some(CodeLang::from_tag(lang_tag));
            continue;
        }

        if let Some(rest) = trimmed_start.strip_prefix("### ") {
            let style = Style::default()
                .fg(Color::Cyan)
                .add_modifier(Modifier::BOLD);
            lines.push(Line::from(parse_inline_with_base(rest, style)));
        } else if let Some(rest) = trimmed_start.strip_prefix("## ") {
            let style = Style::default()
                .fg(Color::Yellow)
                .add_modifier(Modifier::BOLD);
            lines.push(Line::from(parse_inline_with_base(rest, style)));
        } else if let Some(rest) = trimmed_start.strip_prefix("# ") {
            let style = Style::default()
                .fg(Color::Cyan)
                .add_modifier(Modifier::BOLD);
            lines.push(Line::from(parse_inline_with_base(rest, style)));
        } else if let Some((indent, rest)) = strip_bullet_prefix(raw_line) {
            let mut spans = vec![
                Span::raw(indent.to_string()),
                Span::styled("• ", Style::default().fg(Color::Cyan)),
            ];
            spans.extend(parse_inline(rest));
            lines.push(Line::from(spans));
        } else if let Some((indent, marker, rest)) = strip_numbered_prefix(raw_line) {
            let mut spans = vec![
                Span::raw(indent.to_string()),
                Span::styled(format!("{marker} "), Style::default().fg(Color::Cyan)),
            ];
            spans.extend(parse_inline(rest));
            lines.push(Line::from(spans));
        } else {
            lines.push(Line::from(parse_inline(raw_line)));
        }
    }

    lines
}

fn is_closing_fence(trimmed_start: &str) -> bool {
    trimmed_start
        .strip_prefix("```")
        .is_some_and(|rest| rest.trim().is_empty())
}

fn strip_bullet_prefix(line: &str) -> Option<(&str, &str)> {
    let indent_len = line.len() - line.trim_start().len();
    let indent = &line[..indent_len];
    let rest = &line[indent_len..];
    if let Some(after) = rest.strip_prefix("- ").or_else(|| rest.strip_prefix("* ")) {
        Some((indent, after))
    } else {
        None
    }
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

        // Inline code: `...`
        if let Some(after_tick) = rest.strip_prefix('`') {
            if let Some(close_rel) = after_tick.find('`') {
                let code_content = &after_tick[..close_rel];
                flush(&mut buf, &mut spans);
                let style = base.fg(Color::Yellow);
                spans.push(Span::styled(code_content.to_string(), style));
                idx += 1 + close_rel + 1;
                continue;
            }
            buf.push('`');
            idx += 1;
            continue;
        }

        // Bold: **...**
        if let Some(after_stars) = rest.strip_prefix("**") {
            if let Some(close_rel) = find_closing_double_star(after_stars) {
                let bold_content = &after_stars[..close_rel];
                if !bold_content.is_empty() {
                    flush(&mut buf, &mut spans);
                    let style = base.add_modifier(Modifier::BOLD);
                    spans.push(Span::styled(bold_content.to_string(), style));
                    idx += 2 + close_rel + 2;
                    continue;
                }
            }
            buf.push_str("**");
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
                    spans.push(Span::styled(italic_content.to_string(), style));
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

fn find_closing_double_star(text: &str) -> Option<usize> {
    text.find("**")
}

fn highlight_code_line(line: &str, lang: CodeLang) -> Line<'static> {
    let default_style = Style::default().fg(Color::Gray);
    if lang == CodeLang::Plain {
        return Line::from(Span::styled(line.to_string(), default_style));
    }

    let comment_style = Style::default()
        .fg(Color::DarkGray)
        .add_modifier(Modifier::ITALIC);
    let string_style = Style::default().fg(Color::Green);
    let number_style = Style::default().fg(Color::Cyan);
    let keyword_style = Style::default()
        .fg(Color::Magenta)
        .add_modifier(Modifier::BOLD);
    let key_style = Style::default().fg(Color::Yellow);

    let mut spans: Vec<Span<'static>> = Vec::new();
    let mut idx = 0usize;

    while idx < line.len() {
        let rest = &line[idx..];

        // Line comments
        if matches!(lang, CodeLang::Rust | CodeLang::JsTs) && rest.starts_with("//") {
            spans.push(Span::styled(rest.to_string(), comment_style));
            break;
        }
        if matches!(lang, CodeLang::Python | CodeLang::Toml | CodeLang::Shell)
            && rest.starts_with('#')
        {
            spans.push(Span::styled(rest.to_string(), comment_style));
            break;
        }

        // Quoted strings ("..." or '...' where applicable)
        let Some(ch) = rest.chars().next() else {
            break;
        };
        if ch == '"' || (ch == '\'' && matches!(lang, CodeLang::JsTs | CodeLang::Python | CodeLang::Toml | CodeLang::Shell)) {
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

        // Identifiers / keywords (and TOML keys before `=`)
        if ch.is_ascii_alphabetic() || ch == '_' {
            let end_rel = scan_ident(rest);
            let ident = &rest[..end_rel];
            let style = if is_keyword(lang, ident) {
                keyword_style
            } else if lang == CodeLang::Toml && rest[end_rel..].trim_start().starts_with('=') {
                key_style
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
            if matches!(lang, CodeLang::Rust | CodeLang::JsTs) && next_rest.starts_with("//") {
                break;
            }
            if matches!(lang, CodeLang::Python | CodeLang::Toml | CodeLang::Shell)
                && next_rest.starts_with('#')
            {
                break;
            }
            let Some(next_ch) = next_rest.chars().next() else {
                break;
            };
            if next_ch == '"'
                || (next_ch == '\''
                    && matches!(
                        lang,
                        CodeLang::JsTs | CodeLang::Python | CodeLang::Toml | CodeLang::Shell
                    ))
                || next_ch.is_ascii_digit()
                || next_ch.is_ascii_alphabetic()
                || next_ch == '_'
            {
                break;
            }
            idx += next_ch.len_utf8();
        }
        spans.push(Span::styled(line[start..idx].to_string(), default_style));
    }

    if spans.is_empty() {
        spans.push(Span::styled(String::new(), default_style));
    }

    Line::from(spans)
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
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            // Keep hyphenated tokens only if needed? Treat '-' as separator for code clarity.
            if ch == '-' {
                break;
            }
            end = idx + ch.len_utf8();
        } else {
            break;
        }
    }
    end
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
                | "Self"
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
        CodeLang::Plain => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line_text(line: &Line<'_>) -> String {
        line.spans.iter().map(|s| s.content.as_ref()).collect()
    }

    #[test]
    fn renders_headings_and_lists() {
        let md = "# Title\n## Subtitle\n### Section\n- item one\n* item two\n1. first";
        let lines = render_markdown(md);
        assert_eq!(lines.len(), 6);

        assert_eq!(line_text(&lines[0]), "Title");
        assert_eq!(lines[0].spans[0].style.fg, Some(Color::Cyan));
        assert!(lines[0].spans[0].style.add_modifier.contains(Modifier::BOLD));

        assert_eq!(line_text(&lines[1]), "Subtitle");
        assert_eq!(lines[1].spans[0].style.fg, Some(Color::Yellow));
        assert!(lines[1].spans[0].style.add_modifier.contains(Modifier::BOLD));

        assert_eq!(line_text(&lines[2]), "Section");
        assert_eq!(lines[2].spans[0].style.fg, Some(Color::Cyan));

        assert_eq!(line_text(&lines[3]), "• item one");
        assert_eq!(line_text(&lines[4]), "• item two");
        assert_eq!(line_text(&lines[5]), "1. first");
    }

    #[test]
    fn renders_inline_bold_italic_and_code() {
        let md = "Use `cargo test` with **bold** and *italic* text.";
        let lines = render_markdown(md);
        assert_eq!(lines.len(), 1);
        let spans = &lines[0].spans;

        assert!(spans.iter().any(|s| s.content == "cargo test" && s.style.fg == Some(Color::Yellow)));
        assert!(spans
            .iter()
            .any(|s| s.content == "bold" && s.style.add_modifier.contains(Modifier::BOLD)));
        assert!(spans
            .iter()
            .any(|s| s.content == "italic" && s.style.add_modifier.contains(Modifier::ITALIC)));
        assert_eq!(
            line_text(&lines[0]),
            "Use cargo test with bold and italic text."
        );
    }

    #[test]
    fn highlights_fenced_rust_and_json_blocks() {
        let md = "```rust\nfn main() {\n    // greet\n    let x = 42;\n    println!(\"hi\");\n}\n```\n```json\n{\"ok\": true, \"count\": 3}\n```";
        let lines = render_markdown(md);

        assert_eq!(line_text(&lines[0]), "── rust ──");
        assert!(lines[1]
            .spans
            .iter()
            .any(|s| s.content == "fn" && s.style.fg == Some(Color::Magenta)));
        assert!(lines[2]
            .spans
            .iter()
            .any(|s| s.content == "// greet" && s.style.fg == Some(Color::DarkGray)));
        assert!(lines[3]
            .spans
            .iter()
            .any(|s| s.content == "42" && s.style.fg == Some(Color::Cyan)));
        assert!(lines[4]
            .spans
            .iter()
            .any(|s| s.content == "\"hi\"" && s.style.fg == Some(Color::Green)));

        assert_eq!(line_text(&lines[7]), "── json ──");
        assert!(lines[8]
            .spans
            .iter()
            .any(|s| s.content == "\"ok\"" && s.style.fg == Some(Color::Yellow)));
        assert!(lines[8]
            .spans
            .iter()
            .any(|s| s.content == "true" && s.style.fg == Some(Color::Magenta)));
        assert!(lines[8]
            .spans
            .iter()
            .any(|s| s.content == "3" && s.style.fg == Some(Color::Cyan)));
    }

    #[test]
    fn handles_unclosed_streaming_fence_and_inline_tokens() {
        let md = "Streaming **partial and `code\n```rs\nlet n = 1;\n// still typing";
        let lines = render_markdown(md);
        assert_eq!(lines.len(), 4);
        assert_eq!(line_text(&lines[0]), "Streaming **partial and `code");
        assert_eq!(line_text(&lines[1]), "── rs ──");
        assert!(lines[2]
            .spans
            .iter()
            .any(|s| s.content == "let" && s.style.fg == Some(Color::Magenta)));
        assert!(lines[3]
            .spans
            .iter()
            .any(|s| s.content == "// still typing" && s.style.fg == Some(Color::DarkGray)));
    }

    #[test]
    fn unknown_language_uses_plain_monospace_and_preserves_utf8() {
        let md = "```unknownlang\ncafé = 1\n```";
        let lines = render_markdown(md);
        assert_eq!(line_text(&lines[0]), "── unknownlang ──");
        assert_eq!(line_text(&lines[1]), "café = 1");
        assert_eq!(lines[1].spans.len(), 1);
        assert_eq!(lines[1].spans[0].style.fg, Some(Color::Gray));
    }
}
