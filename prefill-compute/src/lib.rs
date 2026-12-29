//! Shared cloud compute reservations. All applications must use the same Postgres database.
use chrono::{DateTime, Datelike, Months, TimeZone, Utc};
use prefill_account::Plan;
use serde::Serialize;
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

pub const IDLE_SECONDS: i64 = 300;
pub const OVERAGE_MICROS_PER_HOUR: i64 = 40_000;

#[derive(Clone, Copy, Debug, Serialize)]
pub struct Limits {
    pub hours_monthly: i64,
    pub concurrent: i64,
    pub timeout_minutes: i64,
    pub retained_disks: i64,
    pub retention_hours: i64,
    pub max_weight: i64,
}
impl Limits {
    pub fn for_plan(plan: &Plan) -> Self {
        let (concurrent, timeout_minutes, retained_disks, retention_hours, max_weight) =
            match plan.id.as_str() {
                "pro" => (20, 180, 50, 336, 4),
                "personal" | "prefill" => (10, 180, 15, 168, 1),
                _ => (2, 60, 1, 24, 1),
            };
        Self {
            hours_monthly: plan.compute_hours_monthly.max(0),
            concurrent,
            timeout_minutes,
            retained_disks,
            retention_hours,
            max_weight,
        }
    }
}

#[derive(Debug)]
pub enum Error {
    Db(sqlx::Error),
    Limit(&'static str),
}
impl From<sqlx::Error> for Error {
    fn from(e: sqlx::Error) -> Self {
        Self::Db(e)
    }
}

pub async fn initialize(db: &PgPool) -> Result<(), sqlx::Error> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='prefill_compute')",
    )
    .fetch_one(db)
    .await?;
    if !exists {
        sqlx::query("CREATE SCHEMA prefill_compute")
            .execute(db)
            .await?;
    }
    // Avoid repeated DDL locks on an already provisioned production schema.
    let ready: bool = sqlx::query_scalar(
        "SELECT to_regclass('prefill_compute.overage_outbox') IS NOT NULL
          AND to_regclass('prefill_compute.disks') IS NOT NULL
          AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='prefill_compute'
            AND table_name='runs' AND column_name='cycle_start' AND is_nullable='NO')
          AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='prefill_compute'
            AND table_name='runs' AND column_name='cycle_end' AND is_nullable='NO')",
    )
    .fetch_one(db)
    .await?;
    if !ready {
        sqlx::raw_sql(include_str!("schema.sql"))
            .execute(db)
            .await?;
    }
    Ok(())
}

async fn lock(tx: &mut Transaction<'_, Postgres>, user: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 78231))")
        .bind(user.to_string())
        .execute(&mut **tx)
        .await?;
    Ok(())
}

#[derive(Debug, Serialize)]
pub struct Usage {
    pub limits: Limits,
    pub used_weighted_seconds: i64,
    pub reserved_weighted_seconds: i64,
    pub remaining_weighted_seconds: i64,
    pub active: i64,
    pub retained_disks: i64,
    pub overage_enabled: bool,
    pub overage_cap_cents: i64,
    pub cycle_start: DateTime<Utc>,
    pub cycle_end: DateTime<Utc>,
}

fn cycle(plan: &Plan) -> Result<(DateTime<Utc>, DateTime<Utc>), Error> {
    let now = Utc::now();
    if let (Ok(start), Ok(end)) = (
        DateTime::parse_from_rfc3339(&plan.compute_cycle_start),
        DateTime::parse_from_rfc3339(&plan.compute_cycle_end),
    ) {
        let (start, end) = (start.with_timezone(&Utc), end.with_timezone(&Utc));
        if start <= now && now < end {
            return Ok((start, end));
        }
    }
    // Older account responses may omit cycle bounds. Only free accounts can
    // safely fall back to the UTC calendar month.
    if plan.paid {
        return Err(Error::Limit("compute_plan_unavailable"));
    }
    let start = Utc
        .with_ymd_and_hms(now.year(), now.month(), 1, 0, 0, 0)
        .single()
        .ok_or(Error::Limit("compute_plan_unavailable"))?;
    let end = start
        .checked_add_months(Months::new(1))
        .ok_or(Error::Limit("compute_plan_unavailable"))?;
    Ok((start, end))
}

async fn usage_in(
    tx: &mut Transaction<'_, Postgres>,
    user: Uuid,
    plan: &Plan,
    cycle_start: DateTime<Utc>,
    cycle_end: DateTime<Utc>,
) -> Result<Usage, sqlx::Error> {
    let limits = Limits::for_plan(plan);
    let (used, reserved): (i64, i64) = sqlx::query_as(
        "SELECT COALESCE(SUM(charged_seconds),0)::bigint,
         COALESCE(SUM(CASE WHEN state IN ('starting','running','stopping') THEN reserved_seconds ELSE 0 END),0)::bigint
         FROM prefill_compute.runs WHERE user_id=$1 AND cycle_start=$2")
        .bind(user).bind(cycle_start).fetch_one(&mut **tx).await?;
    // Concurrency spans month boundaries.
    let active: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM prefill_compute.runs WHERE user_id=$1 AND state IN ('starting','running','stopping')")
        .bind(user).fetch_one(&mut **tx).await?;
    let disks: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM prefill_compute.disks WHERE user_id=$1")
            .bind(user)
            .fetch_one(&mut **tx)
            .await?;
    Ok(Usage {
        limits,
        cycle_start,
        cycle_end,
        used_weighted_seconds: used,
        reserved_weighted_seconds: reserved,
        remaining_weighted_seconds: (limits.hours_monthly * 3600 - used - reserved).max(0),
        active,
        retained_disks: disks,
        overage_enabled: plan.compute_overage_active && plan.compute_overage_cap_cents > 0,
        overage_cap_cents: if plan.compute_overage_active {
            plan.compute_overage_cap_cents.max(0)
        } else {
            0
        },
    })
}

pub async fn usage(db: &PgPool, user: Uuid, plan: &Plan) -> Result<Usage, Error> {
    let (start, end) = cycle(plan)?;
    let mut tx = db.begin().await?;
    lock(&mut tx, user).await?;
    let result = usage_in(&mut tx, user, plan, start, end).await?;
    tx.commit().await?;
    Ok(result)
}

#[derive(Debug)]
pub struct Reservation {
    pub id: Uuid,
    pub deadline: DateTime<Utc>,
}

/// A resource ID is stable across wakes. Reserve the full maximum runtime before starting.
/// A second start for the same resource is rejected until the first has stopped.
pub async fn reserve(
    db: &PgPool,
    user: Uuid,
    plan: &Plan,
    app: &str,
    resource: Uuid,
    weight: i64,
) -> Result<Reservation, Error> {
    let limits = Limits::for_plan(plan);
    if !matches!(weight, 1 | 2 | 4) || weight > limits.max_weight {
        return Err(Error::Limit("compute_size_unavailable"));
    }
    let mut tx = db.begin().await?;
    lock(&mut tx, user).await?;
    let (cycle_start, cycle_end) = cycle(plan)?;
    let u = usage_in(&mut tx, user, plan, cycle_start, cycle_end).await?;
    if u.active >= limits.concurrent {
        return Err(Error::Limit("compute_concurrency_limit"));
    }
    let busy: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM prefill_compute.runs WHERE app=$1 AND resource_id=$2 AND state IN ('starting','running','stopping'))")
        .bind(app).bind(resource).fetch_one(&mut *tx).await?;
    if busy {
        return Err(Error::Limit("compute_already_running"));
    }
    let disk: Option<(i64, bool)> = sqlx::query_as("SELECT weight,deleting FROM prefill_compute.disks WHERE app=$1 AND resource_id=$2 AND user_id=$3")
        .bind(app).bind(resource).bind(user).fetch_optional(&mut *tx).await?;
    if let Some((size, deleting)) = disk {
        if deleting {
            return Err(Error::Limit("compute_disk_deleting"));
        }
        if size != weight {
            return Err(Error::Limit("compute_disk_size_mismatch"));
        }
    }
    if disk.is_none() && u.retained_disks >= limits.retained_disks {
        return Err(Error::Limit("compute_disk_limit"));
    }
    let cycle_seconds = (cycle_end - Utc::now()).num_seconds();
    // One cent buys 900 weighted seconds at $0.04 per weighted hour.
    let allowance = limits
        .hours_monthly
        .saturating_mul(3600)
        .saturating_add(u.overage_cap_cents.saturating_mul(900));
    let available = allowance
        .saturating_sub(u.used_weighted_seconds)
        .saturating_sub(u.reserved_weighted_seconds)
        .max(0);
    let seconds = (limits.timeout_minutes * 60)
        .min(available / weight)
        .min(cycle_seconds.saturating_sub(1));
    if seconds <= 0 {
        return Err(Error::Limit("compute_quota_exhausted"));
    }
    if disk.is_none() {
        sqlx::query("INSERT INTO prefill_compute.disks(app,resource_id,user_id,retention_hours,weight) VALUES($1,$2,$3,$4,$5)")
            .bind(app).bind(resource).bind(user).bind(limits.retention_hours).bind(weight).execute(&mut *tx).await?;
    }
    sqlx::query("UPDATE prefill_compute.disks SET expires_at=NULL,retention_hours=$3 WHERE app=$1 AND resource_id=$2")
        .bind(app)
        .bind(resource)
        .bind(limits.retention_hours)
        .execute(&mut *tx)
        .await?;
    let id = Uuid::new_v4();
    let deadline: DateTime<Utc> = sqlx::query_scalar(
        "INSERT INTO prefill_compute.runs(id,user_id,app,resource_id,weight,month_start,state,reserved_seconds,deadline,included_seconds,cycle_start,cycle_end)
         VALUES($1,$2,$3,$4,$5,($9::timestamptz AT TIME ZONE 'UTC')::date,'starting',$6,now()+make_interval(secs=>$7),$8,$9,$10)
         RETURNING deadline")
        .bind(id).bind(user).bind(app).bind(resource).bind(weight).bind(seconds*weight).bind(seconds as f64).bind(limits.hours_monthly.saturating_mul(3600)).bind(cycle_start).bind(cycle_end)
        .fetch_one(&mut *tx).await?;
    tx.commit().await?;
    Ok(Reservation { id, deadline })
}

/// Call only after provider confirms stop, including failed starts where no VM exists.
pub async fn finish(db: &PgPool, id: Uuid, started: bool) -> Result<(), sqlx::Error> {
    let mut tx = db.begin().await?;
    let user: Option<Uuid> =
        sqlx::query_scalar("SELECT user_id FROM prefill_compute.runs WHERE id=$1")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
    let Some(user) = user else {
        return Ok(());
    };
    lock(&mut tx, user).await?;
    let run: Option<(i64, DateTime<Utc>, DateTime<Utc>, i64)> = sqlx::query_as(
        "UPDATE prefill_compute.runs SET state='finished', ended_at=now(),
         charged_seconds=CASE WHEN $2 THEN LEAST(reserved_seconds, GREATEST(0,ceil(EXTRACT(EPOCH FROM (now()-created_at)))::bigint)*weight) ELSE 0 END
         WHERE id=$1 AND state IN ('starting','running','stopping')
         RETURNING charged_seconds,cycle_start,cycle_end,included_seconds")
        .bind(id).bind(started).fetch_optional(&mut *tx).await?;
    if let Some((charged, start, end, included)) = run {
        let other: i64 = sqlx::query_scalar("SELECT COALESCE(SUM(charged_seconds),0)::bigint FROM prefill_compute.runs WHERE user_id=$1 AND cycle_start=$2 AND id<>$3")
            .bind(user).bind(start).bind(id).fetch_one(&mut *tx).await?;
        let overage = (other.saturating_add(charged) - included).max(0) - (other - included).max(0);
        if overage > 0 {
            sqlx::query("INSERT INTO prefill_compute.overage_outbox(id,user_id,seconds,created_at)
                VALUES($1,$2,$3,LEAST(now(),$4::timestamptz - interval '1 second')) ON CONFLICT DO NOTHING")
                .bind(id).bind(user).bind(overage).bind(end).execute(&mut *tx).await?;
        }
    }
    tx.commit().await?;
    Ok(())
}

pub async fn running(db: &PgPool, id: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE prefill_compute.runs SET state='running' WHERE id=$1 AND state='starting'")
        .bind(id)
        .execute(db)
        .await?;
    Ok(())
}

pub async fn forget_disk(db: &PgPool, app: &str, resource: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM prefill_compute.disks WHERE app=$1 AND resource_id=$2")
        .bind(app)
        .bind(resource)
        .execute(db)
        .await?;
    Ok(())
}

/// Block new starts while a caller destroys the provider disk.
pub async fn begin_delete(db: &PgPool, user: Uuid, app: &str, resource: Uuid) -> Result<(), Error> {
    let mut tx = db.begin().await?;
    lock(&mut tx, user).await?;
    let busy: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM prefill_compute.runs WHERE app=$1 AND resource_id=$2 AND state IN ('starting','running','stopping'))")
        .bind(app).bind(resource).fetch_one(&mut *tx).await?;
    if busy {
        return Err(Error::Limit("compute_still_running"));
    }
    sqlx::query(
        "INSERT INTO prefill_compute.disks(app,resource_id,user_id,retention_hours,deleting)
        VALUES($1,$2,$3,24,true) ON CONFLICT(app,resource_id) DO UPDATE SET deleting=true
        WHERE prefill_compute.disks.user_id=EXCLUDED.user_id",
    )
    .bind(app)
    .bind(resource)
    .bind(user)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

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

/// Claim an expired disk for deletion only after its owner opted in. The caller
/// must verify consent and destroy the provider disk before forgetting the slot.
pub async fn claim_expired(
    db: &PgPool,
    user: Uuid,
    app: &str,
    resource: Uuid,
) -> Result<bool, Error> {
    let mut tx = db.begin().await?;
    lock(&mut tx, user).await?;
    let claimed: Option<Uuid> = sqlx::query_scalar(
        "UPDATE prefill_compute.disks d SET deleting=true
         WHERE d.user_id=$1 AND d.app=$2 AND d.resource_id=$3 AND d.expires_at<=now()
         AND NOT EXISTS (SELECT 1 FROM prefill_compute.runs r WHERE r.app=d.app AND r.resource_id=d.resource_id
             AND r.state IN ('starting','running','stopping'))
         RETURNING resource_id"
    ).bind(user).bind(app).bind(resource).fetch_optional(&mut *tx).await?;
    tx.commit().await?;
    Ok(claimed.is_some())
}
