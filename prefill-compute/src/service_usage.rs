use super::*;

pub(super) async fn lock(tx: &mut Transaction<'_, Postgres>, user: Uuid) -> Result<(), sqlx::Error> {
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

pub(super) fn cycle(plan: &Plan) -> Result<(DateTime<Utc>, DateTime<Utc>), Error> {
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

pub(super) async fn usage_in(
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
