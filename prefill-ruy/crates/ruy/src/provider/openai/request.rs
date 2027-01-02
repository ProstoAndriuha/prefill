use super::*;

pub(crate) fn build_request_body(model: &str, req: &ChatRequest) -> Value {
    let mut messages = Vec::new();
    if !req.system.is_empty() {
        messages.push(json!({ "role": "system", "content": req.system }));
    }
    for msg in &req.messages {
        encode_message(msg, &mut messages);
    }

    let mut body = json!({
        "model": model,
        "max_tokens": req.max_tokens,
        "stream": true,
        "stream_options": { "include_usage": true },
        "messages": messages,
    });
    if let Some(obj) = body.as_object_mut() {
        if !req.tools.is_empty() {
            let tools: Vec<Value> = req
                .tools
                .iter()
                .map(|t| {
                    json!({
                        "type": "function",
                        "function": {
                            "name": t.name,
                            "description": t.description,
                            "parameters": t.input_schema,
                        }
                    })
                })
                .collect();
            obj.insert("tools".to_string(), Value::Array(tools));
        }
        let effort = match req.reasoning {
            ReasoningEffort::Off => None,
            ReasoningEffort::Low => Some("low"),
            ReasoningEffort::Medium => Some("medium"),
            ReasoningEffort::High => Some("high"),
        };
        if let Some(val) = effort {
            obj.insert("reasoning_effort".to_string(), json!(val));
        }
    }
    body
}

pub(super) fn encode_message(msg: &Message, out: &mut Vec<Value>) {
    match msg.role {
        Role::User => {
            let mut texts = Vec::new();
            let mut images: Vec<(&str, &str)> = Vec::new();
            for block in &msg.content {
                match block {
                    ContentBlock::ToolResult {
                        tool_use_id,
                        content,
                        ..
                    } => out.push(json!({
                        "role": "tool",
                        "tool_call_id": tool_use_id,
                        "content": content,
                    })),
                    ContentBlock::Text { text } => texts.push(text.as_str()),
                    ContentBlock::Image { media_type, data } => {
                        images.push((media_type.as_str(), data.as_str()));
                    }
                    _ => {}
                }
            }
            if !images.is_empty() {
                let mut parts: Vec<Value> = Vec::with_capacity(images.len() + 1);
                if !texts.is_empty() {
                    parts.push(json!({ "type": "text", "text": texts.join("\n\n") }));
                }
                for (media_type, data) in images {
                    parts.push(json!({
                        "type": "image_url",
                        "image_url": { "url": format!("data:{media_type};base64,{data}") },
                    }));
                }
                out.push(json!({ "role": "user", "content": parts }));
            } else if !texts.is_empty() {
                out.push(json!({ "role": "user", "content": texts.join("\n\n") }));
            }
        }
        Role::Assistant => {
            let mut texts = Vec::new();
            let mut reasoning = Vec::new();
            let mut tool_calls = Vec::new();
            for block in &msg.content {
                match block {
                    ContentBlock::Text { text } => texts.push(text.as_str()),
                    ContentBlock::Thinking { thinking } => reasoning.push(thinking.as_str()),
                    ContentBlock::ToolUse { id, name, input } => {
                        tool_calls.push(json!({
                            "id": id,
                            "type": "function",
                            "function": {
                                "name": name,
                                "arguments": input.to_string(),
                            }
                        }));
                    }
                    ContentBlock::ToolResult { .. } | ContentBlock::Image { .. } => {}
                }
            }
            let content = if texts.is_empty() && !tool_calls.is_empty() {
                Value::Null
            } else {
                Value::String(texts.join("\n"))
            };
            let mut obj = json!({ "role": "assistant", "content": content });
            if let Some(map) = obj.as_object_mut() {
                if !reasoning.is_empty() {
                    map.insert(
                        "reasoning_content".to_string(),
                        Value::String(reasoning.join("\n")),
                    );
                }
                if !tool_calls.is_empty() {
                    map.insert("tool_calls".to_string(), Value::Array(tool_calls));
                }
            }
            out.push(obj);
        }
    }
}
