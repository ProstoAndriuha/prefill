use super::*;

pub(super) const MIRROR: &str = "https://mirror.cs.odu.edu/gutenberg-epub";

pub(super) const MAX_JSON: usize = 1024 * 1024;

pub(super) const MAX_BOOK: usize = 32 * 1024 * 1024;

pub(super) const MAX_SOURCE: usize = 64 * 1024 * 1024;

pub(super) const PAGE: usize = 24;

pub(super) const INDEX: &[u8] = include_bytes!("../gutenberg-index.jsonl.gz");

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
    pub(super) gutendex: Option<Url>,
    pub(super) catalog: Arc<RwLock<Arc<Catalog>>>,
}

#[derive(Deserialize)]
pub(super) struct LocalBook(pub(super) u32, pub(super) String, pub(super) String, pub(super) String, pub(super) String, pub(super) String, pub(super) u64);

/// An immutable, fully validated catalog snapshot.
pub(in super::super) struct Catalog {
    pub(super) books: Vec<LocalBook>,
    pub(in super::super) version: String,
    pub(in super::super) latest_issued: Option<NaiveDate>,
}

impl Catalog {
    pub(in super::super) fn decode(bytes: &[u8], minimum: usize) -> Result<Self, String> {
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

    pub(in super::super) fn count(&self) -> usize {
        self.books.len()
    }
}

pub(super) fn bundled_catalog() -> Arc<Catalog> {
    static CATALOG: OnceLock<Arc<Catalog>> = OnceLock::new();
    CATALOG
        .get_or_init(|| Arc::new(Catalog::decode(INDEX, 1000).expect("valid bundled catalog")))
        .clone()
}

pub(super) fn local_book(rows: &[LocalBook], id: u32) -> Option<&LocalBook> {
    rows.binary_search_by_key(&id, |row| row.0)
        .ok()
        .map(|i| &rows[i])
}

pub(super) fn numeric_id(s: &str) -> Result<u32, ProviderError> {
    if s.is_empty() || s.len() > 9 || !s.bytes().all(|c| c.is_ascii_digit()) {
        return Err(ProviderError::Invalid);
    }
    s.parse::<u32>()
        .ok()
        .filter(|x| *x > 0)
        .ok_or(ProviderError::Invalid)
}

pub(super) fn valid_slug(s: &str) -> bool {
    (3..=180).contains(&s.len())
        && s.contains('_')
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-' || c == b'_')
        && !s.starts_with(['-', '_'])
        && !s.ends_with(['-', '_'])
        && !s.contains("__")
}

pub(super) fn bounded(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

pub(super) fn cover_path(source: &str, id: u32) -> Option<String> {
    Some(format!("/drive/api/books/cover/{source}/{id}"))
}

pub(super) fn pg_book(row: &LocalBook) -> Book {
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
