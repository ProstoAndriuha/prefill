/// Metadata for a slash command shown in the interactive `/` palette.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SlashCommand {
    pub name: &'static str,
    pub usage: &'static str,
    pub description: &'static str,
    pub takes_args: bool,
}

pub const SLASH_COMMANDS: &[SlashCommand] = &[
    SlashCommand {
        name: "/provider",
        usage: "/provider [name]",
        description: "Pick or switch LLM provider (anthropic, openai, gemini…)",
        takes_args: false,
    },
    SlashCommand {
        name: "/model",
        usage: "/model [id]",
        description: "Pick or enter a model ID for the active provider",
        takes_args: false,
    },
    SlashCommand {
        name: "/key",
        usage: "/key [api_key]",
        description: "Set & save API key to ~/.config/ruy/.env",
        takes_args: false,
    },
    SlashCommand {
        name: "/web",
        usage: "/web [provider|off]",
        description: "Configure internet search (tavily, brave, exa, serper)",
        takes_args: false,
    },
    SlashCommand {
        name: "/theme",
        usage: "/theme [name]",
        description: "Switch light or dark TUI theme (10 built-in themes)",
        takes_args: false,
    },
    SlashCommand {
        name: "/copy",
        usage: "/copy [code]",
        description: "Copy last response (or last code block) via OSC 52 (Ctrl+Y)",
        takes_args: false,
    },
    SlashCommand {
        name: "/tools",
        usage: "/tools",
        description: "Toggle compact vs. expanded tool call rows (Ctrl+O)",
        takes_args: false,
    },
    SlashCommand {
        name: "/steer",
        usage: "/steer <msg>",
        description: "Inject steering guidance into active run (or Alt+S)",
        takes_args: true,
    },
    SlashCommand {
        name: "/queue",
        usage: "/queue [clear]",
        description: "Inspect or clear queued follow-up prompts",
        takes_args: true,
    },
    SlashCommand {
        name: "/reasoning",
        usage: "/reasoning [level]",
        description: "Pick reasoning/thinking level (off, low, medium, high)",
        takes_args: false,
    },
    SlashCommand {
        name: "/mode",
        usage: "/mode [name]",
        description: "Pick agent mode (plan, ask, build, auto) or Alt+M",
        takes_args: false,
    },
    SlashCommand {
        name: "/rewind",
        usage: "/rewind [n]",
        description: "Restore files & history to n turns ago (default 1)",
        takes_args: false,
    },
    SlashCommand {
        name: "/skills",
        usage: "/skills",
        description: "List discovered SKILL.md skills",
        takes_args: false,
    },
    SlashCommand {
        name: "/skill",
        usage: "/skill <name>",
        description: "Load a skill into the conversation",
        takes_args: true,
    },
    SlashCommand {
        name: "/sessions",
        usage: "/sessions",
        description: "Browse and resume saved sessions interactively",
        takes_args: false,
    },
    SlashCommand {
        name: "/new",
        usage: "/new",
        description: "Open a new concurrent tab (or press Alt+T)",
        takes_args: false,
    },
    SlashCommand {
        name: "/tab",
        usage: "/tab <n>",
        description: "Switch to tab n (or Alt+1..9, Alt+[ / Alt+])",
        takes_args: true,
    },
    SlashCommand {
        name: "/close",
        usage: "/close",
        description: "Close the current tab (or press Alt+W)",
        takes_args: false,
    },
    SlashCommand {
        name: "/rename",
        usage: "/rename [title]",
        description: "Rename current tab (or double/right-click tab, Alt+R)",
        takes_args: false,
    },
    SlashCommand {
        name: "/thinking",
        usage: "/thinking",
        description: "Toggle expanded thinking blocks (Ctrl+T)",
        takes_args: false,
    },
    SlashCommand {
        name: "/compact",
        usage: "/compact",
        description: "Compact conversation context now",
        takes_args: false,
    },
    SlashCommand {
        name: "/clear",
        usage: "/clear",
        description: "Clear transcript and reset conversation",
        takes_args: false,
    },
    SlashCommand {
        name: "/help",
        usage: "/help",
        description: "Show keybindings and slash commands",
        takes_args: false,
    },
    SlashCommand {
        name: "/quit",
        usage: "/quit",
        description: "Exit ruy cleanly",
        takes_args: false,
    },
];

pub(super) const HELP_SUMMARY: &str = "\
Keys: Enter send/queue · Alt+S steer · Alt+M mode · Alt+T new tab · Alt+W close tab · Alt+1..9 switch tab · \
Shift+Tab reason · Ctrl+Y copy · Ctrl+O tools · Ctrl+T thinking · Esc/Ctrl+C cancel\n\
Setup: /provider [name]  /model [id]  /key [api_key]  /mode <ask|auto-edit|plan|auto>  /reasoning <off|low|medium|high>\n\
Flow:  /sessions  /new  /tab <n>  /close  /skills  /skill <name>  /rewind [n]  /compact  /clear  !cmd  @file  /quit";
