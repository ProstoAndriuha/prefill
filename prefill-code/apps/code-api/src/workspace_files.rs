//! Owner-scoped access to the live thread workspace.
use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

use crate::{
    AppState,
    accounts::{db_error, session_user},
    util::ApiError,
};

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
enum Request {
    List {
        query: Option<String>,
    },
    Read {
        path: String,
    },
    Save {
        path: String,
        content: String,
        expected: String,
    },
}

pub async fn handle(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
    Json(payload): Json<Value>,
) -> Result<Json<Value>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let owned: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM threads WHERE id = $1 AND user_id = $2 AND runner_mode = 'agent37'",
    )
    .bind(thread_id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await
    .map_err(db_error)?;
    if owned.is_none() {
        return Err(ApiError::NOT_FOUND);
    }
    let request: Request = serde_json::from_value(payload.clone())
        .map_err(|_| ApiError(StatusCode::BAD_REQUEST, "invalid_workspace_file_request"))?;
    let valid = match request {
        Request::List { query } => query.is_none_or(|q| q.len() <= 4096),
        Request::Read { path } => !path.is_empty() && path.len() <= 4096,
        Request::Save {
            path,
            content,
            expected,
        } => {
            !path.is_empty()
                && path.len() <= 4096
                && content.len() <= 1_048_576
                && expected.len() <= 1_048_576
        }
    };
    if !valid {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "invalid_workspace_file_request",
        ));
    }
    let data = state
        .hub
        .call_rpc(thread_id, "workspace.files", payload)
        .await?;
    Ok(Json(data))
}
