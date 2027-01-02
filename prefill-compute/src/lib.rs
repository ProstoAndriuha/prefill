//! Shared cloud compute reservations. All applications must use the same Postgres database.
use chrono::{DateTime, Datelike, Months, TimeZone, Utc};
use prefill_account::Plan;
use serde::Serialize;
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(id: &str, hours: i64) -> Plan {
        Plan {
            id: id.into(),
            name: id.into(),
            paid: id != "free",
            storage_limit_bytes: 0,
            storage_used_bytes: 0,
            compute_hours_monthly: hours,
            compute_cycle_start: String::new(),
            compute_cycle_end: String::new(),
            compute_overage_active: false,
            compute_overage_cap_cents: 0,
        }
    }

    #[test]
    fn tier_limits_and_unknown_plan_are_conservative() {
        let free = Limits::for_plan(&plan("free", 5));
        assert_eq!(
            (
                free.hours_monthly,
                free.concurrent,
                free.timeout_minutes,
                free.retained_disks,
                free.retention_hours,
                free.max_weight
            ),
            (5, 2, 60, 1, 24, 1)
        );
        let personal = Limits::for_plan(&plan("personal", 100));
        assert_eq!(
            (
                personal.concurrent,
                personal.timeout_minutes,
                personal.retained_disks,
                personal.retention_hours,
                personal.max_weight
            ),
            (10, 180, 15, 168, 1)
        );
        let pro = Limits::for_plan(&plan("pro", 500));
        assert_eq!(
            (
                pro.concurrent,
                pro.timeout_minutes,
                pro.retained_disks,
                pro.retention_hours,
                pro.max_weight
            ),
            (20, 180, 50, 336, 4)
        );
        assert_eq!(Limits::for_plan(&plan("unknown", 0)).max_weight, 1);
        assert_eq!(Limits::for_plan(&plan("prefill", 100)).max_weight, 1);
    }

    #[test]
    fn paid_cycle_requires_current_account_bounds() {
        let mut p = plan("pro", 500);
        p.paid = true;
        assert!(cycle(&p).is_err());
        let now = Utc::now();
        p.compute_cycle_start = (now - chrono::Duration::days(10)).to_rfc3339();
        p.compute_cycle_end = (now + chrono::Duration::days(20)).to_rfc3339();
        let (start, end) = cycle(&p).unwrap();
        assert_eq!(start.to_rfc3339(), p.compute_cycle_start);
        assert_eq!(end.to_rfc3339(), p.compute_cycle_end);
    }

    #[tokio::test]
    async fn paid_disk_boundaries_and_reuse() {
        let Ok(url) = std::env::var("COMPUTE_TEST_DATABASE_URL") else {
            return;
        };
        let db = PgPool::connect(&url).await.unwrap();
        initialize(&db).await.unwrap();
        for (tier, limit) in [("personal", 15), ("pro", 50)] {
            let user = Uuid::new_v4();
            let mut p = plan(tier, 100);
            let now = Utc::now();
            p.compute_cycle_start = (now - chrono::Duration::days(1)).to_rfc3339();
            p.compute_cycle_end = (now + chrono::Duration::days(29)).to_rfc3339();
            let last = Uuid::new_v4();
            for i in 1..=limit {
                let resource = if i == limit { last } else { Uuid::new_v4() };
                let run = reserve(&db, user, &p, "test", resource, 1).await.unwrap();
                finish(&db, run.id, true).await.unwrap();
            }
            assert_eq!(usage(&db, user, &p).await.unwrap().retained_disks, limit);
            assert!(matches!(
                reserve(&db, user, &p, "test", Uuid::new_v4(), 1).await,
                Err(Error::Limit("compute_disk_limit"))
            ));
            let resumed = reserve(&db, user, &p, "test", last, 1).await.unwrap();
            finish(&db, resumed.id, true).await.unwrap();
            sqlx::query("DELETE FROM prefill_compute.runs WHERE user_id=$1")
                .bind(user).execute(&db).await.unwrap();
            sqlx::query("DELETE FROM prefill_compute.disks WHERE user_id=$1")
                .bind(user).execute(&db).await.unwrap();
        }
    }

    /// Run against an isolated Postgres database with COMPUTE_TEST_DATABASE_URL set.
    #[tokio::test]
    async fn postgres_reservations_are_atomic() {
        let Ok(url) = std::env::var("COMPUTE_TEST_DATABASE_URL") else {
            return;
        };
        let db = PgPool::connect(&url).await.unwrap();
        initialize(&db).await.unwrap();
        let user = Uuid::new_v4();
        let p = plan("free", 5);
        let (a, b) = tokio::join!(
            reserve(&db, user, &p, "test", Uuid::new_v4(), 1),
            reserve(&db, user, &p, "test", Uuid::new_v4(), 1)
        );
        assert!(a.is_ok() ^ b.is_ok(), "one retained disk must win");
        let run = a.ok().or_else(|| b.ok()).unwrap();
        let u = usage(&db, user, &p).await.unwrap();
        assert_eq!(u.active, 1);
        assert_eq!(u.reserved_weighted_seconds, 3600);
        finish(&db, run.id, true).await.unwrap();
        finish(&db, run.id, true).await.unwrap();
        let u = usage(&db, user, &p).await.unwrap();
        assert_eq!(u.active, 0);
        assert!(u.used_weighted_seconds > 0 && u.used_weighted_seconds < 3600);
        sqlx::query("DELETE FROM prefill_compute.runs WHERE user_id=$1")
            .bind(user)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("DELETE FROM prefill_compute.disks WHERE user_id=$1")
            .bind(user)
            .execute(&db)
            .await
            .unwrap();
    }
    #[tokio::test]
    async fn postgres_paid_cycle_and_hard_cap() {
        let Ok(url) = std::env::var("COMPUTE_TEST_DATABASE_URL") else {
            return;
        };
        let db = PgPool::connect(&url).await.unwrap();
        initialize(&db).await.unwrap();
        let user = Uuid::new_v4();
        let now = Utc::now();
        let mut p = plan("pro", 0);
        p.paid = true;
        p.compute_cycle_start = (now - chrono::Duration::days(10)).to_rfc3339();
        p.compute_cycle_end = (now + chrono::Duration::days(20)).to_rfc3339();
        p.compute_overage_active = true;
        p.compute_overage_cap_cents = 1;
        let resource = Uuid::new_v4();
        let run = reserve(&db, user, &p, "test", resource, 1).await.unwrap();
        assert_eq!(
            usage(&db, user, &p)
                .await
                .unwrap()
                .reserved_weighted_seconds,
            900
        );
        assert!(reserve(&db, user, &p, "test", Uuid::new_v4(), 1)
            .await
            .is_err());
        sqlx::query(
            "UPDATE prefill_compute.runs SET created_at=now()-interval '1000 seconds' WHERE id=$1",
        )
        .bind(run.id)
        .execute(&db)
        .await
        .unwrap();
        finish(&db, run.id, true).await.unwrap();
        let seconds: i64 =
            sqlx::query_scalar("SELECT seconds FROM prefill_compute.overage_outbox WHERE id=$1")
                .bind(run.id)
                .fetch_one(&db)
                .await
                .unwrap();
        assert_eq!(seconds, 900);
        assert!(reserve(&db, user, &p, "test", resource, 1).await.is_err());
        sqlx::query("DELETE FROM prefill_compute.overage_outbox WHERE id=$1")
            .bind(run.id)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("DELETE FROM prefill_compute.runs WHERE user_id=$1")
            .bind(user)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query("DELETE FROM prefill_compute.disks WHERE user_id=$1")
            .bind(user)
            .execute(&db)
            .await
            .unwrap();
    }
}
mod service_limits;
pub use service_limits::*;
mod service_usage;
pub use service_usage::*;
mod service_reservations;
pub use service_reservations::*;
mod service_cleanup;
pub use service_cleanup::*;
