#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SlashCommandSpec {
    pub name: &'static str,
    pub usage: &'static str,
    pub description: &'static str,
}

pub const SLASH_COMMANDS: &[SlashCommandSpec] = &[
    SlashCommandSpec {
        name: "/model",
        usage: "/model [id]",
        description: "Browse or switch models",
    },
    SlashCommandSpec {
        name: "/key",
        usage: "/key",
        description: "Set API key for the active or chosen provider",
    },
    SlashCommandSpec {
        name: "/provider",
        usage: "/provider [name]",
        description: "Switch AI provider (Anthropic, OpenAI, Gemini, Mistral, ...)",
    },
    SlashCommandSpec {
        name: "/reasoning",
        usage: "/reasoning [off|low|medium|high]",
        description: "Set reasoning effort for reasoning models",
    },
    SlashCommandSpec {
        name: "/sessions",
        usage: "/sessions",
        description: "Browse and resume saved sessions",
    },
    SlashCommandSpec {
        name: "/rewind",
        usage: "/rewind [n]",
        description: "Rewind N turns and branch conversation",
    },
    SlashCommandSpec {
        name: "/replay",
        usage: "/replay",
        description: "Show step-by-step replay of active branch",
    },
    SlashCommandSpec {
        name: "/compact",
        usage: "/compact",
        description: "Compact older turns to save context",
    },
    SlashCommandSpec {
        name: "/cost",
        usage: "/cost",
        description: "Show token usage and cost breakdown",
    },
    SlashCommandSpec {
        name: "/copy",
        usage: "/copy [all]",
        description: "Copy last assistant response (or full transcript) to clipboard",
    },
    SlashCommandSpec {
        name: "/select",
        usage: "/select",
        description: "Toggle mouse capture to drag-select text natively (F2)",
    },
    SlashCommandSpec {
        name: "/clear",
        usage: "/clear",
        description: "Clear conversation history",
    },
    SlashCommandSpec {
        name: "/help",
        usage: "/help",
        description: "Show all commands and keybindings",
    },
];

/// Filters slash commands by case-insensitive prefix match on `name`,
/// falling back to substring match (ignoring a leading `/`) if no prefix matches exist.
pub fn filter_slash_commands(query: &str) -> Vec<&'static SlashCommandSpec> {
    let needle = query.to_ascii_lowercase();
    let prefix_matches: Vec<&'static SlashCommandSpec> = SLASH_COMMANDS
        .iter()
        .filter(|spec| spec.name.to_ascii_lowercase().starts_with(&needle))
        .collect();
    if !prefix_matches.is_empty() {
        return prefix_matches;
    }

    let sub_needle = needle.strip_prefix('/').unwrap_or(&needle);
    if sub_needle.is_empty() {
        return SLASH_COMMANDS.iter().collect();
    }

    SLASH_COMMANDS
        .iter()
        .filter(|spec| spec.name.to_ascii_lowercase().contains(sub_needle))
        .collect()
}
