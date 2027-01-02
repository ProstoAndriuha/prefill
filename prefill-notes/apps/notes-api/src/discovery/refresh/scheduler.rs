use super::*;

/// Start on Drive replicas only. Disabling downloads still permits version propagation.
pub fn start(pool: PgPool, providers: Providers, enabled: bool) {
    let client = match Client::builder()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(WORK_TIMEOUT)
        .user_agent("Prefill-Books-Catalog/1.0")
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            tracing::error!(%error, "Could not initialize catalog refresh client");
            return;
        }
    };
    prefill_service_config::spawn(async move {
        let mut interval = tokio::time::interval(POLL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            if let Err(error) = reload(&pool, &providers).await {
                tracing::warn!(%error, "Could not reload Gutenberg catalog");
                // A damaged published snapshot must not prevent a future lease
                // owner from replacing it. Database outages also fail claim().
            }
            if !enabled {
                continue;
            }
            match claim(&pool).await {
                Ok(Some(token)) => {
                    // Reject a large unexplained decrease, even for otherwise valid archives.
                    // Only use the validated in-memory count. A damaged database
                    // snapshot may carry an incorrect count as well as bad bytes.
                    let baseline_count = providers.catalog_count();
                    let minimum = MIN_RECORDS.max(baseline_count.saturating_mul(80) / 100);
                    let previous_latest = providers.catalog_latest_issued();
                    let pool = pool.clone();
                    let client = client.clone();
                    prefill_service_config::spawn(async move {
                        let _ =
                            run_claimed(&pool, &client, SOURCE, token, minimum, previous_latest)
                                .await;
                    });
                }
                Ok(None) => {}
                Err(error) => tracing::warn!(%error, "Could not acquire catalog refresh lease"),
            }
        }
    });
}
