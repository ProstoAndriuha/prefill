use super::*;

pub(super) async fn get_file(
    state: AppState,
    headers: HeaderMap,
    source: String,
    id: String,
) -> Result<Response, ApiError> {
    state.discovery.limit(&state, &headers).await?;
    if !valid_id(&source, &id) || source == "openlibrary" {
        return Err(Fault::invalid().api());
    }
    let id = if source == "gutenberg" {
        id.parse::<u32>()
            .map_err(|_| Fault::invalid().api())?
            .to_string()
    } else {
        id
    };
    state
        .discovery
        .check_gutenberg(&source, &id)
        .map_err(Fault::api)?;
    let key = state
        .discovery
        .cache_key(&source, Kind::File, &format!("file:{source}:{id}"));
    let result = shared::get(&state.db, &key, Kind::File, || async {
        let _package = if source == "standard" {
            Some(
                state
                    .discovery
                    .standard_packages
                    .try_acquire()
                    .map_err(|_| Fault::limited(2))?,
            )
        } else {
            None
        };
        limits::enter(&state.db, &source, "file").await?;
        let result = state
            .discovery
            .providers
            .file(&state.discovery.client, &source, &id)
            .await
            .map_err(Fault::from_provider);
        if let Err(fault) = result {
            limits::penalize(&state.db, &source, "file", fault).await;
        }
        result
    })
    .await;
    // A catalog refresh may have removed the book while the cache was read.
    state
        .discovery
        .check_gutenberg(&source, &id)
        .map_err(Fault::api)?;
    reply(result, Kind::File)
}

pub(super) async fn file(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((source, id)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    get_file(state, headers, source, id).await
}

pub(super) async fn gutenberg_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    get_file(state, headers, "gutenberg".to_owned(), id).await
}

pub(super) async fn cover(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((source, id)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    state.discovery.limit(&state, &headers).await?;
    if !valid_id(&source, &id) {
        return Err(Fault::invalid().api());
    }
    let id = if source == "standard" {
        id
    } else {
        id.parse::<u32>()
            .map_err(|_| Fault::invalid().api())?
            .to_string()
    };
    state
        .discovery
        .check_gutenberg(&source, &id)
        .map_err(Fault::api)?;
    let key = state
        .discovery
        .cache_key(&source, Kind::Cover, &format!("cover:{source}:{id}"));
    let result = shared::get(&state.db, &key, Kind::Cover, || async {
        let _queued = state
            .discovery
            .cover_queue
            .try_acquire()
            .map_err(|_| Fault::unavailable())?;
        limits::enter_cover(&state.db, &source).await?;
        let result = state
            .discovery
            .providers
            .cover(&state.discovery.client, &source, &id)
            .await
            .map_err(Fault::from_provider);
        if let Err(fault) = result {
            limits::penalize(&state.db, &source, "cover", fault).await;
        }
        result
    })
    .await;
    state
        .discovery
        .check_gutenberg(&source, &id)
        .map_err(Fault::api)?;
    reply(result, Kind::Cover)
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/books/search", get(search))
        .route("/api/books/file/{source}/{id}", get(file))
        .route("/api/books/file/{id}", get(gutenberg_file))
        .route("/api/books/cover/{source}/{id}", get(cover))
}
