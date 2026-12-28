//! Public, credential-free model metadata. No request headers or user data are
//! forwarded to the catalog service.
use std::{collections::HashMap, sync::OnceLock, time::Duration};

use axum::{extract::Query, http::StatusCode, Json};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tokio::{sync::Mutex, time::Instant};

use crate::util::ApiError;

const CATALOG_URL: &str = "https://models.dev/api.json";
const CACHE_TTL: Duration = Duration::from_secs(6 * 60 * 60);
const RETRY_DELAY: Duration = Duration::from_secs(60);
const MAX_BYTES: usize = 32 * 1024 * 1024;

#[derive(Deserialize)]
pub struct CatalogQuery {
    provider: String,
}

#[derive(Debug, Deserialize)]
struct Provider {
    #[serde(default)]
    models: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct Model {
    id: Option<String>,
    name: Option<String>,
    #[serde(default)]
    tool_call: bool,
    #[serde(default)]
    reasoning: bool,
    status: Option<String>,
    modalities: Option<Modalities>,
    limit: Option<Limits>,
    #[serde(default)]
    reasoning_options: Vec<ReasoningOption>,
}

#[derive(Debug, Deserialize)]
struct Modalities {
    #[serde(default)]
    input: Vec<String>,
    #[serde(default)]
    output: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct Limits {
    context: Option<u64>,
    output: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct ReasoningOption {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    values: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct CatalogModel {
    id: String,
    name: String,
    context: Option<u64>,
    output: Option<u64>,
    reasoning: bool,
    reasoning_levels: Vec<String>,
}

#[derive(Serialize)]
pub struct CatalogResponse {
    models: Vec<CatalogModel>,
}

struct Cache {
    providers: HashMap<String, Vec<CatalogModel>>,
    refreshed: Option<Instant>,
    last_attempt: Option<Instant>,
}

static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();

// These direct Claude families support output_config.effort. Older models
// continue to use the runner's legacy thinking-budget request.
pub fn anthropic_effort_transport(model: &str) -> bool {
    matches!(
        model,
        "claude-sonnet-4-6"
            | "claude-opus-4-6"
            | "claude-opus-4-7"
            | "claude-opus-4-8"
            | "claude-opus-5"
            | "claude-opus-5-5"
            | "claude-opus-5-6"
            | "claude-sonnet-5"
            | "claude-sonnet-5-5"
            | "claude-sonnet-5-6"
            | "claude-haiku-5-5"
            | "claude-fable-5"
            | "claude-fable-5-1"
            | "claude-fable-5-2"
    )
}

fn catalog_provider(provider: &str) -> Option<&'static str> {
    match provider {
        "anthropic" => Some("anthropic"),
        "openai" => Some("openai"),
        "gemini" => Some("google"),
        "mistral" => Some("mistral"),
        "openrouter" => Some("openrouter"),
        "vercel" => Some("vercel"),
        "cloudflare" => Some("cloudflare-ai-gateway"),
        "deepseek" => Some("deepseek"),
        "xai" => Some("xai"),
        "opencode" => Some("opencode"),
        "opencode-go" => Some("opencode-go"),
        _ => None,
    }
}

fn normalize(raw: HashMap<String, Provider>) -> HashMap<String, Vec<CatalogModel>> {
    raw.into_iter()
        .filter(|(provider, _)| {
            // Only retain providers that the application can actually select.
            [
                "anthropic",
                "openai",
                "gemini",
                "mistral",
                "openrouter",
                "vercel",
                "cloudflare",
                "deepseek",
                "xai",
                "opencode",
                "opencode-go",
            ]
            .iter()
            .any(|p| catalog_provider(p) == Some(provider.as_str()))
        })
        .map(|(provider, data)| {
            let mut models: Vec<_> = data
                .models
                .into_iter()
                .filter_map(|(key, value)| {
                    let model: Model = serde_json::from_value(value).ok()?;
                    if !model.tool_call || model.status.as_deref() == Some("deprecated") {
                        return None;
                    }
                    if let Some(modalities) = &model.modalities {
                        if !modalities.input.iter().any(|m| m == "text")
                            || !modalities.output.iter().any(|m| m == "text")
                        {
                            return None;
                        }
                    }
                    let id = model.id.filter(|id| !id.is_empty()).unwrap_or(key);
                    if id.is_empty()
                        || id.len() > 200
                        || !id.bytes().all(|c| {
                            c.is_ascii_alphanumeric()
                                || matches!(c, b'.' | b'_' | b'-' | b'/' | b':' | b'@' | b'+')
                        })
                    {
                        return None;
                    }
                    // Report only effort levels explicitly declared for this model.
                    // The Code proxy translates them to each provider's wire format.
                    let levels = ["low", "medium", "high", "xhigh", "max"]
                        .into_iter()
                        .filter(|level| {
                            (provider != "anthropic" || anthropic_effort_transport(&id))
                                && model.reasoning
                                && model.reasoning_options.iter().any(|option| {
                                    option.kind == "effort"
                                        && option.values.iter().any(|v| v == level)
                                })
                        })
                        .map(str::to_owned)
                        .collect();
                    let name = model
                        .name
                        .filter(|n| !n.is_empty())
                        .unwrap_or_else(|| id.clone());
                    let (context, output) = model
                        .limit
                        .map(|l| (l.context, l.output))
                        .unwrap_or_default();
                    Some(CatalogModel {
                        id,
                        name,
                        context,
                        output,
                        reasoning: model.reasoning,
                        reasoning_levels: levels,
                    })
                })
                .collect();
            models.sort_by(|a, b| {
                a.name
                    .to_lowercase()
                    .cmp(&b.name.to_lowercase())
                    .then(a.id.cmp(&b.id))
            });
            models.dedup_by(|a, b| a.id == b.id);
            (provider, models)
        })
        .collect()
}

async fn fetch_catalog() -> Result<HashMap<String, Vec<CatalogModel>>, ()> {
    // This client has no cookie store, authorization headers, or caller-provided
    // URL. Redirects are disabled to keep the destination fixed.
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| ())?;
    let response = client.get(CATALOG_URL).send().await.map_err(|_| ())?;
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|n| n > MAX_BYTES as u64)
    {
        return Err(());
    }
    let mut stream = response.bytes_stream();
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| ())?;
        if bytes.len().saturating_add(chunk.len()) > MAX_BYTES {
            return Err(());
        }
        bytes.extend_from_slice(&chunk);
    }
    let raw: HashMap<String, Provider> = serde_json::from_slice(&bytes).map_err(|_| ())?;
    Ok(normalize(raw))
}

async fn models_for(provider: &str) -> Result<Vec<CatalogModel>, ApiError> {
    let provider = match catalog_provider(provider) {
        Some(provider) => provider,
        None if matches!(provider, "custom" | "github") => return Ok(Vec::new()),
        None => return Err(ApiError::BAD_REQUEST),
    };
    let mut cache = CACHE
        .get_or_init(|| {
            Mutex::new(Cache {
                providers: HashMap::new(),
                refreshed: None,
                last_attempt: None,
            })
        })
        .lock()
        .await;
    let now = Instant::now();
    let fresh = cache
        .refreshed
        .is_some_and(|t| now.duration_since(t) < CACHE_TTL);
    let can_retry = cache
        .last_attempt
        .is_none_or(|t| now.duration_since(t) >= RETRY_DELAY);
    if !fresh && can_retry {
        cache.last_attempt = Some(now);
        if let Ok(providers) = fetch_catalog().await {
            cache.providers = providers;
            cache.refreshed = Some(Instant::now());
        }
    }
    if cache.refreshed.is_none() {
        return Err(ApiError(
            StatusCode::SERVICE_UNAVAILABLE,
            "catalog_unavailable",
        ));
    }
    Ok(cache.providers.get(provider).cloned().unwrap_or_default())
}

pub async fn supports_effort(provider: &str, model: &str, effort: &str) -> Result<bool, ApiError> {
    Ok(models_for(provider)
        .await?
        .iter()
        .any(|m| m.id == model && m.reasoning_levels.iter().any(|level| level == effort)))
}

pub async fn models(Query(query): Query<CatalogQuery>) -> Result<Json<CatalogResponse>, ApiError> {
    Ok(Json(CatalogResponse {
        models: models_for(&query.provider).await?,
    }))
}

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
