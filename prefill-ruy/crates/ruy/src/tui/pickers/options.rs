use super::*;

pub struct ModeOption {
    pub mode: PermissionMode,
    pub name: &'static str,
    pub description: &'static str,
}

pub const MODE_OPTIONS: &[ModeOption] = &[
    ModeOption {
        mode: PermissionMode::Plan,
        name: "plan",
        description: "Read-only exploration & planning (blocks file edits and shell)",
    },
    ModeOption {
        mode: PermissionMode::Interactive,
        name: "ask",
        description: "Ask confirmation before every file edit or shell command",
    },
    ModeOption {
        mode: PermissionMode::AutoEdit,
        name: "build",
        description: "Auto-approve file edits; ask only before shell commands",
    },
    ModeOption {
        mode: PermissionMode::AutoApprove,
        name: "auto",
        description: "Full autonomy — auto-approve file edits and shell commands",
    },
];

pub struct ReasoningOption {
    pub effort: ReasoningEffort,
    pub name: &'static str,
    pub description: &'static str,
}

pub const REASONING_OPTIONS: &[ReasoningOption] = &[
    ReasoningOption {
        effort: ReasoningEffort::Off,
        name: "off",
        description: "No extended thinking — fastest, lowest token usage",
    },
    ReasoningOption {
        effort: ReasoningEffort::Low,
        name: "low",
        description: "Light reasoning (2k budget) — best default for quick tasks",
    },
    ReasoningOption {
        effort: ReasoningEffort::Medium,
        name: "medium",
        description: "Balanced thinking (8k budget) for multi-file debugging",
    },
    ReasoningOption {
        effort: ReasoningEffort::High,
        name: "high",
        description: "Deep thinking (16k budget) for complex architecture & bugs",
    },
];

pub fn filtered_modes(query: &str) -> Vec<&'static ModeOption> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return MODE_OPTIONS.iter().collect();
    }
    MODE_OPTIONS
        .iter()
        .filter(|m| m.name.contains(&q) || m.description.to_ascii_lowercase().contains(&q))
        .collect()
}

pub fn filtered_reasonings(query: &str) -> Vec<&'static ReasoningOption> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return REASONING_OPTIONS.iter().collect();
    }
    REASONING_OPTIONS
        .iter()
        .filter(|r| r.name.contains(&q) || r.description.to_ascii_lowercase().contains(&q))
        .collect()
}

pub fn filtered_skills<'a>(query: &str, skills: &'a [SkillMeta]) -> Vec<&'a SkillMeta> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return skills.iter().collect();
    }
    skills
        .iter()
        .filter(|s| {
            s.name.to_ascii_lowercase().contains(&q)
                || s.description.to_ascii_lowercase().contains(&q)
        })
        .collect()
}

impl AppState {
    pub fn open_mode_modal(&mut self) {
        let selected = MODE_OPTIONS
            .iter()
            .position(|m| m.mode == self.permission_mode)
            .unwrap_or(1);
        self.modal = Some(ActiveModal::ModePicker {
            query: String::new(),
            selected,
        });
    }

    pub fn open_reasoning_modal(&mut self) {
        let selected = REASONING_OPTIONS
            .iter()
            .position(|r| r.effort == self.reasoning)
            .unwrap_or(1);
        self.modal = Some(ActiveModal::ReasoningPicker {
            query: String::new(),
            selected,
        });
    }

    pub fn open_skills_modal(&mut self) {
        let skills = self.skills.list().to_vec();
        if skills.is_empty() {
            self.set_toast("No skills found in .ruy/skills or ~/.config/ruy/skills");
            return;
        }
        self.modal = Some(ActiveModal::SkillPicker {
            query: String::new(),
            selected: 0,
            skills,
        });
    }

    pub fn apply_mode_choice(&mut self, mode: PermissionMode) -> UiAction {
        self.permission_mode = mode;
        self.modal = None;
        self.set_toast(format!("Mode: {}", mode.label()));
        UiAction::Send(UserCommand::SetPermissionMode(mode))
    }

    pub fn apply_reasoning_choice(&mut self, effort: ReasoningEffort) -> UiAction {
        self.reasoning = effort;
        self.modal = None;
        let label = REASONING_OPTIONS
            .iter()
            .find(|r| r.effort == effort)
            .map_or("low", |r| r.name);
        self.set_toast(format!("Reasoning: {label}"));
        UiAction::Send(UserCommand::SetReasoning(effort))
    }

    pub fn apply_skill_choice(&mut self, name: &str) -> UiAction {
        self.modal = None;
        match self.skills.load_body(name) {
            Ok(body) => {
                let prompt = format!("Apply the `{name}` skill instructions below:\n\n{body}");
                self.feed
                    .push(FeedItem::System(format!("Loaded skill `{name}`")));
                self.dispatch_steer(prompt)
            }
            Err(err) => {
                self.set_toast(err);
                UiAction::None
            }
        }
    }
}
