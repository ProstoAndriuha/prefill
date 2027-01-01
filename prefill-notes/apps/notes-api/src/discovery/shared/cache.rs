use super::*;

// Serialize capacity decisions across instances. Only short DB transactions take
// this lock; readers and upstream requests never do.
pub(super) async fn lock(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>) -> Result<(), Fault> {
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(CACHE_LOCK)
        .execute(&mut **tx)
        .await
        .map_err(db_fault)?;
    Ok(())
}

pub(super) async fn trim(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, except: &[u8]) -> Result<(), Fault> {
    trim_to(tx, except, MAX_ENTRIES, MAX_BYTES).await
}

pub(super) async fn trim_to(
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

pub(super) async fn claim(pool: &PgPool, key: &[u8], token: Uuid) -> Result<bool, Fault> {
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

pub(super) async fn publish(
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
