//! prefill accounts: one account for every prefill product. Sign-up, sign-in, sessions,
//! recovery, email changes and devices. Zero-knowledge: it stores the password-derived
//! auth hash, wrapped keys and public keys only. Plans, billing and each product's data
//! stay in that product's own service, which asks this one who is signed in.

use prefill_service_config::Config;

mod account;
mod activity;
mod auth;
mod billing;
mod compute_cycle;
mod internal;
mod lapse;
mod observe;
mod mail;
mod recovery;
mod util;
#[cfg(test)]
mod db_tests;

use std::{net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    extract::State,
    http::StatusCode,
    routing::{get, post},
    Router,
};
use sqlx::{
    postgres::{PgConnectOptions, PgPoolOptions},
    PgPool,
};
use tower_http::trace::TraceLayer;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt, EnvFilter, Layer};
use util::RateLimiter;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loops_requires_templates_and_takes_precedence_until_rollback() {
        let mut config = Config::from_env();
        config.set("RESEND_API_KEY", "fixture".into());
        config.set("MAIL_FROM", "test@example.org".into());
        config.set("LOOPS_API_KEY", "fixture".into());
        config.set("LOOPS_VERIFY_ID", String::new());
        assert!(mail_config(&config, true).is_err());
        for name in ["LOOPS_VERIFY_ID", "LOOPS_CHANGE_ID", "LOOPS_NOTICE_ID", "LOOPS_WELCOME_ID"] {
            config.set(name, name.to_owned());
        }
        assert!(matches!(mail_config(&config, true).unwrap(), mail::Mailer::Loops(_)));
        assert!(matches!(mail_config(&config, false).unwrap(), mail::Mailer::Log));
        config.set("LOOPS_API_KEY", String::new());
        assert!(matches!(mail_config(&config, true).unwrap(), mail::Mailer::Resend { .. }));
    }

    #[test]
    fn schema_names() {
        for ok in ["prefill_accounts", "accounts", "_x1"] {
            assert!(valid_schema(ok), "{ok}");
        }
        for bad in ["", "Notes", "1notes", "pg_temp", "a-b", "a\"; DROP", "public.x"] {
            assert!(!valid_schema(bad), "{bad}");
        }
    }
}
mod service_state;
pub use service_state::*;
mod service_routing;
pub(crate) use service_routing::*;
mod service_runtime;
pub use service_runtime::*;
