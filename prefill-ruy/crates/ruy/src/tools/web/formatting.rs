use super::*;

pub(crate) fn format_search_results(
    kind: SearchProviderKind,
    query: &str,
    val: &Value,
    limit: usize,
) -> String {
    let mut out = Vec::new();
    if let Some(ans) = val
        .get("answer")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
    {
        out.push(format!("Summary: {}", ans.trim()));
    }

    let items: &[Value] = match kind {
        SearchProviderKind::Tavily | SearchProviderKind::Exa => {
            val.get("results").and_then(Value::as_array)
        }
        SearchProviderKind::Brave => val
            .get("web")
            .and_then(|w| w.get("results"))
            .and_then(Value::as_array),
        SearchProviderKind::Serper => val.get("organic").and_then(Value::as_array),
    }
    .map(Vec::as_slice)
    .unwrap_or(&[]);

    for (i, item) in items.iter().take(limit).enumerate() {
        let title = str_field(item, &["title"]).unwrap_or("(untitled)");
        let url = str_field(item, &["url", "link"]).unwrap_or("");
        let snippet = str_field(item, &["content", "description", "snippet", "text"])
            .or_else(|| {
                item.get("highlights")
                    .and_then(Value::as_array)
                    .and_then(|a| a.first())
                    .and_then(Value::as_str)
            })
            .unwrap_or("");
        let clean = snippet.split_whitespace().collect::<Vec<_>>().join(" ");
        out.push(format!("{}. {title}\n   {url}\n   {clean}", i + 1));
    }

    if out.is_empty() {
        return format!("No web results found for '{query}'.");
    }
    truncate_head_tail(&out.join("\n\n"), MAX_FETCH_BYTES)
}

pub(super) fn str_field<'a>(item: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter()
        .find_map(|k| item.get(*k).and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

/// Lightweight zero-dep HTML-to-text extractor (drops script/style blocks & tags).
pub(crate) fn strip_html_to_text(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len().min(MAX_FETCH_BYTES));
    let mut i = 0;
    let bytes = html.as_bytes();
    while i < bytes.len() {
        if bytes[i] == b'<' {
            let rest_lower = &lower[i..];
            if rest_lower.starts_with("<script")
                && let Some(end) = rest_lower.find("</script>")
            {
                i += end + 9;
                continue;
            }
            if rest_lower.starts_with("<style")
                && let Some(end) = rest_lower.find("</style>")
            {
                i += end + 8;
                continue;
            }
            if let Some(gt) = html[i..].find('>') {
                out.push(' ');
                i += gt + 1;
                continue;
            }
        }
        if let Some(ch) = html[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}
