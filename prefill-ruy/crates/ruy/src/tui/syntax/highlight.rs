use super::*;

#[derive(Clone, Copy)]
pub(super) struct SynStyles {
    pub(super) base: Style,
    pub(super) kw: Style,
    pub(super) str_: Style,
    pub(super) cmt: Style,
    pub(super) typ: Style,
    pub(super) num: Style,
    pub(super) func: Style,
    pub(super) meta: Style,
}

pub(super) fn syn_styles() -> SynStyles {
    let t = active_theme();
    SynStyles {
        base: Style::new().fg(t.code_text).bg(t.bg_code),
        kw: Style::new().fg(t.syn_keyword).bg(t.bg_code),
        str_: Style::new().fg(t.syn_string).bg(t.bg_code),
        cmt: Style::new()
            .fg(t.syn_comment)
            .bg(t.bg_code)
            .add_modifier(Modifier::ITALIC),
        typ: Style::new().fg(t.syn_type).bg(t.bg_code),
        num: Style::new().fg(t.syn_number).bg(t.bg_code),
        func: Style::new().fg(t.syn_func).bg(t.bg_code),
        meta: Style::new().fg(t.syn_meta).bg(t.bg_code),
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Lang {
    Rust,
    Python,
    JsTs,
    Go,
    CLike,
    Shell,
    Json,
    Sql,
    Diff,
    TomlYaml,
    Generic,
}

pub(super) fn detect_lang(tag: &str) -> Lang {
    match tag.trim().to_ascii_lowercase().as_str() {
        "rs" | "rust" => Lang::Rust,
        "py" | "python" => Lang::Python,
        "js" | "jsx" | "ts" | "tsx" | "javascript" | "typescript" => Lang::JsTs,
        "go" | "golang" => Lang::Go,
        "c" | "h" | "cpp" | "cc" | "cxx" | "hpp" | "java" | "cs" | "swift" | "kt" => Lang::CLike,
        "sh" | "bash" | "zsh" | "shell" => Lang::Shell,
        "json" | "jsonc" => Lang::Json,
        "sql" => Lang::Sql,
        "diff" | "patch" => Lang::Diff,
        "toml" | "yaml" | "yml" => Lang::TomlYaml,
        _ => Lang::Generic,
    }
}

/// Highlights a single line of code inside a fenced code block using calm, zero-dep lexing.
pub fn highlight_code_line(line: &str, lang_tag: &str) -> Vec<Span<'static>> {
    let st = syn_styles();
    let lang = detect_lang(lang_tag);
    if lang == Lang::Diff {
        return highlight_diff_line(line, st);
    }
    if line.is_empty() {
        return vec![Span::styled(String::new(), st.base)];
    }

    let bytes = line.as_bytes();
    let mut spans = Vec::new();
    let mut i = 0;
    let mut plain_start = 0;

    while i < bytes.len() {
        let rest = &line[i..];

        // Line comments: //, #, -- (SQL)
        if is_line_comment(rest, lang) {
            flush_plain(&mut spans, line, plain_start, i, st.base);
            spans.push(Span::styled(rest.to_string(), st.cmt));
            return spans;
        }

        // Inline block comment /* ... */
        if rest.starts_with("/*") {
            flush_plain(&mut spans, line, plain_start, i, st.base);
            let end = rest.find("*/").map_or(line.len(), |rel| i + rel + 2);
            spans.push(Span::styled(line[i..end].to_string(), st.cmt));
            i = end;
            plain_start = i;
            continue;
        }

        // Rust attributes (#[...]) or Python/TS decorators (@name)
        if (lang == Lang::Rust && (rest.starts_with("#[") || rest.starts_with("#![")))
            || (matches!(lang, Lang::Python | Lang::JsTs | Lang::CLike) && rest.starts_with('@'))
        {
            flush_plain(&mut spans, line, plain_start, i, st.base);
            let end = if rest.starts_with('#') {
                rest.find(']').map_or(line.len(), |rel| i + rel + 1)
            } else {
                i + 1 + ident_len(&rest[1..])
            };
            spans.push(Span::styled(line[i..end].to_string(), st.meta));
            i = end;
            plain_start = i;
            continue;
        }

        // Strings: "...", '...', `...`
        let b = bytes[i];
        if b == b'"' || b == b'`' || (b == b'\'' && !is_rust_lifetime(rest, lang)) {
            flush_plain(&mut spans, line, plain_start, i, st.base);
            let end = scan_string(bytes, i, b);
            let style = if lang == Lang::Json && is_json_key(&line[end..]) {
                st.typ
            } else {
                st.str_
            };
            spans.push(Span::styled(line[i..end].to_string(), style));
            i = end;
            plain_start = i;
            continue;
        }

        // Numbers (standalone, not part of an identifier)
        if b.is_ascii_digit() && (i == 0 || !is_ident_char(bytes[i - 1])) {
            flush_plain(&mut spans, line, plain_start, i, st.base);
            let end = scan_number(bytes, i);
            spans.push(Span::styled(line[i..end].to_string(), st.num));
            i = end;
            plain_start = i;
            continue;
        }

        // Identifiers / keywords / types / function calls
        if b.is_ascii_alphabetic() || b == b'_' {
            let len = ident_len(rest);
            let word = &line[i..i + len];
            let next_non_ws = line[i + len..].trim_start().as_bytes().first().copied();
            if let Some(style) = classify_ident(word, lang, next_non_ws, st) {
                flush_plain(&mut spans, line, plain_start, i, st.base);
                spans.push(Span::styled(word.to_string(), style));
                i += len;
                plain_start = i;
                continue;
            }
            i += len;
            continue;
        }

        i += next_char_len(rest);
    }

    flush_plain(&mut spans, line, plain_start, line.len(), st.base);
    spans
}

pub(super) fn highlight_diff_line(line: &str, st: SynStyles) -> Vec<Span<'static>> {
    let t = active_theme();
    let style = if line.starts_with("@@") {
        st.meta
    } else if line.starts_with('+') && !line.starts_with("+++") {
        Style::new().fg(t.status_ok).bg(t.bg_code)
    } else if line.starts_with('-') && !line.starts_with("---") {
        Style::new().fg(t.status_err).bg(t.bg_code)
    } else {
        st.base
    };
    vec![Span::styled(line.to_string(), style)]
}

pub(super) fn is_line_comment(rest: &str, lang: Lang) -> bool {
    if rest.starts_with("//") {
        return !matches!(
            lang,
            Lang::Python | Lang::Shell | Lang::TomlYaml | Lang::Sql
        );
    }
    if rest.starts_with('#') {
        return matches!(lang, Lang::Python | Lang::Shell | Lang::TomlYaml);
    }
    if rest.starts_with("--") {
        return lang == Lang::Sql;
    }
    false
}

pub(super) fn is_rust_lifetime(rest: &str, lang: Lang) -> bool {
    if lang != Lang::Rust || !rest.starts_with('\'') {
        return false;
    }
    let after = &rest[1..];
    // `'a` without closing `'` right after 1 char is a lifetime, not a char literal.
    let mut chars = after.chars();
    match (chars.next(), chars.next()) {
        (Some('\\'), _) => false,
        (Some(_), Some('\'')) => false,
        (Some(c), _) if c.is_ascii_alphabetic() || c == '_' => true,
        _ => false,
    }
}

pub(super) fn is_json_key(after_string: &str) -> bool {
    after_string.trim_start().starts_with(':')
}
