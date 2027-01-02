use super::*;

/// Take the reminders that are due, mark them sent, and push to each person's devices.
/// Returns how many people were reminded.
pub async fn send_due(state: &AppState) -> anyhow::Result<usize> {
    let send = state
        .push
        .as_ref()
        .map(|push| move |user| async move { push_user(state, push, user).await.map(|r| r.sent) });
    send_due_with(&state.db, send).await
}

pub(in super::super) async fn send_due_with<F, Fut>(db: &sqlx::PgPool, send: Option<F>) -> anyhow::Result<usize>
where
    F: Fn(Uuid) -> Fut,
    Fut: std::future::Future<Output = anyhow::Result<usize>>,
{
    let Some(send) = send else { return Ok(0) };
    let cutoff = Utc::now() - TOO_LATE;
    // Claim fresh reminders first so an outage backlog cannot delay delivery.
    let due: Vec<(Uuid, DateTime<Utc>)> = sqlx::query_as(
        "UPDATE reminders SET sent_at = now()
         WHERE (user_id, record_id) IN (
             SELECT user_id, record_id FROM reminders
             WHERE sent_at IS NULL AND fire_at <= now()
             ORDER BY (fire_at < $1), fire_at LIMIT 1000 FOR UPDATE SKIP LOCKED)
         RETURNING user_id, fire_at",
    )
    .bind(cutoff)
    .fetch_all(db)
    .await?;
    let mut people: HashMap<Uuid, usize> = HashMap::new();
    for (user, at) in due {
        if at >= cutoff {
            *people.entry(user).or_default() += 1;
        }
    }
    for user in people.keys() {
        send(*user).await?;
    }
    sqlx::query("DELETE FROM reminders WHERE sent_at < now() - interval '7 days'")
        .execute(db)
        .await?;
    Ok(people.len())
}

/// Deliver pushes across `endpoints`, updating timestamps only on accepted deliveries and
/// deleting only permanently expired endpoints (404/410). Transient/provider rejections leave the
/// subscription intact without updating `last_sent_at`.
pub(super) async fn deliver_to_endpoints<S, SFut, M, MFut, D, DFut>(
    endpoints: Vec<String>,
    mut send_one: S,
    mut mark_sent: M,
    mut delete_expired: D,
) -> anyhow::Result<Sent>
where
    S: FnMut(String) -> SFut,
    SFut: std::future::Future<Output = Result<PushOutcome, reqwest::Error>>,
    M: FnMut(String) -> MFut,
    MFut: std::future::Future<Output = anyhow::Result<()>>,
    D: FnMut(String) -> DFut,
    DFut: std::future::Future<Output = anyhow::Result<()>>,
{
    let mut report = Sent::default();
    for endpoint in endpoints {
        report.attempted += 1;
        match send_one(endpoint.clone()).await {
            Ok(PushOutcome::Accepted) => {
                report.sent += 1;
                mark_sent(endpoint).await?;
            }
            Ok(PushOutcome::Expired) => {
                report.expired += 1;
                delete_expired(endpoint).await?;
            }
            Ok(PushOutcome::Rejected(code)) => {
                report.failed += 1;
                tracing::warn!(status = code, "push rejected by provider");
            }
            Err(e) => {
                report.failed += 1;
                tracing::warn!(error = %e.without_url(), "push failed");
            }
        }
    }
    Ok(report)
}

/// Push to each of a person's devices that isn't paused. Returns delivery counts without URLs.
pub(super) async fn push_user(state: &AppState, push: &Push, user: Uuid) -> anyhow::Result<Sent> {
    let endpoints: Vec<String> = sqlx::query_scalar("SELECT endpoint FROM push_subscriptions WHERE user_id = $1 AND NOT paused")
        .bind(user)
        .fetch_all(&state.db)
        .await?;
    deliver_to_endpoints(
        endpoints,
        |endpoint| async move { push.send(&endpoint).await },
        |endpoint| async move {
            sqlx::query("UPDATE push_subscriptions SET last_sent_at = now() WHERE endpoint = $1")
                .bind(&endpoint)
                .execute(&state.db)
                .await?;
            Ok(())
        },
        |endpoint| async move {
            sqlx::query("DELETE FROM push_subscriptions WHERE endpoint = $1")
                .bind(&endpoint)
                .execute(&state.db)
                .await?;
            Ok(())
        },
    )
    .await
}

pub fn spawn_sender(state: AppState) {
    prefill_service_config::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(30));
        loop {
            tick.tick().await;
            match send_due(&state).await {
                Ok(0) => {}
                Ok(n) => tracing::info!(people = n, "sent reminders"),
                Err(e) => tracing::error!(error = %e, "sending reminders failed"),
            }
        }
    });
}

/// `tasks-api vapid-keys`: make a new VAPID key pair for `VAPID_PRIVATE_KEY`.
pub fn print_new_keys() {
    let key = SigningKey::random(&mut rand_core::OsRng);
    println!("VAPID_PRIVATE_KEY={}", URL_SAFE_NO_PAD.encode(key.to_bytes()));
    println!("# public key: {}", URL_SAFE_NO_PAD.encode(key.verifying_key().to_encoded_point(false).as_bytes()));
}
