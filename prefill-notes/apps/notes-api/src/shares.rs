//! View-only sharing for Drive, Docs and Sheets.
//!
//! The server stores ciphertext only. Public links carry the share key in the URL fragment;
//! account grants store the share key sealed to the recipient's public key, so the server
//! can hand over the wrapped key to that signed-in recipient without ever opening it.

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, Utc};
use prefill_account::Error as AccountError;
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::{
    auth,
    records::check_can_write,
    util::{b64_decode, b64_encode, normalize_email, ApiError, Done},
    AppState,
};

#[cfg(test)]
mod expiry_tests {
    use super::*;

    #[test]
    fn distinguish_missing_clear_and_set() {
        let patch = |json| {
            serde_json::from_str::<UpdateRequest>(json)
                .unwrap()
                .expires_at
        };
        assert_eq!(patch("{}"), None);
        assert_eq!(patch(r#"{"expires_at":null}"#), Some(None));
        assert_eq!(patch(r#"{"expires_at":123}"#), Some(Some(123)));
    }

    #[test]
    fn validate_and_preserve_milliseconds() {
        assert!(deadline(1).is_err());
        assert!(deadline(i64::MAX).is_err());
        let ms = Utc::now().timestamp_millis() + 60_123;
        assert_eq!(deadline(ms).ok().map(|d| d.timestamp_millis()), Some(ms));
    }

    #[test]
    fn expected_revision_rejects_stale_and_accepts_current_or_omitted() {
        assert!(check_expected_revision(2, None).is_ok());
        assert!(check_expected_revision(2, Some(2)).is_ok());
        let err = check_expected_revision(2, Some(1)).unwrap_err();
        assert_eq!(err.status, StatusCode::CONFLICT);
        assert_eq!(err.code, "share_conflict");
    }
}
mod types;
pub use types::*;
mod editing;
pub use editing::*;
mod listing;
pub use listing::*;
mod grants;
pub use grants::*;
