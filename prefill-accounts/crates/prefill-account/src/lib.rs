//! How a prefill product (Notes, Journal, Tasks, …) uses the shared prefill account.
//!
//! The accounts service owns sign-in, sessions, the plan and the storage limit for every app.
//! A product keeps only its own data, keyed by the person's id. This crate is all a product
//! needs to talk to it:
//!
//! - [`Accounts::session`] (or the [`Signed`] extractor): who sent this request, and their plan.
//! - [`Accounts::reserve`] before storing anything, [`Accounts::release`] after deleting.
//! - [`Accounts::recount`] now and then, with what the product really stores, to fix drift.
//! - [`Accounts::is_internal`] to guard the product's own `POST /internal/purge`, which the
//!   accounts service calls before it deletes an account.
//!
//! Configuration, from the environment ([`Accounts::from_env`]):
//! `ACCOUNTS_URL` (e.g. `http://accounts-api:8090`), `INTERNAL_TOKEN` (the same secret the
//! accounts service has, at least 32 characters) and `APP_ID` (e.g. `journal`).
//!
//! ```ignore
//! #[derive(Clone)]
//! struct AppState { accounts: Arc<Accounts>, /* … */ }
//! impl FromRef<AppState> for Arc<Accounts> { fn from_ref(s: &AppState) -> Self { s.accounts.clone() } }
//!
//! async fn put(Signed(me): Signed, State(state): State<AppState>, body: Bytes) -> Result<…> {
//!     me.require_verified()?;
//!     let grown = new_size - old_size;
//!     let op = Uuid::new_v4();
//!     state.accounts.reserve(me.id, grown, op).await?;   // 413 storage_full when it won't fit
//!     if let Err(e) = write(&state.db, …).await {
//!         let _ = state.accounts.release(me.id, grown).await; // give it back
//!         return Err(e);
//!     }
//!     …
//! }
//! ```

use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    extract::{FromRef, FromRequestParts},
    http::{header, request::Parts, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;
use uuid::Uuid;

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn cookies() {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, HeaderValue::from_static("a=1; prefill_session=new; session=old"));
        assert_eq!(cookie_token(&h), Some("new"));
        h.insert(header::COOKIE, HeaderValue::from_static("session=old"));
        assert_eq!(cookie_token(&h), Some("old"));
        h.insert(header::COOKIE, HeaderValue::from_static("prefill_session=; x=1"));
        assert_eq!(cookie_token(&h), None);
    }

    #[test]
    fn config_is_checked() {
        assert!(Accounts::new("http://accounts-api:8080", "short", "notes").is_err());
        assert!(Accounts::new("accounts-api:8080", &"x".repeat(32), "notes").is_err());
        assert!(Accounts::new("http://accounts-api:8080", &"x".repeat(32), "Notes").is_err());
        assert!(Accounts::new("http://accounts-api:8080/", &"x".repeat(32), "notes").is_ok());
    }

    #[test]
    fn internal_token() {
        let a = Accounts::new("http://x", &"t".repeat(32), "notes").unwrap();
        let mut h = HeaderMap::new();
        assert!(!a.is_internal(&h));
        h.insert(header::AUTHORIZATION, HeaderValue::from_str(&format!("Bearer {}", "t".repeat(32))).unwrap());
        assert!(a.is_internal(&h));
        h.insert(header::AUTHORIZATION, HeaderValue::from_str(&format!("Bearer {}", "u".repeat(32))).unwrap());
        assert!(!a.is_internal(&h));
    }

    #[test]
    fn errors_map_to_the_service_codes() {
        assert_eq!(Error::StorageFull.status(), StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(Error::StorageFull.code(), "storage_full");
        assert_eq!(Error::Unverified.code(), "email_unverified");
    }
}
mod service_types;
pub use service_types::*;
mod service_client;
pub use service_client::*;
mod service_cookies;
pub use service_cookies::*;
