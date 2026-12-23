//! Shared provider pacing, backoff and per-user request limits.
//!
//! Each update is a single SQL statement. PostgreSQL serializes conflicting
//! updates on the scope row, and its clock is shared by every API instance.
use std::{
    sync::atomic::{AtomicUsize, Ordering},
    time::Duration,
};

use axum::http::StatusCode;
use sha2::{Digest, Sha256};
use sqlx::PgPool;

use super::Fault;

const USER_LIMIT: i64 = 240;
const USER_WINDOW_SECS: i64 = 60;
static USER_CALLS: AtomicUsize = AtomicUsize::new(0);

fn db_fault(error: sqlx::Error) -> Fault {
    tracing::error!(error = %error, "discovery limit database operation failed");
    Fault::unavailable()
}

fn scope(provider: &str, class: &str) -> Result<String, Fault> {
    if !matches!(provider, "gutenberg" | "openlibrary" | "standard")
        || !matches!(class, "search" | "file" | "cover")
    {
        return Err(Fault::invalid());
    }
    Ok(format!("provider:{provider}:{class}"))
}

// GitHub search and core requests have separate unauthenticated quotas.
fn quota(provider: &str, class: &str) -> (i64, i64) {
    match (provider, class) {
        ("standard", "search") => (10, 60),
        ("standard", "file") => (60, 3600),
        _ => (i64::MAX / 2, 3600),
    }
}

async fn retry(pool: &PgPool, scope: &str, limit: i64, window_secs: i64) -> Result<Fault, Fault> {
    let seconds: i64 = sqlx::query_scalar(
        "SELECT GREATEST(1, CEIL(EXTRACT(EPOCH FROM (
            GREATEST(blocked_until, next_at,
                CASE WHEN hits >= $2 THEN window_start + $3 * interval '1 second'
                     ELSE '-infinity'::timestamptz END)
            - clock_timestamp()
        ))))::bigint FROM discovery_limits WHERE scope = $1",
    )
    .bind(scope)
    .bind(limit)
    .bind(window_secs as f64)
    .fetch_optional(pool)
    .await
    .map_err(db_fault)?
    .unwrap_or(1);
    Ok(Fault::limited(seconds.max(1) as u64))
}

/// Limit authenticated requests across all API instances.
pub(super) async fn user(pool: &PgPool, user: &str) -> Result<(), Fault> {
    let mut hash = Sha256::new();
    hash.update(b"prefill:book-discovery:user-limit:v1\0");
    hash.update(user.as_bytes());
    let digest = hash
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    let scope = format!("user:{digest}");
    let accepted: Option<i32> = sqlx::query_scalar(
        "INSERT INTO discovery_limits (scope, window_start, hits, next_at, blocked_until)
         VALUES ($1, clock_timestamp(), 1, '-infinity', '-infinity')
         ON CONFLICT (scope) DO UPDATE SET
            window_start = CASE
              WHEN discovery_limits.window_start + interval '60 seconds' <= clock_timestamp()
              THEN clock_timestamp() ELSE discovery_limits.window_start END,
            hits = CASE
              WHEN discovery_limits.window_start + interval '60 seconds' <= clock_timestamp()
              THEN 1 ELSE discovery_limits.hits + 1 END,
            updated_at = clock_timestamp()
         WHERE discovery_limits.window_start + interval '60 seconds' <= clock_timestamp()
            OR discovery_limits.hits < $2
         RETURNING 1",
    )
    .bind(&scope)
    .bind(USER_LIMIT)
    .fetch_optional(pool)
    .await
    .map_err(db_fault)?;

    // Cleanup is infrequent, indexed, and never removes active user windows.
    if USER_CALLS.fetch_add(1, Ordering::Relaxed) % 1024 == 1023 {
        let pool = pool.clone();
        tokio::spawn(async move {
            if let Err(error) = sqlx::query(
                "DELETE FROM discovery_limits
                 WHERE scope LIKE 'user:%' AND updated_at < clock_timestamp() - interval '1 day'",
            )
            .execute(&pool)
            .await
            {
                tracing::warn!(%error, "discovery limit cleanup failed");
            }
        });
    }
    if accepted.is_some() {
        Ok(())
    } else {
        Err(retry(pool, &scope, USER_LIMIT, USER_WINDOW_SECS).await?)
    }
}

/// Reserve an immediate upstream request. Cached responses never call this.
pub(super) async fn enter(pool: &PgPool, provider: &str, class: &str) -> Result<(), Fault> {
    let scope = scope(provider, class)?;
    let (limit, window) = quota(provider, class);
    let accepted: Option<i32> = sqlx::query_scalar(
        "INSERT INTO discovery_limits (scope, window_start, hits, next_at, blocked_until)
         VALUES ($1, clock_timestamp(), 1, clock_timestamp() + interval '1 second', '-infinity')
         ON CONFLICT (scope) DO UPDATE SET
            window_start = CASE
              WHEN discovery_limits.window_start + $2 * interval '1 second' <= clock_timestamp()
              THEN clock_timestamp() ELSE discovery_limits.window_start END,
            hits = CASE
              WHEN discovery_limits.window_start + $2 * interval '1 second' <= clock_timestamp()
              THEN 1 ELSE discovery_limits.hits + 1 END,
            next_at = clock_timestamp() + interval '1 second',
            updated_at = clock_timestamp()
         WHERE discovery_limits.blocked_until <= clock_timestamp()
           AND discovery_limits.next_at <= clock_timestamp()
           AND (discovery_limits.window_start + $2 * interval '1 second' <= clock_timestamp()
                OR discovery_limits.hits < $3)
         RETURNING 1",
    )
    .bind(&scope)
    .bind(window as f64)
    .bind(limit)
    .fetch_optional(pool)
    .await
    .map_err(db_fault)?;
    if accepted.is_some() {
        Ok(())
    } else {
        Err(retry(pool, &scope, limit, window).await?)
    }
}

/// Reserve a cover slot up to 20 seconds ahead. No database connection is held
/// during the wait. Check backoff again after waiting for earlier requests.
pub(super) async fn enter_cover(pool: &PgPool, provider: &str) -> Result<(), Fault> {
    let scope = scope(provider, "cover")?;
    let delay_ms: Option<i64> = sqlx::query_scalar(
        "INSERT INTO discovery_limits (scope, window_start, hits, next_at, blocked_until)
         VALUES ($1, clock_timestamp(), 1, clock_timestamp() + interval '1 second', '-infinity')
         ON CONFLICT (scope) DO UPDATE SET
            hits = discovery_limits.hits + 1,
            next_at = GREATEST(discovery_limits.next_at, clock_timestamp()) + interval '1 second',
            updated_at = clock_timestamp()
         WHERE discovery_limits.blocked_until <= clock_timestamp()
           AND discovery_limits.next_at <= clock_timestamp() + interval '20 seconds'
         RETURNING GREATEST(0, CEIL(EXTRACT(EPOCH FROM (
             next_at - interval '1 second' - clock_timestamp()
         )) * 1000))::bigint",
    )
    .bind(&scope)
    .fetch_optional(pool)
    .await
    .map_err(db_fault)?;
    let Some(delay_ms) = delay_ms else {
        return Err(retry(pool, &scope, i64::MAX / 2, 3600).await?);
    };
    if delay_ms > 0 {
        tokio::time::sleep(Duration::from_millis(delay_ms as u64)).await;
    }
    let blocked: i64 = sqlx::query_scalar(
        "SELECT GREATEST(0, CEIL(EXTRACT(EPOCH FROM (
            blocked_until - clock_timestamp()
         ))))::bigint FROM discovery_limits WHERE scope = $1",
    )
    .bind(&scope)
    .fetch_one(pool)
    .await
    .map_err(db_fault)?;
    if blocked > 0 {
        Err(Fault::limited(blocked as u64))
    } else {
        Ok(())
    }
}

/// Share upstream backoff across instances. Gate rejections must not be
/// passed here: only actual provider failures should extend the backoff.
pub(super) async fn penalize(pool: &PgPool, provider: &str, class: &str, fault: Fault) {
    if !matches!(
        fault.status,
        StatusCode::TOO_MANY_REQUESTS | StatusCode::BAD_GATEWAY | StatusCode::SERVICE_UNAVAILABLE
    ) || fault.retry == 0
    {
        return;
    }
    let Ok(scope) = scope(provider, class) else {
        return;
    };
    if let Err(error) = sqlx::query(
        "INSERT INTO discovery_limits (scope, window_start, hits, next_at, blocked_until)
         VALUES ($1, clock_timestamp(), 0, '-infinity',
                 clock_timestamp() + $2 * interval '1 second')
         ON CONFLICT (scope) DO UPDATE SET
            blocked_until = GREATEST(discovery_limits.blocked_until, EXCLUDED.blocked_until),
            updated_at = clock_timestamp()",
    )
    .bind(&scope)
    .bind(fault.retry as f64)
    .execute(pool)
    .await
    {
        tracing::error!(%error, "could not save discovery provider backoff");
    }
}
