use std::collections::HashSet;
use std::path::{Path, PathBuf};

use crate::tools::sandbox::{truncate_utf8, LocalSandbox, Sandbox};

pub const MAX_MENTION_FILE_BYTES: usize = 24 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExpandedPrompt {
    pub prompt_for_llm: String,
    pub attached_files: Vec<String>,
    pub warnings: Vec<String>,
}

/// Scans `prompt` for `@<path>` mentions at start-of-string or preceded by whitespace,
/// resolves them inside `sandbox`, reads up to 24KB (UTF-8-safe) per file, deduplicates
/// repeated mentions, and appends `<file path="...">\n...\n</file>` blocks.
pub fn expand_file_mentions(prompt: &str, sandbox: &LocalSandbox) -> ExpandedPrompt {
    let mut attached_files: Vec<String> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut blocks: Vec<String> = Vec::new();
    let mut seen: HashSet<PathBuf> = HashSet::new();

    for raw_token in extract_mention_tokens(prompt) {
        let (resolved, display_token) = match resolve_mention(raw_token, sandbox) {
            Ok(pair) => pair,
            Err(warning) => {
                warnings.push(warning);
                continue;
            }
        };

        if !seen.insert(resolved.clone()) {
            continue;
        }

        let display_path = relative_display_path(&resolved, sandbox.root(), &display_token);

        if !resolved.is_file() {
            warnings.push(format!("Skipped '@{display_path}': not a regular file"));
            continue;
        }

        let content = match std::fs::read_to_string(&resolved) {
            Ok(text) => text,
            Err(err) => {
                warnings.push(format!("Failed to read '@{display_path}': {err}"));
                continue;
            }
        };

        let (capped, truncated) = truncate_utf8(&content, MAX_MENTION_FILE_BYTES);
        let body = if truncated {
            format!("{}\n... [truncated to 24KB]", capped.trim_end_matches('\n'))
        } else {
            capped.trim_end_matches('\n').to_string()
        };

        attached_files.push(display_path.clone());
        blocks.push(format!("<file path=\"{display_path}\">\n{body}\n</file>"));
    }

    let prompt_for_llm = if blocks.is_empty() {
        prompt.to_string()
    } else {
        format!("{prompt}\n\n{}", blocks.join("\n\n"))
    };

    ExpandedPrompt {
        prompt_for_llm,
        attached_files,
        warnings,
    }
}

fn extract_mention_tokens(prompt: &str) -> Vec<&str> {
    let mut tokens = Vec::new();
    let mut idx = 0usize;

    while idx < prompt.len() {
        let rest = &prompt[idx..];
        let Some(ch) = rest.chars().next() else {
            break;
        };

        if ch == '@' {
            let preceded_by_ws = idx == 0
                || prompt[..idx]
                    .chars()
                    .next_back()
                    .is_some_and(char::is_whitespace);

            if preceded_by_ws {
                let start = idx + ch.len_utf8();
                let mut end = start;
                while end < prompt.len() {
                    let Some(next_ch) = prompt[end..].chars().next() else {
                        break;
                    };
                    if next_ch.is_whitespace() {
                        break;
                    }
                    end += next_ch.len_utf8();
                }

                if end > start {
                    tokens.push(&prompt[start..end]);
                }
                idx = end;
                continue;
            }
        }

        idx += ch.len_utf8();
    }

    tokens
}

fn resolve_mention(raw: &str, sandbox: &LocalSandbox) -> Result<(PathBuf, String), String> {
    // First try the raw token as-is.
    let raw_result = sandbox.resolve_path(raw);
    if let Ok(path) = &raw_result
        && path.exists()
    {
        return Ok((path.clone(), raw.to_string()));
    }

    // Strip trailing punctuation one char at a time if the raw path didn't exist.
    let mut candidate = raw;
    while let Some(last) = candidate.chars().next_back() {
        if !is_trailing_punctuation(last) {
            break;
        }
        candidate = &candidate[..candidate.len() - last.len_utf8()];
        if candidate.is_empty() {
            break;
        }
        if let Ok(path) = sandbox.resolve_path(candidate)
            && path.exists()
        {
            return Ok((path, candidate.to_string()));
        }
    }

    let cleaned = raw.trim_end_matches(is_trailing_punctuation);
    let label = if cleaned.is_empty() { raw } else { cleaned };

    match sandbox.resolve_path(label) {
        Ok(path) if path.exists() => Ok((path, label.to_string())),
        Ok(_) => Err(format!("Mentioned file not found: '@{label}'")),
        Err(err) => Err(format!("Skipped '@{label}': {err}")),
    }
}

fn is_trailing_punctuation(ch: char) -> bool {
    matches!(ch, ',' | '.' | ')' | ':' | ';' | '!' | '?' | ']' | '}' | '"' | '\'')
}

fn relative_display_path(resolved: &Path, root: &Path, fallback: &str) -> String {
    resolved
        .strip_prefix(root)
        .ok()
        .map(|rel| rel.to_string_lossy().replace('\\', "/"))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::sandbox::test_util::TempDir;

    #[test]
    fn attaches_valid_file_dedups_and_strips_trailing_punctuation() {
        let dir = TempDir::new("mentions-valid");
        let src = dir.path().join("src");
        std::fs::create_dir_all(&src).unwrap();
        let file = src.join("lib.rs");
        std::fs::write(&file, "pub fn answer() -> u32 { 42 }\n").unwrap();

        let sandbox = LocalSandbox::new(dir.path()).unwrap();
        let expanded = expand_file_mentions(
            "Check @src/lib.rs, and also @./src/lib.rs.",
            &sandbox,
        );

        assert!(expanded.warnings.is_empty(), "warnings: {:?}", expanded.warnings);
        assert_eq!(expanded.attached_files, vec!["src/lib.rs"]);
        assert!(expanded
            .prompt_for_llm
            .contains("<file path=\"src/lib.rs\">\npub fn answer() -> u32 { 42 }\n</file>"));
        assert_eq!(
            expanded.prompt_for_llm.matches("<file path=\"src/lib.rs\">").count(),
            1
        );
    }

    #[test]
    fn ignores_email_addresses() {
        let dir = TempDir::new("mentions-email");
        std::fs::write(dir.path().join("bar.com"), "should not attach").unwrap();
        let sandbox = LocalSandbox::new(dir.path()).unwrap();

        let expanded = expand_file_mentions("Email foo@bar.com or test@example.org", &sandbox);
        assert!(expanded.attached_files.is_empty());
        assert!(expanded.warnings.is_empty());
        assert_eq!(expanded.prompt_for_llm, "Email foo@bar.com or test@example.org");
    }

    #[test]
    fn rejects_parent_traversal_escape() {
        let dir = TempDir::new("mentions-escape");
        let sandbox = LocalSandbox::new(dir.path()).unwrap();

        let expanded = expand_file_mentions("Read @../secret.txt please", &sandbox);
        assert!(expanded.attached_files.is_empty());
        assert_eq!(expanded.warnings.len(), 1);
        assert!(
            expanded.warnings[0].contains("escapes workspace root"),
            "unexpected warning: {}",
            expanded.warnings[0]
        );
        assert_eq!(expanded.prompt_for_llm, "Read @../secret.txt please");
    }

    #[test]
    fn warns_on_missing_file_without_failing() {
        let dir = TempDir::new("mentions-missing");
        let sandbox = LocalSandbox::new(dir.path()).unwrap();

        let expanded = expand_file_mentions("Look at @does_not_exist.rs:", &sandbox);
        assert!(expanded.attached_files.is_empty());
        assert_eq!(expanded.warnings.len(), 1);
        assert!(
            expanded.warnings[0].contains("not found")
                && expanded.warnings[0].contains("does_not_exist.rs"),
            "unexpected warning: {}",
            expanded.warnings[0]
        );
        assert_eq!(expanded.prompt_for_llm, "Look at @does_not_exist.rs:");
    }

    #[test]
    fn truncates_large_file_utf8_safely() {
        let dir = TempDir::new("mentions-trunc");
        let content = "é".repeat(MAX_MENTION_FILE_BYTES);
        std::fs::write(dir.path().join("big.txt"), &content).unwrap();
        let sandbox = LocalSandbox::new(dir.path()).unwrap();

        let expanded = expand_file_mentions("@big.txt", &sandbox);
        assert!(expanded.warnings.is_empty());
        assert_eq!(expanded.attached_files, vec!["big.txt"]);
        assert!(expanded.prompt_for_llm.contains("... [truncated to 24KB]"));
    }
}
