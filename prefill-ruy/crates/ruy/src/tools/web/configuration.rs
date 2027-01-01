use super::*;

pub(super) const DEFAULT_MAX_RESULTS: usize = 5;

pub(super) const MAX_ALLOWED_RESULTS: usize = 10;

pub(super) const MAX_FETCH_BYTES: usize = 8_192;

pub(super) const WEB_TIMEOUT: Duration = Duration::from_secs(15);

/// Metadata for a supported internet search API provider.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SearchPreset {
    pub kind: SearchProviderKind,
    pub name: &'static str,
    pub env_var: &'static str,
    pub description: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchProviderKind {
    Tavily,
    Brave,
    Exa,
    Serper,
}

pub const SEARCH_PRESETS: &[SearchPreset] = &[
    SearchPreset {
        kind: SearchProviderKind::Tavily,
        name: "tavily",
        env_var: "TAVILY_API_KEY",
        description: "AI-optimized search snippets & answers",
    },
    SearchPreset {
        kind: SearchProviderKind::Brave,
        name: "brave",
        env_var: "BRAVE_API_KEY",
        description: "Independent web index via Brave Search API",
    },
    SearchPreset {
        kind: SearchProviderKind::Exa,
        name: "exa",
        env_var: "EXA_API_KEY",
        description: "Neural web search for docs & research",
    },
    SearchPreset {
        kind: SearchProviderKind::Serper,
        name: "serper",
        env_var: "SERPER_API_KEY",
        description: "Fast Google Search JSON API",
    },
];

/// Active internet search configuration backed by a user-supplied API key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebSearchConfig {
    pub kind: SearchProviderKind,
    pub provider_name: String,
    pub api_key: SecretString,
}

impl WebSearchConfig {
    pub fn from_env_map(env: &HashMap<String, String>) -> Option<Self> {
        for preset in SEARCH_PRESETS {
            if let Some(key) = env
                .get(preset.env_var)
                .map(|v| v.trim())
                .filter(|v| !v.is_empty())
            {
                return Some(Self {
                    kind: preset.kind,
                    provider_name: preset.name.to_string(),
                    api_key: SecretString::new(key),
                });
            }
        }
        None
    }

    pub fn for_preset(preset: &SearchPreset, api_key: impl Into<String>) -> Self {
        Self {
            kind: preset.kind,
            provider_name: preset.name.to_string(),
            api_key: SecretString::new(api_key),
        }
    }
}

pub fn find_search_preset(name: &str) -> Option<&'static SearchPreset> {
    let needle = name.trim();
    SEARCH_PRESETS
        .iter()
        .find(|p| p.name.eq_ignore_ascii_case(needle))
}
