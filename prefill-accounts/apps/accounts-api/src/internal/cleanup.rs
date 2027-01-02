use super::*;

/// Ask every product to delete this user's data. Any failure stops the account deletion, so
/// the person can try again rather than lose their login with data still held somewhere.
pub async fn purge_everywhere(state: &AppState, user: Uuid) -> Result<(), ApiError> {
    for app in state.apps.iter() {
        let Some(base) = &app.internal else { continue };
        let res = state
            .http
            .post(format!("{base}/internal/purge"))
            .bearer_auth(state.internal_token.as_ref())
            .json(&serde_json::json!({ "user_id": user }))
            .send()
            .await;
        match res {
            Ok(r) if r.status().is_success() => {}
            Ok(r) => {
                tracing::error!(app = %app.id, status = %r.status(), "product refused to delete user data");
                return Err(ApiError(StatusCode::BAD_GATEWAY, "delete_failed"));
            }
            Err(e) => {
                tracing::error!(app = %app.id, error = %e, "product could not be reached to delete user data");
                return Err(ApiError(StatusCode::BAD_GATEWAY, "delete_failed"));
            }
        }
    }
    Ok(())
}

#[derive(Deserialize, Serialize)]
pub(super) struct Candidate {
    pub(super) id: Uuid,
    pub(super) class: i16,
    pub(super) created: i64,
    pub(super) token: i32,
    pub(super) bytes: i64,
    pub(super) external: bool,
}

#[derive(Serialize)]
pub struct Review {
    pub(super) key: String,
    pub(super) bytes: i64,
    pub(super) class: i16,
    pub(super) keep: bool,
    pub(super) remove: bool,
}

pub(super) type Totals = std::collections::BTreeMap<String, i64>;

pub(super) type Inventory<'a> = Vec<(&'a App, &'a String, Candidate)>;

pub(super) async fn inventory(state: &AppState, user: Uuid) -> anyhow::Result<(Inventory<'_>, Totals)> {
    let mut candidates = Vec::new();
    let mut totals = Totals::new();
    for app in state.apps.iter() {
        let Some(base) = &app.internal else { continue };
        let items: Vec<Candidate> = state
            .http
            .post(format!("{base}/internal/cleanup-list"))
            .bearer_auth(state.internal_token.as_ref())
            .json(&serde_json::json!({ "user_id": user }))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        for item in items {
            anyhow::ensure!(item.bytes > 0 && (0..=2).contains(&item.class), "invalid inventory");
            *totals.entry(app.id.clone()).or_default() += item.bytes;
            candidates.push((app, base, item));
        }
    }
    candidates.sort_by_key(|(_, _, i)| (i.class, i.created, i.id));
    Ok((candidates, totals))
}

pub(super) fn review(items: &Inventory<'_>, limit: i64, keep: &[String]) -> Vec<Review> {
    let mut remaining: i64 = items.iter().map(|(_, _, i)| i.bytes).sum();
    let protected = keep.iter().collect::<std::collections::HashSet<_>>();
    items
        .iter()
        .map(|(app, _, item)| {
            let key = format!("{}/{}", app.id, item.id);
            let keep = protected.contains(&key);
            let remove = !keep && remaining > limit;
            if remove {
                remaining -= item.bytes;
            }
            Review {
                key,
                bytes: item.bytes,
                class: item.class,
                keep,
                remove,
            }
        })
        .collect()
}

#[derive(Deserialize)]
pub struct Choice {
    pub(super) keep: Vec<String>,
}

pub async fn preview(
    State(state): State<AppState>,
    headers: HeaderMap,
    choice: Option<Json<Choice>>,
) -> Result<Json<Vec<Review>>, ApiError> {
    let user = auth::session_user(&state, &headers).await?;
    if user.plan_id != "free" || user.storage_used_bytes <= user.storage_limit_bytes {
        return Err(ApiError(StatusCode::CONFLICT, "within_limit"));
    }
    let (items, totals) = inventory(&state, user.id)
        .await
        .map_err(|_| ApiError(StatusCode::SERVICE_UNAVAILABLE, "inventory_unavailable"))?;
    if totals.values().sum::<i64>() != user.storage_used_bytes {
        return Err(ApiError(StatusCode::CONFLICT, "inventory_changed"));
    }
    let (keep, save) = match choice {
        Some(Json(c)) => (c.keep, true),
        None => (
            sqlx::query_scalar::<_, Vec<String>>("SELECT cleanup_keep FROM users WHERE id=$1")
                .bind(user.id)
                .fetch_one(&state.db)
                .await
                .map_err(auth::db_error)?,
            false,
        ),
    };
    let rows = review(&items, user.storage_limit_bytes, &keep);
    if save {
        let kept = rows.iter().filter(|r| r.keep).collect::<Vec<_>>();
        if kept.len() != keep.len() || kept.iter().map(|r| r.bytes).sum::<i64>() > user.storage_limit_bytes {
            return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_selection"));
        }
        sqlx::query("UPDATE users SET cleanup_keep=$2 WHERE id=$1 AND plan_id='free'")
            .bind(user.id)
            .bind(&keep)
            .execute(&state.db)
            .await
            .map_err(auth::db_error)?;
    }
    Ok(Json(rows))
}

pub async fn warning_scope(state: &AppState, user: Uuid) -> anyhow::Result<Vec<String>> {
    let (items, totals) = inventory(state, user).await?;
    let (limit, keep, used): (i64, Vec<String>, i64) = sqlx::query_as(
        "SELECT storage_limit_bytes,cleanup_keep,(SELECT sum(bytes)::bigint FROM storage_usage WHERE user_id=$1)
         FROM plans JOIN users ON plans.id=users.plan_id WHERE users.id=$1 AND plan_id='free'",
    )
    .bind(user)
    .fetch_one(&state.db)
    .await?;
    anyhow::ensure!(totals.values().sum::<i64>() == used, "waiting for recount");
    Ok(review(&items, limit, &keep)
        .into_iter()
        .filter(|r| r.remove)
        .map(|r| r.key)
        .collect())
}

/// Serialize each decision with plan changes and account usage. Products
/// never call back into Accounts while fulfilling a cleanup request.
pub async fn trim_storage(state: &AppState, user: Uuid, since: chrono::DateTime<chrono::Utc>) -> anyhow::Result<u64> {
    let (candidates, mut totals) = inventory(state, user).await?;
    let (limit,keep,warned):(i64,Vec<String>,Vec<String>)=sqlx::query_as(
        "SELECT storage_limit_bytes,cleanup_keep,cleanup_warned FROM plans JOIN users ON plans.id=users.plan_id WHERE users.id=$1 AND plan_id='free'")
        .bind(user).fetch_one(&state.db).await?;
    let rows = review(&candidates, limit, &keep);
    let approved = warned.iter().collect::<std::collections::HashSet<_>>();
    if rows.iter().any(|r| r.remove && !approved.contains(&r.key)) {
        // The set grew since the final warning. Send a fresh one on the next sweep.
        sqlx::query("UPDATE users SET over_notices=2 WHERE id=$1 AND over_since=$2")
            .bind(user)
            .bind(since)
            .execute(&state.db)
            .await?;
        return Ok(0);
    }
    let mut deleted = 0;
    for ((app, base, item), row) in candidates.into_iter().zip(rows) {
        if !row.remove {
            continue;
        }
        let mut tx = state.db.begin().await?;
        let limit: Option<i64> = sqlx::query_scalar(
            "SELECT p.storage_limit_bytes FROM users u JOIN plans p ON p.id=u.plan_id
             WHERE u.id=$1 AND u.plan_id='free' AND u.over_since=$2 AND u.over_notices=3
             AND u.files_deleted_at IS NULL AND u.cleanup_keep=$3 AND u.cleanup_warned=$4 FOR UPDATE OF u",
        )
        .bind(user)
        .bind(since)
        .bind(&keep)
        .bind(&warned)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(limit) = limit else {
            anyhow::bail!("entitlement or selection changed")
        };
        let rows: Vec<(String, i64)> = sqlx::query_as("SELECT app,bytes FROM storage_usage WHERE user_id=$1 AND bytes>0")
            .bind(user)
            .fetch_all(&mut *tx)
            .await?;
        let ledger = rows.into_iter().collect::<std::collections::BTreeMap<_, _>>();
        if ledger.values().sum::<i64>() <= limit {
            return Ok(deleted);
        }
        anyhow::ensure!(ledger == totals, "inventory differs from ledger, waiting for recount");
        state
            .http
            .post(format!("{base}/internal/cleanup-item"))
            .bearer_auth(state.internal_token.as_ref())
            .json(&serde_json::json!({"user_id":user,"item":item}))
            .send()
            .await?
            .error_for_status()?;
        sqlx::query("UPDATE storage_usage SET bytes=bytes-$3,updated_at=now() WHERE user_id=$1 AND app=$2")
            .bind(user)
            .bind(&app.id)
            .bind(item.bytes)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        let remaining = totals.get_mut(&app.id).unwrap();
        *remaining -= item.bytes;
        if *remaining == 0 {
            totals.remove(&app.id);
        }
        deleted += 1;
        if totals.values().sum::<i64>() <= limit {
            return Ok(deleted);
        }
    }
    anyhow::bail!("no eligible inventory")
}
