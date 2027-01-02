pub mod daemon;
pub mod files;
pub mod git_ops;
pub mod ports;
pub mod preview;
pub mod protocol;
pub mod runner;
pub mod terminal;
pub mod ws;

use crate::cli::CliArgs;
use crate::error::RuyError;

/// Runs `ruy daemon` in a multi-threaded Tokio runtime.
pub fn run_daemon(args: &CliArgs) -> Result<u8, RuyError> {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|err| RuyError::Config(format!("failed to start async runtime: {err}")))?;

    runtime.block_on(daemon::run(args))
}

/// Runs `ruy runner` (reconnecting local runner) in a multi-threaded Tokio runtime.
pub fn run_runner(args: &CliArgs) -> Result<u8, RuyError> {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|err| RuyError::Config(format!("failed to start async runtime: {err}")))?;

    runtime.block_on(runner::run(args))
}
