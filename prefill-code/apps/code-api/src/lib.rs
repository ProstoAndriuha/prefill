//! Prefill Code API: async cloud coding agent threads powered by `ruy v2`,
//! Agent37 sandboxes and Prefill's shared accounts/Postgres/R2 stack.

use std::{collections::HashMap, net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    extract::State,
    http::StatusCode,
    routing::{any, delete, get, patch, post},
    Router,
};
use prefill_service_config::Config;
use sqlx::{
    postgres::{PgConnectOptions, PgPoolOptions},
    PgPool,
};
use tower_http::trace::TraceLayer;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt, EnvFilter, Layer};

mod accounts;
mod commands;
mod github;
mod github_app;
mod hub;
mod llm_proxy;
mod model_catalog;
mod portals;
mod providers;
mod runner_install;
mod sandbox;
mod terminal;
mod workspace_files;
mod threads;
mod usage;
mod util;
mod vault;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_schema_identifiers() {
        for ok in ["prefill_code", "code", "_c1"] {
            assert!(valid_schema(ok), "{ok}");
        }
        for bad in ["", "Code", "1code", "pg_temp", "a-b", "a\"; DROP"] {
            assert!(!valid_schema(bad), "{bad}");
        }
    }

}
mod service_state;
pub use service_state::*;
mod service_routing;
use service_routing::*;
mod service_runtime;
pub use service_runtime::*;
