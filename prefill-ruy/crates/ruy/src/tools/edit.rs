use std::fs;

use super::files::atomic_write;
use super::sandbox::WorkspaceRoot;

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::edit_file;
    use crate::tools::sandbox::WorkspaceRoot;

    #[test]
    fn exact_match_replaces_content() {
        let dir = tempdir().unwrap();
        let ws = WorkspaceRoot::new(dir.path()).unwrap();
        let file = dir.path().join("main.rs");
        fs::write(&file, "fn main() {\n    let x = 1;\n}\n").unwrap();

        let msg = edit_file(&ws, "main.rs", "let x = 1;", "let x = 42;", false).unwrap();
        assert!(msg.contains("exact match"));
        assert!(msg.contains("line 2"));
        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            "fn main() {\n    let x = 42;\n}\n"
        );
    }

    #[test]
    fn trimmed_whitespace_match_handles_indentation_mismatch() {
        let dir = tempdir().unwrap();
        let ws = WorkspaceRoot::new(dir.path()).unwrap();
        let file = dir.path().join("lib.rs");
        fs::write(
            &file,
            "fn greet() {\n        let a = 1;\n        let b = 2;\n}\n",
        )
        .unwrap();

        let msg = edit_file(
            &ws,
            "lib.rs",
            "  let a = 1;\n  let b = 2;",
            "    let a = 10;\n    let b = 20;",
            false,
        )
        .unwrap();
        assert!(msg.contains("trimmed match"));
        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            "fn greet() {\n    let a = 10;\n    let b = 20;\n}\n"
        );
    }

    #[test]
    fn ambiguous_matches_return_all_line_numbers() {
        let dir = tempdir().unwrap();
        let ws = WorkspaceRoot::new(dir.path()).unwrap();
        let file = dir.path().join("dup.txt");
        fs::write(&file, "one\ntarget\ntwo\ntarget\nthree\n").unwrap();

        let err = edit_file(&ws, "dup.txt", "target", "new", false).unwrap_err();
        assert!(err.contains("2"));
        assert!(err.contains("4"));

        let err_trimmed = edit_file(&ws, "dup.txt", "  target  ", "new", false).unwrap_err();
        assert!(err_trimmed.contains("after trimming whitespace"));
        assert!(err_trimmed.contains("2"));
        assert!(err_trimmed.contains("4"));

        let all = edit_file(&ws, "dup.txt", "target", "new", true).unwrap();
        assert!(all.contains("2 occurrences"));
        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            "one\nnew\ntwo\nnew\nthree\n"
        );
    }

    #[test]
    fn zero_match_returns_nearby_context_hint() {
        let dir = tempdir().unwrap();
        let ws = WorkspaceRoot::new(dir.path()).unwrap();
        let file = dir.path().join("app.rs");
        fs::write(
            &file,
            "line one\nline two\nfn compute_total(items: &[i32]) -> i32 {\n    items.iter().sum()\n}\nline six\n",
        )
        .unwrap();

        let err = edit_file(
            &ws,
            "app.rs",
            "fn compute_total(items: &[u64]) -> u64 {",
            "fn compute_total() {}",
            false,
        )
        .unwrap_err();
        assert!(err.contains("Closest lines around line 3"));
        assert!(err.contains("3 | fn compute_total(items: &[i32]) -> i32 {"));
    }

    #[test]
    fn rejects_empty_old_str() {
        let dir = tempdir().unwrap();
        let ws = WorkspaceRoot::new(dir.path()).unwrap();
        fs::write(dir.path().join("a.txt"), "hello").unwrap();

        let err = edit_file(&ws, "a.txt", "", "world", false).unwrap_err();
        assert!(err.contains("empty"));
    }
}
mod editing;
pub use editing::*;
mod matching;
use matching::*;
