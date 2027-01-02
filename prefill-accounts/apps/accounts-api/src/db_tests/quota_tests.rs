use super::*;

#[tokio::test]
pub(super) async fn limit_covers_every_app_together() {
    let db = db_or_skip!();
    let u = user(&db, true).await;
    // free plan: 100 MB across all apps
    internal::adjust_usage(&db, u, "notes", 60 * MB, Uuid::new_v4()).await.unwrap();
    let out = internal::adjust_usage(&db, u, "journal", 40 * MB, Uuid::new_v4()).await.unwrap();
    assert_eq!(out.used, 100 * MB);
    let err = internal::adjust_usage(&db, u, "tasks", 1, Uuid::new_v4()).await.unwrap_err();
    assert_eq!(err.1, "storage_full");
    // freeing space in one app makes room in another
    internal::adjust_usage(&db, u, "notes", -10 * MB, Uuid::new_v4()).await.unwrap();
    internal::adjust_usage(&db, u, "tasks", 10 * MB, Uuid::new_v4()).await.unwrap();
    assert_eq!(total(&db, u).await, 100 * MB);
}

#[tokio::test]
pub(super) async fn concurrent_reservations_never_pass_the_limit() {
    let db = db_or_skip!();
    let u = user(&db, true).await;
    // 50 writes of 3 MB from three apps at once; only 33 fit in 100 MB
    let mut tasks = Vec::new();
    for i in 0..50 {
        let db = db.clone();
        let app = ["notes", "journal", "tasks"][i % 3];
        tasks.push(tokio::spawn(async move { internal::adjust_usage(&db, u, app, 3 * MB, Uuid::new_v4()).await.is_ok() }));
    }
    let mut ok = 0;
    for t in tasks {
        ok += t.await.unwrap() as i64;
    }
    assert_eq!(ok, 33);
    assert_eq!(total(&db, u).await, 99 * MB);
}

#[tokio::test]
pub(super) async fn a_retried_change_counts_once() {
    let db = db_or_skip!();
    let u = user(&db, true).await;
    let op = Uuid::new_v4();
    internal::adjust_usage(&db, u, "notes", 5 * MB, op).await.unwrap();
    let again = internal::adjust_usage(&db, u, "notes", 5 * MB, op).await.unwrap();
    assert_eq!(again.used, 5 * MB);
    // concurrent retries of one change
    let op = Uuid::new_v4();
    let mut tasks = Vec::new();
    for _ in 0..10 {
        let db = db.clone();
        tasks.push(tokio::spawn(async move { internal::adjust_usage(&db, u, "notes", MB, op).await.unwrap() }));
    }
    for t in tasks {
        t.await.unwrap();
    }
    assert_eq!(total(&db, u).await, 6 * MB);
}

#[tokio::test]
pub(super) async fn unverified_accounts_cannot_store() {
    let db = db_or_skip!();
    let u = user(&db, false).await;
    assert_eq!(internal::adjust_usage(&db, u, "notes", 1, Uuid::new_v4()).await.unwrap_err().1, "email_unverified");
    // giving back is still fine
    internal::adjust_usage(&db, u, "notes", -1, Uuid::new_v4()).await.unwrap();
    assert_eq!(internal::adjust_usage(&db, Uuid::new_v4(), "notes", 1, Uuid::new_v4()).await.unwrap_err().1, "no_user");
}
