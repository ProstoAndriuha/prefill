use super::*;

pub(super) fn sniff_sse_usage(chunk: &[u8]) -> Option<(i64, i64, i64)> {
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

pub(super) fn extract_usage_tuple(val: &Value) -> Option<(i64, i64, i64)> {
    let usage = val
        .get("usage")
        .or_else(|| val.get("message")?.get("usage"))?;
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

pub(super) async fn record_usage_from_json(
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

pub(super) async fn persist_usage(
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
