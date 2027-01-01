use super::*;

/// Returns `true` for side-effect-free tools that can run concurrently in batches.
pub fn is_read_only(name: &str) -> bool {
    matches!(
        name,
        "read_file" | "search" | "list_dir" | "web_search" | "web_fetch" | "subagent"
    )
}

/// Executes tool calls inside a sandboxed `WorkspaceRoot`.
#[derive(Debug, Clone)]
pub struct ToolRunner {
    pub(super) ws: WorkspaceRoot,
    pub(super) web: Option<WebSearchConfig>,
    pub(super) subagent_provider: Option<Provider>,
    pub(super) sandbox_bash: bool,
    pub(super) read_only_only: bool,
}

impl ToolRunner {
    pub fn new(ws: WorkspaceRoot) -> Self {
        Self {
            ws,
            web: None,
            subagent_provider: None,
            sandbox_bash: false,
            read_only_only: false,
        }
    }

    pub fn workspace(&self) -> &WorkspaceRoot {
        &self.ws
    }

    pub fn with_web_search(mut self, web: Option<WebSearchConfig>) -> Self {
        self.web = web;
        self
    }

    pub fn with_sandbox_bash(mut self, sandbox: bool) -> Self {
        self.sandbox_bash = sandbox;
        self
    }

    pub fn read_only_mode(mut self) -> Self {
        self.read_only_only = true;
        self
    }

    pub fn is_read_only_mode(&self) -> bool {
        self.read_only_only
    }

    pub fn set_web_search(&mut self, web: Option<WebSearchConfig>) {
        self.web = web;
    }

    pub fn set_subagent_provider(&mut self, provider: Option<Provider>) {
        self.subagent_provider = provider;
    }

    pub fn has_web_search(&self) -> bool {
        self.web.is_some()
    }

    pub fn has_subagent(&self) -> bool {
        self.subagent_provider.is_some() && !self.read_only_only
    }

    /// Executes a single tool call, turning all errors into `ToolOutput { is_error: true }`.
    pub async fn execute_one(&self, call: &ToolCall) -> ToolOutput {
        self.execute_one_streaming(call, None).await
    }

    /// Executes a single tool call, optionally streaming bash output chunks to `delta_tx`.
    pub async fn execute_one_streaming(
        &self,
        call: &ToolCall,
        delta_tx: Option<mpsc::Sender<(String, String)>>,
    ) -> ToolOutput {
        let result = match call.name.as_str() {
            "read_file" => parse_args::<ReadFileArgs>(call, "{path, offset?, limit?}")
                .and_then(|a| files::read_file(&self.ws, &a.path, a.offset, a.limit)),
            "write_file" => parse_args::<WriteFileArgs>(call, "{path, content}")
                .and_then(|a| files::write_file(&self.ws, &a.path, &a.content)),
            "edit_file" => {
                parse_args::<EditFileArgs>(call, "{path, old_str, new_str, replace_all?}").and_then(
                    |a| {
                        edit::edit_file(
                            &self.ws,
                            &a.path,
                            &a.old_str,
                            &a.new_str,
                            a.replace_all.unwrap_or(false),
                        )
                    },
                )
            }
            "search" => {
                match parse_args::<SearchArgs>(call, "{pattern, path?, glob?, max_results?}") {
                    Ok(a) => {
                        search::search(
                            &self.ws,
                            &a.pattern,
                            a.path.as_deref(),
                            a.glob.as_deref(),
                            a.max_results,
                        )
                        .await
                    }
                    Err(msg) => Err(msg),
                }
            }
            "list_dir" => parse_args::<ListDirArgs>(call, "{path?, depth?}")
                .and_then(|a| search::list_dir(&self.ws, a.path.as_deref(), a.depth)),
            "bash" => match parse_args::<BashArgs>(call, "{command, timeout_secs?}") {
                Ok(a) => {
                    let forward = delta_tx.map(|tx| {
                        let (chunk_tx, mut chunk_rx) = mpsc::channel::<String>(32);
                        let id = call.id.clone();
                        tokio::spawn(async move {
                            while let Some(chunk) = chunk_rx.recv().await {
                                if tx.send((id.clone(), chunk)).await.is_err() {
                                    break;
                                }
                            }
                        });
                        chunk_tx
                    });
                    bash::run_bash_streaming(
                        &self.ws,
                        &a.command,
                        a.timeout_secs,
                        self.sandbox_bash,
                        forward,
                    )
                    .await
                }
                Err(msg) => Err(msg),
            },
            "web_search" => match &self.web {
                Some(cfg) => match parse_args::<WebSearchArgs>(call, "{query, max_results?}") {
                    Ok(a) => web::web_search(cfg, &a.query, a.max_results).await,
                    Err(msg) => Err(msg),
                },
                None => {
                    Err("web_search is not configured; set a search API key via /web or env".into())
                }
            },
            "web_fetch" => match parse_args::<WebFetchArgs>(call, "{url}") {
                Ok(a) => web::web_fetch(&a.url).await,
                Err(msg) => Err(msg),
            },
            "subagent" => match &self.subagent_provider {
                Some(provider) => match parse_args::<SubagentArgs>(call, "{task, max_turns?}") {
                    Ok(a) => {
                        subagent::run_subagent(
                            provider.clone(),
                            self.ws.clone(),
                            a.task,
                            a.max_turns,
                        )
                        .await
                    }
                    Err(msg) => Err(msg),
                },
                None => Err("subagent is unavailable without an active provider".into()),
            },
            other => Err(format!(
                "unknown tool '{other}' (available: read_file, write_file, edit_file, search, list_dir, bash)"
            )),
        };

        match result {
            Ok(content) => ToolOutput::ok(&call.id, content),
            Err(err) => ToolOutput::err(&call.id, err),
        }
    }

    #[cfg(test)]
    pub async fn execute_batch(&self, calls: &[ToolCall]) -> Vec<ToolOutput> {
        self.execute_batch_streaming(calls, None).await
    }

    /// Runs consecutive read-only calls concurrently while serializing mutating calls.
    pub async fn execute_batch_streaming(
        &self,
        calls: &[ToolCall],
        delta_tx: Option<mpsc::Sender<(String, String)>>,
    ) -> Vec<ToolOutput> {
        let mut outputs = Vec::with_capacity(calls.len());
        let mut idx = 0;

        while idx < calls.len() {
            if !is_read_only(&calls[idx].name) {
                outputs.push(
                    self.execute_one_streaming(&calls[idx], delta_tx.clone())
                        .await,
                );
                idx += 1;
                continue;
            }

            let start = idx;
            while idx < calls.len() && is_read_only(&calls[idx].name) {
                idx += 1;
            }
            let run = &calls[start..idx];
            if run.len() == 1 {
                outputs.push(self.execute_one_streaming(&run[0], delta_tx.clone()).await);
                continue;
            }

            let mut set = JoinSet::new();
            for (offset, call) in run.iter().enumerate() {
                let (runner, call) = (self.clone(), call.clone());
                set.spawn(async move { (offset, runner.execute_one(&call).await) });
            }

            let mut ordered: Vec<Option<ToolOutput>> = vec![None; run.len()];
            while let Some(Ok((offset, output))) = set.join_next().await {
                ordered[offset] = Some(output);
            }
            for (offset, maybe_out) in ordered.into_iter().enumerate() {
                outputs.push(maybe_out.unwrap_or_else(|| {
                    ToolOutput::err(&run[offset].id, "internal error: tool task failed")
                }));
            }
        }

        outputs
    }
}

pub(super) fn parse_args<T: for<'de> Deserialize<'de>>(
    call: &ToolCall,
    hint: &str,
) -> Result<T, String> {
    serde_json::from_value(call.input.clone()).map_err(|err| {
        format!(
            "invalid arguments for '{}': {err} (expected {hint})",
            call.name
        )
    })
}
