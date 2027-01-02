use super::*;

// ── reminders: they ride along with records but never count as storage

pub(super) async fn remind(h: &Harness, id: Uuid, at: Option<i64>) -> StatusCode {
    h.http
        .put(format!("{}/api/reminders/{id}", h.api))
        .header("cookie", cookie())
        .json(&json!({ "fire_at": at }))
        .send()
        .await
        .unwrap()
        .status()
}

pub(super) async fn pending(h: &Harness) -> Vec<Value> {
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
pub(super) async fn reminders_only_for_your_own_records_and_gone_with_them() {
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
pub(super) async fn due_reminders_are_sent_once() {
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
pub(super) async fn push_subscriptions_only_for_browser_push_services() {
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
pub(super) async fn devices_can_be_listed_paused_and_removed() {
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
pub(super) async fn snooze_brings_back_what_was_just_sent() {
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
pub(super) async fn cleanup_rejects_stale_items_and_removes_only_the_selected_record() {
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
pub(super) async fn sent_reminders_free_quota_but_pending_reminders_still_count() {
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
