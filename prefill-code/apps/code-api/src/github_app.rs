//! GitHub App user authorization. GitHub filters installation repositories to the
//! intersection of the user's access and the app's installation permissions.
use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    AppState,
};
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::Redirect,
    Json,
};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use chrono::{DateTime, Utc};
use ring::{
    digest,
    rand::SystemRandom,
    signature::{RsaKeyPair, RSA_PKCS1_SHA256},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn state_hash_is_deterministic_and_does_not_store_the_nonce() {
        let nonce = "0123456789abcdef";
        let digest = hash(nonce);
        assert_eq!(digest.len(), 32);
        assert_eq!(digest, hash(nonce));
        assert_ne!(digest, hash("different"));
    }

    #[test]
    fn incomplete_or_invalid_configuration_is_disabled() {
        let mut config = prefill_service_config::Config::from_env();
        config.set("GITHUB_APP_SLUG", "../invalid".into());
        assert!(Config::from_config(&config).is_none());
        config.set("GITHUB_APP_SLUG", "valid-app".into());
        config.set("GITHUB_APP_PRIVATE_KEY", "invalid".into());
        assert!(Config::from_config(&config).is_none());
    }
}
mod configuration;
pub use configuration::*;
mod authorization;
pub use authorization::*;
mod repositories;
pub use repositories::*;
