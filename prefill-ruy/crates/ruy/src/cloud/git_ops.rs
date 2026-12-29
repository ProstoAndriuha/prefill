use std::collections::BTreeMap;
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
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub images: BTreeMap<String, String>,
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

fn parse_name_status_z(raw: &str) -> Vec<GitFileChange> {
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

const MAX_IMAGE_BYTES: usize = 256 * 1024;
const MAX_IMAGE_TOTAL: usize = 2 * 1024 * 1024;
const MAX_IMAGES: usize = 16;

fn image_previews(
    workspace: &Path,
    files: &[GitFileChange],
    index: &str,
) -> BTreeMap<String, String> {
    let tracked: std::collections::HashSet<&str> = index
        .split('\0')
        .filter_map(|entry| {
            let (metadata, path) = entry.split_once('\t')?;
            let mut fields = metadata.split_whitespace();
            let mode = fields.next()?;
            fields.next()?; // object ID
            let stage = fields.next()?;
            (matches!(mode, "100644" | "100755") && stage == "0").then_some(path)
        })
        .collect();
    let mut images = BTreeMap::new();
    let mut total = 0;
    for file in files {
        if images.len() >= MAX_IMAGES
            || file.status == "D"
            || !tracked.contains(file.path.as_str())
            || file.path.contains('\u{fffd}')
        {
            continue;
        }
        let extension = Path::new(&file.path)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
            continue;
        }
        let Some(bytes) = read_workspace_image(workspace, &file.path) else {
            continue;
        };
        let mime = match extension.as_str() {
            "png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => "image/png",
            "jpg" | "jpeg" if bytes.starts_with(&[0xff, 0xd8, 0xff]) => "image/jpeg",
            "gif" if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") => "image/gif",
            "webp" if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" => {
                "image/webp"
            }
            _ => continue,
        };
        if total + bytes.len() > MAX_IMAGE_TOTAL {
            continue;
        }
        total += bytes.len();
        images.insert(
            file.path.clone(),
            format!("data:{mime};base64,{}", encode_base64(&bytes)),
        );
    }
    images
}

// Open every component relative to an already-open directory without following
// symlinks. This also prevents races between checking a path and opening it.
#[cfg(unix)]
fn read_workspace_image(workspace: &Path, path: &str) -> Option<Vec<u8>> {
    use std::ffi::CString;
    use std::io::Read;
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    if path.contains('\\')
        || path
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return None;
    }
    let root = std::fs::File::open(workspace).ok()?;
    let mut directory: OwnedFd = root.into();
    let mut parts = path.split('/').peekable();
    while let Some(part) = parts.next() {
        let name = CString::new(part).ok()?;
        let last = parts.peek().is_none();
        let flags = libc::O_RDONLY
            | libc::O_NOFOLLOW
            | libc::O_CLOEXEC
            | libc::O_NONBLOCK
            | if last { 0 } else { libc::O_DIRECTORY };
        let fd = unsafe { libc::openat(directory.as_raw_fd(), name.as_ptr(), flags) };
        if fd < 0 {
            return None;
        }
        let opened = unsafe { OwnedFd::from_raw_fd(fd) };
        if last {
            let file = std::fs::File::from(opened);
            let metadata = file.metadata().ok()?;
            if !metadata.is_file() || metadata.len() > MAX_IMAGE_BYTES as u64 {
                return None;
            }
            let mut bytes = Vec::new();
            file.take((MAX_IMAGE_BYTES + 1) as u64)
                .read_to_end(&mut bytes)
                .ok()?;
            return (bytes.len() <= MAX_IMAGE_BYTES).then_some(bytes);
        }
        directory = opened;
    }
    None
}

#[cfg(not(unix))]
fn read_workspace_image(_workspace: &Path, _path: &str) -> Option<Vec<u8>> {
    // Omit previews where secure no-follow traversal is unavailable.
    None
}

fn base64_basic_token(token: &str) -> String {
    encode_base64(format!("x-access-token:{token}").as_bytes())
}

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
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

    #[tokio::test]
    async fn base_diff_compares_merge_base_to_worktree_once() {
        let dir = TempDir::new().unwrap();
        let p = dir.path();
        run_git(p, &["init", "-b", "main"], &[]).await.unwrap();
        run_git(p, &["config", "user.email", "test@prefill.here"], &[])
            .await
            .unwrap();
        run_git(p, &["config", "user.name", "Test"], &[])
            .await
            .unwrap();
        fs::write(p.join("file.txt"), "original\n").unwrap();
        run_git(p, &["add", "."], &[]).await.unwrap();
        run_git(p, &["commit", "-m", "initial"], &[]).await.unwrap();
        run_git(p, &["checkout", "-b", "feature"], &[])
            .await
            .unwrap();
        fs::write(p.join("file.txt"), "committed\n").unwrap();
        run_git(p, &["commit", "-am", "feature"], &[])
            .await
            .unwrap();
        fs::write(p.join("file.txt"), "working\n").unwrap();
        let diff = git_diff(p, Some("main")).await.unwrap();
        assert_eq!(diff.diff.matches("diff --git ").count(), 1);
        assert!(diff.diff.contains("-original"));
        assert!(diff.diff.contains("+working"));
        assert!(!diff.diff.contains("+committed"));
        assert_eq!(diff.files.len(), 1);
        assert!(git_diff(p, Some("--help")).await.is_err());
    }

    #[cfg(unix)]
    #[test]
    fn previews_only_tracked_small_regular_rasters_without_symlinks() {
        use std::os::unix::fs::symlink;
        let dir = TempDir::new().unwrap();
        let outside = TempDir::new().unwrap();
        let p = dir.path();
        let png = b"\x89PNG\r\n\x1a\nexample";
        fs::write(p.join("ok.png"), png).unwrap();
        fs::write(p.join("untracked.png"), png).unwrap();
        fs::write(p.join("fake.png"), b"<svg/>").unwrap();
        let mut large = png.to_vec();
        large.resize(MAX_IMAGE_BYTES + 1, 0);
        fs::write(p.join("large.png"), large).unwrap();
        fs::write(outside.path().join("secret.png"), png).unwrap();
        symlink(outside.path().join("secret.png"), p.join("link.png")).unwrap();
        symlink(outside.path(), p.join("dir")).unwrap();
        let paths = [
            "ok.png",
            "untracked.png",
            "fake.png",
            "large.png",
            "link.png",
            "dir/secret.png",
            "../secret.png",
        ];
        let files: Vec<_> = paths
            .iter()
            .map(|path| GitFileChange {
                status: "M".into(),
                path: (*path).into(),
            })
            .collect();
        let index = paths
            .iter()
            .filter(|path| **path != "untracked.png")
            .map(|path| format!("100644 abc 0\t{path}\0"))
            .collect::<String>();
        let images = image_previews(p, &files, &index);
        assert_eq!(images.len(), 1);
        assert!(images["ok.png"].starts_with("data:image/png;base64,"));
    }
}
