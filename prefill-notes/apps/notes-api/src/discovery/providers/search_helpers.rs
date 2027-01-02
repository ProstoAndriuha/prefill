use super::*;

pub(super) async fn json(client: &Client, url: Url) -> Result<Value, ProviderError> {
    serde_json::from_slice(&fetch(client, url, MAX_JSON).await?)
        .map_err(|_| ProviderError::Upstream)
}

pub(super) fn url(s: &str) -> Url {
    Url::parse(s).expect("fixed provider URL")
}

pub(super) fn page(books: Vec<Book>, next_page: Option<u32>, source: &str) -> SearchPage {
    SearchPage {
        books,
        next_page,
        source: source.into(),
    }
}

pub(super) fn matches_words(haystack: &str, needle: &str) -> bool {
    let haystack = haystack.to_lowercase();
    needle
        .split_whitespace()
        .all(|word| haystack.contains(&word.to_lowercase()))
}

pub(super) fn local_search(
    index: &[LocalBook],
    q: &str,
    n: u32,
    language: &str,
    sort: &str,
    genre: &str,
) -> SearchPage {
    let mut rows: Vec<_> = index
        .iter()
        .filter(|r| {
            (language.is_empty()
                || language == "all"
                || r.3
                    .split(',')
                    .any(|l| l.trim().eq_ignore_ascii_case(language)))
                && (genre.is_empty() || genre == "all" || matches_words(&r.4, genre))
                && (q.is_empty() || matches_words(&format!("{} {} {}", r.1, r.2, r.4), q))
        })
        .collect();
    if sort == "new" {
        rows.sort_unstable_by(|a, b| b.5.cmp(&a.5).then(b.0.cmp(&a.0)));
    } else {
        rows.sort_unstable_by(|a, b| b.6.cmp(&a.6).then(a.0.cmp(&b.0)));
    }
    let start = (n as usize - 1).saturating_mul(PAGE);
    let next = (start + PAGE < rows.len()).then_some(n + 1);
    page(
        rows.into_iter()
            .skip(start)
            .take(PAGE)
            .map(pg_book)
            .collect(),
        next,
        "gutenberg",
    )
}

pub(super) fn pg_remote_book(v: &Value) -> Option<Book> {
    if v["copyright"].as_bool() != Some(false) || v["formats"]["application/epub+zip"].is_null() {
        return None;
    }
    let id = u32::try_from(v["id"].as_u64()?).ok().filter(|id| *id > 0)?;
    let title = v["title"].as_str()?.trim();
    if title.is_empty() {
        return None;
    }
    let author = v["authors"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| x["name"].as_str())
        .collect::<Vec<_>>()
        .join(", ");
    let language = v["languages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| x.as_str())
        .collect::<Vec<_>>()
        .join(",");
    Some(Book {
        id: id.to_string(),
        title: bounded(title, 350),
        author: bounded(&author, 240),
        language,
        cover: cover_path("gutenberg", id),
        description: None,
        source: "gutenberg".into(),
        source_url: format!("https://www.gutenberg.org/ebooks/{id}"),
        can_read: true,
    })
}

pub(super) fn ol_book(v: &Value) -> Option<Book> {
    let key = v["key"].as_str()?.strip_prefix("/works/")?;
    if !key.starts_with("OL")
        || !key.ends_with('W')
        || !key[2..key.len() - 1].bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let title = v["title"].as_str()?.trim();
    if title.is_empty() {
        return None;
    }
    let author = v["author_name"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| x.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    let language = v["language"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| x.as_str())
        .take(5)
        .collect::<Vec<_>>()
        .join(",");
    let cover = v["cover_i"]
        .as_u64()
        .and_then(|x| u32::try_from(x).ok())
        .filter(|x| *x > 0)
        .and_then(|x| cover_path("openlibrary", x));
    Some(Book {
        id: key.into(),
        title: bounded(title, 350),
        author: bounded(&author, 240),
        language,
        cover,
        description: None,
        source: "openlibrary".into(),
        source_url: format!("https://openlibrary.org/works/{key}"),
        can_read: false,
    })
}
