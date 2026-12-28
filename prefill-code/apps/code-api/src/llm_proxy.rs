use axum::{
    body::{Body, Bytes},
    extract::State,
    http::{header, HeaderMap, StatusCode},
    response::Response,
};
use futures_util::StreamExt;
use serde_json::Value;

use crate::{
    accounts::db_error,
    providers::resolve_upstream,
    util::ApiError,
    AppState,
};

fn extract_jwt(headers: &HeaderMap) -> Option<&str> {
    if let Some(auth) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        if let Some(tok) = auth.strip_prefix("Bearer ").or_else(|| auth.strip_prefix("bearer ")) {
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

async fn proxy_request(
    state: &AppState,
    headers: &HeaderMap,
    body: Bytes,
    suffix: &str,
    is_anthropic: bool,
) -> Result<Response, ApiError> {
    let token = extract_jwt(headers).ok_or(ApiError::UNAUTHORIZED)?;
    let claims = state.tokens.verify(token, "code-llm")?;

    let thread_provider: String =
        sqlx::query_scalar("SELECT provider FROM threads WHERE id = $1 AND user_id = $2")
            .bind(claims.tid)
            .bind(claims.uid)
            .fetch_optional(&state.db)
            .await
            .map_err(db_error)?
            .ok_or(ApiError::UNAUTHORIZED)?;

    let upstream = resolve_upstream(state, claims.uid, &thread_provider).await?;
    let target_url = format!("{}/{}", upstream.base_url.trim_end_matches('/'), suffix);

    let mut req = state
        .http
        .post(&target_url)
        .header(header::CONTENT_TYPE, "application/json")
        .body(body);

    if is_anthropic || upstream.provider == "anthropic" {
        req = req
            .header("x-api-key", &upstream.api_key)
            .header(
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

fn sniff_sse_usage(chunk: &[u8]) -> Option<(i64, i64, i64)> {
    let text = std::str::from_utf8(chunk).ok()?;
    for line in text.lines() {
        let data = line.strip_prefix("data:")?.trim();
        if data == "[DONE]" || !data.contains("usage") {
            continue;
        }
        let val: Value = serde_json::from_str(data).ok()?;
        if let Some(tuple) = extract_usage_tuple(&val) {
            return Some(tuple);
        }
    }
    None
}

fn extract_usage_tuple(val: &Value) -> Option<(i64, i64, i64)> {
    let usage = val.get("usage").or_else(|| val.get("message")?.get("usage"))?;
    let input = usage
        .get("prompt_tokens")
        .or_else(|| usage.get("input_tokens"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let output = usage
        .get("completion_tokens")
        .or_else(|| usage.get("output_tokens"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let cache = usage
        .get("cache_read_input_tokens")
        .or_else(|| usage.get("prompt_tokens_details")?.get("cached_tokens"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    (input > 0 || output > 0).then_some((input, output, cache))
}

async fn record_usage_from_json(
    state: &AppState,
    uid: uuid::Uuid,
    tid: uuid::Uuid,
    val: &Value,
    is_byok: bool,
) {
    if let Some((i, o, c)) = extract_usage_tuple(val) {
        let _ = persist_usage(&state.db, uid, tid, i, o, c, is_byok).await;
    }
}

async fn persist_usage(
    db: &sqlx::PgPool,
    uid: uuid::Uuid,
    tid: uuid::Uuid,
    input_tok: i64,
    output_tok: i64,
    cache_tok: i64,
    is_byok: bool,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE threads
         SET total_input_tok = total_input_tok + $1,
             total_output_tok = total_output_tok + $2,
             total_cache_tok = total_cache_tok + $3,
             last_active_at = now(),
             updated_at = now()
         WHERE id = $4 AND user_id = $5",
    )
    .bind(input_tok)
    .bind(output_tok)
    .bind(cache_tok)
    .bind(tid)
    .bind(uid)
    .execute(db)
    .await?;

    if !is_byok {
        // Conservative blended default rate (3 USD / 1M input, 15 USD / 1M output) in micros.
        let cost_micros = (input_tok * 3 + output_tok * 15).max(1);
        sqlx::query(
            "INSERT INTO credit_ledger (user_id, thread_id, entry_type, amount_micros, metadata)
             VALUES ($1, $2, 'llm_usage', $3, $4)",
        )
        .bind(uid)
        .bind(tid)
        .bind(-cost_micros)
        .bind(serde_json::json!({
            "input_tokens": input_tok,
            "output_tokens": output_tok,
            "cache_tokens": cache_tok,
        }))
        .execute(db)
        .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_openai_and_anthropic_usage() {
        let openai = serde_json::json!({
            "usage": { "prompt_tokens": 1200, "completion_tokens": 350, "prompt_tokens_details": { "cached_tokens": 800 } }
        });
        assert_eq!(extract_usage_tuple(&openai), Some((1200, 350, 800)));

        let sse = b"data: {\"type\":\"message_delta\",\"usage\":{\"input_tokens\":500,\"output_tokens\":90,\"cache_read_input_tokens\":200}}\n\n";
        assert_eq!(sniff_sse_usage(sse), Some((500, 90, 200)));
    }
}
