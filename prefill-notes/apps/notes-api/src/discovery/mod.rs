//! Public book discovery. All upstream access is mediated here, so a search or a book
//! already in the cache never makes a provider request. Private reading data is never cached here.
mod limits;
mod providers;
mod refresh;
mod shared;

use std::time::Duration;

use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use serde::Deserialize;
use tokio::sync::Semaphore;

use crate::{auth, util::ApiError, AppState};
use providers::{ProviderError, Providers};

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retry_after_is_returned_to_clients() {
        let response = Fault::limited(42).api().into_response();
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(response.headers()[header::RETRY_AFTER], "42");
    }

    #[test]
    fn ids_and_queries_are_bounded() {
        assert!(valid_id("gutenberg", "1342"));
        assert!(valid_id("standard", "jane-austen_pride-and-prejudice"));
        for (source, id) in [
            ("gutenberg", "0"),
            ("gutenberg", "../1342"),
            ("standard", "../../etc"),
            ("standard", "a_b?x=1"),
            ("openlibrary", "OL123M"),
            ("unknown", "42"),
        ] {
            assert!(!valid_id(source, id), "{source}/{id}");
        }
        assert!(!valid_text("hello\nworld", 160));
        assert!(!valid_text(&"x".repeat(161), 160));
    }
}
mod gateway;
pub(crate) use gateway::*;
mod search;
use search::*;
mod files;
pub(crate) use files::*;
