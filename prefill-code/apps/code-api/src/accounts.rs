use axum::http::HeaderMap;
pub use prefill_account::{Accounts, Session as Identity};

use crate::{util::ApiError, AppState};

impl From<prefill_account::Error> for ApiError {
    fn from(e: prefill_account::Error) -> Self {
        ApiError(e.status(), e.code())
    }
}

/// The signed-in user making this request, or 401.
pub async fn session_user(state: &AppState, headers: &HeaderMap) -> Result<Identity, ApiError> {
    let who = state.accounts.session(headers).await?;
    Ok(who)
}

pub fn db_error(e: sqlx::Error) -> ApiError {
    tracing::error!(error = %e, "database error");
    ApiError::SERVER
}
