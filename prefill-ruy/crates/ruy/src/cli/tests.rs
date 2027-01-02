use super::{CliArgs, DEFAULT_MAX_TURNS};
use crate::types::ReasoningEffort;

#[test]
fn parses_all_supported_flags() {
    let args = CliArgs::parse_from([
        "--prompt",
        "fix the bug",
        "--json",
        "--provider",
        "anthropic",
        "--model",
        "claude-sonnet-4-6",
        "--base-url",
        "https://api.example.com/v1",
        "--reasoning",
        "high",
        "--max-turns",
        "12",
        "--session",
        "/tmp/ruy-session.jsonl",
    ])
    .unwrap();

    assert_eq!(args.prompt.as_deref(), Some("fix the bug"));
    assert!(args.json);
    assert_eq!(args.provider.as_deref(), Some("anthropic"));
    assert_eq!(args.model.as_deref(), Some("claude-sonnet-4-6"));
    assert_eq!(args.base_url.as_deref(), Some("https://api.example.com/v1"));
    assert_eq!(args.reasoning, ReasoningEffort::High);
    assert_eq!(args.max_turns, 12);
    assert_eq!(args.session.as_deref(), Some("/tmp/ruy-session.jsonl"));
}

#[test]
fn defaults_when_no_args_given() {
    let args = CliArgs::parse_from(Vec::<String>::new()).unwrap();
    assert_eq!(args.prompt, None);
    assert!(!args.json);
    assert_eq!(args.reasoning, ReasoningEffort::Low);
    assert_eq!(args.max_turns, DEFAULT_MAX_TURNS);
}

#[test]
fn rejects_unknown_flag_missing_value_and_invalid_max_turns() {
    assert!(CliArgs::parse_from(["--nope"]).is_err());
    assert!(CliArgs::parse_from(["--prompt"]).is_err());

    let missing = CliArgs::parse_from(["--max-turns"])
        .unwrap_err()
        .to_string();
    assert!(
        missing.contains("missing value for --max-turns"),
        "{missing}"
    );

    for bad in ["0", "-1", "1.5", "abc"] {
        let err = CliArgs::parse_from(["--max-turns", bad])
            .unwrap_err()
            .to_string();
        assert!(
            err.contains("--max-turns"),
            "missing flag name for {bad}: {err}"
        );
        assert!(err.contains(bad), "missing rejected value for {bad}: {err}");
        assert!(
            err.contains("positive whole number"),
            "missing constraint explanation for {bad}: {err}"
        );
        assert!(
            err.contains("--max-turns 5"),
            "missing example for {bad}: {err}"
        );
    }
}

#[test]
fn accepts_minimum_valid_max_turns() {
    let args = CliArgs::parse_from(["--max-turns", "1"]).unwrap();
    assert_eq!(args.max_turns, 1);
}

#[test]
fn parses_inline_equals_flags_and_values_containing_equals() {
    let args = CliArgs::parse_from([
        "--connect=https://host.example/ws?a=1&b=2",
        "--token=tok=en",
        "--thread-id=th_123",
        "--workspace=/tmp/my=ws",
        "--prompt=a=b",
        "--provider=anthropic",
        "--model=claude-sonnet-4-6",
        "--base-url=https://example.com?a=1",
        "--reasoning=medium",
        "--max-turns=5",
        "--session=/tmp/s.jsonl",
        "--resume=sess=1",
        "--image=/tmp/img=1.png",
        "--mode=plan",
    ])
    .unwrap();

    assert_eq!(
        args.connect_url.as_deref(),
        Some("https://host.example/ws?a=1&b=2")
    );
    assert_eq!(args.runner_token.as_deref(), Some("tok=en"));
    assert_eq!(args.thread_id.as_deref(), Some("th_123"));
    assert_eq!(args.workspace.as_deref(), Some("/tmp/my=ws"));
    assert_eq!(args.prompt.as_deref(), Some("a=b"));
    assert_eq!(args.provider.as_deref(), Some("anthropic"));
    assert_eq!(args.model.as_deref(), Some("claude-sonnet-4-6"));
    assert_eq!(args.base_url.as_deref(), Some("https://example.com?a=1"));
    assert_eq!(args.reasoning, ReasoningEffort::Medium);
    assert_eq!(args.max_turns, 5);
    assert_eq!(args.session.as_deref(), Some("/tmp/s.jsonl"));
    assert_eq!(args.resume.as_deref(), Some("sess=1"));
    assert_eq!(args.images, vec!["/tmp/img=1.png"]);
    assert_eq!(args.permission_mode.as_deref(), Some("plan"));
}

#[test]
fn rejects_invalid_inline_equals_values() {
    let zero_turns = CliArgs::parse_from(["--max-turns=0"])
        .unwrap_err()
        .to_string();
    assert!(
        zero_turns.contains("invalid --max-turns value '0'"),
        "{zero_turns}"
    );
    assert!(zero_turns.contains("positive whole number"), "{zero_turns}");

    let empty_val = CliArgs::parse_from(["--model="]).unwrap_err().to_string();
    assert!(
        empty_val.contains("missing value for --model"),
        "{empty_val}"
    );

    for bool_flag in [
        "--json=foo",
        "--continue=true",
        "--sandbox=1",
        "--no-instructions=yes",
        "--version=1",
        "--help=1",
    ] {
        let err = CliArgs::parse_from([bool_flag]).unwrap_err().to_string();
        assert!(
            err.contains("does not take a value"),
            "unexpected error for {bool_flag}: {err}"
        );
    }

    assert!(CliArgs::parse_from(["--unknown=value"]).is_err());
}
