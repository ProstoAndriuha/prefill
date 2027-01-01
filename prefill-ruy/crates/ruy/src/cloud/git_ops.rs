use std::collections::BTreeMap;
use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::process::Command;
use tokio::time::timeout;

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
mod git;
pub use git::*;
mod images;
use images::*;
