use std::fs;
use std::io::ErrorKind;
use std::path::Path;
use std::process::Stdio;

use tokio::process::Command;

use super::files::is_binary_file;
use super::sandbox::WorkspaceRoot;
use super::truncate::{MAX_TOOL_OUTPUT_BYTES, truncate_head_tail};

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::{list_dir, search, search_fallback};
    use crate::tools::sandbox::WorkspaceRoot;

    fn seed(root: &std::path::Path) {
        for d in ["src/sub", ".git", "target", "node_modules"] {
            fs::create_dir_all(root.join(d)).unwrap();
        }
        let files: &[(&str, &[u8])] = &[
            ("src/main.rs", b"fn main() { println!(\"needle\"); }\n"),
            ("src/sub/mod.rs", b"// needle in sub\n"),
            ("README.md", b"needle in readme\n"),
            ("bin.dat", b"needle\0binary"),
            (".git/config", b"needle\n"),
            ("target/out.txt", b"needle\n"),
            ("node_modules/pkg.js", b"needle\n"),
        ];
        for (rel, bytes) in files {
            fs::write(root.join(rel), bytes).unwrap();
        }
    }

    fn assert_rs_only(out: &str) {
        assert!(out.contains("src/main.rs:1:") && out.contains("src/sub/mod.rs:1:"));
        for skip in ["README.md", "bin.dat", ".git/", "target/", "node_modules/"] {
            assert!(!out.contains(skip));
        }
    }

    #[tokio::test]
    async fn search_finds_matches_and_skips_ignored_dirs() {
        let dir = tempdir().unwrap();
        seed(dir.path());
        let ws = WorkspaceRoot::new(dir.path()).unwrap();
        let out = search(&ws, "needle", None, Some("*.rs"), None)
            .await
            .unwrap();
        assert_rs_only(&out);
    }

    #[test]
    fn search_fallback_supports_glob_and_skips_ignored_and_binary_files() {
        let dir = tempdir().unwrap();
        seed(dir.path());
        let ws = WorkspaceRoot::new(dir.path()).unwrap();
        assert_rs_only(&search_fallback(&ws, "needle", ws.root(), Some("*.rs"), 10).unwrap());
    }

    #[test]
    fn list_dir_respects_depth_sorting_and_skip_dirs() {
        let dir = tempdir().unwrap();
        seed(dir.path());
        let ws = WorkspaceRoot::new(dir.path()).unwrap();
        assert_eq!(
            list_dir(&ws, None, Some(1)).unwrap(),
            "README.md\nbin.dat\nsrc/"
        );
        let d2 = list_dir(&ws, None, Some(2)).unwrap();
        assert!(d2.contains("src/\n  main.rs\n  sub/") && !d2.contains("mod.rs"));
        assert!(list_dir(&ws, None, Some(3)).unwrap().contains("    mod.rs"));
    }
}
mod search_core;
pub use search_core::*;
mod walk;
pub(crate) use walk::*;
mod listing;
pub use listing::*;
