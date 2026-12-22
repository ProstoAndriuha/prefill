use std::collections::VecDeque;

use crate::ai::ToolCall;

const DEFAULT_MAX_TURNS: usize = 64;
const DEFAULT_LOOP_THRESHOLD: usize = 3;
const MAX_LOOP_HISTORY: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AgentBudget {
    pub max_turns: usize,
    pub max_total_tokens: Option<u64>,
    pub max_cost_usd: Option<f64>,
}

impl Default for AgentBudget {
    fn default() -> Self {
        Self {
            max_turns: DEFAULT_MAX_TURNS,
            max_total_tokens: None,
            max_cost_usd: None,
        }
    }
}

/// Tracks turn count, cumulative tokens, and cumulative cost against an `AgentBudget`.
#[derive(Debug, Clone)]
pub struct BudgetTracker {
    budget: AgentBudget,
    turns_used: usize,
    total_tokens: u64,
    total_cost_usd: f64,
}

impl BudgetTracker {
    pub fn new(budget: AgentBudget) -> Self {
        Self {
            budget,
            turns_used: 0,
            total_tokens: 0,
            total_cost_usd: 0.0,
        }
    }

    pub fn turns_used(&self) -> usize {
        self.turns_used
    }

    pub fn total_tokens(&self) -> u64 {
        self.total_tokens
    }

    pub fn total_cost_usd(&self) -> f64 {
        self.total_cost_usd
    }

    /// Validates that another LLM turn is within budget, then increments `turns_used`.
    pub fn check_turn(&mut self) -> Result<(), String> {
        if let Some(max_tokens) = self.budget.max_total_tokens
            && self.total_tokens > max_tokens
        {
            return Err(format!(
                "token budget exceeded ({} > {})",
                self.total_tokens, max_tokens
            ));
        }

        if let Some(max_cost) = self.budget.max_cost_usd
            && self.total_cost_usd > max_cost
        {
            return Err(format!(
                "cost budget exceeded (${:.4} > ${:.4})",
                self.total_cost_usd, max_cost
            ));
        }

        if self.turns_used >= self.budget.max_turns {
            return Err(format!(
                "turn budget exceeded (max {} turns)",
                self.budget.max_turns
            ));
        }

        self.turns_used += 1;
        Ok(())
    }

    /// Adds token usage and returns an error if `max_total_tokens` is exceeded.
    pub fn record_usage(
        &mut self,
        prompt_tokens: u64,
        completion_tokens: u64,
    ) -> Result<(), String> {
        self.total_tokens = self
            .total_tokens
            .saturating_add(prompt_tokens)
            .saturating_add(completion_tokens);

        if let Some(max_tokens) = self.budget.max_total_tokens
            && self.total_tokens > max_tokens
        {
            return Err(format!(
                "token budget exceeded ({} > {})",
                self.total_tokens, max_tokens
            ));
        }

        Ok(())
    }

    /// Adds cost in USD and returns an error if `max_cost_usd` is exceeded.
    pub fn record_cost(&mut self, cost_usd: f64) -> Result<(), String> {
        self.total_cost_usd += cost_usd;

        if let Some(max_cost) = self.budget.max_cost_usd
            && self.total_cost_usd > max_cost
        {
            return Err(format!(
                "cost budget exceeded (${:.4} > ${:.4})",
                self.total_cost_usd, max_cost
            ));
        }

        Ok(())
    }
}

/// Detects repeated identical tool calls or short repeating cycles.
#[derive(Debug, Clone)]
pub struct LoopDetector {
    threshold: usize,
    history: VecDeque<(String, String)>,
}

impl Default for LoopDetector {
    fn default() -> Self {
        Self::new(DEFAULT_LOOP_THRESHOLD)
    }
}

impl LoopDetector {
    pub fn new(threshold: usize) -> Self {
        Self {
            threshold: threshold.max(2),
            history: VecDeque::new(),
        }
    }

    pub fn check_and_record(&mut self, call: &ToolCall) -> Result<(), String> {
        let signature = (call.name.clone(), canonicalize_arguments(&call.arguments));
        self.history.push_back(signature);
        if self.history.len() > MAX_LOOP_HISTORY {
            self.history.pop_front();
        }

        let len = self.history.len();
        let max_period = len / self.threshold;
        for period in 1..=max_period {
            let window = period * self.threshold;
            let start = len - window;
            let is_cycle = (0..window).all(|offset| {
                self.history[start + offset] == self.history[len - period + (offset % period)]
            });
            if is_cycle {
                return if period == 1 {
                    Err(format!(
                        "tool '{}' was called {} consecutive times with identical arguments",
                        call.name, self.threshold
                    ))
                } else {
                    Err(format!(
                        "detected repeating tool-call cycle of length {} repeated {} times",
                        period, self.threshold
                    ))
                };
            }
        }

        Ok(())
    }
}

fn canonicalize_arguments(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "{}".to_string();
    }

    match serde_json::from_str::<serde_json::Value>(trimmed) {
        Ok(value) => serde_json::to_string(&value).unwrap_or_else(|_| trimmed.to_string()),
        Err(_) => trimmed.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(name: &str, arguments: &str) -> ToolCall {
        ToolCall {
            id: "id".into(),
            name: name.into(),
            arguments: arguments.into(),
        }
    }

    #[test]
    fn default_budget_uses_64_max_turns() {
        let budget = AgentBudget::default();
        assert_eq!(budget.max_turns, 64);
    }

    #[test]
    fn turn_budget_enforces_max_turns() {
        let mut tracker = BudgetTracker::new(AgentBudget {
            max_turns: 2,
            max_total_tokens: None,
            max_cost_usd: None,
        });

        assert!(tracker.check_turn().is_ok());
        assert!(tracker.check_turn().is_ok());
        let err = tracker.check_turn().unwrap_err();
        assert!(err.contains("turn budget exceeded"));
        assert_eq!(tracker.turns_used(), 2);
    }

    #[test]
    fn token_budget_enforces_max_tokens() {
        let mut tracker = BudgetTracker::new(AgentBudget {
            max_turns: 10,
            max_total_tokens: Some(100),
            max_cost_usd: None,
        });

        assert!(tracker.record_usage(40, 60).is_ok());
        assert_eq!(tracker.total_tokens(), 100);
        let err = tracker.record_usage(1, 0).unwrap_err();
        assert!(err.contains("token budget exceeded"));
        assert!(tracker.check_turn().is_err());
    }

    #[test]
    fn cost_budget_enforces_max_cost() {
        let mut tracker = BudgetTracker::new(AgentBudget {
            max_turns: 10,
            max_total_tokens: None,
            max_cost_usd: Some(0.05),
        });

        assert!(tracker.record_cost(0.03).is_ok());
        let err = tracker.record_cost(0.03).unwrap_err();
        assert!(err.contains("cost budget exceeded"));
        assert!(tracker.check_turn().is_err());
    }

    #[test]
    fn loop_detector_catches_consecutive_identical_calls() {
        let mut detector = LoopDetector::default();
        assert!(detector.check_and_record(&call("ls", r#"{"path":"."}"#)).is_ok());
        assert!(detector.check_and_record(&call("ls", r#"{"path":"."}"#)).is_ok());
        let err = detector
            .check_and_record(&call("ls", r#"{"path":"."}"#))
            .unwrap_err();
        assert!(err.contains("3 consecutive times"));
    }

    #[test]
    fn loop_detector_canonicalizes_json_key_order() {
        let mut detector = LoopDetector::default();
        assert!(detector
            .check_and_record(&call("search", r#"{"a":1,"b":2}"#))
            .is_ok());
        assert!(detector
            .check_and_record(&call("search", r#"{ "b" : 2 , "a" : 1 }"#))
            .is_ok());
        assert!(detector
            .check_and_record(&call("search", r#"{"a":1,"b":2}"#))
            .is_err());
    }

    #[test]
    fn loop_detector_catches_repeating_cycle() {
        let mut detector = LoopDetector::default();
        for _ in 0..2 {
            assert!(detector.check_and_record(&call("a", "{}")).is_ok());
            assert!(detector.check_and_record(&call("b", "{}")).is_ok());
        }
        assert!(detector.check_and_record(&call("a", "{}")).is_ok());
        let err = detector.check_and_record(&call("b", "{}")).unwrap_err();
        assert!(err.contains("repeating tool-call cycle"));
    }
}
