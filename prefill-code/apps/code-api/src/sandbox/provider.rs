use super::*;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Debug, Clone, Serialize)]
pub struct SandboxCreateSpec {
    pub name: String,
    pub template: String,
    pub vcpu: u8,
    pub memory_mb: u32,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SandboxInfo {
    pub id: String,
    pub status: String,
    pub preview_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ExecOutput {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
}

/// Agent37 (`api.agent37.com/v1`) implementation of `SandboxProvider`.
#[derive(Clone)]
pub struct Agent37Provider {
    pub(super) http: reqwest::Client,
    pub(super) base_url: String,
    pub(super) api_key: String,
}

impl Agent37Provider {
    pub fn new(http: reqwest::Client, base_url: String, api_key: String) -> Self {
        Self {
            http,
            base_url: base_url.trim_end_matches('/').to_string(),
            api_key,
        }
    }
}

impl SandboxProvider for Agent37Provider {
    fn create(&self, spec: SandboxCreateSpec) -> BoxFuture<'_, anyhow::Result<SandboxInfo>> {
        let http = self.http.clone();
        let url = format!("{}/instances", self.base_url);
        let key = self.api_key.clone();
        Box::pin(async move {
            let memory_gb = (spec.memory_mb / 1024).max(1);
            let resp = http
                .post(&url)
                .bearer_auth(&key)
                .json(&json!({
                    "template": spec.template,
                    "resources": {
                        "cpu": spec.vcpu,
                        "memory": memory_gb,
                        "disk": 10,
                    },
                    "auto_sleep": true,
                    "idle_timeout_seconds": 300,
                }))
                .send()
                .await?;
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            if !status.is_success() {
                anyhow::bail!("agent37 create HTTP {status}: {text}");
            }
            let val: Value = serde_json::from_str(&text)?;
            let id = val
                .get("id")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("agent37 response missing instance id"))?
                .to_string();
            Ok(SandboxInfo {
                id,
                status: val
                    .get("status")
                    .and_then(Value::as_str)
                    .unwrap_or("running")
                    .to_string(),
                preview_url: val
                    .get("url")
                    .or_else(|| val.get("preview_url"))
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
            })
        })
    }

    fn start(&self, sandbox_id: &str) -> BoxFuture<'_, anyhow::Result<SandboxInfo>> {
        let http = self.http.clone();
        let id = sandbox_id.to_string();
        let url = format!("{}/instances/{id}/start", self.base_url);
        let key = self.api_key.clone();
        Box::pin(async move {
            let resp = http
                .post(&url)
                .bearer_auth(&key)
                .send()
                .await?
                .error_for_status()?;
            let val: Value = resp.json().await.unwrap_or_else(|_| json!({}));
            Ok(SandboxInfo {
                id,
                status: val
                    .get("status")
                    .and_then(Value::as_str)
                    .unwrap_or("running")
                    .to_string(),
                preview_url: val
                    .get("preview_url")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
            })
        })
    }

    fn stop(&self, sandbox_id: &str) -> BoxFuture<'_, anyhow::Result<()>> {
        let http = self.http.clone();
        let url = format!("{}/instances/{sandbox_id}/stop", self.base_url);
        let key = self.api_key.clone();
        Box::pin(async move {
            http.post(&url)
                .bearer_auth(&key)
                .send()
                .await?
                .error_for_status()?;
            Ok(())
        })
    }

    fn destroy(&self, sandbox_id: &str) -> BoxFuture<'_, anyhow::Result<()>> {
        let http = self.http.clone();
        let url = format!("{}/instances/{sandbox_id}", self.base_url);
        let key = self.api_key.clone();
        Box::pin(async move {
            let response = http.delete(&url).bearer_auth(&key).send().await?;
            // A previously completed deletion may have lost its response.
            if response.status() != reqwest::StatusCode::NOT_FOUND {
                response.error_for_status()?;
            }
            Ok(())
        })
    }

    fn exec(
        &self,
        sandbox_id: &str,
        command: &str,
        env: Vec<(String, String)>,
    ) -> BoxFuture<'_, anyhow::Result<ExecOutput>> {
        let http = self.http.clone();
        let url = format!("https://sandbox.agent37.app/v1/instances/{sandbox_id}/exec");
        let key = self.api_key.clone();
        let full_cmd = if env.is_empty() {
            command.to_string()
        } else {
            let exports = env
                .into_iter()
                .map(|(k, v)| format!("export {k}='{}'", v.replace('\'', "'\\''")))
                .collect::<Vec<_>>()
                .join("; ");
            format!("{exports}; {command}")
        };
        Box::pin(async move {
            let resp = http
                .post(&url)
                .header("X-Agent37-Key", &key)
                .json(&json!({ "command": full_cmd }))
                .send()
                .await?;
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            if !status.is_success() {
                anyhow::bail!("agent37 exec HTTP {status}: {text}");
            }
            let val: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({}));
            Ok(ExecOutput {
                exit_code: val.get("exit_code").and_then(Value::as_i64).unwrap_or(0) as i32,
                stdout: val
                    .get("stdout")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                stderr: val
                    .get("stderr")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
            })
        })
    }

    fn signed_url(
        &self,
        sandbox_id: &str,
        port: u16,
    ) -> BoxFuture<'_, anyhow::Result<Option<String>>> {
        let http = self.http.clone();
        let url = format!("{}/instances/{sandbox_id}/signed-url", self.base_url);
        let key = self.api_key.clone();
        Box::pin(async move {
            let resp = http
                .post(&url)
                .bearer_auth(&key)
                .json(&json!({ "port": port, "ttl_seconds": 300 }))
                .send()
                .await?;
            if !resp.status().is_success() {
                return Ok(None);
            }
            let val: Value = resp.json().await.unwrap_or_else(|_| json!({}));
            Ok(val
                .get("url")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned))
        })
    }
}
