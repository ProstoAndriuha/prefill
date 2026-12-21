use std::env;
use std::sync::Arc;

use anyhow::{anyhow, Context, Result};

use crate::ai::anthropic::AnthropicProvider;
use crate::ai::gateway::{OpenAiCompatProvider, DEFAULT_MODELS as GATEWAY_DEFAULT_MODELS};
use crate::ai::provider::LlmProvider;
use crate::ai::types::ReasoningEffort;
use crate::config::{MODEL_ENV, PROVIDER_ENV, REASONING_ENV};

const ANTHROPIC_MODELS: &[&str] = &[
    "claude-sonnet-4-20250514",
    "claude-opus-4-20250514",
    "claude-3-7-sonnet-latest",
    "claude-3-5-haiku-latest",
];

const OPENAI_MODELS: &[&str] = &[
    "gpt-4.1",
    "gpt-4.1-mini",
    "gpt-4o",
    "gpt-4o-mini",
    "o3",
    "o4-mini",
];

const GEMINI_MODELS: &[&str] = &[
    "gemini-2.5-pro",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
];

const MISTRAL_MODELS: &[&str] = &[
    "mistral-large-latest",
    "mistral-medium-latest",
    "magistral-medium-latest",
    "codestral-latest",
    "devstral-small-latest",
];

const OPENROUTER_MODELS: &[&str] = &[
    "anthropic/claude-sonnet-4",
    "anthropic/claude-opus-4",
    "openai/gpt-4.1",
    "openai/o3",
    "google/gemini-2.5-pro",
    "deepseek/deepseek-r1",
    "mistralai/mistral-large",
    "x-ai/grok-3",
];

const DEEPSEEK_MODELS: &[&str] = &["deepseek-reasoner", "deepseek-chat"];

const XAI_MODELS: &[&str] = &["grok-3", "grok-3-mini", "grok-2-latest"];

const OLLAMA_MODELS: &[&str] = &[
    "qwen2.5-coder:latest",
    "deepseek-r1:latest",
    "llama3.3:latest",
    "mistral:latest",
];

const OPENCODE_MODELS: &[&str] = &[
    "gpt-5",
    "claude-sonnet-4-5",
    "gemini-2.5-pro",
    "big-pickle",
    "grok-code",
    "qwen3-coder",
];

const OPENCODE_GO_MODELS: &[&str] = &[
    "glm-5",
    "kimi-k2.5",
    "minimax-m2.5",
    "deepseek-v3.2",
    "qwen3-coder",
];

const OPENCODE_ZEN_API_KEY_ENV: &str = "OPENCODE_ZEN_API_KEY";
const OPENCODE_GO_API_KEY_ENV: &str = "OPENCODE_GO_API_KEY";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProviderKind {
    Anthropic,
    OpenAi,
    Gemini,
    Mistral,
    OpenRouter,
    DeepSeek,
    Xai,
    AiGateway,
    OpenCode,
    OpenCodeGo,
    Ollama,
}

impl ProviderKind {
    pub const ALL: &'static [ProviderKind] = &[
        Self::Anthropic,
        Self::OpenAi,
        Self::Gemini,
        Self::Mistral,
        Self::OpenRouter,
        Self::DeepSeek,
        Self::Xai,
        Self::AiGateway,
        Self::OpenCode,
        Self::OpenCodeGo,
        Self::Ollama,
    ];

    /// All providers that require an API key (used for cycling inside `/key`).
    pub const KEY_PROVIDERS: &'static [ProviderKind] = &[
        Self::Anthropic,
        Self::OpenAi,
        Self::Gemini,
        Self::Mistral,
        Self::OpenRouter,
        Self::DeepSeek,
        Self::Xai,
        Self::AiGateway,
        Self::OpenCode,
        Self::OpenCodeGo,
    ];

    const AUTO_DETECT_ORDER: &'static [ProviderKind] = &[
        Self::Anthropic,
        Self::OpenAi,
        Self::Gemini,
        Self::Mistral,
        Self::OpenRouter,
        Self::DeepSeek,
        Self::Xai,
        Self::AiGateway,
        Self::OpenCode,
        Self::OpenCodeGo,
    ];

    pub fn id(&self) -> &'static str {
        match self {
            Self::Anthropic => "anthropic",
            Self::OpenAi => "openai",
            Self::Gemini => "gemini",
            Self::Mistral => "mistral",
            Self::OpenRouter => "openrouter",
            Self::DeepSeek => "deepseek",
            Self::Xai => "xai",
            Self::AiGateway => "gateway",
            Self::OpenCode => "opencode",
            Self::OpenCodeGo => "opencode-go",
            Self::Ollama => "ollama",
        }
    }

    pub fn display_name(&self) -> &'static str {
        match self {
            Self::Anthropic => "Anthropic",
            Self::OpenAi => "OpenAI",
            Self::Gemini => "Google Gemini",
            Self::Mistral => "Mistral",
            Self::OpenRouter => "OpenRouter",
            Self::DeepSeek => "DeepSeek",
            Self::Xai => "xAI",
            Self::AiGateway => "AI Gateway",
            Self::OpenCode => "OpenCode Zen",
            Self::OpenCodeGo => "OpenCode Go",
            Self::Ollama => "Ollama (Local)",
        }
    }

    pub fn api_key_env(&self) -> Option<&'static str> {
        match self {
            Self::Anthropic => Some("ANTHROPIC_API_KEY"),
            Self::OpenAi => Some("OPENAI_API_KEY"),
            Self::Gemini => Some("GEMINI_API_KEY"),
            Self::Mistral => Some("MISTRAL_API_KEY"),
            Self::OpenRouter => Some("OPENROUTER_API_KEY"),
            Self::DeepSeek => Some("DEEPSEEK_API_KEY"),
            Self::Xai => Some("XAI_API_KEY"),
            Self::AiGateway => Some("AI_GATEWAY_API_KEY"),
            Self::OpenCode | Self::OpenCodeGo => Some("OPENCODE_API_KEY"),
            Self::Ollama => None,
        }
    }

    fn fallback_api_key_env(&self) -> Option<&'static str> {
        match self {
            Self::OpenCode => Some(OPENCODE_ZEN_API_KEY_ENV),
            Self::OpenCodeGo => Some(OPENCODE_GO_API_KEY_ENV),
            _ => None,
        }
    }

    pub fn default_base_url(&self) -> &'static str {
        match self {
            Self::Anthropic => "https://api.anthropic.com/v1",
            Self::OpenAi => "https://api.openai.com/v1",
            Self::Gemini => "https://generativelanguage.googleapis.com/v1beta/openai",
            Self::Mistral => "https://api.mistral.ai/v1",
            Self::OpenRouter => "https://openrouter.ai/api/v1",
            Self::DeepSeek => "https://api.deepseek.com/v1",
            Self::Xai => "https://api.x.ai/v1",
            Self::AiGateway => "https://ai-gateway.vercel.sh/v1",
            Self::OpenCode => "https://opencode.ai/zen/v1",
            Self::OpenCodeGo => "https://opencode.ai/zen/go/v1",
            Self::Ollama => "http://localhost:11434/v1",
        }
    }

    pub fn default_model(&self) -> &'static str {
        match self {
            Self::Anthropic => "claude-sonnet-4-20250514",
            Self::OpenAi => "gpt-4.1",
            Self::Gemini => "gemini-2.5-pro",
            Self::Mistral => "mistral-large-latest",
            Self::OpenRouter => "anthropic/claude-sonnet-4",
            Self::DeepSeek => "deepseek-reasoner",
            Self::Xai => "grok-3",
            Self::AiGateway => "anthropic/claude-sonnet-4",
            Self::OpenCode => "gpt-5",
            Self::OpenCodeGo => "glm-5",
            Self::Ollama => "qwen2.5-coder:latest",
        }
    }

    pub fn default_models(&self) -> &'static [&'static str] {
        match self {
            Self::Anthropic => ANTHROPIC_MODELS,
            Self::OpenAi => OPENAI_MODELS,
            Self::Gemini => GEMINI_MODELS,
            Self::Mistral => MISTRAL_MODELS,
            Self::OpenRouter => OPENROUTER_MODELS,
            Self::DeepSeek => DEEPSEEK_MODELS,
            Self::Xai => XAI_MODELS,
            Self::AiGateway => GATEWAY_DEFAULT_MODELS,
            Self::OpenCode => OPENCODE_MODELS,
            Self::OpenCodeGo => OPENCODE_GO_MODELS,
            Self::Ollama => OLLAMA_MODELS,
        }
    }

    pub fn from_id(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "anthropic" | "claude" => Some(Self::Anthropic),
            "openai" => Some(Self::OpenAi),
            "gemini" | "google" => Some(Self::Gemini),
            "mistral" => Some(Self::Mistral),
            "openrouter" => Some(Self::OpenRouter),
            "deepseek" => Some(Self::DeepSeek),
            "xai" | "grok" => Some(Self::Xai),
            "gateway" | "ai-gateway" | "ai_gateway" | "vercel" => Some(Self::AiGateway),
            "opencode" | "opencode-zen" | "zen" => Some(Self::OpenCode),
            "opencode-go" | "opencode_go" | "go" => Some(Self::OpenCodeGo),
            "ollama" | "local" => Some(Self::Ollama),
            _ => None,
        }
    }

    pub fn supports_generation_stats(&self) -> bool {
        matches!(self, Self::AiGateway | Self::OpenRouter)
    }

    pub fn is_configured(&self) -> bool {
        match self.api_key_env() {
            Some(env_var) => {
                if env::var(env_var).is_ok_and(|v| !v.trim().is_empty()) {
                    return true;
                }
                if let Some(fallback_env) = self.fallback_api_key_env() {
                    return env::var(fallback_env).is_ok_and(|v| !v.trim().is_empty());
                }
                false
            }
            None => env::var(PROVIDER_ENV)
                .ok()
                .and_then(|v| Self::from_id(&v))
                == Some(Self::Ollama),
        }
    }
}

pub fn reasoning_effort_from_env() -> ReasoningEffort {
    env::var(REASONING_ENV)
        .ok()
        .and_then(|v| ReasoningEffort::from_str_lossy(&v))
        .unwrap_or_default()
}

fn resolve_base_url(kind: ProviderKind) -> String {
    if let Ok(url) = env::var("RUY_BASE_URL")
        && !url.trim().is_empty()
    {
        return url.trim().trim_end_matches('/').to_string();
    }

    if kind == ProviderKind::AiGateway
        && let Ok(url) = env::var("AI_GATEWAY_BASE_URL")
        && !url.trim().is_empty()
    {
        return url.trim().trim_end_matches('/').to_string();
    }

    if kind == ProviderKind::OpenCode
        && let Ok(url) = env::var("OPENCODE_BASE_URL")
        && !url.trim().is_empty()
    {
        return url.trim().trim_end_matches('/').to_string();
    }

    if kind == ProviderKind::OpenCodeGo
        && let Ok(url) = env::var("OPENCODE_GO_BASE_URL")
        && !url.trim().is_empty()
    {
        return url.trim().trim_end_matches('/').to_string();
    }

    if kind == ProviderKind::Ollama
        && let Ok(host) = env::var("OLLAMA_HOST")
        && !host.trim().is_empty()
    {
        let trimmed = host.trim().trim_end_matches('/');
        if trimmed.ends_with("/v1") {
            return trimmed.to_string();
        }
        return format!("{trimmed}/v1");
    }

    kind.default_base_url().to_string()
}

/// Builds an LLM provider from environment variables, auto-detecting the first configured API key
/// when `RUY_PROVIDER` is not explicitly set.
pub fn build_provider_from_env(
    model_override: Option<&str>,
    reasoning_override: Option<ReasoningEffort>,
) -> Result<Arc<dyn LlmProvider>> {
    let kind = if let Ok(raw) = env::var(PROVIDER_ENV)
        && !raw.trim().is_empty()
    {
        ProviderKind::from_id(&raw).ok_or_else(|| {
            anyhow!(
                "Unknown {PROVIDER_ENV} value '{raw}'. Expected one of: anthropic, openai, gemini, mistral, openrouter, deepseek, xai, gateway, opencode, opencode-go, ollama."
            )
        })?
    } else {
        ProviderKind::AUTO_DETECT_ORDER
            .iter()
            .copied()
            .find(|k| k.is_configured())
            .ok_or_else(|| {
                anyhow!("No LLM provider API key configured in environment")
            })?
    };

    let reasoning = reasoning_override.unwrap_or_else(reasoning_effort_from_env);
    build_provider_for_kind(kind, model_override, reasoning)
}

/// Builds a concrete LLM provider for `kind`, reading its API key and optional base URL overrides
/// from the environment.
pub fn build_provider_for_kind(
    kind: ProviderKind,
    model_override: Option<&str>,
    reasoning: ReasoningEffort,
) -> Result<Arc<dyn LlmProvider>> {
    let model = model_override
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .map(ToString::to_string)
        .or_else(|| env::var(MODEL_ENV).ok().filter(|v| !v.trim().is_empty()))
        .unwrap_or_else(|| kind.default_model().to_string());

    let base_url = resolve_base_url(kind);

    let api_key = match kind.api_key_env() {
        Some(env_var) => {
            let primary = env::var(env_var).ok();
            if let Some(key) = primary.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
                key.to_string()
            } else if let Some(fallback_env) = kind.fallback_api_key_env() {
                if let Ok(fallback) = env::var(fallback_env)
                    && !fallback.trim().is_empty()
                {
                    fallback.trim().to_string()
                } else if primary.is_some() {
                    return Err(anyhow!("{env_var} is empty"));
                } else {
                    return Err(anyhow!("{env_var} (or {fallback_env}) is not set"));
                }
            } else if primary.is_some() {
                return Err(anyhow!("{env_var} is empty"));
            } else {
                let key = env::var(env_var)
                    .with_context(|| format!("{env_var} is not set"))?;
                key.trim().to_string()
            }
        }
        None => String::new(),
    };

    match kind {
        ProviderKind::Anthropic => Ok(Arc::new(AnthropicProvider::new(
            api_key, model, base_url, reasoning,
        ))),
        _ => Ok(Arc::new(OpenAiCompatProvider::with_config(
            api_key, model, base_url, kind, reasoning,
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::types::model_supports_reasoning;

    #[test]
    fn provider_kind_from_id_handles_aliases() {
        assert_eq!(ProviderKind::from_id("anthropic"), Some(ProviderKind::Anthropic));
        assert_eq!(ProviderKind::from_id("OPENAI"), Some(ProviderKind::OpenAi));
        assert_eq!(ProviderKind::from_id("google"), Some(ProviderKind::Gemini));
        assert_eq!(ProviderKind::from_id("gemini"), Some(ProviderKind::Gemini));
        assert_eq!(ProviderKind::from_id("mistral"), Some(ProviderKind::Mistral));
        assert_eq!(ProviderKind::from_id("openrouter"), Some(ProviderKind::OpenRouter));
        assert_eq!(ProviderKind::from_id("deepseek"), Some(ProviderKind::DeepSeek));
        assert_eq!(ProviderKind::from_id("grok"), Some(ProviderKind::Xai));
        assert_eq!(ProviderKind::from_id("vercel"), Some(ProviderKind::AiGateway));
        assert_eq!(ProviderKind::from_id("ai-gateway"), Some(ProviderKind::AiGateway));
        assert_eq!(ProviderKind::from_id("opencode"), Some(ProviderKind::OpenCode));
        assert_eq!(ProviderKind::from_id("opencode-zen"), Some(ProviderKind::OpenCode));
        assert_eq!(ProviderKind::from_id("zen"), Some(ProviderKind::OpenCode));
        assert_eq!(ProviderKind::from_id("opencode-go"), Some(ProviderKind::OpenCodeGo));
        assert_eq!(ProviderKind::from_id("opencode_go"), Some(ProviderKind::OpenCodeGo));
        assert_eq!(ProviderKind::from_id("go"), Some(ProviderKind::OpenCodeGo));
        assert_eq!(ProviderKind::from_id("ollama"), Some(ProviderKind::Ollama));
        assert_eq!(ProviderKind::from_id("unknown"), None);
    }

    #[test]
    fn opencode_zen_and_go_metadata() {
        let zen = ProviderKind::OpenCode;
        assert_eq!(ProviderKind::from_id("opencode"), Some(zen));
        assert_eq!(ProviderKind::from_id("zen"), Some(zen));
        assert_eq!(zen.id(), "opencode");
        assert_eq!(zen.display_name(), "OpenCode Zen");
        assert_eq!(zen.api_key_env(), Some("OPENCODE_API_KEY"));
        assert_eq!(zen.fallback_api_key_env(), Some("OPENCODE_ZEN_API_KEY"));
        assert_eq!(zen.default_base_url(), "https://opencode.ai/zen/v1");
        assert!(ProviderKind::ALL.contains(&zen));
        assert!(ProviderKind::KEY_PROVIDERS.contains(&zen));

        let go = ProviderKind::OpenCodeGo;
        assert_eq!(ProviderKind::from_id("opencode-go"), Some(go));
        assert_eq!(ProviderKind::from_id("opencode_go"), Some(go));
        assert_eq!(ProviderKind::from_id("go"), Some(go));
        assert_eq!(go.id(), "opencode-go");
        assert_eq!(go.display_name(), "OpenCode Go");
        assert_eq!(go.api_key_env(), Some("OPENCODE_API_KEY"));
        assert_eq!(go.fallback_api_key_env(), Some("OPENCODE_GO_API_KEY"));
        assert_eq!(go.default_base_url(), "https://opencode.ai/zen/go/v1");
        assert!(ProviderKind::ALL.contains(&go));
        assert!(ProviderKind::KEY_PROVIDERS.contains(&go));
    }

    #[test]
    fn reasoning_effort_round_trips_and_budgets() {
        assert_eq!(ReasoningEffort::from_str_lossy("off"), Some(ReasoningEffort::Off));
        assert_eq!(ReasoningEffort::from_str_lossy("NONE"), Some(ReasoningEffort::Off));
        assert_eq!(ReasoningEffort::from_str_lossy("0"), Some(ReasoningEffort::Off));
        assert_eq!(ReasoningEffort::from_str_lossy("low"), Some(ReasoningEffort::Low));
        assert_eq!(ReasoningEffort::from_str_lossy("med"), Some(ReasoningEffort::Medium));
        assert_eq!(ReasoningEffort::from_str_lossy("Medium"), Some(ReasoningEffort::Medium));
        assert_eq!(ReasoningEffort::from_str_lossy("HIGH"), Some(ReasoningEffort::High));
        assert_eq!(ReasoningEffort::from_str_lossy("turbo"), None);

        assert_eq!(ReasoningEffort::Off.anthropic_budget_tokens(), None);
        assert_eq!(ReasoningEffort::Low.anthropic_budget_tokens(), Some(2048));
        assert_eq!(ReasoningEffort::Medium.anthropic_budget_tokens(), Some(8192));
        assert_eq!(ReasoningEffort::High.anthropic_budget_tokens(), Some(16384));
    }

    #[test]
    fn detects_reasoning_models_case_insensitively() {
        assert!(model_supports_reasoning("claude-sonnet-4-20250514"));
        assert!(model_supports_reasoning("anthropic/claude-3.7-sonnet"));
        assert!(model_supports_reasoning("anthropic/claude-3-7-sonnet"));
        assert!(model_supports_reasoning("o3-mini"));
        assert!(model_supports_reasoning("openai/o4-mini"));
        assert!(model_supports_reasoning("gpt-5"));
        assert!(model_supports_reasoning("google/gemini-2.5-pro"));
        assert!(model_supports_reasoning("deepseek-reasoner"));
        assert!(model_supports_reasoning("deepseek/deepseek-r1"));
        assert!(model_supports_reasoning("magistral-medium-latest"));
        assert!(model_supports_reasoning("grok-3-mini"));
        assert!(model_supports_reasoning("my-custom-thinking-model"));

        assert!(!model_supports_reasoning("gpt-4o"));
        assert!(!model_supports_reasoning("gpt-4.1-mini"));
        assert!(!model_supports_reasoning("mistral-large-latest"));
        assert!(!model_supports_reasoning("claude-3-5-haiku-latest"));
        assert!(!model_supports_reasoning("qwen2.5-coder:latest"));
    }
}
