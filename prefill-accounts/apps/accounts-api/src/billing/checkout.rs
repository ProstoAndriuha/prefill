use super::*;

#[derive(Deserialize)]
pub struct CheckoutRequest {
    #[serde(default = "default_plan")]
    pub(super) plan_id: String,
    pub(super) interval: String,
}

pub(super) fn default_plan() -> String { PERSONAL.to_owned() }

pub(super) fn plan_of(text: &str) -> Result<&'static str, ApiError> {
    match text {
        "personal" => Ok("personal"),
        "pro" => Ok("pro"),
        _ => Err(ApiError(StatusCode::BAD_REQUEST, "invalid_request")),
    }
}

pub(super) fn interval_of(text: &str) -> Result<&'static str, ApiError> {
    match text {
        "month" => Ok("month"),
        "year" => Ok("year"),
        _ => Err(ApiError(StatusCode::BAD_REQUEST, "invalid_request")),
    }
}

#[derive(Serialize)]
pub struct Url {
    pub(super) url: String,
}

pub async fn checkout(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<CheckoutRequest>) -> Result<Json<Url>, ApiError> {
    let billing = state.billing.as_ref().ok_or_else(unavailable)?;
    let user = auth::session_user(&state, &headers).await?;
    if !state.limits.account.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    if user.email_verified_at.is_none() {
        return Err(ApiError(StatusCode::FORBIDDEN, "email_unverified"));
    }
    let interval = interval_of(&req.interval)?;
    let plan = plan_of(&req.plan_id)?;
    let (sub, customer): (Option<String>, Option<String>) = sqlx::query_as("SELECT billing_subscription_id,billing_customer_id FROM users WHERE id = $1")
        .bind(user.id)
        .fetch_one(&state.db)
        .await
        .map_err(auth::db_error)?;
    // A second checkout would bill twice; switching interval has its own endpoint.
    if sub.is_some() {
        return Err(ApiError(StatusCode::CONFLICT, "already_subscribed"));
    }
    // The user's id is Polar's external customer id, and rides along as metadata that Polar copies
    // onto the subscription, so a webhook can always be matched back to the account.
    let mut body = json!({
        "products": [billing.products[&(plan, interval)]],
        "customer_email": user.email,
        "metadata": { "app_user_id": user.id.to_string() },
        "success_url": format!("{}/?billing=success", crate::internal::app_url(&state, &headers)),
        "return_url": format!("{}/?billing=cancelled", crate::internal::app_url(&state, &headers)),
    });
    if let Some(customer) = customer {
        body["customer_id"] = json!(customer);
    } else {
        body["external_customer_id"] = json!(user.id.to_string());
    }
    let session = billing
        .post(
            "/checkouts/",
            &body,
        )
        .await?;
    let url = session["url"].as_str().ok_or(ApiError(StatusCode::BAD_GATEWAY, "billing_error"))?;
    Ok(Json(Url { url: url.to_owned() }))
}

pub async fn portal(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Url>, ApiError> {
    let billing = state.billing.as_ref().ok_or_else(unavailable)?;
    let user = auth::session_user(&state, &headers).await?;
    let customer: Option<String> = sqlx::query_scalar("SELECT billing_customer_id FROM users WHERE id = $1")
        .bind(user.id)
        .fetch_one(&state.db)
        .await
        .map_err(auth::db_error)?;
    let Some(customer) = customer else {
        return Err(ApiError(StatusCode::CONFLICT, "no_subscription"));
    };
    // Migrated customers may still carry an obsolete external id at Polar.
    let session = billing
        .post("/customer-sessions/", &json!({ "customer_id": customer, "return_url": format!("{}/", crate::internal::app_url(&state, &headers)) }))
        .await?;
    let url = session["customer_portal_url"].as_str().ok_or(ApiError(StatusCode::BAD_GATEWAY, "billing_error"))?;
    Ok(Json(Url { url: url.to_owned() }))
}

/// The user's live subscription id, or 409 when there is none.
pub(super) async fn live_subscription(state: &AppState, user: Uuid) -> Result<String, ApiError> {
    sqlx::query_scalar::<_, Option<String>>("SELECT billing_subscription_id FROM users WHERE id = $1")
        .bind(user)
        .fetch_one(&state.db)
        .await
        .map_err(auth::db_error)?
        .ok_or(ApiError(StatusCode::CONFLICT, "no_subscription"))
}

#[derive(Deserialize)]
pub struct ChangeRequest {
    pub(super) plan_id: Option<String>,
    pub(super) interval: String,
}

/// Switch a live subscription between monthly and yearly. Polar charges or credits the days left;
/// the change is recorded when its webhook arrives.
pub async fn change(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<ChangeRequest>) -> Result<Json<Done>, ApiError> {
    let billing = state.billing.as_ref().ok_or_else(unavailable)?;
    let user = auth::session_user(&state, &headers).await?;
    if !state.limits.account.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    let interval = interval_of(&req.interval)?;
    let plan = plan_of(req.plan_id.as_deref().unwrap_or(&user.plan_id))?;
    // Storage reservations lock the same account row. Check the target allowance
    // after taking that lock so a concurrent reservation cannot bypass this check.
    let mut tx = state.db.begin().await.map_err(auth::db_error)?;
    let (sub, current_limit): (Option<String>, i64) = sqlx::query_as(
        "SELECT u.billing_subscription_id,p.storage_limit_bytes FROM users u
         JOIN plans p ON p.id=u.plan_id WHERE u.id=$1 FOR UPDATE OF u")
        .bind(user.id).fetch_one(&mut *tx).await.map_err(auth::db_error)?;
    let sub = sub.ok_or(ApiError(StatusCode::CONFLICT, "no_subscription"))?;
    let target_limit: i64 = sqlx::query_scalar("SELECT storage_limit_bytes FROM plans WHERE id=$1")
        .bind(plan).fetch_one(&mut *tx).await.map_err(auth::db_error)?;
    if target_limit < current_limit {
        let used: i64 = sqlx::query_scalar(
            "SELECT COALESCE(sum(bytes),0)::bigint FROM storage_usage WHERE user_id=$1")
            .bind(user.id).fetch_one(&mut *tx).await.map_err(auth::db_error)?;
        if used > target_limit { return Err(ApiError(StatusCode::CONFLICT, "storage_full")); }
    }
    billing
        .patch(&format!("/subscriptions/{sub}"), &json!({ "product_id": billing.products[&(plan, interval)], "proration_behavior": "prorate" }))
        .await?;
    tx.commit().await.map_err(auth::db_error)?;
    tracing::info!(user = %user.id, interval, "interval change requested");
    Ok(Json(Done { ok: true }))
}

/// End the subscription at the end of the paid period. Always allowed, however much they store:
/// what happens to the files after that is `lapse`'s business.
pub async fn cancel(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Done>, ApiError> {
    let billing = state.billing.as_ref().ok_or_else(unavailable)?;
    let user = auth::session_user(&state, &headers).await?;
    if !state.limits.account.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    let sub = live_subscription(&state, user.id).await?;
    billing.patch(&format!("/subscriptions/{sub}"), &json!({ "cancel_at_period_end": true })).await?;
    tracing::info!(user = %user.id, "cancel at period end requested");
    Ok(Json(Done { ok: true }))
}

/// Take back a cancel that hasn't happened yet.
pub async fn resume(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Done>, ApiError> {
    let billing = state.billing.as_ref().ok_or_else(unavailable)?;
    let user = auth::session_user(&state, &headers).await?;
    let sub = live_subscription(&state, user.id).await?;
    billing.patch(&format!("/subscriptions/{sub}"), &json!({ "cancel_at_period_end": false })).await?;
    Ok(Json(Done { ok: true }))
}

/// Before an account is deleted: end its subscription so it isn't billed again.
pub async fn cancel_for_deletion(state: &AppState, user: Uuid) -> Result<(), ApiError> {
    let (sub, overage): (Option<String>, Option<String>) = sqlx::query_as("SELECT billing_subscription_id,compute_overage_subscription_id FROM users WHERE id = $1")
        .bind(user)
        .fetch_one(&state.db)
        .await
        .map_err(auth::db_error)?;
    let Some(billing) = state.billing.as_ref() else { return Ok(()) };
    for sub in [sub, overage].into_iter().flatten() {
    // DELETE revokes the subscription at once in Polar.
    let res = billing
        .http
        .delete(format!("{}/subscriptions/{sub}", billing.api))
        .bearer_auth(&billing.token)
        .send()
        .await
        .map_err(|e| {
            tracing::error!(error = %e, "revoking subscription failed");
            ApiError(StatusCode::BAD_GATEWAY, "billing_error")
        })?;
    // Already gone is fine; anything else stops the delete so nobody keeps paying for nothing.
    if !res.status().is_success() && res.status() != StatusCode::NOT_FOUND {
        tracing::error!(status = %res.status(), "polar would not revoke the subscription");
        return Err(ApiError(StatusCode::BAD_GATEWAY, "billing_error"));
    }
    }
    Ok(())
}
