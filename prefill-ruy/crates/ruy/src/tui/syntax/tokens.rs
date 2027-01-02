use super::*;

pub(super) fn scan_string(bytes: &[u8], start: usize, quote: u8) -> usize {
    let mut i = start + 1;
    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 1 < bytes.len() {
            i += 2;
            continue;
        }
        if bytes[i] == quote {
            return i + 1;
        }
        i += 1;
    }
    bytes.len()
}

pub(super) fn scan_number(bytes: &[u8], start: usize) -> usize {
    let mut i = start + 1;
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_alphanumeric() || b == b'_' || b == b'.' {
            i += 1;
        } else {
            break;
        }
    }
    i
}

pub(super) fn ident_len(s: &str) -> usize {
    s.bytes().take_while(|&b| is_ident_char(b)).count()
}

pub(super) fn is_ident_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

pub(super) fn next_char_len(s: &str) -> usize {
    s.chars().next().map_or(1, char::len_utf8)
}

pub(super) fn flush_plain(
    spans: &mut Vec<Span<'static>>,
    line: &str,
    start: usize,
    end: usize,
    base: Style,
) {
    if start < end {
        spans.push(Span::styled(line[start..end].to_string(), base));
    }
}

pub(super) fn classify_ident(
    word: &str,
    lang: Lang,
    next_non_ws: Option<u8>,
    st: SynStyles,
) -> Option<Style> {
    if is_keyword(word, lang) {
        return Some(st.kw);
    }
    if matches!(
        word,
        "true" | "false" | "null" | "None" | "True" | "False" | "nil"
    ) {
        return Some(st.num);
    }
    if lang == Lang::TomlYaml && next_non_ws == Some(b':') {
        return Some(st.typ);
    }
    if next_non_ws == Some(b'(') || (lang == Lang::Rust && next_non_ws == Some(b'!')) {
        return Some(st.func);
    }
    if word.as_bytes().first().is_some_and(u8::is_ascii_uppercase)
        && word.bytes().any(|b| b.is_ascii_lowercase())
    {
        return Some(st.typ);
    }
    if is_builtin_type(word, lang) {
        return Some(st.typ);
    }
    None
}

pub(super) const RUST_TYPES: &str =
    "bool char str usize isize u8 u16 u32 u64 u128 i8 i16 i32 i64 i128 f32 f64 self";

pub(super) const GO_TYPES: &str = "string int int64 uint byte rune bool error any";

pub(super) const JS_TYPES: &str = "string number boolean void any unknown never";

pub(super) const RUST_KW: &str = "fn let mut pub struct enum impl trait for in while loop if else match \
    return use mod const static type where async await move ref break continue as crate super \
    unsafe dyn";

pub(super) const PY_KW: &str = "def class if elif else for in while return import from as with try except \
    finally raise pass break continue lambda yield async await and or not is global nonlocal";

pub(super) const JS_KW: &str = "function const let var return if else for while switch case break continue \
    import export from default class extends implements interface type new async await try catch \
    finally throw typeof in of";

pub(super) const GO_KW: &str = "func package import var const type struct interface return if else for \
    range switch case default defer go chan select map break continue";

pub(super) const SH_KW: &str = "if then else elif fi for in do done while case esac function export local \
    return exit set";

pub(super) const SQL_KW: &str = "SELECT FROM WHERE JOIN LEFT RIGHT INNER ON GROUP BY ORDER LIMIT INSERT \
    INTO VALUES UPDATE SET DELETE CREATE TABLE INDEX AS AND OR NOT NULL DISTINCT HAVING";

pub(super) const GENERIC_KW: &str = "fn def func function let const var return if else for while switch \
    case break continue struct class enum public private static void import include new try \
    catch throw";

pub(super) fn word_in(list: &str, word: &str) -> bool {
    list.split_whitespace().any(|k| k == word)
}

pub(super) fn is_builtin_type(word: &str, lang: Lang) -> bool {
    match lang {
        Lang::Rust => word_in(RUST_TYPES, word),
        Lang::Go => word_in(GO_TYPES, word),
        Lang::JsTs => word_in(JS_TYPES, word),
        _ => false,
    }
}

pub(super) fn is_keyword(word: &str, lang: Lang) -> bool {
    match lang {
        Lang::Rust => word_in(RUST_KW, word),
        Lang::Python => word_in(PY_KW, word),
        Lang::JsTs => word_in(JS_KW, word),
        Lang::Go => word_in(GO_KW, word),
        Lang::Shell => word_in(SH_KW, word),
        Lang::Sql => word_in(SQL_KW, &word.to_ascii_uppercase()),
        Lang::CLike | Lang::Generic => word_in(GENERIC_KW, word),
        Lang::Json | Lang::TomlYaml | Lang::Diff => false,
    }
}
