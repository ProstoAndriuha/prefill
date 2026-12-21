use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelemetryRecord {
    pub timestamp_ms: u64,
    pub kind: TelemetryKind,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum TelemetryKind {
    TurnCompleted {
        model: String,
        ttft_ms: Option<u64>,
        duration_ms: u64,
        prompt_tokens: Option<u64>,
        completion_tokens: Option<u64>,
        cost_usd: Option<f64>,
    },
    ToolExecuted {
        name: String,
        duration_ms: u64,
        is_error: bool,
    },
    Compaction {
        before_tokens: u64,
        after_tokens: u64,
    },
    Error {
        message: String,
    },
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct TelemetrySummary {
    pub total_turns: usize,
    pub ttft_p50_ms: Option<u64>,
    pub ttft_p95_ms: Option<u64>,
    pub latency_p50_ms: Option<u64>,
    pub latency_p95_ms: Option<u64>,
    pub total_prompt_tokens: u64,
    pub total_completion_tokens: u64,
    pub total_cost_usd: f64,
    pub tool_calls: usize,
    pub tool_errors: usize,
    pub errors: usize,
}

impl TelemetrySummary {
    pub fn tool_error_rate(&self) -> f64 {
        if self.tool_calls == 0 {
            0.0
        } else {
            self.tool_errors as f64 / self.tool_calls as f64
        }
    }
}

pub struct TelemetrySink {
    records: Mutex<Vec<TelemetryRecord>>,
    jsonl_path: Option<PathBuf>,
    file_lock: Mutex<()>,
}

impl TelemetrySink {
    pub fn in_memory() -> Self {
        Self {
            records: Mutex::new(Vec::new()),
            jsonl_path: None,
            file_lock: Mutex::new(()),
        }
    }

    pub fn with_jsonl(path: PathBuf) -> Self {
        Self {
            records: Mutex::new(Vec::new()),
            jsonl_path: Some(path),
            file_lock: Mutex::new(()),
        }
    }

    /// Returns the default telemetry JSONL path (`~/.config/ruy/telemetry.jsonl`).
    pub fn default_path() -> Result<PathBuf> {
        let home = std::env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .ok_or_else(|| anyhow!("HOME environment variable is not set"))?;

        Ok(PathBuf::from(home)
            .join(".config")
            .join("ruy")
            .join("telemetry.jsonl"))
    }

    pub fn record(&self, kind: TelemetryKind) {
        let record = TelemetryRecord {
            timestamp_ms: now_ms(),
            kind,
        };

        {
            let mut guard = self.records.lock().unwrap_or_else(|e| e.into_inner());
            guard.push(record.clone());
        }

        if let Some(ref path) = self.jsonl_path {
            self.append_jsonl(path, &record);
        }
    }

    pub fn summary(&self) -> TelemetrySummary {
        let guard = self.records.lock().unwrap_or_else(|e| e.into_inner());
        let mut summary = TelemetrySummary::default();
        let mut ttfts = Vec::new();
        let mut latencies = Vec::new();

        for record in guard.iter() {
            match &record.kind {
                TelemetryKind::TurnCompleted {
                    ttft_ms,
                    duration_ms,
                    prompt_tokens,
                    completion_tokens,
                    cost_usd,
                    ..
                } => {
                    summary.total_turns += 1;
                    if let Some(t) = ttft_ms {
                        ttfts.push(*t);
                    }
                    latencies.push(*duration_ms);
                    summary.total_prompt_tokens += prompt_tokens.unwrap_or(0);
                    summary.total_completion_tokens += completion_tokens.unwrap_or(0);
                    summary.total_cost_usd += cost_usd.unwrap_or(0.0);
                }
                TelemetryKind::ToolExecuted { is_error, .. } => {
                    summary.tool_calls += 1;
                    if *is_error {
                        summary.tool_errors += 1;
                    }
                }
                TelemetryKind::Compaction { .. } => {}
                TelemetryKind::Error { .. } => {
                    summary.errors += 1;
                }
            }
        }

        summary.ttft_p50_ms = percentile(&ttfts, 50.0);
        summary.ttft_p95_ms = percentile(&ttfts, 95.0);
        summary.latency_p50_ms = percentile(&latencies, 50.0);
        summary.latency_p95_ms = percentile(&latencies, 95.0);
        summary
    }

    fn append_jsonl(&self, path: &PathBuf, record: &TelemetryRecord) {
        let Ok(mut line) = serde_json::to_string(record) else {
            return;
        };
        line.push('\n');

        let _file_guard = self.file_lock.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
            let _ = file.write_all(line.as_bytes());
        }
    }
}

/// Computes the nearest-rank percentile `p` (in `0.0..=100.0`) on a sorted copy of `values`.
pub fn percentile(values: &[u64], p: f64) -> Option<u64> {
    if values.is_empty() {
        return None;
    }
    let mut sorted = values.to_vec();
    sorted.sort_unstable();

    let clamped = p.clamp(0.0, 100.0);
    if clamped == 0.0 {
        return Some(sorted[0]);
    }
    let rank = ((clamped / 100.0) * sorted.len() as f64).ceil() as usize;
    let idx = rank.saturating_sub(1).min(sorted.len() - 1);
    Some(sorted[idx])
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unique_temp_path(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir()
            .join(format!("ruy-telemetry-test-{label}-{nanos}"))
            .join("telemetry.jsonl")
    }

    #[test]
    fn percentile_p50_and_p95() {
        assert_eq!(percentile(&[], 50.0), None);
        assert_eq!(percentile(&[42], 50.0), Some(42));
        assert_eq!(percentile(&[42], 95.0), Some(42));

        let values: Vec<u64> = (1..=20).rev().collect();
        assert_eq!(percentile(&values, 0.0), Some(1));
        assert_eq!(percentile(&values, 50.0), Some(10));
        assert_eq!(percentile(&values, 95.0), Some(19));
        assert_eq!(percentile(&values, 100.0), Some(20));

        assert_eq!(percentile(&[10, 20, 30, 40, 50], 50.0), Some(30));
        assert_eq!(percentile(&[10, 20, 30, 40, 50], 95.0), Some(50));
    }

    #[test]
    fn jsonl_write_and_read_roundtrip() {
        let path = unique_temp_path("roundtrip");
        let sink = TelemetrySink::with_jsonl(path.clone());

        sink.record(TelemetryKind::TurnCompleted {
            model: "mock/echo".into(),
            ttft_ms: Some(15),
            duration_ms: 120,
            prompt_tokens: Some(10),
            completion_tokens: Some(25),
            cost_usd: Some(0.01),
        });
        sink.record(TelemetryKind::ToolExecuted {
            name: "read_file".into(),
            duration_ms: 4,
            is_error: false,
        });
        sink.record(TelemetryKind::Compaction {
            before_tokens: 5000,
            after_tokens: 1200,
        });
        sink.record(TelemetryKind::Error {
            message: "boom".into(),
        });

        let content = fs::read_to_string(&path).unwrap();
        let records: Vec<TelemetryRecord> = content
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();

        assert_eq!(records.len(), 4);
        assert!(matches!(
            &records[0].kind,
            TelemetryKind::TurnCompleted {
                model,
                ttft_ms: Some(15),
                duration_ms: 120,
                prompt_tokens: Some(10),
                completion_tokens: Some(25),
                cost_usd: Some(c),
            } if model == "mock/echo" && (*c - 0.01).abs() < 1e-9
        ));
        assert!(matches!(
            &records[1].kind,
            TelemetryKind::ToolExecuted {
                name,
                duration_ms: 4,
                is_error: false,
            } if name == "read_file"
        ));
        assert!(matches!(
            &records[2].kind,
            TelemetryKind::Compaction {
                before_tokens: 5000,
                after_tokens: 1200,
            }
        ));
        assert!(matches!(
            &records[3].kind,
            TelemetryKind::Error { message } if message == "boom"
        ));

        if let Some(parent) = path.parent() {
            let _ = fs::remove_dir_all(parent);
        }
    }

    #[test]
    fn summary_aggregation_and_tool_error_rate() {
        let sink = TelemetrySink::in_memory();

        for (ttft, dur, pt, ct, cost) in [
            (Some(10), 100, Some(100), Some(50), Some(0.01)),
            (Some(20), 200, Some(200), Some(75), Some(0.02)),
            (Some(30), 300, None, Some(25), None),
            (None, 400, Some(50), None, Some(0.03)),
        ] {
            sink.record(TelemetryKind::TurnCompleted {
                model: "test-model".into(),
                ttft_ms: ttft,
                duration_ms: dur,
                prompt_tokens: pt,
                completion_tokens: ct,
                cost_usd: cost,
            });
        }

        sink.record(TelemetryKind::ToolExecuted {
            name: "read_file".into(),
            duration_ms: 5,
            is_error: false,
        });
        sink.record(TelemetryKind::ToolExecuted {
            name: "edit_file".into(),
            duration_ms: 8,
            is_error: true,
        });
        sink.record(TelemetryKind::ToolExecuted {
            name: "bash".into(),
            duration_ms: 12,
            is_error: false,
        });
        sink.record(TelemetryKind::ToolExecuted {
            name: "search".into(),
            duration_ms: 3,
            is_error: false,
        });
        sink.record(TelemetryKind::Error {
            message: "network timeout".into(),
        });

        let summary = sink.summary();
        assert_eq!(summary.total_turns, 4);
        assert_eq!(summary.ttft_p50_ms, Some(20));
        assert_eq!(summary.ttft_p95_ms, Some(30));
        assert_eq!(summary.latency_p50_ms, Some(200));
        assert_eq!(summary.latency_p95_ms, Some(400));
        assert_eq!(summary.total_prompt_tokens, 350);
        assert_eq!(summary.total_completion_tokens, 150);
        assert!((summary.total_cost_usd - 0.06).abs() < 1e-9);
        assert_eq!(summary.tool_calls, 4);
        assert_eq!(summary.tool_errors, 1);
        assert_eq!(summary.errors, 1);
        assert!((summary.tool_error_rate() - 0.25).abs() < 1e-9);
    }

    #[test]
    fn empty_summary() {
        let sink = TelemetrySink::in_memory();
        let summary = sink.summary();
        assert_eq!(summary.total_turns, 0);
        assert_eq!(summary.ttft_p50_ms, None);
        assert_eq!(summary.ttft_p95_ms, None);
        assert_eq!(summary.latency_p50_ms, None);
        assert_eq!(summary.latency_p95_ms, None);
        assert_eq!(summary.total_prompt_tokens, 0);
        assert_eq!(summary.total_completion_tokens, 0);
        assert_eq!(summary.total_cost_usd, 0.0);
        assert_eq!(summary.tool_calls, 0);
        assert_eq!(summary.tool_errors, 0);
        assert_eq!(summary.errors, 0);
        assert_eq!(summary.tool_error_rate(), 0.0);
    }
}
