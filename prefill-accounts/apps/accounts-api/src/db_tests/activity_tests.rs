use super::*;

#[tokio::test]
pub(super) async fn activity_counts_each_person_once() {
    let db = db_or_skip!();
    let (a, b) = (user(&db, true).await, user(&db, true).await);
    for app in ["", "", "notes", "tasks"] {
        activity::record(&db, a, app).await;
    }
    activity::record(&db, b, "").await;
    sqlx::query("INSERT INTO daily_active (day, user_id, app) VALUES ((now() AT TIME ZONE 'utc')::date - 6, $1, ''), ((now() AT TIME ZONE 'utc')::date - 500, $1, '')")
        .bind(b)
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(activity::active(&db, 1, None).await.unwrap(), 2);
    assert_eq!(activity::active(&db, 7, None).await.unwrap(), 2);
    assert_eq!(activity::active(&db, 1, Some("notes")).await.unwrap(), 1);
    assert_eq!(activity::prune(&db).await.unwrap(), 1);
    let report = activity::report(&db).await.unwrap();
    assert!(report.contains("2 total") && report.contains("notes"), "{report}");

    // Deleting an account takes its history with it.
    sqlx::query("DELETE FROM users WHERE id = $1").bind(a).execute(&db).await.unwrap();
    assert_eq!(activity::active(&db, 30, None).await.unwrap(), 1);
    assert_eq!(activity::active(&db, 30, Some("notes")).await.unwrap(), 0);
}

#[tokio::test]
pub(super) async fn opening_an_app_is_recorded_under_it() {
    let db = db_or_skip!();
    let u = user(&db, true).await;
    let state = state(db.clone(), "notes=https://notes.prefill.here,tasks=http://localhost:5183");
    let token = crate::auth::start_session(&db, u, "test").await.unwrap();
    let mut headers = axum::http::HeaderMap::new();
    headers.insert("cookie", format!("prefill_session={token}").parse().unwrap());
    headers.insert("host", "notes.prefill.here".parse().unwrap());
    let _ = crate::auth::me(axum::extract::State(state.clone()), headers.clone()).await.ok().expect("signed in");
    assert_eq!(activity::active(&db, 1, Some("notes")).await.unwrap(), 1);
    assert_eq!(activity::active(&db, 1, None).await.unwrap(), 1);
    headers.insert("host", "evil.example".parse().unwrap());
    assert_eq!(activity::app_of(&state, &headers), None);
}

#[tokio::test]
pub(super) async fn cleanup_preview_is_scoped_and_keep_selection_is_bounded() {
    let db = db_or_skip!();
    let (apps, asked) = product().await;
    let state = state(db.clone(), &apps);
    let u = lapsed(&db).await;
    let token = crate::auth::start_session(&db, u, "review").await.unwrap();
    let mut headers = axum::http::HeaderMap::new();
    headers.insert("cookie", format!("prefill_session={token}").parse().unwrap());
    let handle = axum::extract::State(state.clone());
    let rows = internal::preview(handle.clone(), headers.clone(), None).await.ok().unwrap().0;
    let preview = json!(rows);
    assert_eq!(preview[0]["remove"], true);
    assert_eq!(preview[1]["remove"], false);
    for (index, ok) in [(0, false), (1, true)] {
        let choice = serde_json::from_value(json!({"keep":[preview[index]["key"]]})).unwrap();
        let result = internal::preview(handle.clone(), headers.clone(), Some(axum::Json(choice))).await;
        assert_eq!(result.is_ok(), ok);
    }
    let scope = internal::warning_scope(&state, u).await.unwrap();
    assert_eq!(json!(scope), json!([preview[0]["key"]]));
    assert!(asked.lock().unwrap().is_empty());
}

#[tokio::test]
pub(super) async fn changed_final_warning_scope_delays_cleanup() {
    let db = db_or_skip!();
    let (apps, asked) = product().await;
    let state = state(db.clone(), &apps);
    let user = lapsed(&db).await;
    let start = Utc::now();
    for day in [0, 30, 53] {
        lapse::sweep(&state, start + Duration::days(day)).await.unwrap();
    }
    sqlx::query("UPDATE users SET cleanup_warned='{}' WHERE id=$1")
        .bind(user)
        .execute(&db)
        .await
        .unwrap();
    for day in [60, 61, 67] {
        lapse::sweep(&state, start + Duration::days(day)).await.unwrap();
        assert!(asked.lock().unwrap().is_empty());
    }
    lapse::sweep(&state, start + Duration::days(68)).await.unwrap();
    assert_eq!(asked.lock().unwrap().len(), 1);
}
