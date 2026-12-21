# ruy

A modular, event-driven terminal coding agent harness written in Rust.

## Install

```bash
cargo install ruy
```

## Quick Start

```bash
# Interactive TUI
ruy

# Headless single-shot CLI mode
ruy --prompt "summarize Cargo.toml"
ruy --prompt "list files in src" --json
```

On first launch, `ruy` auto-detects configured provider keys from your environment, `./.env`, or `~/.config/ruy/.env`, or opens an interactive key setup modal (`/key` and `/provider`).

## Highlights

- **Multi-provider streaming**: Anthropic (native `/v1/messages` + extended thinking), OpenAI, Google Gemini, Mistral, OpenRouter, DeepSeek, xAI, OpenCode Zen, OpenCode Go, AI Gateway, and local Ollama.
- **Reasoning controls**: `/reasoning` (`off | low | medium | high`), reasoning-model badges, and collapsible thought blocks (`Ctrl+T` or click).
- **Sandboxed coding tools**: `read_file`, `edit_file` (with unified diffs), `bash` (live streaming output, timeout, process-group cancellation), `search` (`ripgrep` with Rust fallback), and `list_dir`.
- **Permissions & safety**: risk-classified approval modal (`Allow once` / `Allow session` / `Deny`) with mandatory confirmation for destructive commands.
- **TUI ergonomics**: streaming rich markdown (tables, syntax-highlighted code cards, blockquotes, task lists), drag-to-highlight auto-copy, `/model`, `/provider`, `/sessions`, `/rewind`, `/replay`, `/compact`, `/cost`, `@file` mentions, and full composer cursor editing.
- **Extensibility & telemetry**: Markdown/YAML skills (`.ruy/skills`), stdio MCP client (`mcp.json`), lifecycle hooks (`before_tool`, `after_tool`, `on_compact`), JSONL session trees, and JSONL telemetry spans.
- **Headless library mode**: compile with `--no-default-features` to embed `ruy` without `ratatui`/`crossterm`.

## License

MIT
