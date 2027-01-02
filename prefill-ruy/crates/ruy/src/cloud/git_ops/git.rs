use super::*;

pub(super) const GIT_TIMEOUT: Duration = Duration::from_secs(30);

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
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub images: BTreeMap<String, String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct DiffParams {
    #[serde(default)]
    pub(super) base: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CommitPushParams {
    pub(super) message: String,
    pub(super) branch: String,
    #[serde(default)]
    pub(super) remote: Option<String>,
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
    let revision = if let Some(base_ref) = base.filter(|b| !b.is_empty()) {
        // Resolve user-provided refs before passing them to diff or merge-base.
        let commit = run_git(
            workspace,
            &[
                "rev-parse",
                "--verify",
                "--end-of-options",
                &format!("{base_ref}^{{commit}}"),
            ],
            &[],
        )
        .await?;
        run_git(workspace, &["merge-base", commit.trim(), "HEAD"], &[])
            .await?
            .trim()
            .to_owned()
    } else {
        "HEAD".to_owned()
    };
    // A single comparison includes both commits and working tree changes without
    // duplicating files changed in both.
    let diff = run_git(
        workspace,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--unified=20",
            &revision,
            "--",
        ],
        &[],
    )
    .await?;
    let name_status = run_git(
        workspace,
        &[
            "diff",
            "--no-renames",
            "--name-status",
            "-z",
            &revision,
            "--",
        ],
        &[],
    )
    .await?;
    let files = parse_name_status_z(&name_status);
    let tracked = run_git(workspace, &["ls-files", "--stage", "-z"], &[]).await?;
    let images = image_previews(workspace, &files, &tracked);
    Ok(GitDiffResult {
        base: base.map(ToOwned::to_owned),
        diff,
        files,
        images,
    })
}

pub(super) async fn git_commit_and_push(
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

pub(super) async fn run_git(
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

pub(super) fn parse_porcelain(raw: &str) -> Vec<GitFileChange> {
    raw.lines()
        .filter(|line| line.len() >= 4)
        .map(|line| GitFileChange {
            status: line[..2].trim().to_string(),
            path: line[3..].trim().to_string(),
        })
        .collect()
}

pub(super) fn parse_name_status_z(raw: &str) -> Vec<GitFileChange> {
    let mut fields = raw.split('\0');
    let mut files = Vec::new();
    while let (Some(status), Some(path)) = (fields.next(), fields.next()) {
        if !status.is_empty() && !path.is_empty() {
            files.push(GitFileChange {
                status: status.to_owned(),
                path: path.to_owned(),
            });
        }
    }
    files
}
