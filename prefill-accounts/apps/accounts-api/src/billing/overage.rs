//! Optional, separately purchased metered compute. No existing base subscription is modified.
use super::{Billing, unavailable};
use crate::{auth, util::ApiError, AppState};
use axum::{extract::State, http::{HeaderMap, StatusCode}, Json};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

const MAX_CAP_CENTS: i64 = 100_000;

#[derive(Deserialize)]
pub struct Request { cap_cents: i64 }

#[derive(Serialize)]
pub struct Response { url: Option<String> }

pub async fn configure(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<Request>) -> Result<Json<Response>, ApiError> {
    let billing = state.billing.as_ref().ok_or_else(unavailable)?;
    let product = billing.overage_product.as_ref().ok_or_else(unavailable)?;
    if !(0..=MAX_CAP_CENTS).contains(&req.cap_cents) {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_request"));
    }
    let user = auth::session_user(&state, &headers).await?;
    if !state.limits.account.allow(&user.id.to_string()) { return Err(ApiError::RATE_LIMITED); }
    if req.cap_cents > 0 && (user.plan_id == "free" || user.email_verified_at.is_none()) {
        return Err(ApiError(StatusCode::FORBIDDEN, "paid_plan_required"));
    }
    let mut tx = state.db.begin().await.map_err(auth::db_error)?;
    let (plan, sub, active, pending_url, customer): (String, Option<String>, bool, Option<String>, Option<String>) = sqlx::query_as(
        "SELECT plan_id,compute_overage_subscription_id,compute_overage_active,compute_overage_checkout_url,billing_customer_id FROM users WHERE id=$1 FOR UPDATE"
    ).bind(user.id).fetch_one(&mut *tx).await.map_err(auth::db_error)?;
    if req.cap_cents > 0 && plan == "free" { return Err(ApiError(StatusCode::FORBIDDEN, "paid_plan_required")); }
    if req.cap_cents > 0 && customer.is_none() { return Err(ApiError(StatusCode::CONFLICT, "no_subscription")); }

    if req.cap_cents == 0 {
        // Stop authorizing usage immediately, even if the provider cannot be reached.
        sqlx::query("UPDATE users SET compute_overage_cap_cents=0,compute_overage_pending_cap_cents=0,compute_overage_request_id=NULL,compute_overage_checkout_url=NULL WHERE id=$1")
            .bind(user.id).execute(&mut *tx).await.map_err(auth::db_error)?;
        tx.commit().await.map_err(auth::db_error)?;
        if let Some(sub) = sub {
            billing.patch(&format!("/subscriptions/{sub}"), &json!({"cancel_at_period_end":true})).await?;
        }
        return Ok(Json(Response { url: None }));
    }
    if sub.is_some() && !active {
        return Err(ApiError(StatusCode::CONFLICT, "overage_payment_required"));
    }
    if let Some(sub) = sub.filter(|_| active) {
        billing.patch(&format!("/subscriptions/{sub}"), &json!({"cancel_at_period_end":false})).await?;
        sqlx::query("UPDATE users SET compute_overage_cap_cents=$2 WHERE id=$1")
            .bind(user.id).bind(req.cap_cents).execute(&mut *tx).await.map_err(auth::db_error)?;
        tx.commit().await.map_err(auth::db_error)?;
        return Ok(Json(Response { url: None }));
    }
    if let Some(url) = pending_url {
        sqlx::query("UPDATE users SET compute_overage_pending_cap_cents=$2 WHERE id=$1")
            .bind(user.id).bind(req.cap_cents).execute(&mut *tx).await.map_err(auth::db_error)?;
        tx.commit().await.map_err(auth::db_error)?;
        return Ok(Json(Response { url: Some(url) }));
    }
    let request_id = Uuid::new_v4();
    let session = billing.post("/checkouts/", &json!({
        "products": [product],
        "customer_id": customer,
        "customer_email": user.email,
        "metadata": {"app_user_id": user.id.to_string(), "compute_overage_request_id": request_id.to_string()},
        "success_url": format!("{}/?billing=success", crate::internal::app_url(&state, &headers)),
        "return_url": format!("{}/?billing=cancelled", crate::internal::app_url(&state, &headers)),
    })).await?;
    let url = session["url"].as_str().ok_or(ApiError(StatusCode::BAD_GATEWAY, "billing_error"))?.to_owned();
    sqlx::query("UPDATE users SET compute_overage_pending_cap_cents=$2,compute_overage_request_id=$3,compute_overage_checkout_url=$4 WHERE id=$1")
        .bind(user.id).bind(req.cap_cents).bind(request_id).bind(&url).execute(&mut *tx).await.map_err(auth::db_error)?;
    tx.commit().await.map_err(auth::db_error)?;
    Ok(Json(Response { url: Some(url) }))
}

pub(crate) async fn apply(db: &sqlx::PgPool, delivery: &str, kind: &str, sub: &Value, at: i64) -> Result<(), ApiError> {
    let mut tx = db.begin().await.map_err(auth::db_error)?;
    let fresh = sqlx::query("INSERT INTO billing_events(id,kind) VALUES($1,$2) ON CONFLICT DO NOTHING")
        .bind(delivery).bind(kind).execute(&mut *tx).await.map_err(auth::db_error)?.rows_affected() == 1;
    if !fresh { return Ok(()); }
    let id = sub["id"].as_str().unwrap_or("");
    let user = sub["metadata"]["app_user_id"].as_str().and_then(|s| s.parse::<Uuid>().ok());
    let request = sub["metadata"]["compute_overage_request_id"].as_str().and_then(|s| s.parse::<Uuid>().ok());
    if !id.is_empty() {
        // Existing links are authoritative. New links require the exact pending request nonce.
        let row: Option<(Uuid, String, Option<String>, Option<Uuid>, i64, i64, Option<String>)> = sqlx::query_as(
            "SELECT id,plan_id,compute_overage_subscription_id,compute_overage_request_id,compute_overage_pending_cap_cents,compute_overage_event_at,billing_customer_id
             FROM users WHERE compute_overage_subscription_id=$1 OR id=$2 FOR UPDATE"
        ).bind(id).bind(user).fetch_optional(&mut *tx).await.map_err(auth::db_error)?;
        if let Some((owner, plan, linked, pending, cap, last, customer)) = row {
            let event_customer = sub["customer"]["id"].as_str().or_else(|| sub["customer_id"].as_str());
            let same_customer = customer.as_deref().is_some_and(|id| Some(id) == event_customer);
            let exact = linked.as_deref() == Some(id);
            let new_link = linked.is_none() && request.is_some() && request == pending && user == Some(owner) && cap > 0 && plan != "free";
            if at >= last && same_customer && (exact || new_link) {
                let status = sub["status"].as_str().unwrap_or("");
                let active = kind != "subscription.revoked" && status == "active";
                let ended = kind == "subscription.revoked" || matches!(status, "canceled" | "unpaid" | "incomplete_expired");
                if active {
                    sqlx::query("UPDATE users SET compute_overage_subscription_id=$2,compute_overage_active=true,
                        compute_overage_cap_cents=CASE WHEN $3 THEN compute_overage_pending_cap_cents ELSE compute_overage_cap_cents END,
                        compute_overage_pending_cap_cents=0,compute_overage_request_id=NULL,compute_overage_checkout_url=NULL,compute_overage_event_at=$4 WHERE id=$1")
                        .bind(owner).bind(id).bind(new_link).bind(at).execute(&mut *tx).await.map_err(auth::db_error)?;
                } else if ended {
                    sqlx::query("UPDATE users SET compute_overage_subscription_id=NULL,compute_overage_active=false,compute_overage_cap_cents=0,
                        compute_overage_pending_cap_cents=0,compute_overage_request_id=NULL,compute_overage_checkout_url=NULL,compute_overage_event_at=$2 WHERE id=$1")
                        .bind(owner).bind(at).execute(&mut *tx).await.map_err(auth::db_error)?;
                } else if exact {
                    sqlx::query("UPDATE users SET compute_overage_active=false,compute_overage_event_at=$2 WHERE id=$1")
                        .bind(owner).bind(at).execute(&mut *tx).await.map_err(auth::db_error)?;
                }
            } else if !exact && active_subscription(sub) {
                tracing::warn!(subscription=id, "unmatched compute overage subscription; no usage authorized");
            }
        }
    }
    tx.commit().await.map_err(auth::db_error)?;
    Ok(())
}

fn active_subscription(sub: &Value) -> bool { sub["status"].as_str() == Some("active") }

/// Send settled, immutable compute events. Polar deduplicates by external_id on retry.
pub async fn deliver_pending(db: &sqlx::PgPool, billing: &Billing) -> anyhow::Result<()> {
    if billing.overage_product.is_none() { return Ok(()); }
    for _ in 0..100 {
        let mut tx = db.begin().await?;
        let row: Option<(Uuid, Uuid, i64, chrono::DateTime<chrono::Utc>, Option<String>)> = sqlx::query_as(
            "SELECT o.id,o.user_id,o.seconds,o.created_at,u.billing_customer_id
             FROM prefill_compute.overage_outbox o JOIN users u ON u.id=o.user_id
             WHERE o.delivered_at IS NULL ORDER BY o.created_at FOR UPDATE OF o SKIP LOCKED LIMIT 1"
        ).fetch_optional(&mut *tx).await?;
        let Some((id, user, seconds, at, customer)) = row else { break };
        anyhow::ensure!(seconds > 0, "invalid compute overage event");
        let mut event = json!({"name":"prefill_compute_overage","external_id":id.to_string(),
            "timestamp":at.to_rfc3339(),"metadata":{"seconds":seconds}});
        if let Some(customer) = customer { event["customer_id"] = json!(customer); }
        else { event["external_customer_id"] = json!(user.to_string()); }
        billing.post("/events/ingest", &json!({"events":[event]})).await
            .map_err(|_| anyhow::anyhow!("Polar rejected compute event {id}"))?;
        sqlx::query("UPDATE prefill_compute.overage_outbox SET delivered_at=now() WHERE id=$1")
            .bind(id).execute(&mut *tx).await?;
        tx.commit().await?;
    }
    Ok(())
}
