use super::*;

/// Core coding-agent execution loop decoupled from CLI and TUI frontends.
pub struct AgentEngine {
    pub(super) provider: Option<Provider>,
    pub(super) tools: ToolRunner,
    pub(super) system_prompt: String,
    pub(super) tool_defs: Vec<ToolDefinition>,
    pub(super) config: EngineConfig,
    pub(super) messages: Vec<Message>,
    pub(super) deferred_cmds: VecDeque<UserCommand>,
    pub(super) allowlist: SessionAllowlist,
    pub(super) checkpoints: CheckpointStore,
    pub(super) session: Option<SessionStore>,
    pub(super) state: AgentState,
}

impl AgentEngine {
    pub fn new(
        provider: Provider,
        tools: ToolRunner,
        workspace_root: &Path,
        config: EngineConfig,
    ) -> Self {
        Self::with_optional_provider(Some(provider), tools, workspace_root, config)
    }

    pub fn with_optional_provider(
        provider: Option<Provider>,
        mut tools: ToolRunner,
        workspace_root: &Path,
        config: EngineConfig,
    ) -> Self {
        if !tools.is_read_only_mode() {
            tools.set_subagent_provider(provider.clone());
        }
        let tool_defs = tool_definitions_for(
            tools.has_web_search(),
            tools.has_subagent(),
            tools.is_read_only_mode(),
        );
        Self {
            provider,
            tools,
            system_prompt: prompt::system_prompt(workspace_root),
            tool_defs,
            config,
            messages: Vec::new(),
            deferred_cmds: VecDeque::new(),
            allowlist: SessionAllowlist::default(),
            checkpoints: CheckpointStore::default(),
            session: None,
            state: AgentState::Idle,
        }
    }

    #[cfg(test)]
    pub fn state(&self) -> AgentState {
        self.state
    }

    #[cfg(test)]
    pub fn messages(&self) -> &[Message] {
        &self.messages
    }

    /// Runs one prompt headlessly with no interactive command channel.
    #[cfg(test)]
    pub async fn run_prompt(
        &mut self,
        prompt: &str,
        event_tx: &mpsc::Sender<AgentEvent>,
    ) -> Result<RunSummary, RuyError> {
        self.run_prompt_with_commands(prompt, None, event_tx).await
    }

    /// Runs one text prompt, optionally pausing on interactive tool approvals or cancel commands.
    pub async fn run_prompt_with_commands(
        &mut self,
        prompt: &str,
        cmd_rx: Option<&mut mpsc::Receiver<UserCommand>>,
        event_tx: &mpsc::Sender<AgentEvent>,
    ) -> Result<RunSummary, RuyError> {
        self.run_blocks_with_commands(
            vec![ContentBlock::Text {
                text: prompt.to_string(),
            }],
            cmd_rx,
            event_tx,
        )
        .await
    }

    /// Runs one multimodal user turn (text + optional images).
    pub async fn run_blocks_with_commands(
        &mut self,
        blocks: Vec<ContentBlock>,
        mut cmd_rx: Option<&mut mpsc::Receiver<UserCommand>>,
        event_tx: &mpsc::Sender<AgentEvent>,
    ) -> Result<RunSummary, RuyError> {
        let Some(provider) = self.provider.clone() else {
            let msg = "no provider configured; use /provider or /key to set up".to_string();
            let _ = event_tx.send(AgentEvent::Error(msg.clone())).await;
            return Err(RuyError::Config(msg));
        };
        let label = blocks
            .iter()
            .find_map(|b| match b {
                ContentBlock::Text { text } => Some(text.chars().take(48).collect::<String>()),
                _ => None,
            })
            .unwrap_or_else(|| "turn".to_string());
        self.checkpoints.begin_turn(label, self.messages.len());
        self.push_message(
            Message {
                role: Role::User,
                content: blocks,
            },
            event_tx,
        )
        .await;

        let mut budget = TurnBudget::new(self.config.max_turns);
        let mut loop_detector = LoopDetector::new();
        let mut metrics = RunMetrics::default();
        let mut final_text = String::new();
        let mut made_edit = false;
        let mut pending_steers: Vec<String> = Vec::new();

        while let Some(turn_num) = budget.next_turn() {
            if let Some((before_tokens, after_tokens)) = compact_llm::compact_with_provider(
                Some(&provider),
                &mut self.messages,
                self.config.context_limit_tokens,
            )
            .await
            {
                emit_state(&mut self.state, AgentState::Compacting, event_tx).await;
                metrics.compactions = metrics.compactions.saturating_add(1);
                let _ = event_tx
                    .send(AgentEvent::Compacted {
                        before_tokens,
                        after_tokens,
                    })
                    .await;
            }

            emit_state(&mut self.state, AgentState::Streaming, event_tx).await;
            let turn_start = Instant::now();
            let req = ChatRequest {
                system: self.system_prompt.clone(),
                messages: self.messages.clone(),
                tools: self.tool_defs.clone(),
                reasoning: self.config.reasoning,
                max_tokens: self.config.max_tokens,
            };

            let mut ctrl = TurnControl {
                cmd_rx: &mut cmd_rx,
                pending_steers: &mut pending_steers,
                deferred_cmds: &mut self.deferred_cmds,
            };
            let (response, ttft_ms) = match stream_turn(&provider, req, &mut ctrl, event_tx).await {
                Ok(StreamTurnOutcome::Finished { response, ttft_ms }) => (response, ttft_ms),
                Ok(StreamTurnOutcome::Cancelled) => {
                    metrics.stop_reason = "cancelled".to_string();
                    return Ok(self.finish_run(final_text, metrics, event_tx).await);
                }
                Err(err) => {
                    emit_state(&mut self.state, AgentState::Failed, event_tx).await;
                    let _ = event_tx.send(AgentEvent::Error(err.to_string())).await;
                    return Err(err);
                }
            };

            let tool_calls = extract_tool_calls(&response.message);
            final_text = extract_text(&response.message);
            self.push_message(response.message, event_tx).await;

            if tool_calls.is_empty() {
                let turn_metrics = TurnMetrics {
                    turn: turn_num,
                    usage: response.usage,
                    tool_calls: 0,
                    tool_errors: 0,
                    ttft_ms,
                    duration_ms: turn_start.elapsed().as_millis() as u64,
                };
                metrics.record_turn(&turn_metrics);
                let _ = event_tx.send(AgentEvent::TurnFinished(turn_metrics)).await;
                let mut ctrl = TurnControl {
                    cmd_rx: &mut cmd_rx,
                    pending_steers: &mut pending_steers,
                    deferred_cmds: &mut self.deferred_cmds,
                };
                drain_steers(&mut ctrl);
                if !pending_steers.is_empty() {
                    let blocks = consume_steers(&mut pending_steers, event_tx).await;
                    self.push_message(
                        Message {
                            role: Role::User,
                            content: blocks,
                        },
                        event_tx,
                    )
                    .await;
                    continue;
                }
                metrics.stop_reason = stop_reason_label(response.stop_reason).to_string();
                return Ok(self.finish_run(final_text, metrics, event_tx).await);
            }

            if tool_calls
                .iter()
                .any(|tc| matches!(tc.name.as_str(), "edit_file" | "write_file"))
            {
                made_edit = true;
            }

            let mut ctrl = TurnControl {
                cmd_rx: &mut cmd_rx,
                pending_steers: &mut pending_steers,
                deferred_cmds: &mut self.deferred_cmds,
            };
            let mut exec_ctx = ToolExecCtx {
                tools: &self.tools,
                mode: self.config.permission_mode,
                allowlist: &mut self.allowlist,
                checkpoints: &mut self.checkpoints,
                state: &mut self.state,
                loop_detector: &mut loop_detector,
            };
            let batch =
                resolve_and_run_tools(&mut exec_ctx, &tool_calls, &mut ctrl, event_tx).await;

            let tool_errors = batch.outputs.iter().filter(|o| o.is_error).count() as u32;
            let mut result_blocks: Vec<ContentBlock> = batch
                .outputs
                .into_iter()
                .map(|o| ContentBlock::ToolResult {
                    tool_use_id: o.tool_use_id,
                    content: o.content,
                    is_error: o.is_error,
                })
                .collect();
            if !made_edit
                && !batch.cancelled
                && !batch.doom_aborted
                && (turn_num == 12 || turn_num == 20)
                && let Some(ContentBlock::ToolResult { content, .. }) = result_blocks.last_mut()
            {
                content.push_str(&format!(
                    "\n\n[note: You have spent {turn_num} turns exploring without editing. Apply your minimal fix with edit_file now, or finish if no edit is needed.]"
                ));
            }
            if !batch.cancelled && !batch.doom_aborted {
                let mut ctrl = TurnControl {
                    cmd_rx: &mut cmd_rx,
                    pending_steers: &mut pending_steers,
                    deferred_cmds: &mut self.deferred_cmds,
                };
                drain_steers(&mut ctrl);
                result_blocks.extend(consume_steers(&mut pending_steers, event_tx).await);
            }
            self.push_message(
                Message {
                    role: Role::User,
                    content: result_blocks,
                },
                event_tx,
            )
            .await;

            let turn_metrics = TurnMetrics {
                turn: turn_num,
                usage: response.usage,
                tool_calls: tool_calls.len() as u32,
                tool_errors,
                ttft_ms,
                duration_ms: turn_start.elapsed().as_millis() as u64,
            };
            metrics.record_turn(&turn_metrics);
            let _ = event_tx.send(AgentEvent::TurnFinished(turn_metrics)).await;

            if batch.cancelled || batch.doom_aborted {
                metrics.stop_reason = if batch.cancelled {
                    "cancelled"
                } else {
                    "doom_loop"
                }
                .to_string();
                return Ok(self.finish_run(final_text, metrics, event_tx).await);
            }
        }

        metrics.stop_reason = "max_turns".to_string();
        Ok(self.finish_run(final_text, metrics, event_tx).await)
    }
}
