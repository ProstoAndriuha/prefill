//! Storage limits end to end: journal-api against a real Postgres and a stand-in for the shared
//! prefill account service. The stand-in speaks the service's real internal API (the one in
//! sahil0x01/prefill-accounts, through the same `prefill-account` library Journal uses) and keeps
//! the account-wide count by the same rules: growth past the limit is refused with 413, giving
//! back is always allowed, a repeated op id counts once, unverified accounts can't grow.
//!
//! Needs a Postgres: set TEST_DATABASE_URL (each test uses its own schema), e.g.
//! `TEST_DATABASE_URL=postgres://postgres@localhost:5436/postgres cargo test -p journal-api`.
//! Without it these tests are skipped.

use std::{
    collections::HashSet,
    net::SocketAddr,
    sync::{Arc, Mutex},
};

use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use uuid::Uuid;

use prefill_account::Accounts;

use crate::{members, AppState, Limits};

#[path = "../../../../prefill-api/tests/support/upload_cleanup.rs"]
mod upload_cleanup;
mod fixtures;
use fixtures::*;
mod quota;
use quota::*;
mod concurrency;
use concurrency::*;
