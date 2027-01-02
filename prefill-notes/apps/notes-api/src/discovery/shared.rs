//! Cross-process cache for public catalog data. PostgreSQL owns the clock, leases,
//! backoff and eviction. No connection is held while a provider is contacted.
use std::{future::Future, time::Duration};

use axum::body::Bytes;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use tokio::time::{sleep, timeout, Instant};
use uuid::Uuid;

use super::{Fault, Kind};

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
mod snapshot;
use snapshot::*;
mod cache;
use cache::*;
mod fetch;
pub(super) use fetch::*;
