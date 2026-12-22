use std::io::ErrorKind;
use std::path::Path;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::json;
use tokio::process::Command;

use crate::ai::{ToolCall, ToolDefinition};
use crate::core::{ToolExecutor, ToolOutput};
use crate::tools::diff::unified_diff;
use crate::tools::sandbox::Sandbox;

const READ_MAX_LINES: usize = 2000;
const READ_MAX_BYTES: usize = 50 * 1024;
const BASH_DEFAULT_TIMEOUT_SECS: u64 = 60;
const BASH_MIN_TIMEOUT_SECS: u64 = 1;
const BASH_MAX_TIMEOUT_SECS: u64 = 120;
const BASH_MAX_OUTPUT_BYTES: usize = 50 * 1024;
const SEARCH_DEFAULT_MAX_RESULTS: usize = 100;
const SEARCH_MAX_RESULTS_CAP: usize = 200;
const LIST_DIR_DEFAULT_DEPTH: usize = 2;
const LIST_DIR_MAX_DEPTH: usize = 5;
const LIST_DIR_MAX_ENTRIES: usize = 200;
const IGNORED_DIRS: &[&str] = &[".git", "target", "node_modules"];

pub struct LocalToolExecutor {
    sandbox: Arc<dyn Sandbox>,
}

impl LocalToolExecutor {
    pub fn new(sandbox: Arc<dyn Sandbox>) -> Self {
        Self { sandbox }
    }

    async fn read_file(&self, arguments: &str) -> ToolOutput {
        #[derive(Deserialize)]
        struct Args {
            path: String,
            start_line: Option<usize>,
            end_line: Option<usize>,
        }

        let args: Args = match serde_json::from_str(arguments) {
            Ok(a) => a,
            Err(err) => return err_output(format!("Invalid arguments for read_file: {err}")),
        };

        let resolved = match self.sandbox.resolve_path(&args.path) {
            Ok(p) => p,
            Err(err) => return err_output(format!("{err}")),
        };

        let content = match self.sandbox.read_to_string(&resolved).await {
            Ok(c) => c,
            Err(err) => return err_output(format!("{err}")),
        };

        let lines: Vec<&str> = content.lines().collect();
        let total_lines = lines.len();

        if total_lines == 0 {
            return ok_output("(empty file, 0 lines)");
        }

        let start_line = args.start_line.unwrap_or(1);
        if start_line == 0 {
            return err_output("start_line must be >= 1");
        }
        if start_line > total_lines {
            return err_output(format!(
                "start_line {start_line} is past end of file ({total_lines} lines)"
            ));
        }

        let requested_end = args.end_line.unwrap_or(total_lines).min(total_lines);
        if requested_end < start_line {
            return err_output(format!(
                "end_line ({requested_end}) must be >= start_line ({start_line})"
            ));
        }

        let mut out = String::new();
        let mut truncated = false;
        let mut last_line_shown = start_line - 1;

        for (offset, line) in lines[(start_line - 1)..requested_end].iter().enumerate() {
            if offset >= READ_MAX_LINES {
                truncated = true;
                break;
            }
            let line_no = start_line + offset;
            let line_bytes = line.len() + 1;
            if !out.is_empty() && out.len() + line_bytes > READ_MAX_BYTES {
                truncated = true;
                break;
            }
            out.push_str(line);
            out.push('\n');
            last_line_shown = line_no;
        }

        if truncated || last_line_shown < total_lines {
            out.push_str(&format!(
                "[showing lines {start_line}-{last_line_shown} of {total_lines}; pass start_line={} to read more]",
                last_line_shown + 1
            ));
        } else if out.ends_with('\n') {
            out.pop();
        }

        ok_output(out)
    }

    async fn write_file(&self, arguments: &str) -> ToolOutput {
        #[derive(Deserialize)]
        struct Args {
            path: String,
            content: String,
        }

        let args: Args = match serde_json::from_str(arguments) {
            Ok(a) => a,
            Err(err) => return err_output(format!("Invalid arguments for write_file: {err}")),
        };

        let resolved = match self.sandbox.resolve_path(&args.path) {
            Ok(p) => p,
            Err(err) => return err_output(format!("{err}")),
        };

        if let Err(err) = self.sandbox.write_string(&resolved, &args.content).await {
            return err_output(format!("{err}"));
        }

        let lines = args.content.lines().count();
        let bytes = args.content.len();
        ok_output(format!("Wrote {} ({lines} lines, {bytes} bytes)", args.path))
    }

    async fn edit_file(&self, arguments: &str) -> ToolOutput {
        #[derive(Deserialize)]
        struct EditHunk {
            old_text: String,
            new_text: String,
            #[serde(default)]
            replace_all: bool,
        }

        #[derive(Deserialize)]
        struct Args {
            path: String,
            old_text: Option<String>,
            new_text: Option<String>,
            #[serde(default)]
            replace_all: bool,
            edits: Option<Vec<EditHunk>>,
        }

        let args: Args = match serde_json::from_str(arguments) {
            Ok(a) => a,
            Err(err) => return err_output(format!("Invalid arguments for edit_file: {err}")),
        };

        let resolved = match self.sandbox.resolve_path(&args.path) {
            Ok(p) => p,
            Err(err) => return err_output(format!("{err}")),
        };

        let (hunks, is_batch) = match (args.edits, args.old_text, args.new_text) {
            (Some(_), Some(_), _) | (Some(_), _, Some(_)) => {
                return err_output("Provide either 'edits' or 'old_text'/'new_text', not both.");
            }
            (Some(edits), None, None) => {
                if edits.is_empty() {
                    return err_output("edits array cannot be empty.");
                }
                (edits, true)
            }
            (None, Some(old_text), Some(new_text)) => (
                vec![EditHunk {
                    old_text,
                    new_text,
                    replace_all: args.replace_all,
                }],
                false,
            ),
            (None, _, _) => {
                return err_output(
                    "Invalid arguments for edit_file: provide 'old_text' and 'new_text', or 'edits'.",
                );
            }
        };

        if !is_batch && hunks[0].old_text.is_empty() {
            if resolved.exists() {
                return err_output(
                    "old_text cannot be empty when editing an existing file; provide the exact text to replace",
                );
            }
            let new_text = &hunks[0].new_text;
            if let Err(err) = self.sandbox.write_string(&resolved, new_text).await {
                return err_output(format!("{err}"));
            }
            let diff = unified_diff(&args.path, "", new_text);
            return ok_output(if diff.is_empty() {
                format!("Created empty file '{}'.", args.path)
            } else {
                diff
            });
        }

        let old_content = match self.sandbox.read_to_string(&resolved).await {
            Ok(c) => c,
            Err(err) => return err_output(format!("{err}")),
        };

        let mut working = old_content.clone();
        for (idx, hunk) in hunks.iter().enumerate() {
            let prefix = if is_batch {
                format!("edit #{}: ", idx + 1)
            } else {
                String::new()
            };
            if hunk.old_text.is_empty() {
                return err_output(format!(
                    "{prefix}old_text cannot be empty when editing an existing file; provide the exact text to replace"
                ));
            }
            let matches = working.matches(&hunk.old_text).count();
            if matches == 0 {
                let line_count = working.lines().count();
                let hint = not_found_hint(&working, &hunk.old_text);
                return err_output(format!(
                    "{prefix}old_text not found in '{}' ({line_count} lines).{hint} Read the file first and copy the exact text.",
                    args.path
                ));
            }
            if matches > 1 && !hunk.replace_all {
                return err_output(format!(
                    "{prefix}old_text matched {matches} times in '{}'. Provide more surrounding context or set replace_all: true.",
                    args.path
                ));
            }

            working = if hunk.replace_all {
                working.replace(&hunk.old_text, &hunk.new_text)
            } else {
                working.replacen(&hunk.old_text, &hunk.new_text, 1)
            };
        }

        if let Err(err) = self.sandbox.write_string(&resolved, &working).await {
            return err_output(format!("{err}"));
        }

        let diff = unified_diff(&args.path, &old_content, &working);
        ok_output(if diff.is_empty() {
            format!("No changes made to '{}'.", args.path)
        } else {
            diff
        })
    }

    async fn bash(&self, arguments: &str) -> ToolOutput {
        self.bash_streaming(arguments, None).await
    }

    async fn bash_streaming(
        &self,
        arguments: &str,
        on_output: Option<tokio::sync::mpsc::UnboundedSender<String>>,
    ) -> ToolOutput {
        #[derive(Deserialize)]
        struct Args {
            command: String,
            timeout_secs: Option<u64>,
        }

        let args: Args = match serde_json::from_str(arguments) {
            Ok(a) => a,
            Err(err) => return err_output(format!("Invalid arguments for bash: {err}")),
        };

        let timeout_secs = args
            .timeout_secs
            .unwrap_or(BASH_DEFAULT_TIMEOUT_SECS)
            .clamp(BASH_MIN_TIMEOUT_SECS, BASH_MAX_TIMEOUT_SECS);
        let timeout = Duration::from_secs(timeout_secs);

        let output = match self
            .sandbox
            .run_command_streaming(&args.command, timeout, BASH_MAX_OUTPUT_BYTES, on_output)
            .await
        {
            Ok(out) => out,
            Err(err) => return err_output(format!("{err}")),
        };

        let mut parts = vec![format!("exit_code: {}", output.exit_code)];
        if output.timed_out {
            parts.push(format!("[timed out after {timeout_secs}s]"));
        }
        if output.truncated {
            parts.push("[truncated]".into());
        }

        let mut body = parts.join(" ");
        if !output.stdout.is_empty() {
            body.push_str("\n--- stdout ---\n");
            body.push_str(&output.stdout);
        }
        if !output.stderr.is_empty() {
            body.push_str("\n--- stderr ---\n");
            body.push_str(&output.stderr);
        }

        ToolOutput {
            content: body,
            is_error: output.timed_out || output.exit_code != 0,
        }
    }

    async fn search(&self, arguments: &str) -> ToolOutput {
        #[derive(Deserialize)]
        struct Args {
            pattern: String,
            path: Option<String>,
            glob: Option<String>,
            max_results: Option<usize>,
        }

        let args: Args = match serde_json::from_str(arguments) {
            Ok(a) => a,
            Err(err) => return err_output(format!("Invalid arguments for search: {err}")),
        };

        if args.pattern.is_empty() {
            return err_output("pattern cannot be empty");
        }

        let target_rel = args.path.as_deref().unwrap_or(".");
        let target = match self.sandbox.resolve_path(target_rel) {
            Ok(p) => p,
            Err(err) => return err_output(format!("{err}")),
        };

        let max_results = args
            .max_results
            .unwrap_or(SEARCH_DEFAULT_MAX_RESULTS)
            .clamp(1, SEARCH_MAX_RESULTS_CAP);

        let root = self.sandbox.root().to_path_buf();

        match run_ripgrep(&root, &target, &args.pattern, args.glob.as_deref(), max_results).await {
            Ok(output) => output,
            Err(err) if err.kind() == ErrorKind::NotFound => {
                let pattern = args.pattern;
                let glob = args.glob;
                match tokio::task::spawn_blocking(move || {
                    search_fallback(&root, &target, &pattern, glob.as_deref(), max_results)
                })
                .await
                {
                    Ok(output) => output,
                    Err(join_err) => err_output(format!("search failed: {join_err}")),
                }
            }
            Err(err) => err_output(format!("failed to run rg: {err}")),
        }
    }

    async fn list_dir(&self, arguments: &str) -> ToolOutput {
        #[derive(Deserialize)]
        struct Args {
            path: Option<String>,
            max_depth: Option<usize>,
        }

        let args: Args = if arguments.trim().is_empty() {
            Args {
                path: None,
                max_depth: None,
            }
        } else {
            match serde_json::from_str(arguments) {
                Ok(a) => a,
                Err(err) => return err_output(format!("Invalid arguments for list_dir: {err}")),
            }
        };

        let target_rel = args.path.as_deref().unwrap_or(".");
        let target = match self.sandbox.resolve_path(target_rel) {
            Ok(p) => p,
            Err(err) => return err_output(format!("{err}")),
        };

        let max_depth = args
            .max_depth
            .unwrap_or(LIST_DIR_DEFAULT_DEPTH)
            .clamp(1, LIST_DIR_MAX_DEPTH);

        let root = self.sandbox.root().to_path_buf();
        match tokio::task::spawn_blocking(move || list_dir_sync(&root, &target, max_depth)).await {
            Ok(Ok(text)) => ok_output(text),
            Ok(Err(err)) => err_output(format!("{err}")),
            Err(join_err) => err_output(format!("list_dir failed: {join_err}")),
        }
    }
}

#[async_trait]
impl ToolExecutor for LocalToolExecutor {
    fn definitions(&self) -> Vec<ToolDefinition> {
        vec![
            ToolDefinition {
                name: "read_file".into(),
                description: "Read raw file contents (optional 1-indexed line range).".into(),
                parameters: json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Workspace-relative or in-root path." },
                        "start_line": { "type": "integer", "description": "1-indexed start line." },
                        "end_line": { "type": "integer", "description": "1-indexed inclusive end line." }
                    },
                    "required": ["path"]
                }),
            },
            ToolDefinition {
                name: "write_file".into(),
                description: "Create or overwrite a file (creates parent dirs).".into(),
                parameters: json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Workspace-relative path." },
                        "content": { "type": "string", "description": "Full file content." }
                    },
                    "required": ["path", "content"]
                }),
            },
            ToolDefinition {
                name: "edit_file".into(),
                description: "Apply exact text replacement(s) to a file; returns unified diff. Use old_text/new_text for one edit or edits[] for atomic multi-hunk edits.".into(),
                parameters: json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Workspace-relative path." },
                        "old_text": { "type": "string", "description": "Exact text to replace (empty creates new file)." },
                        "new_text": { "type": "string", "description": "Replacement text." },
                        "replace_all": { "type": "boolean", "description": "Replace all occurrences." },
                        "edits": {
                            "type": "array",
                            "description": "Ordered edits validated atomically before writing.",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "old_text": { "type": "string" },
                                    "new_text": { "type": "string" },
                                    "replace_all": { "type": "boolean" }
                                },
                                "required": ["old_text", "new_text"]
                            }
                        }
                    },
                    "required": ["path"]
                }),
            },
            ToolDefinition {
                name: "bash".into(),
                description: "Run a shell command in workspace root.".into(),
                parameters: json!({
                    "type": "object",
                    "properties": {
                        "command": { "type": "string", "description": "Shell command (sh -c)." },
                        "timeout_secs": { "type": "integer", "description": "Timeout 1..=120s (default 60)." }
                    },
                    "required": ["command"]
                }),
            },
            ToolDefinition {
                name: "search".into(),
                description: "Search text/regex in workspace (skips .git, target, node_modules).".into(),
                parameters: json!({
                    "type": "object",
                    "properties": {
                        "pattern": { "type": "string" },
                        "path": { "type": "string", "description": "Default '.'." },
                        "glob": { "type": "string", "description": "e.g. '*.rs'." },
                        "max_results": { "type": "integer", "description": "Default 100, max 200." }
                    },
                    "required": ["pattern"]
                }),
            },
            ToolDefinition {
                name: "list_dir".into(),
                description: "List directory entries (skips .git, target, node_modules).".into(),
                parameters: json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Default '.'." },
                        "max_depth": { "type": "integer", "description": "Depth 1..=5 (default 2)." }
                    }
                }),
            },
        ]
    }

    async fn execute(&self, call: &ToolCall) -> ToolOutput {
        match call.name.as_str() {
            "read_file" => self.read_file(&call.arguments).await,
            "write_file" => self.write_file(&call.arguments).await,
            "edit_file" => self.edit_file(&call.arguments).await,
            "bash" => self.bash(&call.arguments).await,
            "search" => self.search(&call.arguments).await,
            "list_dir" => self.list_dir(&call.arguments).await,
            other => err_output(format!("Unknown tool '{other}'.")),
        }
    }

    async fn execute_streaming(
        &self,
        call: &ToolCall,
        on_output: Option<tokio::sync::mpsc::UnboundedSender<String>>,
    ) -> ToolOutput {
        if call.name == "bash" {
            self.bash_streaming(&call.arguments, on_output).await
        } else {
            self.execute(call).await
        }
    }
}

fn not_found_hint(content: &str, needle: &str) -> String {
    let needle_lines: Vec<&str> = needle.lines().map(str::trim).collect();
    if needle_lines.is_empty() || needle_lines.iter().all(|l| l.is_empty()) {
        return String::new();
    }
    let hay_lines: Vec<&str> = content.lines().map(str::trim).collect();
    if needle_lines.len() <= hay_lines.len() {
        for start in 0..=(hay_lines.len() - needle_lines.len()) {
            if hay_lines[start..start + needle_lines.len()] == needle_lines[..] {
                let first = start + 1;
                let last = start + needle_lines.len();
                return if first == last {
                    format!(" Trimmed whitespace matched line {first}; check indentation.")
                } else {
                    format!(" Trimmed whitespace matched lines {first}-{last}; check indentation.")
                };
            }
        }
    }
    let trimmed = needle.trim();
    if !trimmed.is_empty() && content.contains(trimmed) {
        return " Trimmed text matched; check leading/trailing whitespace or newlines.".into();
    }
    String::new()
}

fn ok_output(content: impl Into<String>) -> ToolOutput {
    ToolOutput {
        content: content.into(),
        is_error: false,
    }
}

fn err_output(content: impl Into<String>) -> ToolOutput {
    ToolOutput {
        content: content.into(),
        is_error: true,
    }
}

async fn run_ripgrep(
    root: &Path,
    target: &Path,
    pattern: &str,
    glob: Option<&str>,
    max_results: usize,
) -> std::io::Result<ToolOutput> {
    let mut cmd = Command::new("rg");
    cmd.arg("--line-number")
        .arg("--no-heading")
        .arg("--color")
        .arg("never")
        .arg("--glob")
        .arg("!.git")
        .arg("--glob")
        .arg("!target")
        .arg("--glob")
        .arg("!node_modules");

    if let Some(g) = glob {
        cmd.arg("-g").arg(g);
    }

    let rel_target = target.strip_prefix(root).unwrap_or(target);
    let target_arg = if rel_target.as_os_str().is_empty() {
        Path::new(".")
    } else {
        rel_target
    };

    cmd.arg("--")
        .arg(pattern)
        .arg(target_arg)
        .current_dir(root)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let output = tokio::time::timeout(Duration::from_secs(15), cmd.output())
        .await
        .map_err(|_| std::io::Error::new(ErrorKind::TimedOut, "rg timed out"))??;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);

    match output.status.code() {
        Some(0) => {
            let mut lines: Vec<&str> = stdout.lines().collect();
            let truncated = lines.len() > max_results;
            if truncated {
                lines.truncate(max_results);
            }
            let mut result = lines.join("\n");
            if truncated {
                result.push_str(&format!("\n... (truncated at {max_results} matches)"));
            }
            Ok(ok_output(result))
        }
        Some(1) => Ok(ok_output("No matches found.")),
        _ => {
            let msg = if stderr.trim().is_empty() {
                format!("rg exited with status {}", output.status)
            } else {
                stderr.trim().to_string()
            };
            Ok(err_output(msg))
        }
    }
}

fn search_fallback(
    root: &Path,
    target: &Path,
    pattern: &str,
    glob: Option<&str>,
    max_results: usize,
) -> ToolOutput {
    let mut matches = Vec::new();
    let mut truncated = false;
    search_walk(
        root,
        target,
        pattern,
        glob,
        max_results,
        &mut matches,
        &mut truncated,
    );

    if matches.is_empty() {
        return ok_output("No matches found.");
    }

    let mut out = matches.join("\n");
    if truncated {
        out.push_str(&format!("\n... (truncated at {max_results} matches)"));
    }
    ok_output(out)
}

fn search_walk(
    root: &Path,
    path: &Path,
    pattern: &str,
    glob: Option<&str>,
    max_results: usize,
    matches: &mut Vec<String>,
    truncated: &mut bool,
) {
    if *truncated {
        return;
    }

    let meta = match std::fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(_) => return,
    };

    if meta.file_type().is_symlink() {
        return;
    }

    if meta.is_dir() {
        let mut entries: Vec<_> = match std::fs::read_dir(path) {
            Ok(rd) => rd.filter_map(Result::ok).collect(),
            Err(_) => return,
        };
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let name = entry.file_name();
            if let Some(name_str) = name.to_str()
                && IGNORED_DIRS.contains(&name_str)
            {
                continue;
            }
            search_walk(
                root,
                &entry.path(),
                pattern,
                glob,
                max_results,
                matches,
                truncated,
            );
            if *truncated {
                return;
            }
        }
        return;
    }

    if !meta.is_file() {
        return;
    }

    let rel = path.strip_prefix(root).unwrap_or(path);
    let rel_str = rel.to_string_lossy();
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy())
        .unwrap_or_default();

    if let Some(g) = glob
        && !simple_glob_match(g, &file_name)
        && !simple_glob_match(g, &rel_str)
    {
        return;
    }

    let content = match std::fs::read_to_string(path) {
        Ok(c) => c,
        Err(_) => return,
    };

    for (idx, line) in content.lines().enumerate() {
        if line.contains(pattern) {
            if matches.len() >= max_results {
                *truncated = true;
                return;
            }
            matches.push(format!("{rel_str}:{}:{}", idx + 1, line));
        }
    }
}

fn simple_glob_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let mut dp = vec![vec![false; t.len() + 1]; p.len() + 1];
    dp[0][0] = true;

    for i in 1..=p.len() {
        if p[i - 1] == '*' {
            dp[i][0] = dp[i - 1][0];
        }
    }
    for i in 1..=p.len() {
        for j in 1..=t.len() {
            dp[i][j] = match p[i - 1] {
                '*' => dp[i - 1][j] || dp[i][j - 1],
                '?' => dp[i - 1][j - 1],
                ch => dp[i - 1][j - 1] && ch == t[j - 1],
            };
        }
    }
    dp[p.len()][t.len()]
}

fn list_dir_sync(root: &Path, target: &Path, max_depth: usize) -> anyhow::Result<String> {
    if !target.is_dir() {
        anyhow::bail!("'{}' is not a directory", target.display());
    }

    let mut entries = Vec::new();
    let mut truncated = false;
    list_dir_walk(
        root,
        target,
        1,
        max_depth,
        &mut entries,
        &mut truncated,
    )?;

    if entries.is_empty() {
        return Ok("(empty directory)".into());
    }

    let mut out = entries.join("\n");
    if truncated {
        out.push_str(&format!("\n... (truncated at {LIST_DIR_MAX_ENTRIES} entries)"));
    }
    Ok(out)
}

fn list_dir_walk(
    root: &Path,
    dir: &Path,
    depth: usize,
    max_depth: usize,
    out: &mut Vec<String>,
    truncated: &mut bool,
) -> anyhow::Result<()> {
    if *truncated {
        return Ok(());
    }

    let mut items: Vec<_> = std::fs::read_dir(dir)?
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .file_name()
                .to_str()
                .is_none_or(|name| !IGNORED_DIRS.contains(&name))
        })
        .collect();
    items.sort_by_key(|e| e.file_name());

    for entry in items {
        if out.len() >= LIST_DIR_MAX_ENTRIES {
            *truncated = true;
            return Ok(());
        }

        let path = entry.path();
        let meta = match std::fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(_) => continue,
        };
        let is_dir = meta.file_type().is_dir();
        let rel = path.strip_prefix(root).unwrap_or(&path);
        let mut label = rel.to_string_lossy().to_string();
        if is_dir {
            label.push('/');
        }
        out.push(label);

        if is_dir && depth < max_depth {
            list_dir_walk(root, &path, depth + 1, max_depth, out, truncated)?;
            if *truncated {
                return Ok(());
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::sandbox::test_util::TempDir;
    use crate::tools::LocalSandbox;

    fn make_executor(dir: &TempDir) -> LocalToolExecutor {
        let sandbox = Arc::new(LocalSandbox::new(dir.path()).unwrap());
        LocalToolExecutor::new(sandbox)
    }

    fn call(name: &str, args: serde_json::Value) -> ToolCall {
        ToolCall {
            id: "call_test".into(),
            name: name.into(),
            arguments: args.to_string(),
        }
    }

    #[tokio::test]
    async fn read_file_supports_line_ranges() {
        let dir = TempDir::new("tool-read");
        std::fs::write(dir.path().join("sample.txt"), "a\nb\nc\nd\ne\n").unwrap();
        let exec = make_executor(&dir);

        let res = exec
            .execute(&call(
                "read_file",
                json!({ "path": "sample.txt", "start_line": 2, "end_line": 4 }),
            ))
            .await;

        assert!(!res.is_error);
        assert!(res.content.contains("b\nc\nd\n"));
        assert!(res.content.contains("showing lines 2-4 of 5"));
        assert!(!res.content.contains(" | "));
        assert!(!res.content.starts_with("a\n"));
    }

    #[tokio::test]
    async fn edit_file_single_match_ambiguous_error_and_new_file() {
        let dir = TempDir::new("tool-edit");
        let exec = make_executor(&dir);

        // 1. Create new file with empty old_text
        let create = exec
            .execute(&call(
                "edit_file",
                json!({
                    "path": "src/main.rs",
                    "old_text": "",
                    "new_text": "fn main() {\n    let x = 1;\n    let y = 1;\n}\n"
                }),
            ))
            .await;
        assert!(!create.is_error, "unexpected error: {}", create.content);
        assert!(create.content.contains("--- a/src/main.rs"));
        assert!(create.content.contains("+++ b/src/main.rs"));
        assert!(create.content.contains("+fn main() {"));

        // 2. Ambiguous match fails cleanly
        let ambiguous = exec
            .execute(&call(
                "edit_file",
                json!({
                    "path": "src/main.rs",
                    "old_text": "= 1;",
                    "new_text": "= 2;"
                }),
            ))
            .await;
        assert!(ambiguous.is_error);
        assert!(ambiguous.content.contains("matched 2 times"));

        // 3. Unique match succeeds and returns unified diff
        let edit = exec
            .execute(&call(
                "edit_file",
                json!({
                    "path": "src/main.rs",
                    "old_text": "let y = 1;",
                    "new_text": "let y = 2;"
                }),
            ))
            .await;
        assert!(!edit.is_error, "unexpected error: {}", edit.content);
        assert!(edit.content.contains("-    let y = 1;"));
        assert!(edit.content.contains("+    let y = 2;"));
    }

    #[tokio::test]
    async fn bash_reports_success_and_nonzero_exit() {
        let dir = TempDir::new("tool-bash");
        let exec = make_executor(&dir);

        let ok = exec
            .execute(&call("bash", json!({ "command": "echo ok" })))
            .await;
        assert!(!ok.is_error);
        assert!(ok.content.contains("exit_code: 0"));
        assert!(ok.content.contains("ok"));

        let fail = exec
            .execute(&call("bash", json!({ "command": "echo boom >&2; exit 7" })))
            .await;
        assert!(fail.is_error);
        assert!(fail.content.contains("exit_code: 7"));
        assert!(fail.content.contains("boom"));
    }

    #[tokio::test]
    async fn search_finds_matches_and_skips_ignored_dirs() {
        let dir = TempDir::new("tool-search");
        std::fs::create_dir_all(dir.path().join("src")).unwrap();
        std::fs::create_dir_all(dir.path().join("target")).unwrap();
        std::fs::create_dir_all(dir.path().join(".git")).unwrap();
        std::fs::write(dir.path().join("src/lib.rs"), "pub fn needle() {}\n").unwrap();
        std::fs::write(dir.path().join("target/gen.rs"), "needle in target\n").unwrap();
        std::fs::write(dir.path().join(".git/info"), "needle in git\n").unwrap();

        let exec = make_executor(&dir);
        let res = exec
            .execute(&call(
                "search",
                json!({ "pattern": "needle", "glob": "*.rs" }),
            ))
            .await;
        assert!(!res.is_error, "unexpected error: {}", res.content);
        assert!(res.content.contains("src/lib.rs:1:pub fn needle() {}"));
        assert!(!res.content.contains("target/"));
        assert!(!res.content.contains(".git/"));

        // Exercise pure-Rust fallback directly as well.
        let root = std::fs::canonicalize(dir.path()).unwrap();
        let fallback = search_fallback(&root, &root, "needle", Some("*.rs"), 50);
        assert!(!fallback.is_error);
        assert!(fallback.content.contains("src/lib.rs:1:pub fn needle() {}"));
        assert!(!fallback.content.contains("target/"));
    }

    #[tokio::test]
    async fn list_dir_skips_ignored_directories() {
        let dir = TempDir::new("tool-list");
        std::fs::create_dir_all(dir.path().join("src")).unwrap();
        std::fs::create_dir_all(dir.path().join(".git")).unwrap();
        std::fs::create_dir_all(dir.path().join("target")).unwrap();
        std::fs::create_dir_all(dir.path().join("node_modules")).unwrap();
        std::fs::write(dir.path().join("Cargo.toml"), "[package]\n").unwrap();
        std::fs::write(dir.path().join("src/main.rs"), "fn main() {}\n").unwrap();

        let exec = make_executor(&dir);
        let res = exec.execute(&call("list_dir", json!({}))).await;

        assert!(!res.is_error, "unexpected error: {}", res.content);
        assert!(res.content.contains("Cargo.toml"));
        assert!(res.content.contains("src/"));
        assert!(res.content.contains("src/main.rs"));
        assert!(!res.content.contains(".git"));
        assert!(!res.content.contains("target"));
        assert!(!res.content.contains("node_modules"));
    }

    #[tokio::test]
    async fn write_file_creates_and_overwrites_with_summary() {
        let dir = TempDir::new("tool-write");
        let exec = make_executor(&dir);

        let created = exec
            .execute(&call(
                "write_file",
                json!({
                    "path": "nested/dir/hello.rs",
                    "content": "fn a() {}\nfn b() {}\n"
                }),
            ))
            .await;
        assert!(!created.is_error, "unexpected error: {}", created.content);
        assert_eq!(created.content, "Wrote nested/dir/hello.rs (2 lines, 20 bytes)");
        assert_eq!(
            std::fs::read_to_string(dir.path().join("nested/dir/hello.rs")).unwrap(),
            "fn a() {}\nfn b() {}\n"
        );

        let overwritten = exec
            .execute(&call(
                "write_file",
                json!({
                    "path": "nested/dir/hello.rs",
                    "content": "fn c() {}\n"
                }),
            ))
            .await;
        assert!(!overwritten.is_error);
        assert_eq!(
            overwritten.content,
            "Wrote nested/dir/hello.rs (1 lines, 10 bytes)"
        );
        assert_eq!(
            std::fs::read_to_string(dir.path().join("nested/dir/hello.rs")).unwrap(),
            "fn c() {}\n"
        );
    }

    #[tokio::test]
    async fn edit_file_supports_batched_edits_and_atomic_rollback() {
        let dir = TempDir::new("tool-edit-batch");
        let file = dir.path().join("lib.rs");
        let initial = "fn alpha() {\n    let a = 1;\n}\nfn beta() {\n    let b = 2;\n}\n";
        std::fs::write(&file, initial).unwrap();
        let exec = make_executor(&dir);

        // Multi-hunk edit applies both replacements in order and returns a unified diff.
        let batch_ok = exec
            .execute(&call(
                "edit_file",
                json!({
                    "path": "lib.rs",
                    "edits": [
                        { "old_text": "let a = 1;", "new_text": "let a = 10;" },
                        { "old_text": "let b = 2;", "new_text": "let b = 20;" }
                    ]
                }),
            ))
            .await;
        assert!(!batch_ok.is_error, "unexpected error: {}", batch_ok.content);
        assert!(batch_ok.content.contains("-    let a = 1;"));
        assert!(batch_ok.content.contains("+    let a = 10;"));
        assert!(batch_ok.content.contains("-    let b = 2;"));
        assert!(batch_ok.content.contains("+    let b = 20;"));

        let after_ok = std::fs::read_to_string(&file).unwrap();
        assert!(after_ok.contains("let a = 10;"));
        assert!(after_ok.contains("let b = 20;"));

        // Second hunk misses with wrong indentation -> atomic rollback + whitespace hint.
        let rollback = exec
            .execute(&call(
                "edit_file",
                json!({
                    "path": "lib.rs",
                    "edits": [
                        { "old_text": "let a = 10;", "new_text": "let a = 99;" },
                        { "old_text": "let b = 20;\n  }", "new_text": "let b = 99;\n}" }
                    ]
                }),
            ))
            .await;
        assert!(rollback.is_error);
        assert!(rollback.content.contains("edit #2:"), "got: {}", rollback.content);
        assert!(rollback.content.contains("6 lines"), "got: {}", rollback.content);
        assert!(
            rollback.content.contains("Trimmed whitespace matched"),
            "got: {}",
            rollback.content
        );
        // File must remain untouched!
        assert_eq!(std::fs::read_to_string(&file).unwrap(), after_ok);
    }

    #[test]
    fn truncation_caps_use_raised_defaults() {
        assert_eq!(READ_MAX_LINES, 2000);
        assert_eq!(READ_MAX_BYTES, 50 * 1024);
        assert_eq!(BASH_MAX_OUTPUT_BYTES, 50 * 1024);
    }
}
