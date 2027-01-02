use axum::{
    body::{Body, Bytes},
    extract::State,
    http::{header, HeaderMap, StatusCode},
    response::Response,
};
use futures_util::StreamExt;
use serde_json::Value;

use crate::{
    accounts::db_error, model_catalog, providers::resolve_upstream, util::ApiError, AppState,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn warm_runner_settings_are_overridden() {
        let mut body = serde_json::json!({"model":"old","reasoning_effort":"high","messages":[]});
        apply_selection(&mut body, "openai", "new", "off", false).unwrap();
        assert_eq!(body, serde_json::json!({"model":"new","messages":[]}));
        apply_selection(&mut body, "openrouter", "new", "low", false).unwrap();
        assert_eq!(body["reasoning"]["effort"], "low");
    }

    #[test]
    fn translates_verified_efforts_to_provider_wire_formats() {
        let mut anthropic = serde_json::json!({
            "model": "claude", "thinking": {"type": "enabled", "budget_tokens": 8192},
            "output_config": {"format": {"type": "json_schema"}}
        });
        translate_effort(&mut anthropic, "anthropic", "max", true).unwrap();
        assert!(anthropic.get("thinking").is_none());
        assert_eq!(anthropic["output_config"]["effort"], "max");
        assert_eq!(anthropic["output_config"]["format"]["type"], "json_schema");

        let mut router = serde_json::json!({"model": "openai/gpt", "reasoning_effort": "low"});
        translate_effort(&mut router, "openrouter", "xhigh", false).unwrap();
        assert!(router.get("reasoning_effort").is_none());
        assert_eq!(router["reasoning"]["effort"], "xhigh");

        let mut go = serde_json::json!({"model": "deepseek-v4.1-flash"});
        translate_effort(&mut go, "opencode-go", "max", false).unwrap();
        assert_eq!(go["reasoning_effort"], "max");
        assert!(translate_effort(&mut go, "opencode-go", "invalid", false).is_err());
    }

    #[test]
    fn extracts_openai_and_anthropic_usage() {
        let openai = serde_json::json!({
            "usage": { "prompt_tokens": 1200, "completion_tokens": 350, "prompt_tokens_details": { "cached_tokens": 800 } }
        });
        assert_eq!(extract_usage_tuple(&openai), Some((1200, 350, 800)));

        let sse = b"data: {\"type\":\"message_delta\",\"usage\":{\"input_tokens\":500,\"output_tokens\":90,\"cache_read_input_tokens\":200}}\n\n";
        assert_eq!(sniff_sse_usage(sse), Some((500, 90, 200)));
    }
}
mod proxy;
pub use proxy::*;
mod usage;
use usage::*;
