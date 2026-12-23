//! Public catalog adapters. Network destinations are constructed here from fixed hosts.
//! The Gutenberg index is built from the mirror's public RDF export, and is searched locally.
use std::{
    collections::HashSet,
    fmt,
    io::{Cursor, Read, Write},
    sync::{Arc, OnceLock, RwLock},
};

use chrono::NaiveDate;
use flate2::read::MultiGzDecoder;
use reqwest::{Client, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

const MIRROR: &str = "https://mirror.cs.odu.edu/gutenberg-epub";
const MAX_JSON: usize = 1024 * 1024;
const MAX_BOOK: usize = 32 * 1024 * 1024;
const MAX_SOURCE: usize = 64 * 1024 * 1024;
const PAGE: usize = 24;
const INDEX: &[u8] = include_bytes!("gutenberg-index.jsonl.gz");

#[derive(Debug, Clone, Copy)]
pub enum ProviderError {
    Invalid,
    Upstream,
    Unavailable,
    RateLimited(Option<u64>),
}

impl fmt::Display for ProviderError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{}",
            match self {
                Self::Invalid => "Invalid catalog request",
                Self::Upstream => "Catalog provider unavailable",
                Self::Unavailable => "This edition is unavailable",
                Self::RateLimited(_) => "Catalog provider rate limit reached",
            }
        )
    }
}
impl std::error::Error for ProviderError {}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Book {
    pub id: String,
    pub title: String,
    pub author: String,
    pub language: String,
    pub cover: Option<String>,
    pub description: Option<String>,
    pub source: String,
    pub source_url: String,
    pub can_read: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchPage {
    pub books: Vec<Book>,
    pub next_page: Option<u32>,
    pub source: String,
}

#[derive(Clone)]
pub struct Providers {
    gutendex: Option<Url>,
    catalog: Arc<RwLock<Arc<Catalog>>>,
}

#[derive(Deserialize)]
struct LocalBook(u32, String, String, String, String, String, u64);

/// An immutable, fully validated catalog snapshot.
pub(super) struct Catalog {
    books: Vec<LocalBook>,
    pub(super) version: String,
    pub(super) latest_issued: Option<NaiveDate>,
}

impl Catalog {
    pub(super) fn decode(bytes: &[u8], minimum: usize) -> Result<Self, String> {
        const LIMIT: u64 = 96 * 1024 * 1024;
        if bytes.len() > 32 * 1024 * 1024 {
            return Err("Compressed catalog exceeds limit".into());
        }
        let mut json = String::new();
        MultiGzDecoder::new(bytes)
            .take(LIMIT + 1)
            .read_to_string(&mut json)
            .map_err(|_| "Invalid compressed catalog")?;
        if json.len() as u64 > LIMIT {
            return Err("Expanded catalog exceeds limit".into());
        }
        let mut books: Vec<LocalBook> = Vec::new();
        let mut latest_issued: Option<NaiveDate> = None;
        for line in json.lines() {
            let book: LocalBook = serde_json::from_str(line).map_err(|_| "Invalid catalog row")?;
            if book.0 == 0
                || books.last().is_some_and(|last| last.0 >= book.0)
                || book.1.trim().is_empty()
                || book.1.chars().count() > 350
                || book.2.chars().count() > 240
                || book.3.chars().count() > 80
                || book.4.chars().count() > 700
                || book.5.chars().count() > 10
                || books.len() >= 300_000
            {
                return Err("Invalid or unordered catalog record".into());
            }
            if let Ok(date) = NaiveDate::parse_from_str(&book.5, "%Y-%m-%d") {
                latest_issued = Some(latest_issued.map_or(date, |previous| previous.max(date)));
            }
            books.push(book);
        }
        if books.len() < minimum {
            return Err("Incomplete catalog".into());
        }
        let version = Sha256::digest(bytes)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        Ok(Self {
            books,
            version,
            latest_issued,
        })
    }

    pub(super) fn count(&self) -> usize {
        self.books.len()
    }
}

fn bundled_catalog() -> Arc<Catalog> {
    static CATALOG: OnceLock<Arc<Catalog>> = OnceLock::new();
    CATALOG
        .get_or_init(|| Arc::new(Catalog::decode(INDEX, 1000).expect("valid bundled catalog")))
        .clone()
}

fn local_book(rows: &[LocalBook], id: u32) -> Option<&LocalBook> {
    rows.binary_search_by_key(&id, |row| row.0)
        .ok()
        .map(|i| &rows[i])
}

fn numeric_id(s: &str) -> Result<u32, ProviderError> {
    if s.is_empty() || s.len() > 9 || !s.bytes().all(|c| c.is_ascii_digit()) {
        return Err(ProviderError::Invalid);
    }
    s.parse::<u32>()
        .ok()
        .filter(|x| *x > 0)
        .ok_or(ProviderError::Invalid)
}

fn valid_slug(s: &str) -> bool {
    (3..=180).contains(&s.len())
        && s.contains('_')
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-' || c == b'_')
        && !s.starts_with(['-', '_'])
        && !s.ends_with(['-', '_'])
        && !s.contains("__")
}

fn bounded(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

fn cover_path(source: &str, id: u32) -> Option<String> {
    Some(format!("/drive/api/books/cover/{source}/{id}"))
}

fn pg_book(row: &LocalBook) -> Book {
    Book {
        id: row.0.to_string(),
        title: row.1.clone(),
        author: row.2.clone(),
        language: row.3.clone(),
        cover: cover_path("gutenberg", row.0),
        description: None,
        source: "gutenberg".into(),
        source_url: format!("https://www.gutenberg.org/ebooks/{}", row.0),
        can_read: true,
    }
}

async fn request(client: &Client, url: Url) -> Result<reqwest::Response, ProviderError> {
    client
        .get(url)
        .header(
            reqwest::header::USER_AGENT,
            "Prefill-Books/1.0 (+https://prefill.here/books/)",
        )
        .send()
        .await
        .map_err(|_| ProviderError::Upstream)
}

async fn fetch(client: &Client, url: Url, limit: usize) -> Result<Vec<u8>, ProviderError> {
    read_response(request(client, url).await?, limit).await
}

fn check_status(
    status: StatusCode,
    headers: &reqwest::header::HeaderMap,
) -> Result<(), ProviderError> {
    if status == StatusCode::TOO_MANY_REQUESTS
        || (status == StatusCode::FORBIDDEN
            && headers
                .get("x-ratelimit-remaining")
                .and_then(|v| v.to_str().ok())
                == Some("0"))
    {
        let wait = headers
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse().ok())
            .or_else(|| {
                let reset: u64 = headers
                    .get("x-ratelimit-reset")?
                    .to_str()
                    .ok()?
                    .parse()
                    .ok()?;
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .ok()?
                    .as_secs();
                Some(reset.saturating_sub(now).max(1))
            });
        return Err(ProviderError::RateLimited(wait));
    }
    if status == StatusCode::NOT_FOUND {
        return Err(ProviderError::Unavailable);
    }
    // Redirects are rejected here. Only the Open Library cover path handles
    // validated redirects explicitly.
    if !status.is_success() {
        return Err(ProviderError::Upstream);
    }
    Ok(())
}

async fn read_response(
    mut response: reqwest::Response,
    limit: usize,
) -> Result<Vec<u8>, ProviderError> {
    check_status(response.status(), response.headers())?;
    if response.content_length().is_some_and(|n| n > limit as u64) {
        return Err(ProviderError::Upstream);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| ProviderError::Upstream)?
    {
        if chunk.len() > limit.saturating_sub(bytes.len()) {
            return Err(ProviderError::Upstream);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

// Open Library serves some covers through Internet Archive ZIP entries.
// Accept only the exact cover for this ID at each redirect.
fn open_library_redirect(location: &str, id: u32) -> Result<Url, ProviderError> {
    let parsed = Url::parse(location).map_err(|_| ProviderError::Upstream)?;
    let authority = location
        .strip_prefix("https://")
        .and_then(|s| s.split(['/', '?', '#']).next())
        .ok_or(ProviderError::Upstream)?;
    let host = parsed.host_str().ok_or(ProviderError::Upstream)?;
    if parsed.scheme() != "https"
        || authority != host
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port().is_some()
        || parsed.fragment().is_some()
    {
        return Err(ProviderError::Upstream);
    }
    let storage = host
        .strip_prefix("ia")
        .and_then(|s| {
            s.strip_suffix(".us.archive.org")
                .or_else(|| s.strip_suffix(".archive.org"))
        })
        .is_some_and(|number| number.len() == 6 && number.bytes().all(|c| c.is_ascii_digit()));
    if host != "archive.org" && !storage {
        return Err(ProviderError::Upstream);
    }
    let item = format!("m_covers_{:04}", id / 1_000_000);
    let zip = format!("{item}_{:02}.zip", (id / 10_000) % 100);
    let image = format!("{id:010}-M.jpg");
    let download = format!("/download/{item}/{zip}/{image}");
    if parsed.path() == download && parsed.query().is_none() {
        return Ok(parsed);
    }
    if !storage || parsed.path() != "/view_archive.php" {
        return Err(ProviderError::Upstream);
    }
    let pairs: Vec<_> = parsed.query_pairs().collect();
    if pairs.len() != 2 {
        return Err(ProviderError::Upstream);
    }
    let archive = pairs
        .iter()
        .find(|(k, _)| k == "archive")
        .map(|(_, v)| v.as_ref());
    let file = pairs
        .iter()
        .find(|(k, _)| k == "file")
        .map(|(_, v)| v.as_ref());
    let archive = archive.ok_or(ProviderError::Upstream)?;
    let suffix = format!("/items/{item}/{zip}");
    let node = archive
        .strip_suffix(&suffix)
        .and_then(|s| s.strip_prefix('/'))
        .ok_or(ProviderError::Upstream)?;
    if !(1..=3).contains(&node.len())
        || !node.bytes().all(|c| c.is_ascii_digit())
        || file != Some(image.as_str())
    {
        return Err(ProviderError::Upstream);
    }
    drop(pairs);
    Ok(parsed)
}

async fn open_library_cover(
    client: &Client,
    mut url: Url,
    id: u32,
) -> Result<Vec<u8>, ProviderError> {
    const MAX_COVER: usize = 2 * 1024 * 1024;
    for hop in 0..=3 {
        let response = request(client, url).await?;
        if response.status().is_redirection() {
            if hop == 3 {
                return Err(ProviderError::Upstream);
            }
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or(ProviderError::Upstream)?;
            url = open_library_redirect(location, id)?;
        } else {
            return read_response(response, MAX_COVER).await;
        }
    }
    Err(ProviderError::Upstream)
}

async fn json(client: &Client, url: Url) -> Result<Value, ProviderError> {
    serde_json::from_slice(&fetch(client, url, MAX_JSON).await?)
        .map_err(|_| ProviderError::Upstream)
}

fn url(s: &str) -> Url {
    Url::parse(s).expect("fixed provider URL")
}

fn page(books: Vec<Book>, next_page: Option<u32>, source: &str) -> SearchPage {
    SearchPage {
        books,
        next_page,
        source: source.into(),
    }
}

fn matches_words(haystack: &str, needle: &str) -> bool {
    let haystack = haystack.to_lowercase();
    needle
        .split_whitespace()
        .all(|word| haystack.contains(&word.to_lowercase()))
}

fn local_search(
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

fn pg_remote_book(v: &Value) -> Option<Book> {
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

fn ol_book(v: &Value) -> Option<Book> {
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

fn standard_book(v: &Value) -> Option<Book> {
    let name = v["name"].as_str()?;
    if !valid_slug(name) || v["full_name"].as_str()? != format!("standardebooks/{name}") {
        return None;
    }
    let description = v["description"]
        .as_str()?
        .strip_prefix("Epub source for the Standard Ebooks edition of ")?;
    let (title, author) = description.rsplit_once(", by ")?;
    if title.is_empty() || author.is_empty() {
        return None;
    }
    Some(Book {
        id: name.into(),
        title: bounded(title, 350),
        author: bounded(author, 240),
        language: "en".into(),
        cover: Some(format!("/drive/api/books/cover/standard/{name}")),
        description: None,
        source: "standard".into(),
        source_url: format!(
            "https://standardebooks.org/ebooks/{}",
            name.replace('_', "/")
        ),
        can_read: true,
    })
}

impl Providers {
    fn catalog(&self) -> Arc<Catalog> {
        self.catalog
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub fn catalog_version(&self) -> String {
        self.catalog().version.clone()
    }

    pub fn contains_gutenberg(&self, id: u32) -> bool {
        local_book(&self.catalog().books, id).is_some()
    }

    pub(super) fn catalog_count(&self) -> usize {
        self.catalog().count()
    }

    pub(super) fn catalog_latest_issued(&self) -> Option<NaiveDate> {
        self.catalog().latest_issued
    }

    pub(super) fn install_catalog(&self, catalog: Catalog) {
        *self.catalog.write().unwrap_or_else(|e| e.into_inner()) = Arc::new(catalog);
    }

    pub fn local_gutenberg(&self) -> bool {
        self.gutendex.is_none()
    }
    /// A custom Gutendex address is an administrator setting, never a request parameter.
    pub fn new(gutendex_base: Option<&str>) -> Result<Self, ProviderError> {
        let gutendex = if let Some(base) = gutendex_base.filter(|s| !s.trim().is_empty()) {
            let mut u = Url::parse(base).map_err(|_| ProviderError::Invalid)?;
            let local = matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
            if !(u.scheme() == "https" || (u.scheme() == "http" && local))
                || u.host_str().is_none()
                || !u.username().is_empty()
                || u.password().is_some()
                || u.query().is_some()
                || u.fragment().is_some()
            {
                return Err(ProviderError::Invalid);
            }
            if !u.path().ends_with('/') {
                u.set_path(&format!("{}/", u.path()));
            }
            Some(u)
        } else {
            None
        };
        Ok(Self {
            gutendex,
            catalog: Arc::new(RwLock::new(bundled_catalog())),
        })
    }

    pub async fn search(
        &self,
        client: &Client,
        source: &str,
        q: &str,
        n: u32,
        language: &str,
        sort: &str,
        genre: &str,
    ) -> Result<SearchPage, ProviderError> {
        if n == 0
            || n > 1000
            || q.chars().count() > 160
            || genre.chars().count() > 80
            || language.len() > 12
            || !matches!(sort, "" | "popular" | "new")
        {
            return Err(ProviderError::Invalid);
        }
        match source {
            "gutenberg" => {
                // A local rights-filtered snapshot avoids one network request per search.
                // Self hosted Gutendex can be configured for live additions.
                if let Some(base) = &self.gutendex {
                    let mut u = base.join("books/").map_err(|_| ProviderError::Invalid)?;
                    {
                        let mut p = u.query_pairs_mut();
                        p.append_pair("copyright", "false")
                            .append_pair("mime_type", "application/epub+zip")
                            .append_pair("page", &n.to_string());
                        if !q.is_empty() {
                            p.append_pair("search", q);
                        }
                        if !genre.is_empty() && genre != "all" {
                            p.append_pair("topic", genre);
                        }
                        if !language.is_empty() && language != "all" {
                            p.append_pair("languages", language);
                        }
                    }
                    match json(client, u).await {
                        Ok(v) => {
                            let books = v["results"]
                                .as_array()
                                .into_iter()
                                .flatten()
                                .filter_map(pg_remote_book)
                                .collect();
                            let next = (!v["next"].is_null()).then_some(n + 1);
                            return Ok(page(books, next, source));
                        }
                        Err(error @ ProviderError::RateLimited(_)) => return Err(error),
                        Err(_) => {} // local index remains available during an outage
                    }
                }
                let (q, language, sort, genre) = (
                    q.to_owned(),
                    language.to_owned(),
                    sort.to_owned(),
                    genre.to_owned(),
                );
                let catalog = self.catalog();
                tokio::task::spawn_blocking(move || {
                    local_search(&catalog.books, &q, n, &language, &sort, &genre)
                })
                .await
                .map_err(|_| ProviderError::Upstream)
            }
            "openlibrary" => {
                let mut u = url("https://openlibrary.org/search.json");
                let mut query = if q.trim().is_empty() {
                    "*:*".to_owned()
                } else {
                    q.trim().to_owned()
                };
                query.push_str(" AND ebook_access:(public OR borrowable)");
                if !genre.is_empty() && genre != "all" {
                    let safe: String = genre
                        .chars()
                        .filter(|c| c.is_alphanumeric() || *c == ' ' || *c == '-')
                        .collect();
                    if !safe.is_empty() {
                        query.push_str(&format!(" AND subject:\"{safe}\""));
                    }
                }
                let lang = match language {
                    "en" => "eng",
                    "fr" => "fre",
                    "es" => "spa",
                    "de" => "ger",
                    "it" => "ita",
                    "pt" => "por",
                    "nl" => "dut",
                    "la" => "lat",
                    "ja" => "jpn",
                    "zh" => "chi",
                    "ru" => "rus",
                    "hi" => "hin",
                    _ => "",
                };
                if !lang.is_empty() {
                    query.push_str(&format!(" AND language:{lang}"));
                }
                {
                    let mut p = u.query_pairs_mut();
                    p.append_pair("q", &query)
                        .append_pair(
                            "fields",
                            "key,title,author_name,language,cover_i,ebook_access",
                        )
                        .append_pair("limit", &PAGE.to_string())
                        .append_pair("page", &n.to_string());
                    if sort == "new" {
                        p.append_pair("sort", "new");
                    }
                }
                let v = json(client, u).await?;
                let books = v["docs"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(ol_book)
                    .collect();
                let count = v["numFound"]
                    .as_u64()
                    .or_else(|| v["num_found"].as_u64())
                    .unwrap_or(0);
                Ok(page(
                    books,
                    (u64::from(n) * (PAGE as u64) < count).then_some(n + 1),
                    source,
                ))
            }
            "standard" => {
                if !language.is_empty() && language != "all" && language != "en" {
                    return Ok(page(vec![], None, source));
                }
                if n > 42 {
                    return Ok(page(vec![], None, source));
                } // GitHub search exposes at most 1,000 results
                let safe_terms = |s: &str| -> String {
                    s.chars()
                        .map(|c| {
                            if c.is_alphanumeric() || c == '-' {
                                c
                            } else {
                                ' '
                            }
                        })
                        .collect()
                };
                let query = format!(
                    "org:standardebooks \"Epub source for the Standard Ebooks edition\" in:description {} {}",
                    safe_terms(q),
                    if genre == "all" {
                        String::new()
                    } else {
                        safe_terms(genre)
                    }
                );
                let mut u = url("https://api.github.com/search/repositories");
                {
                    let mut p = u.query_pairs_mut();
                    p.append_pair("q", &query)
                        .append_pair("per_page", &PAGE.to_string())
                        .append_pair("page", &n.to_string());
                    if sort == "new" {
                        p.append_pair("sort", "updated")
                            .append_pair("order", "desc");
                    } else if q.is_empty() {
                        p.append_pair("sort", "stars").append_pair("order", "desc");
                    }
                }
                let v = json(client, u).await?;
                let books = v["items"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(standard_book)
                    .collect();
                let count = v["total_count"].as_u64().unwrap_or(0).min(1000);
                Ok(page(
                    books,
                    (u64::from(n) * (PAGE as u64) < count).then_some(n + 1),
                    source,
                ))
            }
            _ => Err(ProviderError::Invalid),
        }
    }

    pub async fn file(
        &self,
        client: &Client,
        source: &str,
        id: &str,
    ) -> Result<Vec<u8>, ProviderError> {
        match source {
            "gutenberg" => {
                let id = numeric_id(id)?;
                if local_book(&self.catalog().books, id).is_none() {
                    let Some(base) = &self.gutendex else {
                        return Err(ProviderError::Unavailable);
                    };
                    let u = base
                        .join(&format!("books/{id}/"))
                        .map_err(|_| ProviderError::Invalid)?;
                    let v = json(client, u).await?;
                    if pg_remote_book(&v).is_none() {
                        return Err(ProviderError::Unavailable);
                    }
                }
                let bytes =
                    fetch(client, url(&format!("{MIRROR}/{id}/pg{id}.epub")), MAX_BOOK).await?;
                if !bytes.starts_with(&[0x50, 0x4b, 0x03, 0x04]) {
                    return Err(ProviderError::Upstream);
                }
                Ok(bytes)
            }
            "standard" => {
                if !valid_slug(id) {
                    return Err(ProviderError::Invalid);
                }
                let v = json(
                    client,
                    url(&format!("https://api.github.com/repos/standardebooks/{id}")),
                )
                .await?;
                if standard_book(&v).is_none() {
                    return Err(ProviderError::Unavailable);
                }
                let branch = v["default_branch"]
                    .as_str()
                    .ok_or(ProviderError::Upstream)?;
                if branch.is_empty()
                    || branch.len() > 80
                    || !branch
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
                {
                    return Err(ProviderError::Upstream);
                }
                let bytes = fetch(
                    client,
                    url(&format!(
                        "https://codeload.github.com/standardebooks/{id}/zip/refs/heads/{branch}"
                    )),
                    MAX_SOURCE,
                )
                .await?;
                let id = id.to_owned();
                tokio::task::spawn_blocking(move || package_standard(bytes, &id))
                    .await
                    .map_err(|_| ProviderError::Upstream)?
            }
            _ => Err(ProviderError::Invalid),
        }
    }

    pub async fn cover(
        &self,
        client: &Client,
        source: &str,
        id: &str,
    ) -> Result<Vec<u8>, ProviderError> {
        // Bound validation and body retrieval together so an unavailable image service
        // cannot hold the cover queue open.
        let timeout_secs = if source == "openlibrary" { 12 } else { 5 };
        let data = tokio::time::timeout(std::time::Duration::from_secs(timeout_secs), async {
            let u = match source {
                "gutenberg" => {
                    let number = numeric_id(id)?;
                    if local_book(&self.catalog().books, number).is_none() {
                        let base = self.gutendex.as_ref().ok_or(ProviderError::Unavailable)?;
                        let metadata = base
                            .join(&format!("books/{number}/"))
                            .map_err(|_| ProviderError::Invalid)?;
                        if pg_remote_book(&json(client, metadata).await?).is_none() {
                            return Err(ProviderError::Unavailable);
                        }
                    }
                    url(&format!("{MIRROR}/{number}/pg{number}.cover.medium.jpg"))
                }
                "openlibrary" => {
                    let id = numeric_id(id)?;
                    url(&format!(
                        "https://covers.openlibrary.org/b/id/{id}-M.jpg?default=false"
                    ))
                }
                "standard" if valid_slug(id) => {
                    // Standard Ebooks publishes thumbnails at the canonical edition path.
                    url(&format!(
                        "https://standardebooks.org/ebooks/{}/downloads/cover-thumbnail.jpg",
                        id.replace('_', "/")
                    ))
                }
                _ => return Err(ProviderError::Invalid),
            };
            if source == "openlibrary" {
                open_library_cover(client, u, numeric_id(id)?).await
            } else {
                fetch(client, u, 2 * 1024 * 1024).await
            }
        })
        .await
        .map_err(|_| ProviderError::Unavailable)??;
        if !(data.starts_with(&[0xff, 0xd8, 0xff])
            || data.starts_with(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        {
            return Err(ProviderError::Upstream);
        }
        Ok(data)
    }
}

fn package_standard(bytes: Vec<u8>, id: &str) -> Result<Vec<u8>, ProviderError> {
    use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|_| ProviderError::Upstream)?;
    if archive.len() > 12_000 {
        return Err(ProviderError::Upstream);
    }
    let mut files = Vec::new();
    let mut seen = HashSet::new();
    let mut license = false;
    let mut total = 0u64;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|_| ProviderError::Upstream)?;
        let name = entry.name().to_owned();
        let Some((root, path)) = name.split_once('/') else {
            continue;
        };
        if !root.starts_with(&format!("{id}-"))
            || root.contains("..")
            || path.split('/').any(|p| p == ".." || p == ".")
            || name.contains('\\')
            || entry.is_dir()
        {
            continue;
        }
        if entry.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000) {
            return Err(ProviderError::Upstream);
        }
        if path == "LICENSE.md" {
            let mut text = String::new();
            entry
                .take(128 * 1024)
                .read_to_string(&mut text)
                .map_err(|_| ProviderError::Upstream)?;
            license = text.contains("CC0") && text.contains("United States");
            continue;
        }
        let Some(path) = path.strip_prefix("src/") else {
            continue;
        };
        if path.is_empty() || path == "mimetype" {
            continue;
        }
        total = total.saturating_add(entry.size());
        if entry.size() > 32 * 1024 * 1024
            || total > 192 * 1024 * 1024
            || !seen.insert(path.to_owned())
        {
            return Err(ProviderError::Upstream);
        }
        let mut data = Vec::new();
        entry
            .by_ref()
            .take(32 * 1024 * 1024 + 1)
            .read_to_end(&mut data)
            .map_err(|_| ProviderError::Upstream)?;
        if data.len() > 32 * 1024 * 1024 {
            return Err(ProviderError::Upstream);
        }
        files.push((path.to_owned(), data));
    }
    if !license || !seen.contains("META-INF/container.xml") || !seen.contains("epub/content.opf") {
        return Err(ProviderError::Unavailable);
    }
    let mut out = ZipWriter::new(Cursor::new(Vec::new()));
    out.start_file(
        "mimetype",
        SimpleFileOptions::default().compression_method(CompressionMethod::Stored),
    )
    .map_err(|_| ProviderError::Upstream)?;
    out.write_all(b"application/epub+zip")
        .map_err(|_| ProviderError::Upstream)?;
    for (path, data) in files {
        out.start_file(
            path,
            SimpleFileOptions::default().compression_method(CompressionMethod::Deflated),
        )
        .map_err(|_| ProviderError::Upstream)?;
        out.write_all(&data).map_err(|_| ProviderError::Upstream)?;
    }
    let bytes = out
        .finish()
        .map_err(|_| ProviderError::Upstream)?
        .into_inner();
    if bytes.len() > MAX_BOOK {
        return Err(ProviderError::Unavailable);
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn open_library_redirects_require_the_exact_cover() {
        let id = 12_824_691;
        let download =
            "https://archive.org/download/m_covers_0012/m_covers_0012_82.zip/0012824691-M.jpg";
        let storage = "https://ia600505.us.archive.org/view_archive.php?archive=/5/items/m_covers_0012/m_covers_0012_82.zip&file=0012824691-M.jpg";
        assert!(open_library_redirect(download, id).is_ok());
        assert!(open_library_redirect(storage, id).is_ok());
        for bad in [
            download.replace("https:", "http:"),
            download.replace("archive.org", "archive.org.evil.example"),
            download.replace("archive.org", "archive.org:443"),
            download.replace("archive.org", "user@archive.org"),
            download.replace("0012824691-M.jpg", "0012824692-M.jpg"),
            download.replace(".zip/", ".zip/../"),
            format!("{download}?extra=1"),
            storage.replace(
                "ia600505.us.archive.org",
                "ia600505.us.archive.org.evil.example",
            ),
            storage.replace("ia600505.us.archive.org", "evil.archive.org"),
            storage.replace("/5/items/", "/5/other/"),
            storage.replace("file=0012824691-M.jpg", "file=../../secret"),
            format!("{storage}&file=0012824691-M.jpg"),
            format!("{storage}#fragment"),
        ] {
            assert!(open_library_redirect(&bad, id).is_err(), "{bad}");
        }
        assert!(open_library_redirect(download, id + 1).is_err());
        assert!(open_library_redirect(storage, id + 1).is_err());
    }

    #[test]
    fn generic_fetch_rejects_redirects() {
        let headers = reqwest::header::HeaderMap::new();
        for status in [
            StatusCode::MOVED_PERMANENTLY,
            StatusCode::FOUND,
            StatusCode::SEE_OTHER,
            StatusCode::TEMPORARY_REDIRECT,
            StatusCode::PERMANENT_REDIRECT,
        ] {
            assert!(matches!(
                check_status(status, &headers),
                Err(ProviderError::Upstream)
            ));
        }
    }

    #[test]
    fn rejects_untrusted_ids_and_bases() {
        for id in [
            "../etc",
            "a/b",
            "file:///x",
            "author_book?url=x",
            "AUTHOR_Book",
            "_bad",
            "a__b",
        ] {
            assert!(!valid_slug(id));
        }
        assert!(valid_slug("jane-austen_pride-and-prejudice"));
        assert!(numeric_id("1342").is_ok());
        assert!(numeric_id("0").is_err());
        assert!(numeric_id("1/../2").is_err());
        assert!(Providers::new(Some("http://127.0.0.1:8000/")).is_ok());
        assert!(Providers::new(Some("http://example.com/")).is_err());
        assert!(Providers::new(Some("https://user:pass@example.com/")).is_err());
    }
    #[test]
    fn only_public_epubs_are_readable() {
        let mut book = serde_json::json!({"id":1342,"title":"Pride","copyright":false,"formats":{"application/epub+zip":"ignored"}});
        assert!(pg_remote_book(&book).is_some());
        book["copyright"] = true.into();
        assert!(pg_remote_book(&book).is_none());
        book["copyright"] = false.into();
        book["formats"] = serde_json::json!({});
        assert!(pg_remote_book(&book).is_none());
        assert!(ol_book(&serde_json::json!({"key":"/works/../../evil","title":"X"})).is_none());
    }
    #[test]
    fn standard_metadata_requires_official_repository() {
        let mut v = serde_json::json!({"name":"jane-austen_pride","full_name":"standardebooks/jane-austen_pride",
            "description":"Epub source for the Standard Ebooks edition of Pride, by Jane Austen"});
        assert!(standard_book(&v).is_some());
        v["full_name"] = "someone/jane-austen_pride".into();
        assert!(standard_book(&v).is_none());
    }
    #[test]
    fn bundled_index_searches_and_pages() {
        let catalog = bundled_catalog();
        assert!(catalog.count() > 1000);
        let found = local_search(&catalog.books, "pride prejudice", 1, "en", "popular", "");
        assert!(found.books.iter().any(|b| b.id == "1342"));
        let first = local_search(&catalog.books, "", 1, "en", "popular", "");
        assert_eq!(first.books.len(), PAGE);
        assert_eq!(first.next_page, Some(2));
    }
}
