use super::*;

pub(super) fn extract_jwt(headers: &HeaderMap) -> Option<&str> {
    if let Some(auth) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    {
        if let Some(tok) = auth
            .strip_prefix("Bearer ")
            .or_else(|| auth.strip_prefix("bearer "))
        {
            return Some(tok.trim());
        }
    }
    headers
        .get("x-api-key")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
}

/// OpenAI-compatible proxy endpoint (`POST /code/llm/v1/chat/completions`).
pub async fn chat_completions(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ApiError> {
    proxy_request(&state, &headers, body, "chat/completions", false).await
}

/// Anthropic Messages proxy endpoint (`POST /code/llm/v1/messages`).
pub async fn anthropic_messages(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ApiError> {
    proxy_request(&state, &headers, body, "messages", true).await
}

pub(super) async fn proxy_request(
    state: &AppState,
    headers: &HeaderMap,
    body: Bytes,
    suffix: &str,
    is_anthropic: bool,
) -> Result<Response, ApiError> {
    let token = extract_jwt(headers).ok_or(ApiError::UNAUTHORIZED)?;
    let claims = state.tokens.verify(token, "code-llm")?;

    let (thread_provider, thread_model, effort): (String, String, String) = sqlx::query_as(
        "SELECT provider, model, reasoning_effort FROM threads WHERE id = $1 AND user_id = $2",
    )
    .bind(claims.tid)
    .bind(claims.uid)
    .fetch_optional(&state.db)
    .await
    .map_err(db_error)?
    .ok_or(ApiError::UNAUTHORIZED)?;

    // A warm daemon still sends the model and effort from its launch command.
    let mut json: Value = serde_json::from_slice(&body).map_err(|_| ApiError::BAD_REQUEST)?;
    apply_selection(&mut json, &thread_provider, &thread_model, &effort, is_anthropic)?;
    let body = Bytes::from(serde_json::to_vec(&json).map_err(|_| ApiError::SERVER)?);

    let upstream = resolve_upstream(state, claims.uid, &thread_provider).await?;
    let target_url = format!("{}/{}", upstream.base_url.trim_end_matches('/'), suffix);

    let mut req = state
        .http
        .post(&target_url)
        .header(header::CONTENT_TYPE, "application/json")
        .body(body);

    if is_anthropic || upstream.provider == "anthropic" {
        req = req.header("x-api-key", &upstream.api_key).header(
            "anthropic-version",
            headers
                .get("anthropic-version")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("2023-06-01"),
        );
        if let Some(beta) = headers.get("anthropic-beta").and_then(|v| v.to_str().ok()) {
            req = req.header("anthropic-beta", beta);
        }
    } else {
        req = req.bearer_auth(&upstream.api_key);
        if upstream.provider == "opencode-go"
            || upstream.provider == "opencode"
            || upstream.base_url.contains("opencode.ai")
        {
            req = req
                .header("x-opencode-session", format!("ses_{}", claims.tid.simple()))
                .header("x-opencode-request", uuid::Uuid::new_v4().to_string());
        }
    }

    let resp = req.send().await.map_err(|e| {
        tracing::warn!(error = %e, provider = %upstream.provider, "upstream llm request failed");
        ApiError(StatusCode::BAD_GATEWAY, "upstream_llm_error")
    })?;

    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/json")
        .to_string();

    let is_sse = content_type.contains("text/event-stream");
    if !is_sse {
        let bytes = resp.bytes().await.map_err(|_| ApiError::SERVER)?;
        if let Ok(json) = serde_json::from_slice::<Value>(&bytes) {
            record_usage_from_json(state, claims.uid, claims.tid, &json, upstream.is_byok).await;
        }
        return Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, content_type)
            .body(Body::from(bytes))
            .map_err(|_| ApiError::SERVER);
    }

    let db = state.db.clone();
    let uid = claims.uid;
    let tid = claims.tid;
    let is_byok = upstream.is_byok;
    let byte_stream = resp.bytes_stream().map(move |chunk_res| {
        if let Ok(ref chunk) = chunk_res {
            if let Some((in_tok, out_tok, cache_tok)) = sniff_sse_usage(chunk) {
                let db = db.clone();
                tokio::spawn(async move {
                    let _ = persist_usage(&db, uid, tid, in_tok, out_tok, cache_tok, is_byok).await;
                });
            }
        }
        chunk_res
    });

    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CACHE_CONTROL, "no-cache")
        .body(Body::from_stream(byte_stream))
        .map_err(|_| ApiError::SERVER)
}

// Apply the selected effort only after checking the provider/model catalog.
// Anthropic documents output_config.effort, OpenRouter documents the unified
// reasoning object, and OpenAI-compatible APIs use reasoning_effort.
pub(super) fn apply_selection(body: &mut Value, provider: &str, model: &str, effort: &str, anthropic: bool) -> Result<(), ApiError> {
    let obj = body.as_object_mut().ok_or(ApiError::BAD_REQUEST)?;
    obj.insert("model".into(), Value::String(model.to_owned()));
    obj.remove("reasoning_effort");
    obj.remove("reasoning");
    if anthropic {
        obj.remove("thinking");
        if let Some(config) = obj.get_mut("output_config").and_then(Value::as_object_mut) {
            config.remove("effort");
        }
        if !model_catalog::anthropic_effort_transport(model) {
            return Ok(());
        }
    }
    if effort != "off" {
        translate_effort(body, provider, effort, anthropic)?;
    }
    Ok(())
}

pub(super) fn translate_effort(
    body: &mut Value,
    provider: &str,
    effort: &str,
    is_anthropic: bool,
) -> Result<(), ApiError> {
    if !matches!(effort, "low" | "medium" | "high" | "xhigh" | "max") {
        return Err(ApiError::BAD_REQUEST);
    }
    let obj = body.as_object_mut().ok_or(ApiError::BAD_REQUEST)?;
    if provider == "anthropic" && is_anthropic {
        obj.remove("thinking");
        let config = obj
            .entry("output_config")
            .or_insert_with(|| serde_json::json!({}));
        config
            .as_object_mut()
            .ok_or(ApiError::BAD_REQUEST)?
            .insert("effort".into(), serde_json::json!(effort));
    } else if provider == "openrouter" {
        obj.remove("reasoning_effort");
        obj.insert("reasoning".into(), serde_json::json!({ "effort": effort }));
    } else {
        obj.insert("reasoning_effort".into(), serde_json::json!(effort));
    }
    Ok(())
}
