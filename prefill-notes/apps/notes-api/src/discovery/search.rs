use super::*;

#[derive(Deserialize)]
pub(super) struct Search {
    #[serde(default)]
    pub(super) source: String,
    #[serde(default)]
    pub(super) q: String,
    #[serde(default = "first")]
    pub(super) page: u32,
    #[serde(default)]
    pub(super) language: String,
    #[serde(default = "popular")]
    pub(super) sort: String,
    #[serde(default)]
    pub(super) genre: String,
}

pub(super) fn first() -> u32 {
    1
}

pub(super) fn popular() -> String {
    "popular".to_owned()
}

pub(super) fn valid_text(text: &str, max: usize) -> bool {
    text.chars().count() <= max && !text.chars().any(char::is_control)
}

impl Search {
    pub(super) fn valid(&self) -> bool {
        (1..=1000).contains(&self.page)
            && matches!(
                self.source.as_str(),
                "gutenberg" | "openlibrary" | "standard"
            )
            && matches!(self.sort.as_str(), "popular" | "new")
            && valid_text(&self.q, 160)
            && valid_text(&self.genre, 64)
            && self.language.len() <= 12
            && self
                .language
                .bytes()
                .all(|c| c.is_ascii_alphabetic() || c == b'-')
    }
}

pub(super) async fn search(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(mut query): Query<Search>,
) -> Result<Response, ApiError> {
    state.discovery.limit(&state, &headers).await?;
    query.source = query.source.trim().to_ascii_lowercase();
    query.q = query
        .q
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    query.genre = query
        .genre
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    query.language = query.language.trim().to_ascii_lowercase();
    query.sort = query.sort.trim().to_ascii_lowercase();
    if !query.valid() {
        return Err(Fault::invalid().api());
    }
    let key = serde_json::to_string(&(
        "search",
        &query.source,
        &query.q,
        query.page,
        &query.language,
        &query.sort,
        &query.genre,
    ))
    .map_err(|_| ApiError::SERVER)?;
    let key = state.discovery.cache_key(&query.source, Kind::Search, &key);
    let result = shared::get(&state.db, &key, Kind::Search, || async {
        let local = query.source == "gutenberg" && state.discovery.providers.local_gutenberg();
        let _local = if local {
            Some(
                state
                    .discovery
                    .local_search_slots
                    .try_acquire()
                    .map_err(|_| Fault::limited(1))?,
            )
        } else {
            None
        };
        if !local {
            limits::enter(&state.db, &query.source, "search").await?;
        }
        let result = state
            .discovery
            .providers
            .search(
                &state.discovery.client,
                &query.source,
                &query.q,
                query.page,
                &query.language,
                &query.sort,
                &query.genre,
            )
            .await
            .map_err(Fault::from_provider)
            .and_then(|page| serde_json::to_vec(&page).map_err(|_| Fault::upstream()));
        if !local {
            if let Err(fault) = result {
                limits::penalize(&state.db, &query.source, "search", fault).await;
            }
        }
        result
    })
    .await;
    reply(result, Kind::Search)
}

pub(super) fn valid_id(source: &str, id: &str) -> bool {
    match source {
        "gutenberg" | "openlibrary" => {
            !id.is_empty()
                && id.len() <= 10
                && id.bytes().all(|c| c.is_ascii_digit())
                && id.parse::<u32>().is_ok_and(|n| n > 0)
        }
        "standard" => {
            !id.is_empty()
                && id.len() <= 180
                && id
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-' || c == b'_')
                && id.contains('_')
        }
        _ => false,
    }
}
