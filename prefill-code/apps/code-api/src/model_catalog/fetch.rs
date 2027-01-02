use super::*;

pub(super) async fn fetch_catalog() -> Result<HashMap<String, Vec<CatalogModel>>, ()> {
    // This client has no cookie store, authorization headers, or caller-provided
    // URL. Redirects are disabled to keep the destination fixed.
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| ())?;
    let response = client.get(CATALOG_URL).send().await.map_err(|_| ())?;
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|n| n > MAX_BYTES as u64)
    {
        return Err(());
    }
    let mut stream = response.bytes_stream();
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| ())?;
        if bytes.len().saturating_add(chunk.len()) > MAX_BYTES {
            return Err(());
        }
        bytes.extend_from_slice(&chunk);
    }
    let raw: HashMap<String, Provider> = serde_json::from_slice(&bytes).map_err(|_| ())?;
    Ok(normalize(raw))
}

pub(super) async fn models_for(provider: &str) -> Result<Vec<CatalogModel>, ApiError> {
    let provider = match catalog_provider(provider) {
        Some(provider) => provider,
        None if matches!(provider, "custom" | "github") => return Ok(Vec::new()),
        None => return Err(ApiError::BAD_REQUEST),
    };
    let mut cache = CACHE
        .get_or_init(|| {
            Mutex::new(Cache {
                providers: HashMap::new(),
                refreshed: None,
                last_attempt: None,
            })
        })
        .lock()
        .await;
    let now = Instant::now();
    let fresh = cache
        .refreshed
        .is_some_and(|t| now.duration_since(t) < CACHE_TTL);
    let can_retry = cache
        .last_attempt
        .is_none_or(|t| now.duration_since(t) >= RETRY_DELAY);
    if !fresh && can_retry {
        cache.last_attempt = Some(now);
        if let Ok(providers) = fetch_catalog().await {
            cache.providers = providers;
            cache.refreshed = Some(Instant::now());
        }
    }
    if cache.refreshed.is_none() {
        return Err(ApiError(
            StatusCode::SERVICE_UNAVAILABLE,
            "catalog_unavailable",
        ));
    }
    Ok(cache.providers.get(provider).cloned().unwrap_or_default())
}

pub async fn supports_effort(provider: &str, model: &str, effort: &str) -> Result<bool, ApiError> {
    Ok(models_for(provider)
        .await?
        .iter()
        .any(|m| m.id == model && m.reasoning_levels.iter().any(|level| level == effort)))
}

pub async fn models(Query(query): Query<CatalogQuery>) -> Result<Json<CatalogResponse>, ApiError> {
    Ok(Json(CatalogResponse {
        models: models_for(&query.provider).await?,
    }))
}
