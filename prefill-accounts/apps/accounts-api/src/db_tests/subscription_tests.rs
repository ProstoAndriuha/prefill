use super::*;

#[tokio::test]
pub(super) async fn migrated_notes_subscription_requires_an_exact_link() {
    let db = db_or_skip!();
    let b = billing::Billing::for_tests();
    let owner = user(&db, true).await;
    let other = user(&db, true).await;
    let mut legacy = sub("old_sub", other, "active", billing::NOTES_PLUS_YEARLY);
    billing::apply_subscription(&db, &b, "unlinked", "subscription.created", &legacy, 100).await.unwrap();
    assert_eq!(plan(&db, other).await.0, "free");

    sqlx::query("UPDATE users SET billing_customer_id='cus_1', billing_subscription_id='old_sub', plan_id='personal', plan_interval='year' WHERE id=$1")
        .bind(owner).execute(&db).await.unwrap();
    legacy["current_period_end"] = json!("2028-12-11T02:09:00Z");
    billing::apply_subscription(&db, &b, "renew", "subscription.cycled", &legacy, 200).await.unwrap();
    let renewed: bool = sqlx::query_scalar("SELECT plan_renews_at = '2028-12-11T02:09:00Z' AND plan_interval='year' FROM users WHERE id=$1")
        .bind(owner).fetch_one(&db).await.unwrap();
    assert!(renewed);
    assert_eq!(plan(&db, other).await.0, "free");
    let conflict = sub("wrong_sub", other, "active", "prod_month");
    billing::apply_subscription(&db, &b, "conflict", "subscription.active", &conflict, 300).await.unwrap();
    assert_eq!(plan(&db, owner).await.2.as_deref(), Some("old_sub"));
    assert_eq!(plan(&db, other).await.0, "free");
    let revoked = sub("old_sub", Uuid::new_v4(), "canceled", billing::NOTES_PLUS_YEARLY);
    billing::apply_subscription(&db, &b, "end", "subscription.revoked", &revoked, 400).await.unwrap();
    assert_eq!(plan(&db, owner).await.0, "free");
    billing::apply_subscription(&db, &b, "late", "subscription.cycled", &legacy, 200).await.unwrap();
    assert_eq!(plan(&db, owner).await.0, "free");
}

#[tokio::test]
pub(super) async fn first_activation_for_both_current_products() {
    let db = db_or_skip!();
    let b = billing::Billing::for_tests();
    for interval in ["month", "year"] {
        let u = user(&db, true).await;
        let mut event = sub(interval, u, "active", &format!("prod_{interval}"));
        event["customer"]["id"] = json!(format!("customer_{interval}"));
        billing::apply_subscription(&db, &b, interval, "subscription.active", &event, 1000).await.unwrap();
        assert_eq!(plan(&db, u).await, ("personal".into(), Some(interval.into()), Some(interval.into())));
    }
}

#[tokio::test]
pub(super) async fn pro_upgrade_and_downgrade_preserve_subscription_and_limits() {
    let db = db_or_skip!();
    let u = user(&db, true).await;
    let b = billing::Billing::for_tests();
    for (n, product, expected, bytes, hours) in [
        (1, "prod_month", "personal", 107_374_182_400_i64, 100_i64),
        (2, "pro_year", "pro", 536_870_912_000, 500),
        (3, "prod_year", "personal", 107_374_182_400, 100),
    ] {
        billing::apply_subscription(&db, &b, &format!("tier_{n}"), "subscription.updated",
            &sub("tier_sub", u, "active", product), n * 1000).await.unwrap();
        let actual: (String, i64, i64, Option<String>) = sqlx::query_as(
            "SELECT p.id,p.storage_limit_bytes,p.compute_hours_monthly,u.billing_subscription_id
             FROM users u JOIN plans p ON p.id=u.plan_id WHERE u.id=$1")
            .bind(u).fetch_one(&db).await.unwrap();
        assert_eq!(actual, (expected.to_owned(), bytes, hours, Some("tier_sub".to_owned())));
    }
    sqlx::query("UPDATE users SET compute_overage_cap_cents=100 WHERE id=$1")
        .bind(u).execute(&db).await.unwrap();
    billing::apply_subscription(&db, &b, "tier_end", "subscription.revoked",
        &sub("tier_sub", u, "canceled", "prod_year"), 4000).await.unwrap();
    let actual: (String, i64, i64, i64) = sqlx::query_as(
        "SELECT p.id,p.storage_limit_bytes,p.compute_hours_monthly,u.compute_overage_cap_cents
         FROM users u JOIN plans p ON p.id=u.plan_id WHERE u.id=$1")
        .bind(u).fetch_one(&db).await.unwrap();
    assert_eq!(actual, ("free".into(), 104_857_600, 5, 0));
}

#[tokio::test]
pub(super) async fn overage_requires_matching_checkout_and_customer_and_ignores_replays() {
    let db = db_or_skip!();
    let u = user(&db, true).await;
    let request = Uuid::new_v4();
    billing::apply_subscription(&db, &billing::Billing::for_tests(), "base", "subscription.active",
        &sub("base_sub", u, "active", "prod_month"), 1000).await.unwrap();
    sqlx::query("UPDATE users SET compute_overage_request_id=$2,compute_overage_pending_cap_cents=250 WHERE id=$1")
        .bind(u).bind(request).execute(&db).await.unwrap();
    let mut event = sub("meter_sub", u, "active", "meter_product");
    event["metadata"]["compute_overage_request_id"] = json!(request.to_string());
    event["customer"]["id"] = json!("wrong_customer");
    billing::overage::apply(&db, "wrong", "subscription.active", &event, 2000).await.unwrap();
    let cap = || sqlx::query_scalar::<_, i64>("SELECT compute_overage_cap_cents FROM users WHERE id=$1").bind(u);
    assert_eq!(cap().fetch_one(&db).await.unwrap(), 0);
    event["customer"]["id"] = json!("cus_1");
    billing::overage::apply(&db, "active", "subscription.active", &event, 3000).await.unwrap();
    assert_eq!(cap().fetch_one(&db).await.unwrap(), 250);
    billing::overage::apply(&db, "active", "subscription.active", &event, 3000).await.unwrap();
    billing::overage::apply(&db, "revoked", "subscription.revoked", &event, 5000).await.unwrap();
    billing::overage::apply(&db, "old", "subscription.active", &event, 2500).await.unwrap();
    assert_eq!(cap().fetch_one(&db).await.unwrap(), 0);
    assert_eq!(plan(&db, u).await.0, "personal");
}

#[tokio::test]
pub(super) async fn signed_monthly_and_annual_renewals_preserve_compute_anniversary() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use hmac::{Hmac, KeyInit, Mac};
    use sha2::Sha256;
    let db = db_or_skip!();
    let state = state(db.clone(), "notes=https://notes.test");
    let mut state = state;
    state.billing = Some(Arc::new(billing::Billing::for_tests()));
    for interval in ["month", "year"] {
        let u = user(&db, true).await;
        let id = format!("sub_{interval}");
        let mut data = sub(&id, u, "active", &format!("prod_{interval}"));
        data["customer"]["id"] = json!(format!("cus_{interval}"));
        data["started_at"] = json!("2025-01-31T15:30:00Z");
        data["current_period_start"] = json!("2026-01-31T15:30:00Z");
        for (n, kind) in [(1, "subscription.active"), (2, "subscription.cycled")] {
            let at = Utc::now();
            let body = serde_json::to_vec(&json!({"type":kind,"timestamp":at.to_rfc3339(),"data":data})).unwrap();
            let delivery = format!("{interval}_{n}");
            let timestamp = at.timestamp().to_string();
            let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(b"test-secret").unwrap();
            mac.update(format!("{delivery}.{timestamp}.").as_bytes());
            mac.update(&body);
            let mut headers = axum::http::HeaderMap::new();
            headers.insert("webhook-id", delivery.parse().unwrap());
            headers.insert("webhook-timestamp", timestamp.parse().unwrap());
            headers.insert("webhook-signature", format!("v1,{}", STANDARD.encode(mac.finalize().into_bytes())).parse().unwrap());
            let _ = billing::webhook(axum::extract::State(state.clone()), headers, body.into()).await.ok().unwrap();
            data["current_period_start"] = json!("2027-01-31T15:30:00Z");
        }
        let anchor: chrono::DateTime<Utc> = sqlx::query_scalar("SELECT compute_cycle_anchor_at FROM users WHERE id=$1")
            .bind(u).fetch_one(&db).await.unwrap();
        assert_eq!(anchor.to_rfc3339(), "2025-01-31T15:30:00+00:00");
        let (start, end) = crate::compute_cycle::bounds(true, Some(anchor), "2026-03-01T00:00:00Z".parse().unwrap());
        assert_eq!(start.to_rfc3339(), "2026-02-28T15:30:00+00:00");
        assert_eq!(end.to_rfc3339(), "2026-03-31T15:30:00+00:00");
    }
}
