use axum::{
    extract::{rejection::JsonRejection, Path, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::Serialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    accounts::{db_error, session_user},
    hub::{accept_prompt, BroadcastEvent},
    util::ApiError,
    AppState,
};

#[derive(Serialize)]
pub struct CommandResponse {
    #[serde(skip_serializing_if = "Option::is_none")]
    event: Option<BroadcastEvent>,
}

// Cookie authenticated browser commands must come from the configured origin.
// Non-browser clients may omit Origin, but must still send application/json.
fn allowed_origin(headers: &HeaderMap, public_url: &str) -> bool {
    if let Some(site) = headers.get("sec-fetch-site") {
        if !matches!(site.to_str(), Ok("same-origin" | "none")) {
            return false;
        }
    }
    let Some(origin) = headers.get(header::ORIGIN) else {
        return true;
    };
    let Ok(origin) = origin.to_str() else { return false };
    let Ok(url) = reqwest::Url::parse(public_url) else { return false };
    origin == url.origin().ascii_serialization()
}

fn valid_command(cmd: &Value) -> bool {
    match cmd.get("kind").and_then(Value::as_str) {
        Some("prompt") => cmd.get("text").and_then(Value::as_str)
            .is_some_and(|text| !text.trim().is_empty() && text.len() <= 128 * 1024),
        Some("cancel") => true,
        Some("rewind") => cmd.get("steps").and_then(Value::as_u64)
            .is_some_and(|steps| steps > 0 && steps <= 1000),
        Some("approve" | "approve_session" | "deny") => {
            cmd.get("tool_use_id").and_then(Value::as_str)
                .is_some_and(|id| !id.is_empty() && id.len() <= 1024)
                && cmd.get("reason").is_none_or(|v| v.as_str().is_some_and(|s| s.len() <= 4096))
        }
        _ => false,
    }
}

// Shared by HTTP and the legacy browser socket.
pub(crate) async fn dispatch(
    state: &AppState,
    user_id: Uuid,
    thread_id: Uuid,
    cmd: &Value,
) -> Result<Option<BroadcastEvent>, ApiError> {
    if !valid_command(cmd) {
        return Err(ApiError::BAD_REQUEST);
    }
    let owned: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM threads WHERE id = $1 AND user_id = $2)",
    )
    .bind(thread_id)
    .bind(user_id)
    .fetch_one(&state.db)
    .await
    .map_err(db_error)?;
    if !owned {
        return Err(ApiError::NOT_FOUND);
    }
    if cmd.get("kind").and_then(Value::as_str) == Some("prompt") {
        return accept_prompt(state, user_id, thread_id, cmd).await;
    }
    state.hub.send_to_runner(thread_id, json!({
        "type": "cmd",
        "thread_id": thread_id,
        "cmd": cmd,
    })).await?;
    Ok(None)
}

pub async fn thread_commands(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
    body: Result<Json<Value>, JsonRejection>,
) -> Response {
    let mut response = handle_command(state, headers, thread_id, body).await.into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    response
}

async fn handle_command(
    state: AppState,
    headers: HeaderMap,
    thread_id: Uuid,
    body: Result<Json<Value>, JsonRejection>,
) -> Result<Json<CommandResponse>, ApiError> {
    if !allowed_origin(&headers, &state.public_origin) {
        return Err(ApiError(StatusCode::FORBIDDEN, "forbidden"));
    }
    let user = session_user(&state, &headers).await?;
    let Json(cmd) = body.map_err(|_| ApiError::BAD_REQUEST)?;
    let event = dispatch(&state, user.id, thread_id, &cmd).await?;
    Ok(Json(CommandResponse { event }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_origins_are_checked() {
        let mut headers = HeaderMap::new();
        let public = "https://prefill.here/code";
        assert!(allowed_origin(&headers, public));
        headers.insert(header::ORIGIN, "https://prefill.here".parse().unwrap());
        assert!(allowed_origin(&headers, public));
        headers.insert(header::ORIGIN, "https://other.example".parse().unwrap());
        assert!(!allowed_origin(&headers, public));
        headers.remove(header::ORIGIN);
        headers.insert("sec-fetch-site", "cross-site".parse().unwrap());
        assert!(!allowed_origin(&headers, public));
    }

    #[test]
    fn validates_browser_commands() {
        assert!(valid_command(&json!({"kind":"prompt","text":"hello"})));
        assert!(valid_command(&json!({"kind":"cancel"})));
        assert!(valid_command(&json!({"kind":"rewind","steps":1})));
        assert!(valid_command(&json!({"kind":"approve","tool_use_id":"tool1"})));
        assert!(!valid_command(&json!({"kind":"prompt","text":" "})));
        assert!(!valid_command(&json!({"kind":"rewind","steps":0})));
        assert!(!valid_command(&json!({"kind":"approve"})));
        assert!(!valid_command(&json!({"kind":"unknown"})));
    }
}
