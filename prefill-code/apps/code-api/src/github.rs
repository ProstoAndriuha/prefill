use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    AppState,
    accounts::{db_error, session_user},
    util::ApiError,
};

#[cfg(test)]
mod tests {
    use super::valid_repo_name;

    #[test]
    fn repository_names_are_limited_to_github_paths() {
        assert!(valid_repo_name("example-org/my_repo.rs"));
        for invalid in [
            "",
            "owner",
            "../repo",
            "owner/..",
            "owner/repo/extra",
            "owner/repo?x=1",
            "owner/%2f",
        ] {
            assert!(!valid_repo_name(invalid), "{invalid}");
        }
    }
}
mod repositories;
pub use repositories::*;
mod pull_requests;
pub use pull_requests::*;
mod drafts;
pub use drafts::*;
