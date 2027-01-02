use super::*;

/// Interactive setup & command overlay modals.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ActiveModal {
    CommandPalette {
        query: String,
        selected: usize,
    },
    ProviderPicker {
        query: String,
        selected: usize,
    },
    WebSearchPicker {
        query: String,
        selected: usize,
    },
    ThemePicker {
        query: String,
        selected: usize,
        previous: &'static str,
    },
    SessionPicker {
        query: String,
        selected: usize,
        sessions: Vec<SessionSummary>,
    },
    ModePicker {
        query: String,
        selected: usize,
    },
    ReasoningPicker {
        query: String,
        selected: usize,
    },
    SkillPicker {
        query: String,
        selected: usize,
        skills: Vec<SkillMeta>,
    },
    ModelPicker {
        query: String,
        selected: usize,
        suggestions: Vec<&'static str>,
    },
    ApiKeyInput {
        provider_name: String,
        env_var: String,
        value: String,
        save_to_env: bool,
        is_web: bool,
    },
    RenameTab {
        tab_idx: usize,
        value: String,
    },
}
