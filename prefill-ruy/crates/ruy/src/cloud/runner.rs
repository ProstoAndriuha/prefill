use std::time::Duration;

use tokio::time::sleep;

use crate::cli::CliArgs;
use crate::cloud::daemon::{DaemonOptions, run_session};
use crate::config::Config;
use crate::error::RuyError;

const INITIAL_BACKOFF_SECS: u64 = 1;
const MAX_BACKOFF_SECS: u64 = 30;

/// Runs `ruy runner` with automatic exponential-backoff reconnect for local machines.
pub async fn run(args: &CliArgs) -> Result<u8, RuyError> {
    let opts = DaemonOptions::from_args(args)?;
    let config = match Config::load(args) {
        Ok(cfg) => Some(cfg),
        Err(RuyError::MissingApiKey { .. }) => None,
        Err(err) => return Err(err),
    };

    let mut backoff = INITIAL_BACKOFF_SECS;
    loop {
        match run_session(args, config.clone(), opts.clone()).await {
            Ok(()) => {
                backoff = INITIAL_BACKOFF_SECS;
                eprintln!("ruy runner disconnected; reconnecting in {backoff}s...");
            }
            Err(err) => {
                eprintln!("ruy runner error: {err}; retrying in {backoff}s...");
            }
        }
        tokio::select! {
            _ = sleep(Duration::from_secs(backoff)) => {}
            _ = tokio::signal::ctrl_c() => {
                eprintln!("ruy runner shutting down");
                return Ok(0);
            }
        }
        backoff = next_backoff_secs(backoff);
    }
}

pub fn next_backoff_secs(current: u64) -> u64 {
    (current.saturating_mul(2)).min(MAX_BACKOFF_SECS)
}

#[cfg(test)]
mod tests {
    use super::next_backoff_secs;

    #[test]
    fn backoff_doubles_and_caps_at_thirty_seconds() {
        assert_eq!(next_backoff_secs(1), 2);
        assert_eq!(next_backoff_secs(2), 4);
        assert_eq!(next_backoff_secs(16), 30);
        assert_eq!(next_backoff_secs(30), 30);
    }
}
