use super::*;

pub(super) fn compute_error(error: prefill_compute::Error) -> ApiError {
    match error {
        prefill_compute::Error::Limit(code) => ApiError(StatusCode::CONFLICT, code),
        prefill_compute::Error::Db(e) => db_error(e),
    }
}

/// Spawns the idle auto-sleep reaper that stops inactive Agent37 sandboxes to save compute cost.
pub fn spawn_idle_reaper(state: AppState, idle_sleep_secs: u64) {
    let Some(provider): Option<Arc<dyn SandboxProvider>> = state.sandbox.clone() else {
        return;
    };
    prefill_service_config::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(5));
        loop {
            tick.tick().await;
            // Stop pre-metering VMs after rollout. Their disks remain available for
            // the user to wake again under the new reservation policy.
            let legacy: Vec<(Uuid, Uuid, String)> = match sqlx::query_as(
                "WITH candidates AS (
                  SELECT t.id FROM threads t WHERE t.runner_mode='agent37'
                    AND t.sandbox_id IS NOT NULL AND (t.sandbox_state='running'
                      OR (t.sandbox_state='stopping' AND t.updated_at < now()-interval '60 seconds'))
                    AND NOT EXISTS (SELECT 1 FROM prefill_compute.runs r WHERE r.app='code'
                      AND r.resource_id=t.id AND r.state IN ('starting','running','stopping'))
                  FOR UPDATE OF t SKIP LOCKED LIMIT 25
                ) UPDATE threads t SET sandbox_state='stopping',updated_at=now()
                  FROM candidates c WHERE t.id=c.id RETURNING t.id,t.user_id,t.sandbox_id"
            ).fetch_all(&state.db).await {
                Ok(rows) => rows,
                Err(e) => { tracing::error!(error = %e, "legacy sandbox query failed"); continue; }
            };
            for (tid, uid, sid) in legacy {
                if provider.stop(&sid).await.is_ok() {
                    let _ = sqlx::query("INSERT INTO prefill_compute.disks(app,resource_id,user_id,retention_hours,weight,expires_at)
                        SELECT 'code',$1,$2,24,compute_requested_weight,now()+interval '24 hours' FROM threads WHERE id=$1
                        ON CONFLICT(app,resource_id) DO NOTHING")
                        .bind(tid).bind(uid).execute(&state.db).await;
                    let _ = sqlx::query(
                        "UPDATE threads SET sandbox_state='sleeping',updated_at=now() WHERE id=$1",
                    )
                    .bind(tid)
                    .execute(&state.db)
                    .await;
                }
            }
            // Only explicitly temporary workspaces may be destroyed on expiry.
            let expired: Vec<(Uuid, Uuid, String)> = match sqlx::query_as(
                "SELECT t.id,t.user_id,t.sandbox_id FROM threads t JOIN prefill_compute.disks d
                 ON d.app='code' AND d.resource_id=t.id AND d.user_id=t.user_id
                 WHERE t.compute_auto_delete AND t.sandbox_state='sleeping' AND t.sandbox_id IS NOT NULL AND d.expires_at<=now()
                 LIMIT 25",
            )
            .fetch_all(&state.db)
            .await
            {
                Ok(rows) => rows,
                Err(e) => {
                    tracing::error!(error = %e, "expired disk query failed");
                    Vec::new()
                }
            };
            for (tid, uid, sid) in expired {
                match prefill_compute::claim_expired(&state.db, uid, "code", tid).await {
                    Ok(true) => {}
                    Ok(false) => continue,
                    Err(e) => {
                        tracing::error!(error = ?e, "could not claim expired disk");
                        continue;
                    }
                }
                if let Err(e) = provider.destroy(&sid).await {
                    tracing::warn!(error = %e, sandbox_id = %sid, "expired disk deletion failed");
                    continue;
                }
                let cleanup = async {
                    let mut tx = state.db.begin().await?;
                    sqlx::query("UPDATE threads SET sandbox_id=NULL,preview_url=NULL,sandbox_state='expired',updated_at=now()
                        WHERE id=$1 AND sandbox_id=$2")
                        .bind(tid).bind(&sid).execute(&mut *tx).await?;
                    sqlx::query("DELETE FROM prefill_compute.disks WHERE app='code' AND resource_id=$1")
                        .bind(tid).execute(&mut *tx).await?;
                    tx.commit().await
                }.await;
                if let Err(e) = cleanup {
                    tracing::error!(error = %e, "expired disk cleanup failed");
                }
            }
            // Revalidate entitlements while VMs run. If accounts is unavailable, stop
            // rather than risk continuing past a revoked spending limit.
            let users: Vec<Uuid> = match sqlx::query_scalar(
                "SELECT DISTINCT user_id FROM prefill_compute.runs WHERE app='code' AND state IN ('starting','running')"
            ).fetch_all(&state.db).await {
                Ok(users) => users,
                Err(e) => { tracing::error!(error = %e, "compute users query failed"); continue; }
            };
            let revoked: Vec<Uuid> = stream::iter(users)
                .map(|uid| {
                    let state = &state;
                    async move {
                        let allowed = match state.accounts.compute_plan(uid).await {
                            Ok(plan) => match prefill_compute::usage(&state.db, uid, &plan).await {
                                Ok(usage) => {
                                    let allowance = usage.limits.hours_monthly.saturating_mul(3600)
                                        .saturating_add(usage.overage_cap_cents.saturating_mul(900));
                                    let oversized: bool = sqlx::query_scalar(
                                        "SELECT EXISTS(SELECT 1 FROM prefill_compute.runs WHERE user_id=$1 AND state IN ('starting','running','stopping') AND weight>$2)"
                                    ).bind(uid).bind(usage.limits.max_weight).fetch_one(&state.db).await.unwrap_or(true);
                                    usage.used_weighted_seconds.saturating_add(usage.reserved_weighted_seconds) <= allowance
                                        && usage.active <= usage.limits.concurrent && !oversized
                                }
                                Err(_) => false,
                            },
                            Err(_) => false,
                        };
                        if allowed { None } else { Some(uid) }
                    }
                }).buffer_unordered(16).filter_map(|x| async move { x }).collect().await;
            // Claim before stopping. Other replicas may run this reaper concurrently.
            let rows: Vec<(Uuid, Uuid, Uuid, String)> = match sqlx::query_as(
                "WITH candidates AS (
                    SELECT r.id FROM prefill_compute.runs r JOIN threads t ON t.id=r.resource_id
                    WHERE r.app='code' AND r.state IN ('running','stopping','starting')
                      AND t.sandbox_id IS NOT NULL
                      AND ((r.state='running' AND r.user_id=ANY($2)) OR (r.state='stopping' AND r.stopping_at < now()-interval '60 seconds') OR (r.state<>'stopping' AND r.deadline <= now())
                        OR (r.state='running' AND t.agent_state='idle'
                           AND t.last_active_at < now()-make_interval(secs=>$1)))
                    FOR UPDATE OF r SKIP LOCKED LIMIT 25
                 ), claimed AS (
                    UPDATE prefill_compute.runs r SET state='stopping', stopping_at=now()
                    FROM candidates c WHERE r.id=c.id RETURNING r.id,r.user_id,r.resource_id
                 )
                 SELECT c.id,c.user_id,c.resource_id,t.sandbox_id
                 FROM claimed c JOIN threads t ON t.id=c.resource_id"
            ).bind(idle_sleep_secs.min(300) as f64).bind(&revoked).fetch_all(&state.db).await {
                Ok(r) => r,
                Err(e) => { tracing::error!(error = %e, "compute reaper query failed"); continue; }
            };
            for (run, _uid, tid, sid) in rows {
                match provider.stop(&sid).await {
                    Ok(()) => {
                        let update = async {
                            sqlx::query("UPDATE threads SET sandbox_state='sleeping',updated_at=now() WHERE id=$1")
                                .bind(tid).execute(&state.db).await?;
                            sqlx::query("UPDATE prefill_compute.disks SET expires_at=now()+make_interval(hours=>retention_hours::int) WHERE app='code' AND resource_id=$1")
                                .bind(tid).execute(&state.db).await?;
                            prefill_compute::finish(&state.db, run, true).await
                        }.await;
                        if let Err(e) = update {
                            tracing::error!(error = %e, "compute settlement failed");
                        }
                    }
                    Err(e) => {
                        tracing::warn!(error = %e, sandbox_id = %sid, "failed to stop sandbox")
                    }
                }
            }
        }
    });
}
