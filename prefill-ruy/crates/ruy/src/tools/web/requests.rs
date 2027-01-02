use super::*;

/// Runs a live web search using the configured search provider.
pub async fn web_search(
    cfg: &WebSearchConfig,
    query: &str,
    max_results: Option<usize>,
) -> Result<String, String> {
    let query = query.trim();
    if query.is_empty() {
        return Err("web_search query cannot be empty".to_string());
    }
    let limit = max_results
        .unwrap_or(DEFAULT_MAX_RESULTS)
        .clamp(1, MAX_ALLOWED_RESULTS);
    let client = build_client()?;

    let resp = match cfg.kind {
        SearchProviderKind::Tavily => client
            .post("https://api.tavily.com/search")
            .json(&json!({
                "api_key": cfg.api_key.expose(),
                "query": query,
                "max_results": limit,
                "include_answer": true
            }))
            .send()
            .await
            .map_err(|e| format!("tavily request failed: {e}"))?,
        SearchProviderKind::Brave => client
            .get("https://api.search.brave.com/res/v1/web/search")
            .header("X-Subscription-Token", cfg.api_key.expose())
            .header("Accept", "application/json")
            .query(&[("q", query), ("count", &limit.to_string())])
            .send()
            .await
            .map_err(|e| format!("brave request failed: {e}"))?,
        SearchProviderKind::Exa => client
            .post("https://api.exa.ai/search")
            .header("x-api-key", cfg.api_key.expose())
            .json(&json!({
                "query": query,
                "numResults": limit,
                "contents": { "highlights": { "maxCharacters": 400 } }
            }))
            .send()
            .await
            .map_err(|e| format!("exa request failed: {e}"))?,
        SearchProviderKind::Serper => client
            .post("https://google.serper.dev/search")
            .header("X-API-KEY", cfg.api_key.expose())
            .json(&json!({ "q": query, "num": limit }))
            .send()
            .await
            .map_err(|e| format!("serper request failed: {e}"))?,
    };

    let status = resp.status();
    let body = resp
        .text()
        .await
        .map_err(|e| format!("failed to read search response: {e}"))?;
    if !status.is_success() {
        return Err(format!(
            "{} search failed (HTTP {status}): {}",
            cfg.provider_name,
            truncate_head_tail(&body, 300)
        ));
    }

    let val: Value =
        serde_json::from_str(&body).map_err(|e| format!("invalid search JSON: {e}"))?;
    Ok(format_search_results(cfg.kind, query, &val, limit))
}

/// Fetches a public HTTP(S) URL and returns cleaned, truncated plain text.
pub async fn web_fetch(url: &str) -> Result<String, String> {
    let url = url.trim();
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("web_fetch only supports http:// and https:// URLs".to_string());
    }
    let client = build_client()?;
    let resp = client
        .get(url)
        .header(
            "User-Agent",
            "ruy/0.4 (+https://github.com/sahil0x01/prefill)",
        )
        .send()
        .await
        .map_err(|e| format!("fetch failed: {e}"))?;

    let status = resp.status();
    let body = resp
        .text()
        .await
        .map_err(|e| format!("failed to read response body: {e}"))?;
    if !status.is_success() {
        return Err(format!("HTTP {status} fetching {url}"));
    }
    let cleaned = strip_html_to_text(&body);
    Ok(truncate_head_tail(&cleaned, MAX_FETCH_BYTES))
}

pub(super) fn build_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(WEB_TIMEOUT)
        .build()
        .map_err(|e| format!("failed to build HTTP client: {e}"))
}
