use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, Context, Result};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::Mutex;

use crate::ai::{ToolCall, ToolDefinition};
use crate::core::{ToolExecutor, ToolOutput};

const MCP_REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const MCP_CONNECT_TIMEOUT: Duration = Duration::from_secs(15);

/// Configuration for a single stdio MCP server entry.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct McpServerConfig {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
}

#[derive(Debug, Deserialize, Default)]
struct McpConfigFile {
    #[serde(default, rename = "mcpServers")]
    mcp_servers: BTreeMap<String, McpServerConfig>,
}

/// Parses `{ "mcpServers": { "<name>": { "command": ..., "args": [...], "env": {...} } } }`.
pub fn parse_mcp_config(json: &str) -> Result<BTreeMap<String, McpServerConfig>> {
    let parsed: McpConfigFile = serde_json::from_str(json).context("invalid MCP JSON config")?;
    Ok(parsed.mcp_servers)
}

/// Loads and merges MCP server configs from `paths` in order.
///
/// Later paths override earlier paths on server name collision (so passing
/// `[~/.config/ruy/mcp.json, <workspace>/.ruy/mcp.json]` lets the workspace win).
pub fn load_mcp_configs(paths: &[PathBuf]) -> BTreeMap<String, McpServerConfig> {
    let mut merged = BTreeMap::new();
    for path in paths {
        let Ok(raw) = fs::read_to_string(path) else {
            continue;
        };
        if let Ok(entries) = parse_mcp_config(&raw) {
            merged.extend(entries);
        }
    }
    merged
}

struct McpTransport {
    _child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next_id: u64,
}

impl McpTransport {
    async fn send_message(&mut self, msg: &Value) -> Result<()> {
        let mut line = serde_json::to_string(msg)?;
        line.push('\n');
        self.stdin
            .write_all(line.as_bytes())
            .await
            .context("failed to write JSON-RPC message to MCP server")?;
        self.stdin
            .flush()
            .await
            .context("failed to flush MCP server stdin")?;
        Ok(())
    }

    async fn request(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value> {
        let id = self.next_id;
        self.next_id += 1;
        let payload = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        self.send_message(&payload).await?;

        tokio::time::timeout(timeout, async {
            let mut line = String::new();
            loop {
                line.clear();
                let bytes = self
                    .stdout
                    .read_line(&mut line)
                    .await
                    .context("failed to read JSON-RPC response from MCP server")?;
                if bytes == 0 {
                    return Err(anyhow!("MCP server closed stdout unexpectedly"));
                }
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let value: Value = match serde_json::from_str(trimmed) {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                if value.get("id").and_then(Value::as_u64) == Some(id) {
                    return Ok(value);
                }
            }
        })
        .await
        .map_err(|_| anyhow!("MCP request '{method}' timed out after {}s", timeout.as_secs()))?
    }

    async fn notify(&mut self, method: &str) -> Result<()> {
        let payload = json!({
            "jsonrpc": "2.0",
            "method": method,
        });
        self.send_message(&payload).await
    }
}

/// Client for a stdio-based Model Context Protocol (MCP) server using newline-delimited JSON-RPC 2.0.
pub struct McpStdioClient {
    server_name: String,
    transport: Mutex<McpTransport>,
    tools: Vec<ToolDefinition>,
}

impl McpStdioClient {
    pub fn server_name(&self) -> &str {
        &self.server_name
    }

    pub fn definitions(&self) -> &[ToolDefinition] {
        &self.tools
    }

    /// Spawns the configured MCP server, runs the `initialize` / `notifications/initialized`
    /// handshake, and caches its tool definitions namespaced as `mcp__{server}__{tool}`.
    pub async fn connect(server_name: String, cfg: &McpServerConfig) -> Result<Self> {
        let mut child = Command::new(&cfg.command)
            .args(&cfg.args)
            .envs(&cfg.env)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .with_context(|| format!("failed to spawn MCP server '{server_name}' ({})", cfg.command))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| anyhow!("failed to open stdin for MCP server '{server_name}'"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| anyhow!("failed to open stdout for MCP server '{server_name}'"))?;

        let mut transport = McpTransport {
            _child: child,
            stdin,
            stdout: BufReader::new(stdout),
            next_id: 1,
        };

        let init_resp = transport
            .request(
                "initialize",
                json!({
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {
                        "name": "ruy",
                        "version": env!("CARGO_PKG_VERSION"),
                    }
                }),
                MCP_CONNECT_TIMEOUT,
            )
            .await?;
        if let Some(err) = init_resp.get("error") {
            return Err(anyhow!("MCP server '{server_name}' initialize error: {err}"));
        }

        transport.notify("notifications/initialized").await?;

        let list_resp = transport
            .request("tools/list", json!({}), MCP_CONNECT_TIMEOUT)
            .await?;
        let tools = parse_tools_list_response(&server_name, &list_resp)?;

        Ok(Self {
            server_name,
            transport: Mutex::new(transport),
            tools,
        })
    }

    /// Invokes a tool on this MCP server using its original (un-namespaced) tool name.
    pub async fn call_tool(&self, original_tool_name: &str, arguments: &str) -> ToolOutput {
        let parsed_args = if arguments.trim().is_empty() {
            json!({})
        } else {
            match serde_json::from_str::<Value>(arguments) {
                Ok(v) => v,
                Err(err) => {
                    return ToolOutput {
                        content: format!("Invalid JSON arguments for '{original_tool_name}': {err}"),
                        is_error: true,
                    };
                }
            }
        };

        let mut transport = self.transport.lock().await;
        match transport
            .request(
                "tools/call",
                json!({
                    "name": original_tool_name,
                    "arguments": parsed_args,
                }),
                MCP_REQUEST_TIMEOUT,
            )
            .await
        {
            Ok(resp) => parse_tool_call_response(&resp),
            Err(err) => ToolOutput {
                content: format!("MCP tool call failed: {err}"),
                is_error: true,
            },
        }
    }
}

fn parse_tools_list_response(server_name: &str, resp: &Value) -> Result<Vec<ToolDefinition>> {
    if let Some(err) = resp.get("error") {
        return Err(anyhow!("MCP server '{server_name}' tools/list error: {err}"));
    }

    let Some(items) = resp
        .get("result")
        .and_then(|r| r.get("tools"))
        .and_then(Value::as_array)
    else {
        return Ok(Vec::new());
    };

    let mut defs = Vec::with_capacity(items.len());
    for item in items {
        let Some(raw_name) = item.get("name").and_then(Value::as_str) else {
            continue;
        };
        let description = item
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let parameters = item
            .get("inputSchema")
            .cloned()
            .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
        defs.push(ToolDefinition {
            name: format!("mcp__{server_name}__{raw_name}"),
            description,
            parameters,
        });
    }
    Ok(defs)
}

/// Converts a JSON-RPC `tools/call` response into a [`ToolOutput`].
pub(crate) fn parse_tool_call_response(resp: &Value) -> ToolOutput {
    if let Some(err) = resp.get("error") {
        let message = err
            .get("message")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| err.to_string());
        return ToolOutput {
            content: message,
            is_error: true,
        };
    }

    let Some(result) = resp.get("result") else {
        return ToolOutput {
            content: "MCP server returned an empty response.".into(),
            is_error: true,
        };
    };

    let is_error = result
        .get("isError")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    if let Some(content_items) = result.get("content").and_then(Value::as_array) {
        let texts: Vec<&str> = content_items
            .iter()
            .filter(|item| item.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|item| item.get("text").and_then(Value::as_str))
            .collect();
        if !texts.is_empty() {
            return ToolOutput {
                content: texts.join("\n"),
                is_error,
            };
        }
        if content_items.is_empty() {
            return ToolOutput {
                content: String::new(),
                is_error,
            };
        }
    }

    ToolOutput {
        content: result.to_string(),
        is_error,
    }
}

/// Combines a primary [`ToolExecutor`] (e.g. `LocalToolExecutor`) with connected MCP clients.
pub struct CompositeToolExecutor {
    primary: Arc<dyn ToolExecutor>,
    mcp_clients: Vec<Arc<McpStdioClient>>,
}

impl CompositeToolExecutor {
    pub fn new(primary: Arc<dyn ToolExecutor>, mcp_clients: Vec<Arc<McpStdioClient>>) -> Self {
        Self {
            primary,
            mcp_clients,
        }
    }
}

#[async_trait]
impl ToolExecutor for CompositeToolExecutor {
    fn definitions(&self) -> Vec<ToolDefinition> {
        let mut defs = self.primary.definitions();
        for client in &self.mcp_clients {
            defs.extend(client.definitions().iter().cloned());
        }
        defs
    }

    async fn execute(&self, call: &ToolCall) -> ToolOutput {
        if let Some(rest) = call.name.strip_prefix("mcp__")
            && let Some((server_name, original_tool)) = rest.split_once("__")
        {
            if let Some(client) = self
                .mcp_clients
                .iter()
                .find(|c| c.server_name() == server_name)
            {
                return client.call_tool(original_tool, &call.arguments).await;
            }
            return ToolOutput {
                content: format!(
                    "Unknown MCP server '{server_name}' for tool '{}'.",
                    call.name
                ),
                is_error: true,
            };
        }
        self.primary.execute(call).await
    }

    async fn execute_streaming(
        &self,
        call: &ToolCall,
        on_output: Option<tokio::sync::mpsc::UnboundedSender<String>>,
    ) -> ToolOutput {
        if let Some(rest) = call.name.strip_prefix("mcp__")
            && let Some((server_name, original_tool)) = rest.split_once("__")
        {
            if let Some(client) = self
                .mcp_clients
                .iter()
                .find(|c| c.server_name() == server_name)
            {
                return client.call_tool(original_tool, &call.arguments).await;
            }
            return ToolOutput {
                content: format!(
                    "Unknown MCP server '{server_name}' for tool '{}'.",
                    call.name
                ),
                is_error: true,
            };
        }
        self.primary.execute_streaming(call, on_output).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct StubPrimaryExecutor;

    #[async_trait]
    impl ToolExecutor for StubPrimaryExecutor {
        fn definitions(&self) -> Vec<ToolDefinition> {
            vec![ToolDefinition {
                name: "local_ping".into(),
                description: "Local ping".into(),
                parameters: json!({ "type": "object" }),
            }]
        }

        async fn execute(&self, call: &ToolCall) -> ToolOutput {
            ToolOutput {
                content: format!("local:{}", call.name),
                is_error: false,
            }
        }
    }

    fn echo_mcp_server_config() -> McpServerConfig {
        let script = r#"
while IFS= read -r line; do
  case "$line" in
    *'"method":"initialize"'*)
      printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2024-11-05","capabilities":{}}}'
      ;;
    *'"method":"notifications/initialized"'*)
      ;;
    *'"method":"tools/list"'*)
      printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"echo","description":"Echo back","inputSchema":{"type":"object","properties":{"msg":{"type":"string"}}}}]}}'
      ;;
    *'"method":"tools/call"'*)
      id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
      printf '{"jsonrpc":"2.0","id":%s,"result":{"content":[{"type":"text","text":"mcp-echo-ok"}]}}\n' "$id"
      ;;
  esac
done
"#;
        McpServerConfig {
            command: "sh".into(),
            args: vec!["-c".into(), script.into()],
            env: HashMap::new(),
        }
    }

    #[test]
    fn parses_mcp_config_json() {
        let raw = r#"{
            "mcpServers": {
                "fs": {
                    "command": "npx",
                    "args": ["-y", "@modelcontextprotocol/server-filesystem", "."],
                    "env": { "LOG_LEVEL": "error" }
                }
            }
        }"#;

        let servers = parse_mcp_config(raw).unwrap();
        assert_eq!(servers.len(), 1);
        let fs_cfg = servers.get("fs").expect("fs server");
        assert_eq!(fs_cfg.command, "npx");
        assert_eq!(
            fs_cfg.args,
            vec!["-y", "@modelcontextprotocol/server-filesystem", "."]
        );
        assert_eq!(fs_cfg.env.get("LOG_LEVEL").map(String::as_str), Some("error"));
    }

    #[test]
    fn parses_jsonrpc_tool_call_responses() {
        let ok_resp = json!({
            "jsonrpc": "2.0",
            "id": 3,
            "result": {
                "content": [
                    { "type": "text", "text": "line 1" },
                    { "type": "image", "data": "ignored" },
                    { "type": "text", "text": "line 2" }
                ]
            }
        });
        assert_eq!(
            parse_tool_call_response(&ok_resp),
            ToolOutput {
                content: "line 1\nline 2".into(),
                is_error: false,
            }
        );

        let tool_err_resp = json!({
            "jsonrpc": "2.0",
            "id": 4,
            "result": {
                "isError": true,
                "content": [{ "type": "text", "text": "bad input" }]
            }
        });
        assert_eq!(
            parse_tool_call_response(&tool_err_resp),
            ToolOutput {
                content: "bad input".into(),
                is_error: true,
            }
        );

        let rpc_err_resp = json!({
            "jsonrpc": "2.0",
            "id": 5,
            "error": { "code": -32601, "message": "Method not found" }
        });
        assert_eq!(
            parse_tool_call_response(&rpc_err_resp),
            ToolOutput {
                content: "Method not found".into(),
                is_error: true,
            }
        );
    }

    #[tokio::test]
    async fn composite_executor_routes_primary_and_mcp_calls() {
        let client = Arc::new(
            McpStdioClient::connect("demo".into(), &echo_mcp_server_config())
                .await
                .unwrap(),
        );
        let composite = CompositeToolExecutor::new(Arc::new(StubPrimaryExecutor), vec![client]);

        let names: Vec<String> = composite.definitions().into_iter().map(|d| d.name).collect();
        assert_eq!(names, vec!["local_ping", "mcp__demo__echo"]);

        let local_out = composite
            .execute(&ToolCall {
                id: "1".into(),
                name: "local_ping".into(),
                arguments: "{}".into(),
            })
            .await;
        assert_eq!(local_out.content, "local:local_ping");
        assert!(!local_out.is_error);

        let mcp_out = composite
            .execute(&ToolCall {
                id: "2".into(),
                name: "mcp__demo__echo".into(),
                arguments: r#"{"msg":"hi"}"#.into(),
            })
            .await;
        assert_eq!(mcp_out.content, "mcp-echo-ok");
        assert!(!mcp_out.is_error);

        let unknown_out = composite
            .execute(&ToolCall {
                id: "3".into(),
                name: "mcp__missing__echo".into(),
                arguments: "{}".into(),
            })
            .await;
        assert!(unknown_out.is_error);
        assert!(unknown_out.content.contains("missing"));
    }

    #[tokio::test]
    async fn mcp_stdio_client_connects_lists_and_calls_end_to_end() {
        let client = McpStdioClient::connect("echo_srv".into(), &echo_mcp_server_config())
            .await
            .unwrap();

        assert_eq!(client.server_name(), "echo_srv");
        assert_eq!(client.definitions().len(), 1);
        assert_eq!(client.definitions()[0].name, "mcp__echo_srv__echo");
        assert_eq!(client.definitions()[0].description, "Echo back");

        let out = client.call_tool("echo", r#"{"msg":"world"}"#).await;
        assert_eq!(
            out,
            ToolOutput {
                content: "mcp-echo-ok".into(),
                is_error: false,
            }
        );
    }
}
