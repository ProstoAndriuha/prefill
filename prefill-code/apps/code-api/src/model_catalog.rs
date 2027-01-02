//! Public, credential-free model metadata. No request headers or user data are
//! forwarded to the catalog service.
use std::{collections::HashMap, sync::OnceLock, time::Duration};

use axum::{extract::Query, http::StatusCode, Json};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tokio::{sync::Mutex, time::Instant};

use crate::util::ApiError;

pub(self) static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_only_known_providers_and_filters_models() {
        assert_eq!(catalog_provider("gemini"), Some("google"));
        assert_eq!(
            catalog_provider("cloudflare"),
            Some("cloudflare-ai-gateway")
        );
        assert_eq!(catalog_provider("custom"), None);
        let raw: HashMap<String, Provider> = serde_json::from_value(serde_json::json!({
            "google": { "models": {
                "a": { "name": "A", "tool_call": true, "reasoning": true,
                    "reasoning_options": [{ "type": "effort", "values": ["low", "high", "max"] }],
                    "modalities": {"input": ["text"], "output": ["text"]},
                    "limit": {"context": 100, "output": 10} },
                "b": { "tool_call": false },
                "c": { "tool_call": true, "status": "deprecated" },
                "d": { "tool_call": true, "modalities": {"input": ["text"], "output": ["image"]} }
            }},
            "unknown": { "models": { "x": { "tool_call": true } } }
        }))
        .unwrap();
        let result = normalize(raw);
        assert!(!result.contains_key("unknown"));
        let models = &result["google"];
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].id, "a");
        assert_eq!(models[0].reasoning_levels, ["low", "high", "max"]);
        assert_eq!(models[0].context, Some(100));
    }
    #[test]
    fn advanced_efforts_are_preserved_only_when_declared() {
        let raw: HashMap<String, Provider> = serde_json::from_value(serde_json::json!({
            "anthropic": { "models": {
                "claude-opus-4-6": { "tool_call": true, "reasoning": true,
                    "reasoning_options": [{ "type": "effort", "values": ["low", "high", "xhigh", "max"] }] }
            }},
            "opencode-go": { "models": {
                "deepseek": { "tool_call": true, "reasoning": true,
                    "reasoning_options": [{ "type": "effort", "values": ["low", "high", "max"] }] }
            }}
        })).unwrap();
        let providers = normalize(raw);
        assert_eq!(
            providers["anthropic"][0].reasoning_levels,
            ["low", "high", "xhigh", "max"]
        );
        assert_eq!(
            providers["opencode-go"][0].reasoning_levels,
            ["low", "high", "max"]
        );
    }

    #[test]
    fn legacy_anthropic_models_keep_legacy_transport() {
        assert!(!anthropic_effort_transport("claude-opus-4-5"));
        assert!(!anthropic_effort_transport("unknown-claude"));
        assert!(anthropic_effort_transport("claude-opus-4-6"));
        assert!(anthropic_effort_transport("claude-opus-4-8"));
    }

    #[test]
    #[ignore = "requires a public models.dev api.json snapshot at MODEL_CATALOG_SNAPSHOT"]
    fn public_snapshot() {
        let path = std::env::var("MODEL_CATALOG_SNAPSHOT").expect("snapshot path");
        let bytes = std::fs::read(path).expect("read public snapshot");
        let raw: HashMap<String, Provider> =
            serde_json::from_slice(&bytes).expect("parse public catalog");
        let providers = normalize(raw);
        for provider in [
            "opencode-go",
            "openai",
            "anthropic",
            "google",
            "cloudflare-ai-gateway",
            "openrouter",
            "vercel",
            "deepseek",
            "xai",
        ] {
            let models = providers.get(provider).expect("mapped provider");
            println!(
                "{provider}: {} models, {} with supported effort",
                models.len(),
                models
                    .iter()
                    .filter(|m| !m.reasoning_levels.is_empty())
                    .count()
            );
        }
        let model = providers["opencode-go"]
            .iter()
            .find(|m| m.id == "deepseek-v4.1-flash")
            .expect("selected model");
        println!("deepseek-v4.1-flash: {:?}", model.reasoning_levels);
        assert_eq!(model.reasoning_levels, ["low", "high", "max"]);
    }
}
mod types;
pub use types::*;
mod normalize;
pub use normalize::*;
mod fetch;
pub use fetch::*;
