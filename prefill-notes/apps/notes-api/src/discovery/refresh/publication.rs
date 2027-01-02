use super::*;

pub(super) async fn claim(pool: &PgPool) -> Result<Option<Uuid>> {
    let token = Uuid::new_v4();
    let claimed: Option<Uuid> = sqlx::query_scalar(
        "UPDATE gutenberg_catalog SET lease_token = $1, lease_until = now() + interval '30 minutes'
         WHERE singleton AND next_refresh_at <= now()
           AND (lease_until IS NULL OR lease_until <= now())
         RETURNING lease_token",
    )
    .bind(token)
    .fetch_optional(pool)
    .await?;
    Ok(claimed)
}

pub(super) async fn publish(pool: &PgPool, token: Uuid, source: &str, publication: Publication) -> Result<()> {
    let result = sqlx::query(
        "UPDATE gutenberg_catalog SET version = $2, index_bytes = $3, source_url = $4,
             source_sha256 = $5, records = $6, published_at = now(),
             next_refresh_at = now() + interval '7 days', failures = 0, last_error = NULL,
             lease_token = NULL, lease_until = NULL
         WHERE singleton AND lease_token = $1 AND lease_until > now()",
    )
    .bind(token)
    .bind(&publication.catalog.version)
    .bind(publication.bytes)
    .bind(source)
    .bind(publication.source_sha256)
    .bind(publication.catalog.count() as i32)
    .execute(pool)
    .await?;
    if result.rows_affected() != 1 {
        bail!("Catalog refresh lease expired");
    }
    Ok(())
}

pub(super) async fn failed(pool: &PgPool, token: Uuid) -> Result<()> {
    let jitter = i32::from(token.as_bytes()[0] % 31);
    sqlx::query(
        "UPDATE gutenberg_catalog
         SET failures = LEAST(failures + 1, 16),
             next_refresh_at = now() + make_interval(secs => LEAST(21600, 300 * (1 << LEAST(failures, 6))) + $2),
             last_error = 'Refresh failed; previous catalog retained',
             lease_token = NULL, lease_until = NULL
         WHERE singleton AND lease_token = $1",
    )
    .bind(token)
    .bind(jitter)
    .execute(pool)
    .await?;
    Ok(())
}

pub(super) async fn run_claimed(
    pool: &PgPool,
    client: &Client,
    source: &str,
    token: Uuid,
    minimum: usize,
    previous_latest: Option<NaiveDate>,
) -> Result<()> {
    let result = async {
        let publication = tokio::time::timeout(WORK_TIMEOUT, build(client, source, minimum))
            .await
            .context("Catalog refresh timed out")??;
        if let Some(previous) = previous_latest {
            let latest = publication
                .catalog
                .latest_issued
                .context("Catalog has no issue dates")?;
            if previous.signed_duration_since(latest).num_days() > 30 {
                bail!("Catalog issue dates have regressed");
            }
        }
        let count = publication.catalog.count();
        publish(pool, token, source, publication).await?;
        tracing::info!(records = count, "Gutenberg catalog published");
        Ok(())
    }
    .await;
    if let Err(ref error) = result {
        tracing::warn!(error = %error, "Gutenberg catalog refresh failed");
        if let Err(error) = failed(pool, token).await {
            tracing::warn!(error = %error, "Could not record catalog refresh failure");
        }
    }
    result
}

pub(super) async fn reload(pool: &PgPool, providers: &Providers) -> Result<()> {
    reload_minimum(pool, providers, MIN_RECORDS).await
}

pub(super) async fn reload_minimum(pool: &PgPool, providers: &Providers, minimum: usize) -> Result<()> {
    let row: Option<(String, Vec<u8>, i32)> = sqlx::query_as(
        "SELECT version, index_bytes, records FROM gutenberg_catalog
         WHERE singleton AND version IS NOT NULL AND version <> $1",
    )
    .bind(providers.catalog_version())
    .fetch_optional(pool)
    .await?;
    if let Some((version, bytes, count)) = row {
        let catalog = tokio::task::spawn_blocking(move || Catalog::decode(&bytes, minimum))
            .await?
            .map_err(anyhow::Error::msg)?;
        if catalog.version != version || catalog.count() != count as usize {
            bail!("Published catalog failed integrity validation");
        }
        providers.install_catalog(catalog);
        tracing::info!(%version, records = count, "Gutenberg catalog reloaded");
    }
    Ok(())
}
