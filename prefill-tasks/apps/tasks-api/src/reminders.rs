//! Reminders, sent as Web Push while the app is closed.
//!
//! The browser tells us *when* to remind about a record (and nothing else about it), and which
//! push endpoints belong to the person. At that time we send each endpoint an empty push, signed
//! with our VAPID key (RFC 8292). Empty means there is nothing to encrypt and nothing to leak:
//! the service worker shows a plain "A task is due" and opens the app, which decrypts the rest.

use std::{collections::HashMap, time::Duration};

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::{DateTime, Utc};
use p256::ecdsa::{signature::Signer, Signature, SigningKey};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    AppState,
};

/// More than anyone needs; keeps one account from filling the table.
pub(super) const MAX_REMINDERS: i64 = 5000;
const MAX_DEVICES: i64 = 20;
/// A reminder this late (the server was down) is skipped rather than sent.
const TOO_LATE: chrono::Duration = chrono::Duration::hours(12);

/// Our VAPID key, from `VAPID_PRIVATE_KEY` (32 raw bytes, base64url). Without it reminders are
/// still kept, but nothing is sent.
pub struct Push {
    key: SigningKey,
    /// The uncompressed public key, base64url, as browsers want it for `applicationServerKey`.
    public: String,
    subject: String,
    http: reqwest::Client,
}

/// Outcome of delivering a single Web Push request to a push service.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum PushOutcome {
    /// Push service accepted the message (2xx).
    Accepted,
    /// Subscription is permanently gone (404/410) and should be removed.
    Expired,
    /// Push service rejected the request (e.g. 403, 429, 503); keep subscription.
    Rejected(u16),
}

pub(super) fn classify_push_status(status: StatusCode) -> PushOutcome {
    if status.is_success() {
        PushOutcome::Accepted
    } else if matches!(status.as_u16(), 404 | 410) {
        PushOutcome::Expired
    } else {
        PushOutcome::Rejected(status.as_u16())
    }
}

/// Summary of a push delivery run across a user's enabled devices (never includes endpoint URLs).
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Sent {
    pub sent: usize,
    pub attempted: usize,
    pub failed: usize,
    pub expired: usize,
}

impl Push {
    pub fn from_config(config: &prefill_service_config::Config) -> anyhow::Result<Option<Self>> {
        let Some(raw) = config.var("VAPID_PRIVATE_KEY").ok().filter(|v| !v.is_empty()) else {
            tracing::warn!("VAPID_PRIVATE_KEY is not set: reminders are stored but no pushes are sent");
            return Ok(None);
        };
        let bytes = URL_SAFE_NO_PAD.decode(raw.trim())?;
        let key = SigningKey::from_slice(&bytes)?;
        let subject = config.var("VAPID_SUBJECT").unwrap_or_else(|_| "mailto:support@prefill.here".into());
        let http = reqwest::Client::builder().timeout(Duration::from_secs(10)).build()?;
        Ok(Some(Self::new(key, subject, http)))
    }

    fn new(key: SigningKey, subject: String, http: reqwest::Client) -> Self {
        let public = URL_SAFE_NO_PAD.encode(key.verifying_key().to_encoded_point(false).as_bytes());
        Self { key, public, subject, http }
    }

    /// The `Authorization` header for one push service: a short-lived ES256 JWT for its origin.
    fn authorization(&self, endpoint: &str, now: i64) -> String {
        let aud = origin(endpoint).unwrap_or_default();
        let header = URL_SAFE_NO_PAD.encode(br#"{"typ":"JWT","alg":"ES256"}"#);
        let claims = serde_json::json!({ "aud": aud, "exp": now + 12 * 3600, "sub": self.subject });
        let claims = URL_SAFE_NO_PAD.encode(claims.to_string());
        let unsigned = format!("{header}.{claims}");
        let sig: Signature = self.key.sign(unsigned.as_bytes());
        format!("vapid t={unsigned}.{}, k={}", URL_SAFE_NO_PAD.encode(sig.to_bytes()), self.public)
    }

    /// Deliver an empty Web Push to `endpoint` and classify the provider response.
    async fn send(&self, endpoint: &str) -> Result<PushOutcome, reqwest::Error> {
        let res = self
            .http
            .post(endpoint)
            .header("Authorization", self.authorization(endpoint, Utc::now().timestamp()))
            .header("TTL", "43200")
            .header("Urgency", "high")
            .header("Content-Length", "0")
            .send()
            .await?;
        Ok(classify_push_status(res.status()))
    }
}

/// "https://fcm.googleapis.com/fcm/send/abc" -> "https://fcm.googleapis.com"
fn origin(endpoint: &str) -> Option<String> {
    let rest = endpoint.strip_prefix("https://")?;
    let host = rest.split('/').next()?;
    Some(format!("https://{host}"))
}

/// Push endpoints we send to are the browsers' own push services, never any other address, so a
/// subscription can't make this server call somewhere else.
pub fn allowed_endpoint(endpoint: &str) -> bool {
    if endpoint.len() > 1024 || endpoint.contains(['@', ' ', '\\']) {
        return false;
    }
    let Some(rest) = endpoint.strip_prefix("https://") else { return false };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.contains(':') {
        return false;
    }
    host == "fcm.googleapis.com"
        || host == "updates.push.services.mozilla.com"
        || host == "web.push.apple.com"
        || host.ends_with(".push.apple.com")
        || host.ends_with(".notify.windows.com")
}

#[derive(Serialize)]
pub struct Key {
    public_key: String,
}

pub async fn key(State(state): State<AppState>) -> Result<Json<Key>, ApiError> {
    match &state.push {
        Some(p) => Ok(Json(Key { public_key: p.public.clone() })),
        None => Err(ApiError(StatusCode::NOT_FOUND, "push_off")),
    }
}

#[derive(Deserialize)]
pub struct Subscription {
    endpoint: String,
    /// What the browser calls itself, e.g. "Firefox on macOS". Shown in settings only.
    #[serde(default)]
    label: String,
}

fn clean_label(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(60).collect::<String>().trim().to_string()
}

#[derive(Serialize)]
pub struct Done {
    ok: bool,
}

pub async fn subscribe(State(state): State<AppState>, headers: HeaderMap, Json(sub): Json<Subscription>) -> Result<Json<Done>, ApiError> {
    let user = session_user(&state, &headers).await?;
    if !allowed_endpoint(&sub.endpoint) {
        return Err(ApiError(StatusCode::BAD_REQUEST, "bad_endpoint"));
    }
    let mut tx = state.db.begin().await.map_err(db_error)?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM push_subscriptions WHERE user_id = $1 AND endpoint <> $2")
        .bind(user.id)
        .bind(&sub.endpoint)
        .fetch_one(&mut *tx)
        .await
        .map_err(db_error)?;
    if count >= MAX_DEVICES {
        // The oldest device makes room: a browser that was cleared never says goodbye.
        sqlx::query("DELETE FROM push_subscriptions WHERE endpoint = (SELECT endpoint FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at LIMIT 1)")
            .bind(user.id)
            .execute(&mut *tx)
            .await
            .map_err(db_error)?;
    }
    // An endpoint belongs to one browser: if another account had it, it moves to this one.
    // Re-registering the same browser keeps its pause and history, unless it changed hands.
    sqlx::query(
        "INSERT INTO push_subscriptions (endpoint, user_id, label) VALUES ($1, $2, $3)
         ON CONFLICT (endpoint) DO UPDATE SET label = $3,
             paused = CASE WHEN push_subscriptions.user_id = $2 THEN push_subscriptions.paused ELSE false END,
             created_at = CASE WHEN push_subscriptions.user_id = $2 THEN push_subscriptions.created_at ELSE now() END,
             user_id = $2",
    )
        .bind(&sub.endpoint)
        .bind(user.id)
        .bind(clean_label(&sub.label))
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(Json(Done { ok: true }))
}

#[derive(Deserialize)]
pub struct EndpointQuery {
    endpoint: String,
}

pub async fn unsubscribe(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<EndpointQuery>) -> Result<Json<Done>, ApiError> {
    let user = session_user(&state, &headers).await?;
    sqlx::query("DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2")
        .bind(user.id)
        .bind(&q.endpoint)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    Ok(Json(Done { ok: true }))
}

#[derive(Serialize)]
pub struct Device {
    id: Uuid,
    endpoint: String,
    label: String,
    paused: bool,
    created_at: i64,
    last_sent_at: Option<i64>,
}

/// This person's devices that get reminders.
pub async fn devices(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Vec<Device>>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let rows: Vec<(Uuid, String, String, bool, DateTime<Utc>, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT id, endpoint, label, paused, created_at, last_sent_at FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await
    .map_err(db_error)?;
    Ok(Json(
        rows.into_iter()
            .map(|(id, endpoint, label, paused, created, sent)| Device { id, endpoint, label, paused, created_at: created.timestamp_millis(), last_sent_at: sent.map(|t| t.timestamp_millis()) })
            .collect(),
    ))
}

#[derive(Deserialize)]
pub struct DevicePatch {
    paused: bool,
}

pub async fn pause_device(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(p): Json<DevicePatch>) -> Result<Json<Done>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let n = sqlx::query("UPDATE push_subscriptions SET paused = $3 WHERE user_id = $1 AND id = $2")
        .bind(user.id)
        .bind(id)
        .bind(p.paused)
        .execute(&state.db)
        .await
        .map_err(db_error)?
        .rows_affected();
    if n == 0 {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    }
    Ok(Json(Done { ok: true }))
}

pub async fn remove_device(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Done>, ApiError> {
    let user = session_user(&state, &headers).await?;
    sqlx::query("DELETE FROM push_subscriptions WHERE user_id = $1 AND id = $2")
        .bind(user.id)
        .bind(id)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    Ok(Json(Done { ok: true }))
}

/// "Send a test": a push to every device that isn't paused, right now.
pub async fn test_push(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Sent>, ApiError> {
    let user = session_user(&state, &headers).await?;
    if !state.limits.writes.allow(&format!("push-test:{}", user.id)) {
        return Err(ApiError::RATE_LIMITED);
    }
    let Some(push) = &state.push else { return Err(ApiError(StatusCode::NOT_FOUND, "push_off")) };
    let report = push_user(&state, push, user.id).await.map_err(|e| {
        tracing::error!(error = %e, "test push failed");
        ApiError::SERVER
    })?;
    Ok(Json(report))
}

#[derive(Deserialize)]
pub struct Snooze {
    /// When to remind again, in ms. The device works it out in its own time zone ("tomorrow").
    until: i64,
}

/// A notification's snooze button: everything just sent to this person comes back at `until`.
pub async fn snooze(State(state): State<AppState>, headers: HeaderMap, Json(s): Json<Snooze>) -> Result<Json<Done>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let at = DateTime::<Utc>::from_timestamp_millis(s.until).ok_or(ApiError(StatusCode::BAD_REQUEST, "bad_time"))?;
    if at < Utc::now() || at > Utc::now() + chrono::Duration::days(8) {
        return Err(ApiError(StatusCode::BAD_REQUEST, "bad_time"));
    }
    sqlx::query(
        "UPDATE reminders
         SET snoozed_from = COALESCE(snoozed_from, fire_at),
             fire_at = $2,
             sent_at = NULL
         WHERE user_id = $1 AND sent_at > now() - interval '30 minutes'",
    )
        .bind(user.id)
        .bind(at)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    Ok(Json(Done { ok: true }))
}

#[derive(Serialize)]
pub struct Reminder {
    record_id: Uuid,
    /// Milliseconds since the epoch.
    fire_at: i64,
    /// Original scheduled time before snooze, if this pending reminder was snoozed.
    #[serde(skip_serializing_if = "Option::is_none")]
    snoozed_from: Option<i64>,
}

/// The reminders not sent yet, so the app can tell what the server already has.
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Vec<Reminder>>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let rows: Vec<(Uuid, DateTime<Utc>, Option<DateTime<Utc>>)> =
        sqlx::query_as("SELECT record_id, fire_at, snoozed_from FROM reminders WHERE user_id = $1 AND sent_at IS NULL")
            .bind(user.id)
            .fetch_all(&state.db)
            .await
            .map_err(db_error)?;
    Ok(Json(
        rows.into_iter()
            .map(|(record_id, at, snoozed_from)| Reminder {
                record_id,
                fire_at: at.timestamp_millis(),
                snoozed_from: snoozed_from.map(|t| t.timestamp_millis()),
            })
            .collect(),
    ))
}

#[derive(Deserialize)]
pub struct SetReminder {
    /// Milliseconds since the epoch, or null for no reminder.
    fire_at: Option<i64>,
}

pub async fn set(State(state): State<AppState>, headers: HeaderMap, Path(record): Path<Uuid>, Json(body): Json<SetReminder>) -> Result<Json<Done>, ApiError> {
    let user = session_user(&state, &headers).await?;
    if !state.limits.writes.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    let Some(ms) = body.fire_at else {
        sqlx::query("DELETE FROM reminders WHERE user_id = $1 AND record_id = $2")
            .bind(user.id)
            .bind(record)
            .execute(&state.db)
            .await
            .map_err(db_error)?;
        return Ok(Json(Done { ok: true }));
    };
    let at = DateTime::<Utc>::from_timestamp_millis(ms).ok_or(ApiError(StatusCode::BAD_REQUEST, "bad_time"))?;
    // Only for a record this person has: nobody can park reminders on ids that aren't theirs.
    let owned: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM records WHERE user_id = $1 AND id = $2 AND NOT deleted)")
        .bind(user.id)
        .bind(record)
        .fetch_one(&state.db)
        .await
        .map_err(db_error)?;
    if !owned {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    }
    // Prune old sent history (> 7 days) so rows stay bounded while keeping recent rows for
    // snooze (30 min) and duplicate-delivery protection. Only pending rows count against quota.
    sqlx::query("DELETE FROM reminders WHERE user_id = $1 AND sent_at < now() - interval '7 days'")
        .bind(user.id)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM reminders WHERE user_id = $1 AND record_id <> $2 AND sent_at IS NULL",
    )
        .bind(user.id)
        .bind(record)
        .fetch_one(&state.db)
        .await
        .map_err(db_error)?;
    if count >= MAX_REMINDERS {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "too_many_reminders"));
    }
    // A new time means it hasn't been sent yet and replaces any active snooze;
    // the same time again leaves a sent or snoozed reminder as it is.
    sqlx::query(
        "INSERT INTO reminders (user_id, record_id, fire_at, snoozed_from) VALUES ($1, $2, $3, NULL)
         ON CONFLICT (user_id, record_id) DO UPDATE SET fire_at = $3,
             sent_at = CASE WHEN reminders.fire_at = $3 THEN reminders.sent_at ELSE NULL END,
             snoozed_from = CASE WHEN reminders.fire_at = $3 THEN reminders.snoozed_from ELSE NULL END",
    )
    .bind(user.id)
    .bind(record)
    .bind(at)
    .execute(&state.db)
    .await
    .map_err(db_error)?;
    Ok(Json(Done { ok: true }))
}

/// Take the reminders that are due, mark them sent, and push to each person's devices.
/// Returns how many people were reminded.
pub async fn send_due(state: &AppState) -> anyhow::Result<usize> {
    let send = state
        .push
        .as_ref()
        .map(|push| move |user| async move { push_user(state, push, user).await.map(|r| r.sent) });
    send_due_with(&state.db, send).await
}

pub(super) async fn send_due_with<F, Fut>(db: &sqlx::PgPool, send: Option<F>) -> anyhow::Result<usize>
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
async fn deliver_to_endpoints<S, SFut, M, MFut, D, DFut>(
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
async fn push_user(state: &AppState, push: &Push, user: Uuid) -> anyhow::Result<Sent> {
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

#[cfg(test)]
mod tests {
    use super::*;
    use p256::ecdsa::{signature::Verifier, VerifyingKey};

    #[tokio::test]
    async fn disabled_sender_keeps_due_reminders_for_recovery() {
        let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
            eprintln!("TEST_DATABASE_URL not set; skipping");
            return;
        };
        let schema = format!("t_{}", Uuid::new_v4().simple());
        let db = crate::connect(&url, &schema).await.unwrap();
        let due_user = Uuid::new_v4();
        let expired_user = Uuid::new_v4();

        sqlx::query(
            "INSERT INTO reminders (user_id, record_id, fire_at)
             VALUES ($1, $2, now() - interval '1 minute')",
        )
        .bind(due_user)
        .bind(Uuid::new_v4())
        .execute(&db)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO reminders (user_id, record_id, fire_at)
             SELECT $1, gen_random_uuid(), now() - interval '13 hours'
             FROM generate_series(1, 1001)",
        )
        .bind(expired_user)
        .execute(&db)
        .await
        .unwrap();

        let deliveries = std::sync::Mutex::new(Vec::new());
        let deliver = |user| {
            deliveries.lock().unwrap().push(user);
            std::future::ready(Ok(1))
        };
        let disabled = None::<fn(Uuid) -> std::future::Ready<anyhow::Result<usize>>>;
        assert_eq!(send_due_with(&db, disabled).await.unwrap(), 0);
        let claimed: i64 =
            sqlx::query_scalar("SELECT count(*) FROM reminders WHERE sent_at IS NOT NULL")
                .fetch_one(&db)
                .await
                .unwrap();
        assert_eq!(claimed, 0, "a disabled sender must not consume reminders");
        assert_eq!(send_due_with(&db, Some(&deliver)).await.unwrap(), 1);
        assert_eq!(send_due_with(&db, Some(&deliver)).await.unwrap(), 0);
        assert_eq!(*deliveries.lock().unwrap(), vec![due_user]);
    }

    #[test]
    fn only_browser_push_services() {
        assert!(allowed_endpoint("https://fcm.googleapis.com/fcm/send/abc:def"));
        assert!(allowed_endpoint("https://updates.push.services.mozilla.com/wpush/v2/xyz"));
        assert!(allowed_endpoint("https://web.push.apple.com/QGx"));
        assert!(allowed_endpoint("https://wns2-par02p.notify.windows.com/w/?token=abc"));
        assert!(!allowed_endpoint("http://fcm.googleapis.com/x"));
        assert!(!allowed_endpoint("https://fcm.googleapis.com.evil.example/x"));
        assert!(!allowed_endpoint("https://evil.example/fcm.googleapis.com"));
        assert!(!allowed_endpoint("https://user@fcm.googleapis.com/x"));
        assert!(!allowed_endpoint("https://fcm.googleapis.com:8443/x"));
        assert!(!allowed_endpoint("https://169.254.169.254/latest"));
    }

    #[test]
    fn vapid_header_is_a_signed_jwt_for_the_push_origin() {
        let key = SigningKey::from_slice(&[7u8; 32]).unwrap();
        let push = Push::new(key.clone(), "mailto:a@b.c".into(), reqwest::Client::new());
        let h = push.authorization("https://fcm.googleapis.com/fcm/send/x", 1_000);
        let (t, k) = h.strip_prefix("vapid t=").unwrap().split_once(", k=").unwrap();
        assert_eq!(k, push.public);
        let parts: Vec<&str> = t.split('.').collect();
        assert_eq!(parts.len(), 3);
        let claims: serde_json::Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(parts[1]).unwrap()).unwrap();
        assert_eq!(claims["aud"], "https://fcm.googleapis.com");
        assert_eq!(claims["exp"], 1_000 + 12 * 3600);
        let sig = Signature::from_slice(&URL_SAFE_NO_PAD.decode(parts[2]).unwrap()).unwrap();
        let vk = VerifyingKey::from(&key);
        vk.verify(format!("{}.{}", parts[0], parts[1]).as_bytes(), &sig).unwrap();
    }

    async fn spawn_mock_push_provider(routes: Vec<(&'static str, StatusCode)>) -> (String, tokio::task::JoinHandle<()>) {
        let mut app = axum::Router::new();
        for (path, status) in routes {
            app = app.route(path, axum::routing::post(move || async move { status }));
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (format!("http://{addr}"), handle)
    }

    fn test_push_client() -> Push {
        let key = SigningKey::from_slice(&[9u8; 32]).unwrap();
        Push::new(key, "mailto:test@prefill.here".into(), reqwest::Client::new())
    }

    #[tokio::test]
    async fn push_send_and_delivery_handle_provider_statuses() {
        let (base, server) = spawn_mock_push_provider(vec![
            ("/s201", StatusCode::CREATED),
            ("/s403", StatusCode::FORBIDDEN),
            ("/s404", StatusCode::NOT_FOUND),
            ("/s410", StatusCode::GONE),
            ("/s429", StatusCode::TOO_MANY_REQUESTS),
            ("/s503", StatusCode::SERVICE_UNAVAILABLE),
        ])
        .await;
        let push = test_push_client();

        let cases = [
            ("/s201", Sent { sent: 1, attempted: 1, failed: 0, expired: 0 }, true, false),
            ("/s403", Sent { sent: 0, attempted: 1, failed: 1, expired: 0 }, false, false),
            ("/s404", Sent { sent: 0, attempted: 1, failed: 0, expired: 1 }, false, true),
            ("/s410", Sent { sent: 0, attempted: 1, failed: 0, expired: 1 }, false, true),
            ("/s429", Sent { sent: 0, attempted: 1, failed: 1, expired: 0 }, false, false),
            ("/s503", Sent { sent: 0, attempted: 1, failed: 1, expired: 0 }, false, false),
        ];

        for (path, expected, expect_timestamp, expect_deleted) in cases {
            let endpoint = format!("{base}{path}");
            let updated = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
            let deleted = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
            let u = updated.clone();
            let d = deleted.clone();

            let report = deliver_to_endpoints(
                vec![endpoint.clone()],
                |ep| {
                    let push_ref = &push;
                    async move { push_ref.send(&ep).await }
                },
                move |ep| {
                    let u = u.clone();
                    async move {
                        u.lock().unwrap().push(ep);
                        Ok(())
                    }
                },
                move |ep| {
                    let d = d.clone();
                    async move {
                        d.lock().unwrap().push(ep);
                        Ok(())
                    }
                },
            )
            .await
            .unwrap();

            assert_eq!(report, expected, "unexpected report for {path}");
            assert_eq!(updated.lock().unwrap().len() == 1, expect_timestamp, "timestamp mismatch for {path}");
            assert_eq!(deleted.lock().unwrap().len() == 1, expect_deleted, "deletion mismatch for {path}");
        }

        server.abort();
    }

    #[tokio::test]
    async fn push_delivery_mixed_devices_updates_only_accepted_and_deletes_only_expired() {
        let (base, server) = spawn_mock_push_provider(vec![
            ("/ok1", StatusCode::CREATED),
            ("/rate", StatusCode::TOO_MANY_REQUESTS),
            ("/gone", StatusCode::GONE),
            ("/down", StatusCode::SERVICE_UNAVAILABLE),
            ("/ok2", StatusCode::CREATED),
        ])
        .await;
        let push = test_push_client();

        let endpoints: Vec<String> = ["/ok1", "/rate", "/gone", "/down", "/ok2"]
            .into_iter()
            .map(|p| format!("{base}{p}"))
            .collect();
        let updated = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let deleted = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let u = updated.clone();
        let d = deleted.clone();

        let report = deliver_to_endpoints(
            endpoints.clone(),
            |ep| {
                let push_ref = &push;
                async move { push_ref.send(&ep).await }
            },
            move |ep| {
                let u = u.clone();
                async move {
                    u.lock().unwrap().push(ep);
                    Ok(())
                }
            },
            move |ep| {
                let d = d.clone();
                async move {
                    d.lock().unwrap().push(ep);
                    Ok(())
                }
            },
        )
        .await
        .unwrap();

        assert_eq!(report, Sent { sent: 2, attempted: 5, failed: 2, expired: 1 });
        assert_eq!(*updated.lock().unwrap(), vec![endpoints[0].clone(), endpoints[4].clone()]);
        assert_eq!(*deleted.lock().unwrap(), vec![endpoints[2].clone()]);

        let json = serde_json::to_string(&report).unwrap();
        assert!(!json.contains(&base), "report must never expose endpoint URLs");

        server.abort();
    }
}
