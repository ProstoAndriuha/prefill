use super::*;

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
