use super::*;

pub(super) async fn clock(db: &PgPool, u: Uuid) -> (bool, i16, bool) {
    sqlx::query_as("SELECT over_since IS NOT NULL, over_notices, files_deleted_at IS NOT NULL FROM users WHERE id = $1").bind(u).fetch_one(db).await.unwrap()
}

#[tokio::test]
pub(super) async fn files_go_only_after_the_warnings_and_sixty_days() {
    let db = db_or_skip!();
    let (apps, asked) = product().await;
    let state = state(db.clone(), &apps);
    let u = lapsed(&db).await;
    let start = Utc::now();
    for (day, notices) in [(0, 1), (1, 1), (30, 2), (53, 3), (59, 3)] {
        lapse::sweep(&state, start + Duration::days(day)).await.unwrap();
        assert_eq!(clock(&db, u).await, (true, notices, false), "day {day}");
    }
    assert!(asked.lock().unwrap().is_empty());
    lapse::sweep(&state, start + Duration::days(60)).await.unwrap();
    assert_eq!(clock(&db, u).await, (true, 3, true));
    assert_eq!(total(&db,u).await,100*MB);
    // and only once
    lapse::sweep(&state, start + Duration::days(61)).await.unwrap();
    assert_eq!(*asked.lock().unwrap(), vec![u.to_string()]);
}

#[tokio::test]
pub(super) async fn a_job_that_was_away_still_warns_a_week_ahead() {
    let db = db_or_skip!();
    let (apps, asked) = product().await;
    let state = state(db.clone(), &apps);
    let u = lapsed(&db).await;
    let start = Utc::now();
    lapse::sweep(&state, start).await.unwrap();
    lapse::sweep(&state, start + Duration::days(89)).await.unwrap();
    lapse::sweep(&state, start + Duration::days(90)).await.unwrap();
    lapse::sweep(&state, start + Duration::days(96)).await.unwrap();
    assert!(asked.lock().unwrap().is_empty());
    lapse::sweep(&state, start + Duration::days(97)).await.unwrap();
    assert_eq!(asked.lock().unwrap().len(), 1);
    assert!(clock(&db, u).await.2);
}

#[tokio::test]
pub(super) async fn making_room_or_paying_again_stops_the_clock() {
    let db = db_or_skip!();
    let (apps, asked) = product().await;
    let state = state(db.clone(), &apps);
    let u = lapsed(&db).await;
    let start = Utc::now();
    lapse::sweep(&state, start).await.unwrap();
    internal::adjust_usage(&db, u, "notes", -250 * MB, Uuid::new_v4()).await.unwrap();
    lapse::sweep(&state, start + Duration::days(61)).await.unwrap();
    assert_eq!(clock(&db, u).await, (false, 0, false));

    // over again (a recount), then they subscribe: cleared at once, without waiting for the job
    internal::apply_recount(&db, "journal", &[(u, 300 * MB)]).await.unwrap();
    lapse::sweep(&state, start + Duration::days(62)).await.unwrap();
    assert!(clock(&db, u).await.0);
    billing::apply_subscription(&db, &billing::Billing::for_tests(), "again", "subscription.active", &sub("sub_2", u, "active", "prod_month"), 3000).await.unwrap();
    assert_eq!(clock(&db, u).await, (false, 0, false));
    lapse::sweep(&state, start + Duration::days(200)).await.unwrap();
    assert!(asked.lock().unwrap().is_empty());
}

#[tokio::test]
pub(super) async fn a_product_that_fails_is_asked_again() {
    let db = db_or_skip!();
    let state_down = state(db.clone(), "notes=http://notes.test|http://127.0.0.1:9");
    let u = lapsed(&db).await;
    let start = Utc::now();
    for day in [0, 30, 53, 60] {
        lapse::sweep(&state_down, start + Duration::days(day)).await.unwrap();
    }
    assert_eq!(clock(&db, u).await, (true, 2, false));
    let (apps, asked) = product().await;
    lapse::sweep(&state(db.clone(), &apps), start + Duration::days(61)).await.unwrap();
    assert!(asked.lock().unwrap().is_empty());
    lapse::sweep(&state(db.clone(), &apps), start + Duration::days(68)).await.unwrap();
    assert_eq!(asked.lock().unwrap().len(), 1);
}
