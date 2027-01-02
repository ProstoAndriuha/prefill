use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    AppState,
    accounts::{db_error, session_user},
    util::ApiError,
};

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum TerminalAction {
    Open {
        session_id: Uuid,
        cols: u16,
        rows: u16,
    },
    Read {
        session_id: Uuid,
        cursor: u64,
    },
    Write {
        session_id: Uuid,
        data: String,
    },
    Resize {
        session_id: Uuid,
        cols: u16,
        rows: u16,
    },
    Close {
        session_id: Uuid,
    },
    Keepalive {
        session_id: Uuid,
    },
}

impl TerminalAction {
    fn rpc(self) -> Option<(&'static str, Value)> {
        let size = |cols: u16, rows: u16| (2..=500).contains(&cols) && (1..=200).contains(&rows);
        match self {
            Self::Open {
                session_id,
                cols,
                rows,
            } if size(cols, rows) => Some((
                "terminal.open",
                json!({"session_id": session_id, "cols": cols, "rows": rows}),
            )),
            Self::Read { session_id, cursor } => Some((
                "terminal.read",
                json!({"session_id": session_id, "cursor": cursor}),
            )),
            Self::Write { session_id, data }
                if data.len() <= 5464
                    && STANDARD
                        .decode(&data)
                        .is_ok_and(|bytes| bytes.len() <= 4096) =>
            {
                Some((
                    "terminal.write",
                    json!({"session_id": session_id, "data": data}),
                ))
            }
            Self::Resize {
                session_id,
                cols,
                rows,
            } if size(cols, rows) => Some((
                "terminal.resize",
                json!({"session_id": session_id, "cols": cols, "rows": rows}),
            )),
            Self::Close { session_id } => {
                Some(("terminal.close", json!({"session_id": session_id})))
            }
            Self::Keepalive { session_id } => {
                Some(("terminal.touch", json!({"session_id": session_id})))
            }
            _ => None,
        }
    }
}

pub async fn handle(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
    Json(action): Json<TerminalAction>,
) -> Result<Json<Value>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let owned: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM threads WHERE id = $1 AND user_id = $2 AND runner_mode = 'agent37')")
            .bind(thread_id)
            .bind(user.id)
            .fetch_one(&state.db)
            .await
            .map_err(db_error)?;
    if !owned {
        return Err(ApiError::NOT_FOUND);
    }
    let (method, params) = action.rpc().ok_or(ApiError(
        axum::http::StatusCode::BAD_REQUEST,
        "invalid_terminal_request",
    ))?;
    Ok(Json(state.hub.call_rpc(thread_id, method, params).await?))
}
