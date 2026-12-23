//! Cross-process cache for public catalog data. PostgreSQL owns the clock, leases,
//! backoff and eviction. No connection is held while a provider is contacted.
use std::{future::Future, time::Duration};

use axum::body::Bytes;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use tokio::time::{sleep, timeout, Instant};
use uuid::Uuid;

use super::{Fault, Kind};

const MAX_ENTRIES: i64 = 2048;
const MAX_BYTES: i64 = 512 * 1024 * 1024;
const CACHE_LOCK: i64 = 0x5042464341434845;
const FETCH_TIMEOUT: Duration = Duration::from_secs(55);
const WAIT_TIMEOUT: Duration = Duration::from_secs(75);
const DB_TIMEOUT: Duration = Duration::from_secs(10);
// The lease exceeds the fetch deadline, including time to publish the result.
const LEASE_SECONDS: i64 = 70;

fn digest(key: &str) -> Vec<u8> {
    let mut hash = Sha256::new();
    hash.update(b"prefill:book-discovery:v1\0");
    hash.update(key.as_bytes());
    hash.finalize().to_vec()
}

async fn bounded<T>(work: impl Future<Output = Result<T, Fault>>) -> Result<T, Fault> {
    timeout(DB_TIMEOUT, work)
        .await
        .map_err(|_| Fault::unavailable())?
}

fn db_fault(_: sqlx::Error) -> Fault {
    Fault::unavailable()
}

fn restore_fault(status: Option<i32>, retry: i64) -> Fault {
    match status {
        Some(400) => Fault::invalid(),
        Some(404) => Fault::missing(),
        Some(429) => Fault::limited(retry.max(1) as u64),
        Some(502) => Fault::upstream(),
        _ => Fault::unavailable(),
    }
}

enum Snapshot {
    Fresh(Bytes),
    Stale(Bytes),
    Failed(Fault),
    Busy,
    Claim,
}

async fn snapshot(pool: &PgPool, key: &[u8]) -> Result<Snapshot, Fault> {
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

// Serialize capacity decisions across instances. Only short DB transactions take
// this lock; readers and upstream requests never do.
async fn lock(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>) -> Result<(), Fault> {
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(CACHE_LOCK)
        .execute(&mut **tx)
        .await
        .map_err(db_fault)?;
    Ok(())
}

async fn trim(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, except: &[u8]) -> Result<(), Fault> {
    trim_to(tx, except, MAX_ENTRIES, MAX_BYTES).await
}

async fn trim_to(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    except: &[u8],
    max_entries: i64,
    max_bytes: i64,
) -> Result<(), Fault> {
    loop {
        let (count, bytes): (i64, i64) = sqlx::query_as(
            "SELECT count(*)::bigint, coalesce(sum(payload_bytes), 0)::bigint FROM book_discovery_cache",
        )
        .fetch_one(&mut **tx)
        .await
        .map_err(db_fault)?;
        if count <= max_entries && bytes <= max_bytes {
            return Ok(());
        }
        // Evict only as many old entries as needed. Deleting a fixed batch
        // would discard many large books when just one exceeds the budget.
        let deleted = sqlx::query(
            r#"WITH candidates AS (
                 SELECT cache_key, payload_bytes,
                        row_number() OVER (ORDER BY touched_at, cache_key) AS position,
                        sum(payload_bytes) OVER (
                            ORDER BY touched_at, cache_key ROWS UNBOUNDED PRECEDING
                        ) AS accumulated
                   FROM book_discovery_cache
                  WHERE cache_key <> $1
                    AND (lease_until IS NULL OR lease_until <= clock_timestamp())
               )
               DELETE FROM book_discovery_cache WHERE cache_key IN (
                 SELECT cache_key FROM candidates
                  WHERE position <= $2 OR accumulated - payload_bytes < $3
               )"#,
        )
        .bind(except)
        .bind((count - max_entries).max(0))
        .bind((bytes - max_bytes).max(0))
        .execute(&mut **tx)
        .await
        .map_err(db_fault)?
        .rows_affected();
        if deleted == 0 {
            return Err(Fault::unavailable());
        }
    }
}

async fn claim(pool: &PgPool, key: &[u8], token: Uuid) -> Result<bool, Fault> {
    let mut tx = pool.begin().await.map_err(db_fault)?;
    lock(&mut tx).await?;
    // Expired entries are removed even if the cache is below its capacity.
    sqlx::query(
        r#"DELETE FROM book_discovery_cache
            WHERE (stale_until <= clock_timestamp() OR
                   touched_at <= clock_timestamp() - interval '8 days')
              AND (retry_until IS NULL OR retry_until <= clock_timestamp())
              AND (lease_until IS NULL OR lease_until <= clock_timestamp())"#,
    )
    .execute(&mut *tx)
    .await
    .map_err(db_fault)?;
    sqlx::query("INSERT INTO book_discovery_cache (cache_key) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(key)
        .execute(&mut *tx)
        .await
        .map_err(db_fault)?;
    let claimed = sqlx::query(
        r#"UPDATE book_discovery_cache
              SET payload = CASE WHEN lease_token IS NOT NULL THEN NULL ELSE payload END,
                  payload_bytes = CASE WHEN lease_token IS NOT NULL THEN 0 ELSE payload_bytes END,
                  stale_until = CASE WHEN lease_token IS NOT NULL THEN NULL ELSE stale_until END,
                  lease_token = $2, lease_until = clock_timestamp() + $3 * interval '1 second',
                  touched_at = clock_timestamp()
            WHERE cache_key = $1
              AND (fresh_until IS NULL OR fresh_until <= clock_timestamp())
              AND (retry_until IS NULL OR retry_until <= clock_timestamp())
              AND (lease_until IS NULL OR lease_until <= clock_timestamp())"#,
    )
    .bind(key)
    .bind(token)
    .bind(LEASE_SECONDS)
    .execute(&mut *tx)
    .await
    .map_err(db_fault)?
    .rows_affected()
        == 1;
    trim(&mut tx, key).await?;
    tx.commit().await.map_err(db_fault)?;
    Ok(claimed)
}

async fn publish(
    pool: &PgPool,
    key: &[u8],
    token: Uuid,
    kind: Kind,
    result: Result<&[u8], Fault>,
) -> Result<(), Fault> {
    let mut tx = pool.begin().await.map_err(db_fault)?;
    lock(&mut tx).await?;
    let updated = match result {
        Ok(bytes) => {
            let (fresh, stale, _) = kind.limits();
            sqlx::query(
                r#"UPDATE book_discovery_cache
                      SET payload = $3, payload_bytes = $4,
                          fresh_until = clock_timestamp() + $5 * interval '1 second',
                          stale_until = clock_timestamp() + $6 * interval '1 second',
                          failure_status = NULL, retry_until = NULL,
                          lease_token = NULL, lease_until = NULL, touched_at = clock_timestamp()
                    WHERE cache_key = $1 AND lease_token = $2 AND lease_until > clock_timestamp()"#,
            )
            .bind(key)
            .bind(token)
            .bind(bytes)
            .bind(bytes.len() as i32)
            .bind(fresh.as_secs() as i64)
            .bind((fresh + stale).as_secs() as i64)
            .execute(&mut *tx)
            .await
            .map_err(db_fault)?
            .rows_affected()
        }
        Err(fault) => {
            let delay = match fault.status.as_u16() {
                400 => 60,
                404 => 300,
                _ => fault.retry.clamp(1, 3600),
            };
            sqlx::query(
                r#"UPDATE book_discovery_cache
                      SET payload = CASE WHEN $4 THEN payload ELSE NULL END,
                          payload_bytes = CASE WHEN $4 THEN payload_bytes ELSE 0 END,
                          fresh_until = NULL,
                          stale_until = CASE WHEN $4 THEN stale_until ELSE NULL END,
                          failure_status = $3,
                          retry_until = clock_timestamp() + $5 * interval '1 second',
                          lease_token = NULL, lease_until = NULL, touched_at = clock_timestamp()
                    WHERE cache_key = $1 AND lease_token = $2 AND lease_until > clock_timestamp()"#,
            )
            .bind(key)
            .bind(token)
            .bind(fault.status.as_u16() as i32)
            .bind(fault.can_use_stale())
            .bind(delay as i64)
            .execute(&mut *tx)
            .await
            .map_err(db_fault)?
            .rows_affected()
        }
    };
    if updated != 1 {
        return Err(Fault::unavailable());
    }
    trim(&mut tx, key).await?;
    tx.commit().await.map_err(db_fault)
}

// On cancellation, let other callers recover promptly. A crashed process is
// recovered by lease expiry even if this best-effort update cannot run.
struct Lease {
    pool: PgPool,
    key: Vec<u8>,
    token: Option<Uuid>,
}

impl Drop for Lease {
    fn drop(&mut self) {
        if let Some(token) = self.token {
            let pool = self.pool.clone();
            let key = self.key.clone();
            tokio::spawn(async move {
                let _ = timeout(
                    DB_TIMEOUT,
                    sqlx::query(
                        r#"UPDATE book_discovery_cache
                              SET lease_token = NULL, lease_until = NULL,
                                  failure_status = 503, retry_until = clock_timestamp() + interval '2 seconds'
                            WHERE cache_key = $1 AND lease_token = $2"#,
                    )
                    .bind(key)
                    .bind(token)
                    .execute(&pool),
                )
                .await;
            });
        }
    }
}

pub(super) async fn get<F, Fut>(
    pool: &PgPool,
    key: &str,
    kind: Kind,
    fetch: F,
) -> Result<(Bytes, &'static str), Fault>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = Result<Vec<u8>, Fault>>,
{
    let key = digest(key);
    let started = Instant::now();
    let mut delay = Duration::from_millis(150);
    loop {
        match bounded(snapshot(pool, &key)).await? {
            Snapshot::Fresh(bytes) => return Ok((bytes, "hit")),
            Snapshot::Stale(bytes) => return Ok((bytes, "stale")),
            Snapshot::Failed(fault) => return Err(fault),
            Snapshot::Busy => {}
            Snapshot::Claim => {
                let token = Uuid::new_v4();
                if bounded(claim(pool, &key, token)).await? {
                    let mut lease = Lease {
                        pool: pool.clone(),
                        key: key.clone(),
                        token: Some(token),
                    };
                    let result = timeout(FETCH_TIMEOUT, fetch())
                        .await
                        .unwrap_or_else(|_| Err(Fault::upstream()))
                        .and_then(|bytes| {
                            if kind.valid(&bytes) {
                                Ok(bytes)
                            } else {
                                Err(Fault::upstream())
                            }
                        });
                    let publish_result = match &result {
                        Ok(bytes) => Ok(bytes.as_slice()),
                        Err(fault) => Err(*fault),
                    };
                    bounded(publish(pool, &key, token, kind, publish_result)).await?;
                    lease.token = None;
                    return match result {
                        Ok(bytes) => Ok((Bytes::from(bytes), "miss")),
                        Err(fault) => match bounded(snapshot(pool, &key)).await? {
                            Snapshot::Stale(bytes) => Ok((bytes, "stale")),
                            _ => Err(fault),
                        },
                    };
                }
            }
        }
        if started.elapsed() >= WAIT_TIMEOUT {
            return Err(Fault::unavailable());
        }
        sleep(delay).await;
        delay = (delay * 2).min(Duration::from_secs(1));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_domain_separated_and_do_not_contain_query_text() {
        let key = digest("search:private phrase");
        assert_eq!(key.len(), 32);
        assert_eq!(key, digest("search:private phrase"));
        assert_ne!(key, digest("search:other phrase"));
        assert!(!key.windows(7).any(|part| part == b"private"));
    }

    #[test]
    fn restores_only_known_faults() {
        assert_eq!(restore_fault(Some(429), 15).retry, 15);
        assert_eq!(
            restore_fault(Some(404), 20).status,
            axum::http::StatusCode::NOT_FOUND
        );
        assert_eq!(
            restore_fault(Some(999), 20).status,
            axum::http::StatusCode::SERVICE_UNAVAILABLE
        );
    }

    // Run against a disposable PostgreSQL database with
    // PREFILL_DISCOVERY_TEST_DATABASE_URL set. Each run uses its own schema.
    #[tokio::test]
    #[ignore = "requires a PostgreSQL test database"]
    async fn postgres_shared_leases_stale_and_eviction() {
        use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
        use std::{
            str::FromStr,
            sync::atomic::{AtomicUsize, Ordering},
        };

        let url = std::env::var("PREFILL_DISCOVERY_TEST_DATABASE_URL").expect("test database URL");
        let admin = PgPoolOptions::new()
            .max_connections(1)
            .connect(&url)
            .await
            .unwrap();
        let schema = format!("book_cache_test_{}", Uuid::new_v4().simple());
        sqlx::query(sqlx::AssertSqlSafe(format!("CREATE SCHEMA {schema}")))
            .execute(&admin)
            .await
            .unwrap();
        let options = PgConnectOptions::from_str(&url)
            .unwrap()
            .options([("search_path", schema.as_str())]);
        let a = PgPoolOptions::new()
            .max_connections(2)
            .connect_with(options.clone())
            .await
            .unwrap();
        let b = PgPoolOptions::new()
            .max_connections(2)
            .connect_with(options)
            .await
            .unwrap();
        let check = tokio::spawn(async move {
            sqlx::raw_sql(include_str!("../../migrations/0016_discovery_cache.sql"))
                .execute(&a).await.unwrap();
            let calls = AtomicUsize::new(0);
            let fetch = || async {
                calls.fetch_add(1, Ordering::SeqCst);
                sleep(Duration::from_millis(100)).await;
                Ok(b"{\"books\":[]}".to_vec())
            };
            let (one, two) = tokio::join!(
                get(&a, "search:shared", Kind::Search, fetch),
                get(&b, "search:shared", Kind::Search, fetch),
            );
            let (one, two) = (one.unwrap(), two.unwrap());
            assert_eq!(one.0, two.0);
            assert!(matches!((one.1, two.1), ("miss", "hit") | ("hit", "miss")));
            assert_eq!(calls.load(Ordering::SeqCst), 1);

            let key = digest("search:shared");
            sqlx::query("UPDATE book_discovery_cache SET fresh_until = clock_timestamp() - interval '1 second' WHERE cache_key = $1")
                .bind(&key).execute(&a).await.unwrap();
            let stale = get(&b, "search:shared", Kind::Search, || async { Err(Fault::upstream()) }).await.unwrap();
            assert_eq!(stale.1, "stale");
            assert_eq!(get(&a, "search:shared", Kind::Search, || async { panic!("backoff must suppress fetch") }).await.unwrap().1, "stale");

            sqlx::query("UPDATE book_discovery_cache SET retry_until = clock_timestamp() - interval '1 second' WHERE cache_key = $1")
                .bind(&key).execute(&a).await.unwrap();
            let gone = get(&a, "search:shared", Kind::Search, || async { Err(Fault::missing()) }).await;
            assert_eq!(gone.unwrap_err().status, axum::http::StatusCode::NOT_FOUND);
            let gone = get(&b, "search:shared", Kind::Search, || async { panic!("negative cache must suppress fetch") }).await;
            assert_eq!(gone.unwrap_err().status, axum::http::StatusCode::NOT_FOUND);
            let bytes: Option<Vec<u8>> = sqlx::query_scalar("SELECT payload FROM book_discovery_cache WHERE cache_key = $1")
                .bind(&key).fetch_one(&a).await.unwrap();
            assert!(bytes.is_none());

            // A crashed lease may be reclaimed, but its old stale bytes cannot resurface.
            let abandoned = digest("search:abandoned");
            let old_token = Uuid::new_v4();
            sqlx::query("INSERT INTO book_discovery_cache (cache_key, payload, payload_bytes, stale_until, lease_token, lease_until) VALUES ($1, $2, 3, clock_timestamp() + interval '1 day', $3, clock_timestamp() - interval '1 second')")
                .bind(&abandoned).bind(&b"old"[..]).bind(old_token).execute(&a).await.unwrap();
            let token = Uuid::new_v4();
            assert!(claim(&b, &abandoned, token).await.unwrap());
            assert!(publish(&a, &abandoned, old_token, Kind::Search, Ok(b"old")).await.is_err());
            assert!(matches!(snapshot(&a, &abandoned).await.unwrap(), Snapshot::Busy));
            publish(&b, &abandoned, token, Kind::Search, Err(Fault::missing())).await.unwrap();

            // Cancelling a fetch releases the lease and leaves a short backoff.
            let (started, ready) = tokio::sync::oneshot::channel();
            let pool = a.clone();
            let worker = tokio::spawn(async move {
                get(&pool, "search:cancel", Kind::Search, || async {
                    let _ = started.send(());
                    std::future::pending::<Result<Vec<u8>, Fault>>().await
                }).await
            });
            ready.await.unwrap();
            worker.abort();
            let _ = worker.await;
            let cancelled = digest("search:cancel");
            let mut released = false;
            for _ in 0..100 {
                if matches!(snapshot(&b, &cancelled).await.unwrap(), Snapshot::Failed(_)) {
                    released = true;
                    break;
                }
                sleep(Duration::from_millis(10)).await;
            }
            assert!(released);

            // Even an adversarial number of distinct misses stays bounded.
            sqlx::query("INSERT INTO book_discovery_cache (cache_key) SELECT decode(lpad(to_hex(n), 64, '0'), 'hex') FROM generate_series(1, 2050) n ON CONFLICT DO NOTHING")
                .execute(&a).await.unwrap();
            assert!(claim(&a, &digest("search:bounded"), Uuid::new_v4()).await.unwrap());
            let (count, size): (i64, i64) = sqlx::query_as("SELECT count(*)::bigint, coalesce(sum(payload_bytes), 0)::bigint FROM book_discovery_cache")
                .fetch_one(&b).await.unwrap();
            assert!(count <= MAX_ENTRIES && size <= MAX_BYTES);

            // Byte pressure evicts just the oldest entries needed to fit.
            sqlx::query("TRUNCATE book_discovery_cache").execute(&a).await.unwrap();
            sqlx::query("INSERT INTO book_discovery_cache (cache_key, payload, payload_bytes, touched_at)
                         SELECT decode(lpad(to_hex(n), 64, '0'), 'hex'), 'abcd'::bytea, 4,
                                clock_timestamp() + n * interval '1 second'
                         FROM generate_series(1, 4) n")
                .execute(&a).await.unwrap();
            let keep = hex_key_for_test(4);
            let mut tx = a.begin().await.unwrap();
            lock(&mut tx).await.unwrap();
            trim_to(&mut tx, &keep, 4, 12).await.unwrap();
            tx.commit().await.unwrap();
            let (count, size): (i64, i64) = sqlx::query_as("SELECT count(*)::bigint, coalesce(sum(payload_bytes), 0)::bigint FROM book_discovery_cache")
                .fetch_one(&b).await.unwrap();
            assert_eq!((count, size), (3, 12));
            let oldest_exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM book_discovery_cache WHERE cache_key = $1)")
                .bind(hex_key_for_test(1)).fetch_one(&b).await.unwrap();
            assert!(!oldest_exists);
            a.close().await;
            b.close().await;
        }).await;
        sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
            .execute(&admin)
            .await
            .unwrap();
        admin.close().await;
        check.unwrap();
    }

    fn hex_key_for_test(n: u8) -> Vec<u8> {
        let mut key = vec![0; 32];
        key[31] = n;
        key
    }
}
