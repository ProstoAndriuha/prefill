use super::*;

pub(super) enum OpenBlock {
    Text(String),
    Thinking(String),
    ToolUse {
        id: String,
        name: String,
        json_buf: String,
    },
}

/// Pure incremental SSE decoder for Anthropic `/v1/messages` streams.
#[derive(Default)]
pub(crate) struct AnthropicStreamDecoder {
    pub(super) open: BTreeMap<usize, OpenBlock>,
    pub(super) completed: BTreeMap<usize, ContentBlock>,
    pub(super) usage: TokenUsage,
    pub(super) stop_reason: StopReason,
    pub(super) saw_message_stop: bool,
}

impl AnthropicStreamDecoder {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    pub(crate) fn push_event(&mut self, ev: &SseEvent) -> Result<Vec<StreamEvent>, RuyError> {
        let val: Value = serde_json::from_str(&ev.data)
            .map_err(|err| RuyError::Provider(format!("invalid Anthropic SSE JSON: {err}")))?;
        let kind = ev
            .event
            .as_deref()
            .or_else(|| val.get("type").and_then(Value::as_str))
            .unwrap_or("");
        let mut events = Vec::new();

        match kind {
            "message_start" => {
                if let Some(u) = val.pointer("/message/usage") {
                    self.usage.input = u64_or(u, "input_tokens", self.usage.input);
                    self.usage.output = u64_or(u, "output_tokens", self.usage.output);
                    self.usage.cache_read =
                        u64_or(u, "cache_read_input_tokens", self.usage.cache_read);
                    self.usage.cache_write =
                        u64_or(u, "cache_creation_input_tokens", self.usage.cache_write);
                    events.push(StreamEvent::Usage(self.usage));
                }
            }
            "content_block_start" => self.on_block_start(&val, &mut events)?,
            "content_block_delta" => self.on_block_delta(&val, &mut events),
            "content_block_stop" => self.on_block_stop(&val)?,
            "message_delta" => self.on_message_delta(&val, &mut events),
            "message_stop" => self.saw_message_stop = true,
            "error" => {
                let msg = val
                    .pointer("/error/message")
                    .and_then(Value::as_str)
                    .unwrap_or(&ev.data);
                return Err(RuyError::Provider(msg.to_string()));
            }
            _ => {}
        }
        Ok(events)
    }

    pub(crate) fn finish(self) -> Result<ChatResponse, RuyError> {
        if !self.saw_message_stop {
            return Err(RuyError::Provider(
                "stream ended unexpectedly before message_stop".to_string(),
            ));
        }
        if !self.open.is_empty() {
            return Err(RuyError::Provider(
                "stream ended with unclosed content block".to_string(),
            ));
        }
        Ok(ChatResponse {
            message: Message {
                role: Role::Assistant,
                content: self.completed.into_values().collect(),
            },
            usage: self.usage,
            stop_reason: self.stop_reason,
        })
    }

    pub(super) fn on_message_delta(&mut self, val: &Value, events: &mut Vec<StreamEvent>) {
        if let Some(out) = val.pointer("/usage/output_tokens").and_then(Value::as_u64) {
            self.usage.output = out;
            events.push(StreamEvent::Usage(self.usage));
        }
        if let Some(sr) = val.pointer("/delta/stop_reason").and_then(Value::as_str) {
            self.stop_reason = match sr {
                "end_turn" => StopReason::EndTurn,
                "tool_use" => StopReason::ToolUse,
                "max_tokens" => StopReason::MaxTokens,
                _ => StopReason::Other,
            };
        }
    }

    pub(super) fn on_block_start(
        &mut self,
        val: &Value,
        events: &mut Vec<StreamEvent>,
    ) -> Result<(), RuyError> {
        let idx = val.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
        let Some(block) = val.get("content_block") else {
            return Ok(());
        };
        match block.get("type").and_then(Value::as_str).unwrap_or("") {
            "text" => {
                let text = str_at(block, "text");
                if !text.is_empty() {
                    events.push(StreamEvent::TextDelta(text.clone()));
                }
                self.open.insert(idx, OpenBlock::Text(text));
            }
            "thinking" => {
                let thinking = str_at(block, "thinking");
                if !thinking.is_empty() {
                    events.push(StreamEvent::ThinkingDelta(thinking.clone()));
                }
                self.open.insert(idx, OpenBlock::Thinking(thinking));
            }
            "tool_use" => {
                let (id, name) = (str_at(block, "id"), str_at(block, "name"));
                if id.is_empty() || name.is_empty() {
                    return Err(RuyError::Provider(
                        "tool_use block missing id or name".to_string(),
                    ));
                }
                events.push(StreamEvent::ToolCallStart {
                    id: id.clone(),
                    name: name.clone(),
                });
                self.open.insert(
                    idx,
                    OpenBlock::ToolUse {
                        id,
                        name,
                        json_buf: String::new(),
                    },
                );
            }
            _ => {}
        }
        Ok(())
    }

    pub(super) fn on_block_delta(&mut self, val: &Value, events: &mut Vec<StreamEvent>) {
        let idx = val.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
        let (Some(delta), Some(open)) = (val.get("delta"), self.open.get_mut(&idx)) else {
            return;
        };
        match (delta.get("type").and_then(Value::as_str), open) {
            (Some("text_delta"), OpenBlock::Text(buf)) => {
                let s = str_at(delta, "text");
                buf.push_str(&s);
                events.push(StreamEvent::TextDelta(s));
            }
            (Some("thinking_delta"), OpenBlock::Thinking(buf)) => {
                let s = str_at(delta, "thinking");
                buf.push_str(&s);
                events.push(StreamEvent::ThinkingDelta(s));
            }
            (Some("input_json_delta"), OpenBlock::ToolUse { json_buf, .. }) => {
                json_buf.push_str(&str_at(delta, "partial_json"));
            }
            _ => {}
        }
    }

    pub(super) fn on_block_stop(&mut self, val: &Value) -> Result<(), RuyError> {
        let idx = val.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
        let Some(open) = self.open.remove(&idx) else {
            return Ok(());
        };
        let block = match open {
            OpenBlock::Text(text) => ContentBlock::Text { text },
            OpenBlock::Thinking(thinking) => ContentBlock::Thinking { thinking },
            OpenBlock::ToolUse { id, name, json_buf } => {
                let input = parse_tool_json(&name, &id, &json_buf)?;
                ContentBlock::ToolUse { id, name, input }
            }
        };
        self.completed.insert(idx, block);
        Ok(())
    }
}
