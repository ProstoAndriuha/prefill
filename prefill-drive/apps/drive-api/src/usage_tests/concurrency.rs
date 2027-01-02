use super::*;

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
    assert_eq!(h.app_in_ledger(), 5000);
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
