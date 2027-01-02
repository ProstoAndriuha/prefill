use super::*;

pub(super) fn standard_book(v: &Value) -> Option<Book> {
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
    pub(super) fn catalog(&self) -> Arc<Catalog> {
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

    pub(in super::super) fn catalog_count(&self) -> usize {
        self.catalog().count()
    }

    pub(in super::super) fn catalog_latest_issued(&self) -> Option<NaiveDate> {
        self.catalog().latest_issued
    }

    pub(in super::super) fn install_catalog(&self, catalog: Catalog) {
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

}
