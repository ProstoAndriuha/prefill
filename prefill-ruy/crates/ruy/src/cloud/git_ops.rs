use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::process::Command;
use tokio::time::timeout;

const GIT_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GitStatusResult {
    pub branch: String,
    pub dirty: bool,
    pub files: Vec<GitFileChange>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GitFileChange {
    pub status: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GitDiffResult {
    pub base: Option<String>,
    pub diff: String,
    pub files: Vec<GitFileChange>,
}

#[derive(Debug, Deserialize)]
struct DiffParams {
    #[serde(default)]
    base: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CommitPushParams {
    message: String,
    branch: String,
    #[serde(default)]
    remote: Option<String>,
}

/// Dispatches `git.*` RPC methods requested by `code-api`.
pub async fn handle_rpc(
    workspace: &Path,
    method: &str,
    params: Value,
    git_token: Option<&str>,
) -> Result<Value, String> {
    match method {
        "git.status" => {
            let status = git_status(workspace).await?;
            serde_json::to_value(status).map_err(|e| e.to_string())
        }
        "git.diff" => {
            let parsed: DiffParams =
                serde_json::from_value(params).unwrap_or(DiffParams { base: None });
            let diff = git_diff(workspace, parsed.base.as_deref()).await?;
            serde_json::to_value(diff).map_err(|e| e.to_string())
        }
        "git.commit_and_push" => {
            let parsed: CommitPushParams =
                serde_json::from_value(params).map_err(|e| format!("invalid params: {e}"))?;
            git_commit_and_push(
                workspace,
                &parsed.message,
                &parsed.branch,
                parsed.remote.as_deref().unwrap_or("origin"),
                git_token,
            )
            .await
        }
        other => Err(format!("unknown rpc method: {other}")),
    }
}

pub async fn git_status(workspace: &Path) -> Result<GitStatusResult, String> {
    let branch = match run_git(workspace, &["symbolic-ref", "--short", "HEAD"], &[]).await {
        Ok(name) => name.trim().to_string(),
        Err(_) => run_git(workspace, &["rev-parse", "--abbrev-ref", "HEAD"], &[])
            .await?
            .trim()
            .to_string(),
    };
    let porcelain = run_git(workspace, &["status", "--porcelain"], &[]).await?;
    let files = parse_porcelain(&porcelain);
    Ok(GitStatusResult {
        branch,
        dirty: !files.is_empty(),
        files,
    })
}

pub async fn git_diff(workspace: &Path, base: Option<&str>) -> Result<GitDiffResult, String> {
    let (diff, name_status) = if let Some(base_ref) = base.filter(|b| !b.is_empty()) {
        let range = format!("{base_ref}...HEAD");
        let committed = run_git(workspace, &["diff", &range], &[]).await?;
        let working = run_git(workspace, &["diff", "HEAD"], &[]).await?;
        let combined = if working.is_empty() {
            committed
        } else if committed.is_empty() {
            working
        } else {
            format!("{committed}\n{working}")
        };
        let names = run_git(workspace, &["diff", "--name-status", base_ref], &[]).await?;
        (combined, names)
    } else {
        let working = run_git(workspace, &["diff", "HEAD"], &[]).await?;
        let names = run_git(workspace, &["diff", "--name-status", "HEAD"], &[]).await?;
        (working, names)
    };
    let files = parse_name_status(&name_status);
    Ok(GitDiffResult {
        base: base.map(ToOwned::to_owned),
        diff,
        files,
    })
}

async fn git_commit_and_push(
    workspace: &Path,
    message: &str,
    branch: &str,
    remote: &str,
    git_token: Option<&str>,
) -> Result<Value, String> {
    if message.trim().is_empty() {
        return Err("commit message must not be empty".to_string());
    }
    if branch.trim().is_empty() {
        return Err("branch name must not be empty".to_string());
    }
    run_git(workspace, &["add", "-A"], &[]).await?;
    let status = run_git(workspace, &["status", "--porcelain"], &[]).await?;
    let committed = if !status.trim().is_empty() {
        run_git(workspace, &["commit", "-m", message], &[]).await?;
        true
    } else {
        false
    };
    let sha = run_git(workspace, &["rev-parse", "HEAD"], &[])
        .await?
        .trim()
        .to_string();

    let refspec = format!("HEAD:refs/heads/{branch}");
    if let Some(token) = git_token.filter(|t| !t.is_empty()) {
        let header = format!(
            "http.extraheader=AUTHORIZATION: basic {}",
            base64_basic_token(token)
        );
        run_git(workspace, &["-c", &header, "push", remote, &refspec], &[]).await?;
    } else {
        run_git(workspace, &["push", remote, &refspec], &[]).await?;
    }
    Ok(json!({
        "committed": committed,
        "sha": sha,
        "branch": branch,
    }))
}

async fn run_git(
    workspace: &Path,
    args: &[&str],
    extra_env: &[(&str, &str)],
) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.args(args)
        .current_dir(workspace)
        .env("GIT_TERMINAL_PROMPT", "0");
    for (k, v) in extra_env {
        cmd.env(k, v);
    }
    let output = timeout(GIT_TIMEOUT, cmd.output())
        .await
        .map_err(|_| format!("git {} timed out", args.join(" ")))?
        .map_err(|e| format!("failed to run git: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("git {} failed with {}", args.join(" "), output.status)
        } else {
            stderr
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn parse_porcelain(raw: &str) -> Vec<GitFileChange> {
    raw.lines()
        .filter(|line| line.len() >= 4)
        .map(|line| GitFileChange {
            status: line[..2].trim().to_string(),
            path: line[3..].trim().to_string(),
        })
        .collect()
}

fn parse_name_status(raw: &str) -> Vec<GitFileChange> {
    raw.lines()
        .filter_map(|line| {
            let mut parts = line.splitn(2, '\t');
            let status = parts.next()?.trim().to_string();
            let path = parts.next()?.trim().to_string();
            Some(GitFileChange { status, path })
        })
        .collect()
}

fn base64_basic_token(token: &str) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let input = format!("x-access-token:{token}");
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = chunk.get(1).copied().map(u32::from).unwrap_or(0);
        let b2 = chunk.get(2).copied().map(u32::from).unwrap_or(0);
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use std::fs;
    use tempfile::TempDir;

    use super::*;

    #[tokio::test]
    async fn status_and_diff_work_on_temp_repo() {
        let dir = TempDir::new().unwrap();
        let p = dir.path();
        run_git(p, &["init", "-b", "main"], &[]).await.unwrap();
        run_git(p, &["config", "user.email", "test@prefill.here"], &[])
            .await
            .unwrap();
        run_git(p, &["config", "user.name", "Test"], &[])
            .await
            .unwrap();
        fs::write(p.join("hello.txt"), "hello\n").unwrap();
        run_git(p, &["add", "."], &[]).await.unwrap();
        run_git(p, &["commit", "-m", "init"], &[]).await.unwrap();

        fs::write(p.join("hello.txt"), "hello world\n").unwrap();
        let st = git_status(p).await.unwrap();
        assert_eq!(st.branch, "main");
        assert!(st.dirty);
        assert_eq!(st.files.len(), 1);
        assert_eq!(st.files[0].path, "hello.txt");

        let diff = git_diff(p, None).await.unwrap();
        assert!(diff.diff.contains("+hello world"));
        assert_eq!(diff.files.len(), 1);
    }
}
