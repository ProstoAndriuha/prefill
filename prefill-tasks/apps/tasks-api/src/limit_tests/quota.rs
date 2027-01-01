use super::*;

#[tokio::test]
pub(super) async fn writes_within_the_plan_are_counted() {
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
pub(super) async fn a_write_past_the_limit_is_refused_and_nothing_is_stored() {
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
pub(super) async fn the_limit_counts_storage_in_other_prefill_apps() {
    // One plan for every app: 9,000 of 10,000 bytes are already used by Notes and Journal.
    let Some(h) = Harness::new(10_000, 9_000).await else { return };
    let (s, body) = h.put(Uuid::new_v4(), 0, 1200).await;
    assert_eq!(s, StatusCode::PAYLOAD_TOO_LARGE, "{body}");
    let (s, body) = h.put(Uuid::new_v4(), 0, 1000).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["storage_used_bytes"], 10_000);
}

#[tokio::test]
pub(super) async fn a_full_account_can_still_shrink_and_delete() {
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
pub(super) async fn a_conflicting_write_reserves_nothing() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    let id = Uuid::new_v4();
    assert_eq!(h.put(id, 0, 100).await.0, StatusCode::OK);
    let (s, _) = h.put(id, 0, 5000).await; // stale base version
    assert_eq!(s, StatusCode::CONFLICT);
    assert_eq!(h.tasks_in_ledger(), 100);
    assert!(!h.ledger.lock().unwrap().calls.iter().any(|c| c == "reserve 4900"));
}

#[tokio::test]
pub(super) async fn when_the_account_service_is_down_growth_is_refused() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    h.ledger.lock().unwrap().down = true;
    let (s, body) = h.put(Uuid::new_v4(), 0, 100).await;
    assert_eq!(s, StatusCode::SERVICE_UNAVAILABLE, "{body}");
    assert_eq!(h.stored().await, 0, "never write without a reservation");
}

#[tokio::test]
pub(super) async fn a_lost_release_is_fixed_by_the_recount() {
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
pub(super) async fn a_recount_includes_people_with_nothing_left() {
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
pub(super) async fn unverified_accounts_cannot_write() {
    let Some(h) = Harness::new(10_000, 0).await else { return };
    h.ledger.lock().unwrap().unverified = true;
    let (s, body) = h.put(Uuid::new_v4(), 0, 100).await;
    assert_eq!(s, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(body["error"], "email_unverified");
    assert_eq!(h.stored().await, 0);
    assert_eq!(h.tasks_in_ledger(), 0);
}

#[tokio::test]
pub(super) async fn concurrent_writes_cannot_overshoot_the_limit() {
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
pub(super) async fn purge_needs_the_internal_token_and_removes_everything() {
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
pub(super) async fn no_session_no_write() {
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
