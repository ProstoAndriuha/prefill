use super::*;

// On cancellation, let other callers recover promptly. A crashed process is
// recovered by lease expiry even if this best-effort update cannot run.
pub(super) struct Lease {
    pub(super) pool: PgPool,
    pub(super) key: Vec<u8>,
    pub(super) token: Option<Uuid>,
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

pub(in super::super) async fn get<F, Fut>(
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
