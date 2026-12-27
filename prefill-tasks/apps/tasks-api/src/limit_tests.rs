//! Storage limits end to end: tasks-api against a real Postgres and a stand-in for the shared
//! prefill account service. The stand-in speaks the service's real internal API (the one in
//! sahil0x01/prefill-accounts, through the same `prefill-account` library Tasks uses) and keeps
//! the account-wide count by the same rules: growth past the limit is refused with 413, giving
//! back is always allowed, a repeated op id counts once, unverified accounts can't grow.
//!
//! Needs a Postgres: set TEST_DATABASE_URL (each test uses its own schema), e.g.
//! `TEST_DATABASE_URL=postgres://postgres@localhost:5436/postgres cargo test -p tasks-api`.
//! Without it these tests are skipped.

use std::{
    collections::HashSet,
    net::SocketAddr,
    sync::{Arc, Mutex},
};

use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{accounts::Accounts, usage, AppState, Limits};

const SECRET: &str = "test-internal-token-0123456789abcdef";
const TOKEN: &str = "test-session-token";

/// The account service's ledger for one person: what each app uses and the plan's limit.
#[derive(Default)]
struct Ledger {
    limit: i64,
    /// Bytes the person stores in other prefill apps (Notes, Journal).
    elsewhere: i64,
    tasks: i64,
    unverified: bool,
    /// When set, every usage call fails, as if the account service were down.
    down: bool,
    ops: HashSet<Uuid>,
    calls: Vec<String>,
}

type Shared = Arc<Mutex<Ledger>>;

fn authorized(h: &HeaderMap) -> bool {
    h.get("authorization").and_then(|v| v.to_str().ok()) == Some(&format!("Bearer {SECRET}"))
}

fn usage_out(l: &Ledger) -> Value {
    json!({ "used": l.elsewhere + l.tasks, "limit": l.limit, "app_used": l.tasks })
}

async fn session(State(s): State<(Shared, Uuid)>, h: HeaderMap) -> (StatusCode, Json<Value>) {
    if !authorized(&h) {
        return (StatusCode::FORBIDDEN, Json(json!({ "ok": false, "error": "forbidden" })));
    }
    if h.get("x-prefill-session").and_then(|v| v.to_str().ok()) != Some(TOKEN) {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "ok": false, "error": "unauthorized" })));
    }
    let l = s.0.lock().unwrap();
    (
        StatusCode::OK,
        Json(json!({
            "id": s.1, "email": "someone@example.com", "email_verified": !l.unverified,
            "plan": { "id": "free", "name": "Free", "paid": false, "storage_limit_bytes": l.limit, "storage_used_bytes": l.elsewhere + l.tasks }
        })),
    )
}

/// `POST /internal/usage`: reserve (positive delta) or give back (negative).
async fn adjust(State(s): State<(Shared, Uuid)>, h: HeaderMap, Json(b): Json<Value>) -> (StatusCode, Json<Value>) {
    assert!(authorized(&h));
    assert_eq!(b["app"], "tasks");
    assert_eq!(b["user_id"], json!(s.1));
    let mut l = s.0.lock().unwrap();
    let n = b["delta"].as_i64().unwrap();
    let op: Uuid = serde_json::from_value(b["op_id"].clone()).unwrap();
    l.calls.push(if n >= 0 { format!("reserve {n}") } else { format!("release {}", -n) });
    if l.down {
        return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "ok": false, "error": "down" })));
    }
    if !l.ops.insert(op) {
        return (StatusCode::OK, Json(usage_out(&l)));
    }
    if n > 0 && l.unverified {
        l.ops.remove(&op);
        return (StatusCode::FORBIDDEN, Json(json!({ "ok": false, "error": "email_unverified" })));
    }
    if n > 0 && l.elsewhere + l.tasks + n > l.limit {
        l.ops.remove(&op);
        return (StatusCode::PAYLOAD_TOO_LARGE, Json(json!({ "ok": false, "error": "storage_full" })));
    }
    l.tasks = (l.tasks + n).max(0);
    (StatusCode::OK, Json(usage_out(&l)))
}

/// `PUT /internal/usage`: the app's recount replaces its share.
async fn recount(State(s): State<(Shared, Uuid)>, h: HeaderMap, Json(b): Json<Value>) -> (StatusCode, Json<Value>) {
    assert!(authorized(&h));
    assert_eq!(b["app"], "tasks");
    let mut l = s.0.lock().unwrap();
    if l.down {
        return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "ok": false, "error": "down" })));
    }
    let mut fixed = 0;
    for row in b["totals"].as_array().unwrap() {
        if row["user_id"] == json!(s.1) {
            let n = row["bytes"].as_i64().unwrap();
            l.calls.push(format!("recount {n}"));
            if n != l.tasks {
                l.tasks = n;
                fixed += 1;
            }
        }
    }
    (StatusCode::OK, Json(json!({ "fixed": fixed, "busy": 0 })))
}

async fn serve(app: Router) -> SocketAddr {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap() });
    addr
}

struct Harness {
    api: String,
    http: reqwest::Client,
    ledger: Shared,
    state: AppState,
    user: Uuid,
}

fn cookie() -> String {
    format!("prefill_session={TOKEN}")
}

impl Harness {
    async fn new(limit: i64, elsewhere: i64) -> Option<Self> {
        Self::with_store(limit, elsewhere, None).await
    }

    async fn with_store(limit: i64, elsewhere: i64, store: Option<Arc<crate::s3::ObjectStore>>) -> Option<Self> {
        let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
            eprintln!("TEST_DATABASE_URL not set; skipping");
            return None;
        };
        let schema = format!("t_{}", Uuid::new_v4().simple());
        let db = crate::connect(&url, &schema).await.unwrap();
        let user = Uuid::new_v4();
        let ledger: Shared = Arc::new(Mutex::new(Ledger { limit, elsewhere, ..Default::default() }));
        let accounts_app = Router::new()
            .route("/internal/session", get(session))
            .route("/internal/usage", post(adjust).put(recount))
            .with_state((ledger.clone(), user));
        let accounts_addr = serve(accounts_app).await;
        let state = AppState {
            db,
            limits: Arc::new(Limits::new()),
            accounts: Arc::new(Accounts::new(&format!("http://{accounts_addr}"), SECRET, "tasks").unwrap()),
            push: None,
            store,
        };
        let api = format!("http://{}", serve(crate::router(state.clone())).await);
        Some(Self { api, http: reqwest::Client::new(), ledger, state, user })
    }

    async fn put(&self, id: Uuid, base: i64, bytes: usize) -> (StatusCode, Value) {
        let ct = crate::util::b64_encode(&vec![7u8; bytes]);
        let res = self
            .http
            .put(format!("{}/api/records/{id}", self.api))
            .header("cookie", cookie())
            .json(&json!({ "base_version": base, "ciphertext": ct }))
            .send()
            .await
            .unwrap();
        (res.status(), res.json().await.unwrap_or(Value::Null))
    }

    async fn delete(&self, id: Uuid, base: i64) -> (StatusCode, Value) {
        let res = self
            .http
            .delete(format!("{}/api/records/{id}?base_version={base}", self.api))
            .header("cookie", cookie())
            .send()
            .await
            .unwrap();
        (res.status(), res.json().await.unwrap_or(Value::Null))
    }

    fn tasks_in_ledger(&self) -> i64 {
        self.ledger.lock().unwrap().tasks
    }

    async fn stored(&self) -> i64 {
        usage::stored_bytes(&self.state.db, self.user).await.unwrap()
    }
}

#[tokio::test]
async fn writes_within_the_plan_are_counted() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let id = Uuid::new_v4();
    let (s, body) = h.put(id, 0, 1000).await;
    assert_eq!(s, StatusCode::OK, "{body}");
    assert_eq!(body["storage_used_bytes"], 1000);
    // Growing the same record reserves only the difference.
    let (s, _) = h.put(id, 1, 1500).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(h.tasks_in_ledger(), 1500);
    assert_eq!(h.stored().await, 1500);
}

#[tokio::test]
async fn a_write_past_the_limit_is_refused_and_nothing_is_stored() {
    let Some(h) = Harness::new(2000, 0).await else { return };
    let (s, _) = h.put(Uuid::new_v4(), 0, 1500).await;
    assert_eq!(s, StatusCode::OK);
    let refused = Uuid::new_v4();
    let (s, body) = h.put(refused, 0, 600).await;
    assert_eq!(s, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(body["error"], "storage_full");
    assert_eq!(h.tasks_in_ledger(), 1500);
    assert_eq!(h.stored().await, 1500, "the refused record must not be written");
    // Exactly at the limit is allowed.
    let (s, _) = h.put(Uuid::new_v4(), 0, 500).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(h.tasks_in_ledger(), 2000);
}

#[tokio::test]
async fn the_limit_counts_storage_in_other_prefill_apps() {
    // One plan for every app: 9,000 of 10,000 bytes are already used by Notes and Journal.
    let Some(h) = Harness::new(10_000, 9_000).await else { return };
    let (s, body) = h.put(Uuid::new_v4(), 0, 1200).await;
    assert_eq!(s, StatusCode::PAYLOAD_TOO_LARGE, "{body}");
    let (s, body) = h.put(Uuid::new_v4(), 0, 1000).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["storage_used_bytes"], 10_000);
}

#[tokio::test]
async fn a_full_account_can_still_shrink_and_delete() {
    let Some(h) = Harness::new(2000, 0).await else { return };
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 2000).await.0, StatusCode::OK);
    // Shrinking never asks for room, and gives the freed bytes back.
    let (s, body) = h.put(id, 1, 500).await;
    assert_eq!(s, StatusCode::OK, "{body}");
    assert_eq!(h.tasks_in_ledger(), 500);
    let (s, _) = h.delete(id, 2).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(h.tasks_in_ledger(), 0);
    assert_eq!(h.stored().await, 0);
}

#[tokio::test]
async fn a_conflicting_write_reserves_nothing() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 100).await.0, StatusCode::OK);
    let (s, _) = h.put(id, 0, 5000).await; // stale base version
    assert_eq!(s, StatusCode::CONFLICT);
    assert_eq!(h.tasks_in_ledger(), 100);
    assert!(!h.ledger.lock().unwrap().calls.iter().any(|c| c == "reserve 4900"));
}

#[tokio::test]
async fn when_the_account_service_is_down_growth_is_refused() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    h.ledger.lock().unwrap().down = true;
    let (s, body) = h.put(Uuid::new_v4(), 0, 100).await;
    assert_eq!(s, StatusCode::SERVICE_UNAVAILABLE, "{body}");
    assert_eq!(h.stored().await, 0, "never write without a reservation");
}

#[tokio::test]
async fn a_lost_release_is_fixed_by_the_recount() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 3000).await.0, StatusCode::OK);
    h.ledger.lock().unwrap().down = true;
    // The delete still succeeds; giving the bytes back fails.
    let (s, _) = h.delete(id, 1).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(h.tasks_in_ledger(), 3000, "still counted while the account service is down");
    h.ledger.lock().unwrap().down = false;
    let fixed = usage::recount(&h.state).await.unwrap();
    assert_eq!(fixed, 1);
    assert_eq!(h.tasks_in_ledger(), 0);
}

#[tokio::test]
async fn a_recount_includes_people_with_nothing_left() {
    // Someone whose last file is gone still gets a total of 0, so a lost give-back is fixed.
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let mut tx = h.state.db.begin().await.unwrap();
    usage::lock_user(&mut tx, h.user).await.unwrap();
    tx.commit().await.unwrap();
    h.ledger.lock().unwrap().tasks = 4321;
    assert_eq!(usage::recount(&h.state).await.unwrap(), 1);
    assert_eq!(h.tasks_in_ledger(), 0);
}

#[tokio::test]
async fn unverified_accounts_cannot_write() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    h.ledger.lock().unwrap().unverified = true;
    let (s, body) = h.put(Uuid::new_v4(), 0, 100).await;
    assert_eq!(s, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(body["error"], "email_unverified");
    assert_eq!(h.stored().await, 0);
    assert_eq!(h.tasks_in_ledger(), 0);
}

#[tokio::test]
async fn concurrent_writes_cannot_overshoot_the_limit() {
    let Some(h) = Harness::new(5000, 0).await else { return };
    let h = Arc::new(h);
    let mut jobs = Vec::new();
    for _ in 0..10 {
        let h = h.clone();
        jobs.push(tokio::spawn(async move { h.put(Uuid::new_v4(), 0, 1000).await.0 }));
    }
    let mut ok = 0;
    for j in jobs {
        if j.await.unwrap() == StatusCode::OK {
            ok += 1;
        }
    }
    assert_eq!(ok, 5);
    assert_eq!(h.tasks_in_ledger(), 5000);
    assert_eq!(h.stored().await, 5000);
}

#[tokio::test]
async fn purge_needs_the_internal_token_and_removes_everything() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    assert_eq!(h.put(Uuid::new_v4(), 0, 700).await.0, StatusCode::OK);
    let purge = format!("{}/internal/purge", h.api);
    let body = json!({ "user_id": h.user });
    assert_eq!(h.http.post(&purge).json(&body).send().await.unwrap().status(), StatusCode::FORBIDDEN);
    assert_eq!(h.http.post(&purge).bearer_auth("wrong-token-wrong-token-wrong-token").json(&body).send().await.unwrap().status(), StatusCode::FORBIDDEN);
    assert_eq!(h.stored().await, 700);
    assert_eq!(h.http.post(&purge).bearer_auth(SECRET).json(&body).send().await.unwrap().status(), StatusCode::OK);
    assert_eq!(h.stored().await, 0);
    let members: i64 = sqlx::query_scalar("SELECT count(*) FROM members WHERE user_id = $1").bind(h.user).fetch_one(&h.state.db).await.unwrap();
    assert_eq!(members, 0);
    // Asking twice is fine.
    assert_eq!(h.http.post(&purge).bearer_auth(SECRET).json(&body).send().await.unwrap().status(), StatusCode::OK);
}

#[tokio::test]
async fn no_session_no_write() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let res = h
        .http
        .put(format!("{}/api/records/{}", h.api, Uuid::new_v4()))
        .header("cookie", "prefill_session=someone-else")
        .json(&json!({ "base_version": 0, "ciphertext": crate::util::b64_encode(&[1u8; 64]) }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
}

// ── reminders: they ride along with records but never count as storage

async fn remind(h: &Harness, id: Uuid, at: Option<i64>) -> StatusCode {
    h.http
        .put(format!("{}/api/reminders/{id}", h.api))
        .header("cookie", cookie())
        .json(&json!({ "fire_at": at }))
        .send()
        .await
        .unwrap()
        .status()
}

async fn pending(h: &Harness) -> Vec<Value> {
    h.http
        .get(format!("{}/api/reminders", h.api))
        .header("cookie", cookie())
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap()
}

#[tokio::test]
async fn reminders_only_for_your_own_records_and_gone_with_them() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let at = chrono::Utc::now().timestamp_millis() + 3_600_000;
    assert_eq!(remind(&h, Uuid::new_v4(), Some(at)).await, StatusCode::NOT_FOUND);
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 100).await.0, StatusCode::OK);
    assert_eq!(remind(&h, id, Some(at)).await, StatusCode::OK);
    assert_eq!(pending(&h).await.len(), 1);
    assert_eq!(h.tasks_in_ledger(), 100, "a reminder is not storage");
    assert_eq!(h.delete(id, 1).await.0, StatusCode::OK);
    assert!(pending(&h).await.is_empty(), "deleting a task takes its reminder");
}

#[tokio::test]
async fn due_reminders_are_sent_once() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 100).await.0, StatusCode::OK);
    let past = chrono::Utc::now().timestamp_millis() - 1000;
    assert_eq!(remind(&h, id, Some(past)).await, StatusCode::OK);
    let sent = crate::reminders::send_due_with(
        &h.state.db,
        Some(|user| {
            assert_eq!(user, h.user);
            std::future::ready(Ok(1))
        }),
    )
    .await
    .unwrap();
    assert_eq!(sent, 1);
    assert!(pending(&h).await.is_empty());
    // Setting the same time again doesn't send it twice; a new time does.
    assert_eq!(remind(&h, id, Some(past)).await, StatusCode::OK);
    assert!(pending(&h).await.is_empty());
    assert_eq!(remind(&h, id, Some(past + 60_000)).await, StatusCode::OK);
    assert_eq!(pending(&h).await.len(), 1);
    assert_eq!(remind(&h, id, None).await, StatusCode::OK);
    assert!(pending(&h).await.is_empty());
}

#[tokio::test]
async fn push_subscriptions_only_for_browser_push_services() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let sub = |endpoint: &'static str| {
        h.http
            .post(format!("{}/api/push/subscriptions", h.api))
            .header("cookie", cookie())
            .json(&json!({ "endpoint": endpoint }))
            .send()
    };
    assert_eq!(sub("https://fcm.googleapis.com/fcm/send/abc").await.unwrap().status(), StatusCode::OK);
    assert_eq!(sub("https://internal.example/hook").await.unwrap().status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn devices_can_be_listed_paused_and_removed() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let ep = "https://fcm.googleapis.com/fcm/send/devtest";
    let r = h.http.post(format!("{}/api/push/subscriptions", h.api)).header("cookie", cookie()).json(&json!({ "endpoint": ep, "label": "Firefox on macOS\n" })).send().await.unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    let list: Vec<Value> = h.http.get(format!("{}/api/push/subscriptions", h.api)).header("cookie", cookie()).send().await.unwrap().json().await.unwrap();
    let dev = list.iter().find(|d| d["endpoint"] == ep).unwrap();
    assert_eq!(dev["label"], "Firefox on macOS");
    let id = dev["id"].as_str().unwrap();
    let r = h.http.patch(format!("{}/api/push/subscriptions/{id}", h.api)).header("cookie", cookie()).json(&json!({ "paused": true })).send().await.unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    let paused: bool = sqlx::query_scalar("SELECT paused FROM push_subscriptions WHERE endpoint = $1").bind(ep).fetch_one(&h.state.db).await.unwrap();
    assert!(paused);
    let r = h.http.delete(format!("{}/api/push/subscriptions/{id}", h.api)).header("cookie", cookie()).send().await.unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM push_subscriptions WHERE endpoint = $1").bind(ep).fetch_one(&h.state.db).await.unwrap();
    assert_eq!(left, 0);
}

#[tokio::test]
async fn snooze_brings_back_what_was_just_sent() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 100).await.0, StatusCode::OK);
    let orig = chrono::Utc::now().timestamp_millis() - 1000;
    assert_eq!(remind(&h, id, Some(orig)).await, StatusCode::OK);
    let sent = crate::reminders::send_due_with(
        &h.state.db,
        Some(|user| {
            assert_eq!(user, h.user);
            std::future::ready(Ok(1))
        }),
    )
    .await
    .unwrap();
    assert_eq!(sent, 1);
    assert!(pending(&h).await.is_empty());
    let later = chrono::Utc::now().timestamp_millis() + 3_600_000;
    let r = h.http.post(format!("{}/api/reminders/snooze", h.api)).header("cookie", cookie()).json(&json!({ "until": later })).send().await.unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    let p = pending(&h).await;
    assert_eq!(p.len(), 1);
    assert_eq!(p[0]["fire_at"], later);
    assert_eq!(p[0]["snoozed_from"], orig);
    // Explicitly rescheduling replaces the snooze and clears snoozed_from.
    let rescheduled = later + 3_600_000;
    assert_eq!(remind(&h, id, Some(rescheduled)).await, StatusCode::OK);
    let p2 = pending(&h).await;
    assert_eq!(p2.len(), 1);
    assert_eq!(p2[0]["fire_at"], rescheduled);
    assert!(p2[0].get("snoozed_from").is_none());
}

#[tokio::test]
async fn cleanup_rejects_stale_items_and_removes_only_the_selected_record() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 700).await.0, StatusCode::OK);
    assert_eq!(h.put(Uuid::new_v4(), 0, 100).await.0, StatusCode::OK);
    let inventory = format!("{}/internal/cleanup-list", h.api);
    let evict = format!("{}/internal/cleanup-item", h.api);
    let body = json!({"user_id":h.user});
    assert_eq!(
        h.http.post(&inventory).json(&body).send().await.unwrap().status(),
        StatusCode::FORBIDDEN
    );
    for attempt in 0..2 {
        let res = h.http.post(&inventory).bearer_auth(SECRET).json(&body).send().await.unwrap();
        let items = res.json::<Vec<Value>>().await.unwrap();
        let item = items.iter().find(|v| v["id"] == json!(id)).unwrap();
        let req = json!({"user_id":h.user,"item":item});
        assert_eq!(
            h.http.post(&evict).json(&req).send().await.unwrap().status(),
            StatusCode::FORBIDDEN
        );
        if attempt == 0 {
            assert_eq!(h.put(id, 1, 750).await.0, StatusCode::OK);
        }
        let res = h.http.post(&evict).bearer_auth(SECRET).json(&req).send().await.unwrap();
        assert_eq!(res.status(), if attempt == 0 { StatusCode::CONFLICT } else { StatusCode::OK });
    }
    assert_eq!(h.stored().await, 100);
}

#[tokio::test]
async fn sent_reminders_free_quota_but_pending_reminders_still_count() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 100).await.0, StatusCode::OK);
    sqlx::query("INSERT INTO reminders (user_id, record_id, fire_at) SELECT $1, gen_random_uuid(), now() FROM generate_series(1, $2::bigint)")
        .bind(h.user)
        .bind(crate::reminders::MAX_REMINDERS)
        .execute(&h.state.db)
        .await
        .unwrap();
    let at = chrono::Utc::now().timestamp_millis() + 3_600_000;
    assert_eq!(remind(&h, id, Some(at)).await, StatusCode::UNPROCESSABLE_ENTITY);
    sqlx::query("UPDATE reminders SET sent_at = now() WHERE record_id = (SELECT record_id FROM reminders LIMIT 1)")
        .execute(&h.state.db)
        .await
        .unwrap();
    assert_eq!(remind(&h, id, Some(at)).await, StatusCode::OK);
    assert_eq!(remind(&h, id, Some(at + 1000)).await, StatusCode::OK);
}

#[path = "../../../../prefill-api/tests/support/upload_cleanup.rs"]
mod upload_cleanup;
