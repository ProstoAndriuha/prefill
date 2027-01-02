use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    AppState,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_model_ids() {
        for model in [
            "gpt-5",
            "anthropic/claude-sonnet-4.5",
            "openrouter/model:free",
            "@cf/meta/model",
        ] {
            assert!(valid_model_id(model), "{model}");
        }
        for model in ["", " ", "gpt-5'; echo unsafe", "model\nother", "$(whoami)"] {
            assert!(!valid_model_id(model), "{model}");
        }
        assert!(!valid_model_id(&"a".repeat(201)));
    }

    #[test]
    fn validates_reasoning_effort() {
        for effort in ["off", "low", "medium", "high", "xhigh", "max"] {
            assert!(valid_reasoning_effort(effort));
        }
        for effort in ["", "extreme", "low'; echo unsafe"] {
            assert!(!valid_reasoning_effort(effort));
        }
    }
}
mod creation;
pub use creation::*;
mod management;
pub use management::*;
mod titles;
pub use titles::*;
