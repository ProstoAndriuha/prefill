//! Tests against a real Postgres, for the parts where getting it wrong costs money or data:
//! shared storage limits and billing webhooks. They run when `TEST_DATABASE_URL` is set and are
//! skipped otherwise. Each test gets a schema of its own.

use std::sync::{Arc, Mutex};

use chrono::{Duration, Utc};
use serde_json::json;
use sqlx::{postgres::{PgConnectOptions, PgPoolOptions}, PgPool};
use uuid::Uuid;

use crate::{activity, billing, internal, lapse};

macro_rules! db_or_skip {
    () => {
        match db().await {
            Some(db) => db,
            None => {
                eprintln!("TEST_DATABASE_URL not set; skipped");
                return;
            }
        }
    };
}
mod fixtures;
use fixtures::*;
mod quota_tests;
use quota_tests::*;
mod billing_tests;
use billing_tests::*;
mod cleanup_tests;
use cleanup_tests::*;
mod activity_tests;
use activity_tests::*;
mod subscription_tests;
use subscription_tests::*;
