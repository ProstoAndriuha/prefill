use super::*;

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
