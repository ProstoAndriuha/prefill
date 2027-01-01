//! Workspace file browsing and explicit, conflict-checked text saves.
mod fs;

use serde::Deserialize;
use serde_json::{Value, json};
use std::path::Path;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
enum Request {
    List {
        query: Option<String>,
    },
    Read {
        path: String,
    },
    Save {
        path: String,
        content: String,
        expected: String,
    },
}

pub async fn handle(workspace: &Path, params: &Value) -> Result<Value, String> {
    let request: Request = serde_json::from_value(params.clone()).map_err(|e| e.to_string())?;
    let statuses = if matches!(&request, Request::List { query } if query.as_deref().unwrap_or_default().is_empty())
    {
        super::git_ops::git_status(workspace)
            .await
            .ok()
            .map(|s| s.files)
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let root = workspace.to_owned();
    let result = tokio::task::spawn_blocking(move || -> Result<Value, String> {
        match request {
            Request::List { query } => {
                let entries = fs::list(&root, query.as_deref().unwrap_or_default())?;
                let status: std::collections::HashMap<_, _> = statuses
                    .into_iter()
                    .map(|s| (s.path.trim_end_matches('/').to_owned(), s.status))
                    .collect();
                Ok(json!(
                    entries
                        .into_iter()
                        .map(|(path, directory)| {
                            let mut state = status.get(&path);
                            let mut parent = path.as_str();
                            while state.is_none() {
                                let Some((prefix, _)) = parent.rsplit_once('/') else {
                                    break;
                                };
                                parent = prefix;
                                state = status.get(parent).filter(|s| s.as_str() == "??");
                            }
                            json!({"path":path, "directory":directory, "status":state})
                        })
                        .collect::<Vec<_>>()
                ))
            }
            Request::Read { path } => Ok(json!({"content":fs::read(&root, &path)?})),
            Request::Save {
                path,
                content,
                expected,
            } => {
                fs::save(&root, &path, &content, &expected)?;
                Ok(json!({"ok":true}))
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(result.unwrap_or_else(|error| json!({"error":error})))
}
