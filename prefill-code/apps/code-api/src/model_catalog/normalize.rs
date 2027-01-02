use super::*;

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

pub(super) fn catalog_provider(provider: &str) -> Option<&'static str> {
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

pub(super) fn normalize(raw: HashMap<String, Provider>) -> HashMap<String, Vec<CatalogModel>> {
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
