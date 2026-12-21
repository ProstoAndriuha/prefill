use std::collections::BTreeMap;

use anyhow::{anyhow, Context, Result};

use crate::ai::types::{ToolCall, ToolCallDelta};

#[derive(Debug, Default)]
struct PartialToolCall {
    id: Option<String>,
    name: Option<String>,
    arguments: String,
}

/// Reassembles streamed OpenAI-compatible `ToolCallDelta` chunks into validated `ToolCall`s.
#[derive(Debug, Default)]
pub struct ToolCallAssembler {
    calls: BTreeMap<usize, PartialToolCall>,
}

impl ToolCallAssembler {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push_delta(&mut self, delta: ToolCallDelta) {
        let entry = self.calls.entry(delta.index).or_default();

        if let Some(id) = delta.id
            && !id.is_empty()
        {
            entry.id = Some(id);
        }

        if let Some(name) = delta.name
            && !name.is_empty()
        {
            entry.name = Some(name);
        }

        if let Some(arguments_delta) = delta.arguments_delta {
            entry.arguments.push_str(&arguments_delta);
        }
    }

    pub fn is_empty(&self) -> bool {
        self.calls.is_empty()
    }

    pub fn finish(self) -> Result<Vec<ToolCall>> {
        let mut completed = Vec::with_capacity(self.calls.len());

        for (index, partial) in self.calls {
            let id = partial
                .id
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| anyhow!("tool call at index {index} is missing id"))?;

            let name = partial
                .name
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| anyhow!("tool call at index {index} is missing name"))?;

            let arguments = if partial.arguments.trim().is_empty() {
                "{}".to_string()
            } else {
                partial.arguments
            };

            serde_json::from_str::<serde_json::Value>(&arguments).with_context(|| {
                format!(
                    "tool call '{name}' at index {index} has invalid JSON arguments: {arguments}"
                )
            })?;

            completed.push(ToolCall {
                id,
                name,
                arguments,
            });
        }

        Ok(completed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reassembles_interleaved_multi_tool_chunks() {
        let mut assembler = ToolCallAssembler::new();
        assert!(assembler.is_empty());

        assembler.push_delta(ToolCallDelta {
            index: 1,
            id: Some("call_b".into()),
            name: Some("write_file".into()),
            arguments_delta: Some(r#"{"path":"#.into()),
        });
        assembler.push_delta(ToolCallDelta {
            index: 0,
            id: Some("call_a".into()),
            name: Some("read_file".into()),
            arguments_delta: Some(r#"{"path":"a.rs""#.into()),
        });
        assembler.push_delta(ToolCallDelta {
            index: 1,
            id: None,
            name: None,
            arguments_delta: Some(r#""b.rs","content":"hi"}"#.into()),
        });
        assembler.push_delta(ToolCallDelta {
            index: 0,
            id: None,
            name: None,
            arguments_delta: Some("}".into()),
        });

        assert!(!assembler.is_empty());
        let calls = assembler.finish().unwrap();
        assert_eq!(
            calls,
            vec![
                ToolCall {
                    id: "call_a".into(),
                    name: "read_file".into(),
                    arguments: r#"{"path":"a.rs"}"#.into(),
                },
                ToolCall {
                    id: "call_b".into(),
                    name: "write_file".into(),
                    arguments: r#"{"path":"b.rs","content":"hi"}"#.into(),
                },
            ]
        );
    }

    #[test]
    fn normalizes_empty_arguments_to_empty_object() {
        let mut assembler = ToolCallAssembler::new();
        assembler.push_delta(ToolCallDelta {
            index: 0,
            id: Some("call_1".into()),
            name: Some("get_time".into()),
            arguments_delta: None,
        });

        let calls = assembler.finish().unwrap();
        assert_eq!(calls[0].arguments, "{}");
    }

    #[test]
    fn errors_on_invalid_json_arguments() {
        let mut assembler = ToolCallAssembler::new();
        assembler.push_delta(ToolCallDelta {
            index: 0,
            id: Some("call_1".into()),
            name: Some("broken".into()),
            arguments_delta: Some("{not json".into()),
        });

        let err = assembler.finish().unwrap_err();
        assert!(err.to_string().contains("invalid JSON arguments"));
    }

    #[test]
    fn errors_on_missing_id_or_name() {
        let mut missing_id = ToolCallAssembler::new();
        missing_id.push_delta(ToolCallDelta {
            index: 0,
            id: None,
            name: Some("fn".into()),
            arguments_delta: Some("{}".into()),
        });
        assert!(missing_id.finish().is_err());

        let mut missing_name = ToolCallAssembler::new();
        missing_name.push_delta(ToolCallDelta {
            index: 0,
            id: Some("id_1".into()),
            name: None,
            arguments_delta: Some("{}".into()),
        });
        assert!(missing_name.finish().is_err());
    }
}
