#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]

mod cli;
mod cloud;
mod config;
mod config_store;
mod engine;
mod error;
mod headless;
mod image;
mod instructions;
mod metrics;
mod presets;
mod pricing;
mod provider;
mod session;
mod skills;
mod tools;
mod tui;
mod types;

use std::io::{IsTerminal, Read};
use std::process::ExitCode;

use crate::cli::CliArgs;
use crate::config::Config;
use crate::error::RuyError;

fn read_piped_stdin() -> Option<String> {
    if std::io::stdin().is_terminal() {
        return None;
    }
    let mut buf = String::new();
    let _ = std::io::stdin().read_to_string(&mut buf);
    let trimmed = buf.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

fn run() -> Result<ExitCode, RuyError> {
    let args = CliArgs::parse_from(std::env::args().skip(1))?;

    if args.version {
        println!("ruy {}", env!("CARGO_PKG_VERSION"));
        return Ok(ExitCode::SUCCESS);
    }

    if args.help {
        println!("{}", CliArgs::usage());
        return Ok(ExitCode::SUCCESS);
    }

    if args.daemon {
        return Ok(ExitCode::from(cloud::run_daemon(&args)?));
    }

    if args.runner {
        return Ok(ExitCode::from(cloud::run_runner(&args)?));
    }

    let piped = read_piped_stdin();
    let headless_prompt = match (&args.prompt, piped) {
        (Some(p), Some(stdin)) => Some(format!("{stdin}\n\n{p}")),
        (Some(p), None) => Some(p.clone()),
        (None, Some(stdin)) => Some(stdin),
        (None, None) => None,
    };

    let code = if let Some(prompt) = headless_prompt {
        let config = Config::load(&args)?;
        headless::run_headless(&args, &config, &prompt)?
    } else {
        let config = match Config::load(&args) {
            Ok(cfg) => Some(cfg),
            Err(RuyError::MissingApiKey { .. }) => None,
            Err(err) => return Err(err),
        };
        tui::run_tui(&args, config.as_ref())?
    };
    Ok(ExitCode::from(code))
}

fn main() -> ExitCode {
    match run() {
        Ok(code) => code,
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}
