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
- **Sandboxed coding tools**: `read_file`, `write_file` (atomic writes), `edit_file` (single or batched atomic edits with unified diffs), `bash` (live streaming output, head+tail truncation, timeout, process-group cancellation), `search` (`ripgrep` with Rust fallback), and `list_dir`, with concurrent read-only tool execution.
- **Permissions & safety**: risk-classified approval modal (`Allow once` / `Allow session` / `Deny`) with mandatory confirmation for destructive commands.
- **TUI ergonomics**: streaming rich markdown (tables, syntax-highlighted code cards, blockquotes, task lists), drag-to-highlight auto-copy, `/model`, `/provider`, `/sessions`, `/rewind`, `/replay`, `/compact`, `/cost`, `@file` mentions, and full composer cursor editing.
- **Extensibility & telemetry**: Markdown/YAML skills (`.ruy/skills`), stdio MCP client (`mcp.json`), lifecycle hooks (`before_tool`, `after_tool`, `on_compact`), JSONL session trees, and JSONL telemetry spans.
- **Headless library mode**: compile with `--no-default-features` to embed `ruy` without `ratatui`/`crossterm`.

## Benchmarks

Evaluated head-to-head against `pi` (v1.10.0) and `opencode` (v2.4.3) holding the model constant (**`deepseek-v4.1-flash`** via OpenCode Go, Apple Silicon `arm64`).

### Runtime Footprint & Turn-1 Overhead

| Metric | `ruy` (v0.3.0) | `pi` (v1.10.0) | `opencode` (v2.4.3) |
| --- | ---: | ---: | ---: |
| Binary / Runtime | **6.7 MB** (Rust arm64) | Managed Node.js | 229 MB (arm64) |
| Cold Start (median, 10 runs) | **4.4 ms** | 160.7 ms (`36.5×`) | 48.9 ms (`11.1×`) |
| Peak RSS | **2.77 MiB** | 118.1 MiB (`42.6×`) | 84.4 MiB (`30.5×`) |
| Turn-1 Prompt Overhead (`"Reply with OK"`) | **1,080 tok** | 1,638 tok (`1.5×`) | 12,488 tok (`11.6×`) |

### SWE-bench Verified (50 Stratified Native-`arm64` Tasks, 11 Repos)

Graded in fresh official SWE-bench Docker containers (`FAIL_TO_PASS` + same-file `PASS_TO_PASS`), `300s` per-task timeout, `ruy --reasoning high` (matching `pi`'s default `thinkingLevel: "high"`). Normalized cost uses standard DeepSeek pricing ($0.27/1M uncached input, $0.07/1M cached input, $1.10/1M output).

| Metric | `ruy` (v0.3.0) | `pi` (v1.10.0) | `opencode` (v2.4.3) |
| --- | ---: | ---: | ---: |
| **Resolved** *(McNemar `p ≥ 0.625`)* | 45/50 (**90.0%**) | **47/50 (94.0%)** | 46/50 (**92.0%**) |
| **Total Tokens** *(clean 49\*)* | **11.93M** | 12.40M | 18.05M |
| **Median Tokens / Task** *(clean 49\*)* | **155.0k** | 194.6k | 313.4k |
| **Prompt Cache Hit Rate** | 91.0% | 89.0% | **91.6%** |
| **Normalized Cost** *(clean 49\*)* | **$1.34** ($0.0305/solved) | $1.42 ($0.0308/solved) | $1.79 ($0.0397/solved) |
| **Tool Calls / Tool Errors** *(clean 49\*)* | **975** / **56** (5.7%) | 1,028 / 76 (7.4%) | 975 / — |
| **Avg Duration / Task** *(clean 49\*)* | 94.0s | 76.8s | **54.1s** |

\*Clean-49 excludes `pylint-dev__pylint-6528`, where both `ruy` and `pi` hit the `300s` timeout after writing passing patches (`ruy --json` flushes telemetry on exit, recording `0` tokens on timeout). On all 50 tasks, `ruy` used **33.9% fewer tokens** and **24.9% lower cost** than `opencode` (paired bootstrap 95% CI, `40/49` wins) while matching `pi` on cost and beating both on median tokens across all three difficulty buckets (`<15 min`, `15 min–1 hr`, `1–4 hr`).

## License

MIT
