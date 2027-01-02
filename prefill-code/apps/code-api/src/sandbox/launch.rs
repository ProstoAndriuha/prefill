use super::*;

pub(crate) fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

/// Builds the bootstrap + detached launch command for an Agent37 sandbox:
/// 1) Installs the verified runner if its content hash has changed.
/// 2) Clones the repo into `/workspace` if `repo_full_name` is set and `/workspace/.git` is absent.
/// 3) Runs optional `setup_script` and starts `ruy daemon` in the background.
#[allow(clippy::too_many_arguments)]
pub fn daemon_launch_command(
    public_origin: &str,
    public_ws_url: &str,
    llm_base_url: &str,
    thread_id: Uuid,
    provider: &str,
    model: &str,
    reasoning: &str,
    permission_mode: &str,
    repo_full_name: Option<&str>,
    base_branch: &str,
    branch_name: Option<&str>,
    setup_script: Option<&str>,
) -> String {
    let mut parts = vec![
        "mkdir -p \"$HOME/.local/bin\" \"$HOME/workspace\"".to_owned(),
        crate::runner_install::command(public_origin),
    ];
    if let Some(repo) = repo_full_name.filter(|r| !r.trim().is_empty()) {
        let target_branch = branch_name.unwrap_or("ruy/work");
        parts.push(format!(
            "if [ ! -d \"$HOME/workspace/.git\" ]; then if [ -n \"$GIT_CLONE_AUTH\" ]; then git -c \"http.extraheader=AUTHORIZATION: basic $GIT_CLONE_AUTH\" clone --branch {quoted_base_branch} --single-branch 'https://github.com/{repo}.git' \"$HOME/workspace\"; else git clone --branch {quoted_base_branch} --single-branch 'https://github.com/{repo}.git' \"$HOME/workspace\"; fi && cd \"$HOME/workspace\" && git checkout -B {quoted_target_branch}; fi",
            quoted_base_branch = shell_quote(base_branch),
            quoted_target_branch = shell_quote(target_branch),
        ));
    }
    if let Some(script) = setup_script.filter(|s| !s.trim().is_empty()) {
        parts.push(format!("(cd \"$HOME/workspace\" && {script})"));
    }
    let cli_mode = match permission_mode {
        "auto_approve" | "auto" => "auto",
        "auto_edit" | "build" => "build",
        "interactive" | "ask" => "ask",
        "plan" => "plan",
        _ => "auto",
    };
    let cli_provider = if provider == "anthropic" {
        "anthropic"
    } else {
        "openai"
    };
    parts.push(format!(
        "( (pkill -f '[r]uy daemon' >/dev/null 2>&1 || true) && nohup \"$HOME/.local/bin/ruy\" daemon --connect '{public_ws_url}' --thread-id '{thread_id}' --workspace \"$HOME/workspace\" --provider '{cli_provider}' --model {quoted_model} --base-url '{llm_base_url}' --reasoning {quoted_reasoning} --mode '{cli_mode}' >/tmp/ruy-daemon.log 2>&1 & )",
        quoted_model = shell_quote(model),
        // Older Ruy binaries accept only off/low/medium/high. Advanced effort
        // is applied by the Code proxy using the persisted thread selection.
        quoted_reasoning = shell_quote(if matches!(reasoning, "xhigh" | "max") { "off" } else { reasoning }),
    ));
    parts.join(" && ")
}
