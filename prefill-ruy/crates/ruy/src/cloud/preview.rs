use serde_json::{Value, json};
use std::path::Path;

const SCRIPTS: &[&str] = &["dev", "start", "serve", "preview"];

pub async fn scripts(workspace: &Path) -> Result<Value, String> {
    let raw = match tokio::fs::read_to_string(workspace.join("package.json")).await {
        Ok(raw) => raw,
        Err(_) => return Ok(json!([])),
    };
    let package: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    let manager = if workspace.join("pnpm-lock.yaml").exists() {
        "pnpm"
    } else if workspace.join("yarn.lock").exists() {
        "yarn"
    } else if workspace.join("bun.lock").exists() || workspace.join("bun.lockb").exists() {
        "bun"
    } else {
        "npm"
    };
    let found: Vec<Value> = SCRIPTS
        .iter()
        .filter(|name| {
            package["scripts"]
                .get(**name)
                .and_then(Value::as_str)
                .is_some()
        })
        .map(|name| json!({"name": name, "manager": manager}))
        .collect();
    Ok(json!(found))
}
