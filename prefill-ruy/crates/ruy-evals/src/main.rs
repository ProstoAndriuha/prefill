use std::fs;
use std::path::{Path, PathBuf};
use std::process::{ExitCode, Stdio};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tempfile::tempdir;
use tokio::process::Command;

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use tempfile::tempdir;

    use super::{EvalTask, parse_args, parse_headless_output, verify_task_outputs};

    #[test]
    fn parses_cli_flags() {
        let args = parse_args(
            [
                "--suite",
                "tasks.json",
                "--ruy-bin",
                "/bin/ruy",
                "--external-cmd",
                "pi -p {prompt}",
                "--harness",
                "pi",
                "--provider",
                "anthropic",
                "--model",
                "claude-sonnet-4-6",
                "--reasoning",
                "low",
                "--timeout",
                "45",
                "--json",
                "--output",
                "out.json",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap();

        assert_eq!(args.suite, Some(PathBuf::from("tasks.json")));
        assert_eq!(args.ruy_bin, PathBuf::from("/bin/ruy"));
        assert_eq!(args.external_cmd.as_deref(), Some("pi -p {prompt}"));
        assert_eq!(args.harness, "pi");
        assert_eq!(args.provider.as_deref(), Some("anthropic"));
        assert_eq!(args.model.as_deref(), Some("claude-sonnet-4-6"));
        assert_eq!(args.reasoning.as_deref(), Some("low"));
        assert_eq!(args.timeout_secs, 45);
        assert!(args.json);
        assert_eq!(args.output, Some(PathBuf::from("out.json")));
    }

    #[test]
    fn parses_headless_output_json() {
        let raw = r#"{"version":"0.4.0-dev","provider":"anthropic","model":"claude-sonnet-4-6","final_text":"OK","metrics":{"turns":1,"total_usage":{"input":100,"output":20,"cache_read":300,"cache_write":0},"cache_hit_ratio":0.75,"tool_calls":2,"tool_errors":0,"tool_error_rate":0.0,"ttft_ms":90,"duration_ms":420,"compactions":0,"stop_reason":"end_turn"}}"#;
        let parsed = parse_headless_output(raw).unwrap();
        assert_eq!(parsed.final_text, "OK");
        assert_eq!(parsed.metrics.turns, 1);
        assert_eq!(parsed.metrics.total_usage.cache_read, 300);
        assert!((parsed.metrics.cache_hit_ratio - 0.75).abs() < 1e-9);
    }

    #[test]
    fn verifies_expected_substrings_and_files() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("hello.txt"), "hello world").unwrap();
        let task = EvalTask {
            id: "t1".to_string(),
            prompt: "test".to_string(),
            setup_files: Vec::new(),
            expected_substrings: vec!["done".to_string()],
            expected_files: vec![("hello.txt".to_string(), "world".to_string())],
            verify_cmd: None,
        };

        assert!(verify_task_outputs(&task, dir.path(), "all done").is_empty());
        let errs = verify_task_outputs(&task, dir.path(), "nope");
        assert_eq!(errs.len(), 1);
        assert!(errs[0].contains("missing substring"));

        let missing_file = EvalTask {
            expected_files: vec![("absent.txt".to_string(), "x".to_string())],
            ..task
        };
        let errs = verify_task_outputs(&missing_file, dir.path(), "done");
        assert_eq!(errs.len(), 1);
        assert!(errs[0].contains("unreadable"));
    }
}
mod section_configuration;
pub use section_configuration::*;
mod section_execution;
use section_execution::*;
mod section_reporting;
use section_reporting::*;
