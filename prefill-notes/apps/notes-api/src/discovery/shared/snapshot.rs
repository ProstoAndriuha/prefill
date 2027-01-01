use super::*;

pub(super) const MAX_ENTRIES: i64 = 2048;

pub(super) const MAX_BYTES: i64 = 512 * 1024 * 1024;

pub(super) const CACHE_LOCK: i64 = 0x5042464341434845;

pub(super) const FETCH_TIMEOUT: Duration = Duration::from_secs(55);

pub(super) const WAIT_TIMEOUT: Duration = Duration::from_secs(75);

pub(super) const DB_TIMEOUT: Duration = Duration::from_secs(10);

// The lease exceeds the fetch deadline, including time to publish the result.
pub(super) const LEASE_SECONDS: i64 = 70;

pub(super) fn digest(key: &str) -> Vec<u8> {
    let mut hash = Sha256::new();
    hash.update(b"prefill:book-discovery:v1\0");
    hash.update(key.as_bytes());
    hash.finalize().to_vec()
}

pub(super) async fn bounded<T>(work: impl Future<Output = Result<T, Fault>>) -> Result<T, Fault> {
    timeout(DB_TIMEOUT, work)
        .await
        .map_err(|_| Fault::unavailable())?
}

pub(super) fn db_fault(_: sqlx::Error) -> Fault {
    Fault::unavailable()
}

pub(super) fn restore_fault(status: Option<i32>, retry: i64) -> Fault {
    match status {
        Some(400) => Fault::invalid(),
        Some(404) => Fault::missing(),
        Some(429) => Fault::limited(retry.max(1) as u64),
        Some(502) => Fault::upstream(),
        _ => Fault::unavailable(),
    }
}

pub(super) enum Snapshot {
    Fresh(Bytes),
    Stale(Bytes),
    Failed(Fault),
    Busy,
    Claim,
}

pub(super) async fn snapshot(pool: &PgPool, key: &[u8]) -> Result<Snapshot, Fault> {
    let row: Option<(String, Option<Vec<u8>>, Option<i32>, Option<i64>)> = sqlx::query_as(
        r#"WITH n AS (SELECT clock_timestamp() AS t)
           SELECT CASE
                    WHEN fresh_until > n.t AND payload IS NOT NULL THEN 'fresh'
                    WHEN retry_until > n.t THEN 'failed'
                    WHEN lease_until > n.t THEN 'busy'
                    ELSE 'claim'
                  END,
                  CASE
                    WHEN fresh_until > n.t OR
                         (stale_until > n.t AND
                          (lease_until > n.t OR
                           (retry_until > n.t AND failure_status IN (429, 502, 503))))
                    THEN payload
                  END,
                  failure_status,
                  ceil(extract(epoch FROM (retry_until - n.t)))::bigint
             FROM book_discovery_cache, n WHERE cache_key = $1"#,
    )
    .bind(key)
    .fetch_optional(pool)
    .await
    .map_err(db_fault)?;
    Ok(match row {
        None => Snapshot::Claim,
        Some((phase, payload, status, retry)) => match phase.as_str() {
            "fresh" => Snapshot::Fresh(Bytes::from(payload.ok_or_else(Fault::unavailable)?)),
            "failed" => match payload {
                Some(bytes) => Snapshot::Stale(Bytes::from(bytes)),
                None => Snapshot::Failed(restore_fault(status, retry.unwrap_or(1))),
            },
            "busy" => match payload {
                Some(bytes) => Snapshot::Stale(Bytes::from(bytes)),
                None => Snapshot::Busy,
            },
            _ => Snapshot::Claim,
        },
    })
}
