use std::collections::HashMap;
use std::time::Duration;

use serde_json::{Value, json};

use crate::config::SecretString;
use crate::tools::truncate::truncate_head_tail;

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use serde_json::json;

    use super::{SearchProviderKind, WebSearchConfig, format_search_results, strip_html_to_text};

    #[test]
    fn detects_search_provider_from_env_map() {
        let mut env = HashMap::new();
        assert!(WebSearchConfig::from_env_map(&env).is_none());

        env.insert("BRAVE_API_KEY".into(), "brv-123".into());
        let cfg = WebSearchConfig::from_env_map(&env).unwrap();
        assert_eq!(cfg.kind, SearchProviderKind::Brave);
        assert_eq!(cfg.api_key.expose(), "brv-123");
    }

    #[test]
    fn formats_tavily_and_brave_results_and_strips_html() {
        let tavily = json!({
            "answer": "Rust 2024 is stable.",
            "results": [{ "title": "Rust Blog", "url": "https://blog.rust-lang.org", "content": "Edition 2024." }]
        });
        let formatted = format_search_results(SearchProviderKind::Tavily, "rust", &tavily, 5);
        assert!(formatted.contains("Summary: Rust 2024 is stable."));
        assert!(formatted.contains("1. Rust Blog"));

        let brave = json!({
            "web": { "results": [{ "title": "Docs", "url": "https://docs.rs", "description": "Crate docs" }] }
        });
        let formatted = format_search_results(SearchProviderKind::Brave, "docs", &brave, 5);
        assert!(formatted.contains("https://docs.rs") && formatted.contains("Crate docs"));

        let text = strip_html_to_text(
            "<html><head><style>body{}</style></head><body><h1>Hello</h1><script>alert(1)</script><p>World</p></body></html>",
        );
        assert_eq!(text, "Hello World");
    }
}
mod configuration;
pub use configuration::*;
mod requests;
pub use requests::*;
mod formatting;
pub(crate) use formatting::*;
