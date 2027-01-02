//! prefill Notes API: encrypted records and files, and the launch waitlist.
//! Zero-knowledge: it stores ciphertext only.
//!
//! Accounts, sign-in, plans, billing and the storage limit belong to the shared prefill account
//! service (sahil0x01/prefill-accounts), which every prefill app uses. Notes asks it who is
//! signed in and reserves storage there before it stores anything.

use prefill_service_config::Config;

mod auth;
mod blobs;
mod discovery;
mod members;
mod observe;
mod records;
mod s3;
mod shares;
mod util;
#[cfg(test)]
mod usage_tests;
mod waitlist;

use std::{net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    extract::{FromRef, State},
    http::StatusCode,
    routing::{get, post, put},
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
    fn schema_names() {
        for ok in ["prefill_notes", "notes", "_x1"] {
            assert!(valid_schema(ok), "{ok}");
        }
        for bad in ["", "Notes", "1notes", "pg_temp", "a-b", "a\"; DROP", "public.x"] {
            assert!(!valid_schema(bad), "{bad}");
        }
    }
}
mod service_database;
pub use service_database::*;
mod service_routing;
use service_routing::*;
mod service_runtime;
pub use service_runtime::*;
