//! The prefill plan, through Polar (merchant of record). One subscription unlocks every prefill
//! app. Polar's hosted checkout takes the payment and its customer portal handles card and
//! invoices, so no card detail reaches this server. What the server does: start a checkout, open
//! the portal, switch monthly and yearly, cancel and resume, and listen to Polar's webhook to move
//! the user between rows of the `plans` table. Apps read the result through `/internal/session`.
//!
//! Billing is off until `POLAR_ACCESS_TOKEN` and `POLAR_WEBHOOK_SECRET` are set; the endpoints then
//! answer `501 billing_unavailable` and the apps say paid plans aren't open yet.
//!
//! Personal and Pro each have monthly and yearly Polar products. The optional compute
//! overage product is a separate metered subscription.
//! A trial, if any, is set on those products in Polar. `POLAR_SERVER=sandbox` uses Polar's
//! isolated test environment.
//!
//! Webhooks are checked three ways before anything changes: the signature, the delivery id (each
//! one is applied once, in the same transaction as its effect), and the event time (an older event
//! can't undo a newer one). An event about a subscription that isn't the person's current one can
//! never take their plan away.

use std::collections::HashMap;

pub(crate) mod overage;
pub use overage::{configure as configure_overage, deliver_pending as deliver_overage};

use axum::{body::Bytes, extract::State, http::{HeaderMap, StatusCode}, Json};
use base64::{engine::general_purpose::STANDARD, Engine};
use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use uuid::Uuid;

use crate::{
    auth,
    util::{ct_eq, ApiError, Done},
    AppState,
};

/// Legacy prefill subscriptions retain Personal entitlements.
pub const PERSONAL: &str = "personal";

/// Refuse webhook deliveries whose timestamp is further than this from now, to blunt replays.
const TOLERANCE_SECS: i64 = 300;

/// Retired Notes Plus yearly SKU. Only renew an explicitly linked subscription.
/// Never offer this product at checkout or infer ownership from an email.
pub(crate) const NOTES_PLUS_YEARLY: &str = "0471f80e-470e-49d2-8bde-242736ffb5da";

pub struct Billing {
    token: String,
    webhook_secret: String,
    api: &'static str,
    /// (plan, interval) -> Polar product id.
    products: HashMap<(&'static str, &'static str), String>,
    legacy_products: HashMap<String, (&'static str, &'static str)>,
    overage_product: Option<String>,
    http: reqwest::Client,
}

impl Billing {
    pub fn overage_enabled(&self) -> bool {
        self.overage_product.is_some()
    }
    /// None when Polar isn't configured. Half a configuration is an error, so a typo fails at boot.
    pub fn from_config(config: &prefill_service_config::Config) -> anyhow::Result<Option<Self>> {
        let get = |k: &str| config.var(k).ok().filter(|v| !v.is_empty());
        let (Some(token), Some(webhook_secret)) = (get("POLAR_ACCESS_TOKEN"), get("POLAR_WEBHOOK_SECRET")) else {
            anyhow::ensure!(
                get("POLAR_ACCESS_TOKEN").is_none() && get("POLAR_WEBHOOK_SECRET").is_none(),
                "POLAR_ACCESS_TOKEN and POLAR_WEBHOOK_SECRET must be set together"
            );
            tracing::info!("billing is off (no Polar token)");
            return Ok(None);
        };
        let api = match get("POLAR_SERVER").as_deref() {
            None | Some("production") => "https://api.polar.sh/v1",
            Some("sandbox") => "https://sandbox-api.polar.sh/v1",
            Some(other) => anyhow::bail!("POLAR_SERVER must be `production` or `sandbox`, got {other:?}"),
        };
        let mut products = HashMap::new();
        let mut legacy_products = HashMap::new();
        for (plan, interval, var, legacy) in [
            ("personal", "month", "POLAR_PRODUCT_PERSONAL_MONTHLY", Some("POLAR_PRODUCT_MONTHLY")),
            ("personal", "year", "POLAR_PRODUCT_PERSONAL_YEARLY", Some("POLAR_PRODUCT_YEARLY")),
            ("pro", "month", "POLAR_PRODUCT_PRO_MONTHLY", None),
            ("pro", "year", "POLAR_PRODUCT_PRO_YEARLY", None),
        ] {
            let old = legacy.and_then(get);
            let id = get(var).or_else(|| old.clone()).ok_or_else(|| anyhow::anyhow!("{var} is required when Polar is configured"))?;
            if let Some(old) = old { legacy_products.insert(old, (plan, interval)); }
            products.insert((plan, interval), id);
        }
        let unique: std::collections::HashSet<_> = products.values().collect();
        anyhow::ensure!(unique.len() == products.len(), "Polar plan products must differ");
        for (id, target) in &legacy_products {
            anyhow::ensure!(!products.iter().any(|(k, v)| v == id && k != target), "Legacy Polar product conflicts with a plan");
        }
        let overage_product = get("POLAR_COMPUTE_OVERAGE_PRODUCT");
        anyhow::ensure!(!overage_product.as_ref().is_some_and(|id| products.values().any(|v| v == id) || legacy_products.contains_key(id)), "Compute overage product must be separate from plan products");
        tracing::info!(api, "billing is on");
        Ok(Some(Self { token, webhook_secret, api, products, legacy_products, overage_product, http: reqwest::Client::new() }))
    }

    #[cfg(test)]
    pub(crate) fn for_tests() -> Self {
        let products = HashMap::from([
            (("personal", "month"), "prod_month".to_owned()), (("personal", "year"), "prod_year".to_owned()),
            (("pro", "month"), "pro_month".to_owned()), (("pro", "year"), "pro_year".to_owned()),
        ]);
        Self { token: String::new(), webhook_secret: "test-secret".into(), api: "http://127.0.0.1:9", products, legacy_products: HashMap::new(), overage_product: None, http: reqwest::Client::new() }
    }

    fn plan_for_product(&self, product: &str) -> Option<(&'static str, &'static str)> {
        self.products.iter().find(|(_, id)| id.as_str() == product).map(|(k, _)| *k)
            .or_else(|| self.legacy_products.get(product).copied())
    }

    async fn post(&self, path: &str, body: &Value) -> Result<Value, ApiError> {
        let res = self
            .http
            .post(format!("{}{path}", self.api))
            .bearer_auth(&self.token)
            .json(body)
            .send()
            .await
            .map_err(|e| {
                tracing::error!(error = %e, path, "polar request failed");
                ApiError(StatusCode::BAD_GATEWAY, "billing_error")
            })?;
        let status = res.status();
        let out: Value = res.json().await.unwrap_or(Value::Null);
        if !status.is_success() {
            tracing::error!(path, %status, error = %out, "polar refused the request");
            return Err(ApiError(StatusCode::BAD_GATEWAY, "billing_error"));
        }
        Ok(out)
    }
}

impl Billing {
    async fn patch(&self, path: &str, body: &Value) -> Result<Value, ApiError> {
        let res = self
            .http
            .patch(format!("{}{path}", self.api))
            .bearer_auth(&self.token)
            .json(body)
            .send()
            .await
            .map_err(|e| {
                tracing::error!(error = %e, path, "polar request failed");
                ApiError(StatusCode::BAD_GATEWAY, "billing_error")
            })?;
        let status = res.status();
        let out: Value = res.json().await.unwrap_or(Value::Null);
        if !status.is_success() {
            tracing::error!(path, %status, error = %out, "polar refused the request");
            return Err(ApiError(StatusCode::BAD_GATEWAY, "billing_error"));
        }
        Ok(out)
    }
}

fn unavailable() -> ApiError {
    ApiError(StatusCode::NOT_IMPLEMENTED, "billing_unavailable")
}

#[derive(Serialize)]
pub struct PlanInfo {
    id: String,
    name: String,
    /// True for the paid plan, whatever price it shows (a price may not be set yet).
    paid: bool,
    storage_limit_bytes: i64,
    compute_hours_monthly: i64,
    price_monthly_cents: i32,
    price_yearly_cents: i32,
}

#[derive(Serialize)]
pub struct Current {
    plan_id: String,
    interval: Option<String>,
    status: Option<String>,
    /// RFC 3339.
    renews_at: Option<String>,
    /// The subscription ends at the end of the paid period.
    cancels: bool,
    /// There is a customer to open the portal for (invoices, card).
    can_manage: bool,
    /// A subscription is live, so plan changes go through the portal, not a new checkout.
    subscribed: bool,
    /// What the user stores right now across every app, so an app can say how much to free
    /// before a downgrade.
    storage_used_bytes: i64,
    storage_limit_bytes: i64,
    /// RFC 3339. Set when the plan has ended with more stored than the free plan holds: the day
    /// the files are deleted.
    files_deletion_at: Option<String>,
    compute_overage_active: bool,
    compute_overage_cap_cents: i64,
}

#[derive(Serialize)]
pub struct BillingInfo {
    enabled: bool,
    overage_enabled: bool,
    plans: Vec<PlanInfo>,
    current: Current,
}

pub async fn info(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<BillingInfo>, ApiError> {
    let user = auth::session_user(&state, &headers).await?;
    let plans = sqlx::query_as::<_, (String, String, i64, i64, i32, i32)>(
        "SELECT id, name, storage_limit_bytes, compute_hours_monthly, price_monthly_cents, price_yearly_cents FROM plans ORDER BY storage_limit_bytes",
    )
    .fetch_all(&state.db)
    .await
    .map_err(auth::db_error)?
    .into_iter()
    .map(|(id, name, storage_limit_bytes, compute_hours_monthly, price_monthly_cents, price_yearly_cents)| PlanInfo { paid: id != "free", id, name, storage_limit_bytes, compute_hours_monthly, price_monthly_cents, price_yearly_cents })
    .collect();
    let row = sqlx::query_as::<_, (Option<String>, Option<String>, Option<chrono::DateTime<chrono::Utc>>, bool, Option<String>, Option<String>)>(
        "SELECT plan_interval, billing_status, plan_renews_at, plan_cancels, billing_customer_id, billing_subscription_id FROM users WHERE id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await
    .map_err(auth::db_error)?;
    let (over_since, notices, noticed_at, deleted_at) = sqlx::query_as::<_, (Option<chrono::DateTime<chrono::Utc>>, i16, Option<chrono::DateTime<chrono::Utc>>, Option<chrono::DateTime<chrono::Utc>>)>(
        "SELECT over_since, over_notices, over_noticed_at, files_deleted_at FROM users WHERE id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await
    .map_err(auth::db_error)?;
    let files_deletion_at = over_since.filter(|_| deleted_at.is_none()).map(|since| crate::lapse::deletion_date(since, notices, noticed_at).to_rfc3339());
    let (overage_active, overage_cap): (bool, i64) = sqlx::query_as(
        "SELECT compute_overage_active, compute_overage_cap_cents FROM users WHERE id=$1"
    ).bind(user.id).fetch_one(&state.db).await.map_err(auth::db_error)?;
    Ok(Json(BillingInfo {
        overage_enabled: state.billing.as_ref().is_some_and(|b| b.overage_product.is_some()),
        enabled: state.billing.is_some(),
        plans,
        current: Current {
            plan_id: user.plan_id.clone(),
            interval: row.0,
            status: row.1,
            renews_at: row.2.map(|t| t.to_rfc3339()),
            cancels: row.3,
            can_manage: row.4.is_some() && state.billing.is_some(),
            subscribed: row.5.is_some() && state.billing.is_some(),
            storage_used_bytes: user.storage_used_bytes,
            storage_limit_bytes: user.storage_limit_bytes,
            files_deletion_at,
            compute_overage_active: overage_active && overage_cap > 0 && user.plan_id != "free"
                && state.billing.as_ref().is_some_and(|b| b.overage_enabled()),
            compute_overage_cap_cents: overage_cap,
        },
    }))
}

#[derive(Deserialize)]
pub struct CheckoutRequest {
    #[serde(default = "default_plan")]
    plan_id: String,
    interval: String,
}

fn default_plan() -> String { PERSONAL.to_owned() }
fn plan_of(text: &str) -> Result<&'static str, ApiError> {
    match text {
        "personal" => Ok("personal"),
        "pro" => Ok("pro"),
        _ => Err(ApiError(StatusCode::BAD_REQUEST, "invalid_request")),
    }
}

fn interval_of(text: &str) -> Result<&'static str, ApiError> {
    match text {
        "month" => Ok("month"),
        "year" => Ok("year"),
        _ => Err(ApiError(StatusCode::BAD_REQUEST, "invalid_request")),
    }
}

#[derive(Serialize)]
pub struct Url {
    url: String,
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
async fn live_subscription(state: &AppState, user: Uuid) -> Result<String, ApiError> {
    sqlx::query_scalar::<_, Option<String>>("SELECT billing_subscription_id FROM users WHERE id = $1")
        .bind(user)
        .fetch_one(&state.db)
        .await
        .map_err(auth::db_error)?
        .ok_or(ApiError(StatusCode::CONFLICT, "no_subscription"))
}

#[derive(Deserialize)]
pub struct ChangeRequest {
    plan_id: Option<String>,
    interval: String,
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

/// Verify a Standard Webhooks delivery: `webhook-signature` holds one or more `v1,<base64>` values,
/// each the HMAC-SHA256 of `"{id}.{timestamp}.{body}"`. Polar's secret is a `whsec_…` string whose
/// key bytes are either that whole string (older endpoints) or the base64 after the prefix (newer
/// ones), so both keys are tried.
fn signature_ok(secret: &str, id: &str, timestamp: &str, signatures: &str, body: &[u8], now: i64) -> bool {
    let Ok(ts) = timestamp.parse::<i64>() else { return false };
    if id.is_empty() || (now - ts).abs() > TOLERANCE_SECS {
        return false;
    }
    let mut keys: Vec<Vec<u8>> = vec![secret.as_bytes().to_vec()];
    if let Some(Ok(decoded)) = secret.strip_prefix("whsec_").map(|b| STANDARD.decode(b)) {
        keys.push(decoded);
    }
    keys.iter().any(|key| {
        let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(key).expect("hmac takes any key length");
        mac.update(id.as_bytes());
        mac.update(b".");
        mac.update(timestamp.as_bytes());
        mac.update(b".");
        mac.update(body);
        let want = STANDARD.encode(mac.finalize().into_bytes());
        signatures.split(' ').filter_map(|s| s.strip_prefix("v1,")).any(|s| ct_eq(s.as_bytes(), want.as_bytes()))
    })
}

pub async fn webhook(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Result<Json<Done>, ApiError> {
    let billing = state.billing.as_ref().ok_or_else(unavailable)?;
    let h = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or("");
    let delivery = h("webhook-id");
    if !signature_ok(&billing.webhook_secret, delivery, h("webhook-timestamp"), h("webhook-signature"), &body, chrono::Utc::now().timestamp()) {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_signature"));
    }
    let event: Value = serde_json::from_slice(&body).map_err(|_| ApiError(StatusCode::BAD_REQUEST, "invalid_request"))?;
    // Event time, in milliseconds, so a late older event can't undo a newer one.
    let at = event["timestamp"]
        .as_str()
        .and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok())
        .map(|t| t.timestamp_millis())
        .unwrap_or(0);
    let kind = event["type"].as_str().unwrap_or("");
    let subscription_event = matches!(
        kind,
        "subscription.created" | "subscription.active" | "subscription.updated" | "subscription.canceled" | "subscription.uncanceled" | "subscription.past_due" | "subscription.cycled" | "subscription.revoked"
    );
    if kind == "order.refunded" {
        // Access follows the subscription's own status, which Polar changes and reports itself.
        tracing::info!(order = event["data"]["id"].as_str().unwrap_or(""), "order refunded");
    }
    if subscription_event && billing.overage_product.as_deref() == event["data"]["product_id"].as_str().or_else(|| event["data"]["product"]["id"].as_str()) && billing.overage_product.is_some() {
        overage::apply(&state.db, delivery, kind, &event["data"], at).await?;
        return Ok(Json(Done { ok: true }));
    }
    if !subscription_event {
        return Ok(Json(Done { ok: true })); // everything else is acknowledged and ignored
    }
    apply_subscription(&state.db, billing, delivery, kind, &event["data"], at).await?;
    Ok(Json(Done { ok: true }))
}

/// What a subscription's state means for the person's plan.
#[derive(Debug, PartialEq)]
pub(crate) enum Effect {
    /// On the paid plan, billed at this interval.
    Paid(&'static str),
    /// Back on the free plan.
    Free,
    /// Nothing changes (a checkout that isn't paid yet, a product that isn't ours).
    None,
}

/// Paid while active, trialing or past due (a grace period while Polar retries the card). Over
/// once revoked, cancelled, unpaid or expired. A cancel at the end of the period keeps the status
/// `active` until then, so it stays paid. A fresh, unpaid checkout changes nothing yet.
pub(crate) fn effect(status: &str, revoked: bool, interval: Option<&'static str>) -> Effect {
    let paid = !revoked && matches!(status, "active" | "trialing" | "past_due");
    let over = revoked || matches!(status, "canceled" | "unpaid" | "incomplete_expired");
    match (paid, over, interval) {
        (true, _, Some(i)) => Effect::Paid(i),
        (true, _, None) => Effect::None,
        (false, true, _) => Effect::Free,
        _ => Effect::None,
    }
}

/// Apply one subscription event, once. Everything happens in one transaction with the person's
/// row locked, so two deliveries for the same person can't interleave.
pub(crate) async fn apply_subscription(db: &sqlx::PgPool, billing: &Billing, delivery: &str, kind: &str, sub: &Value, at: i64) -> Result<(), ApiError> {
    let mut tx = db.begin().await.map_err(auth::db_error)?;
    let fresh = sqlx::query("INSERT INTO billing_events (id, kind) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING")
        .bind(delivery)
        .bind(kind)
        .execute(&mut *tx)
        .await
        .map_err(auth::db_error)?
        .rows_affected()
        == 1;
    if !fresh {
        tracing::info!(delivery, "webhook delivery already applied");
        return Ok(());
    }
    let customer = sub["customer"]["id"].as_str().or_else(|| sub["customer_id"].as_str()).unwrap_or("");
    let sub_id = sub["id"].as_str().unwrap_or("");
    // A reconciled customer/subscription pair is authoritative even when Polar
    // keeps the original account UUID in both immutable checkout fields.
    let linked: Option<(Uuid, Option<String>)> = if customer.is_empty() {
        None
    } else {
        sqlx::query_as("SELECT id, billing_subscription_id FROM users WHERE billing_customer_id = $1 FOR UPDATE")
            .bind(customer)
            .fetch_optional(&mut *tx)
            .await
            .map_err(auth::db_error)?
    };
    let exact = !sub_id.is_empty() && linked.as_ref().and_then(|(_, id)| id.as_deref()) == Some(sub_id);
    let from_text = |v: &Value| v.as_str().and_then(|s| s.parse::<Uuid>().ok());
    let checkout_user = from_text(&sub["metadata"]["app_user_id"]).or_else(|| from_text(&sub["customer"]["external_id"]));
    let user = match linked {
        Some((owner, _)) if exact || checkout_user.is_none() || checkout_user == Some(owner) => Some(owner),
        Some(_) => {
            tracing::warn!(customer, sub_id, "subscription conflicts with existing customer link");
            None
        }
        None => checkout_user,
    };
    let Some(user) = user else {
        tracing::warn!(customer, "subscription event for an unknown user");
        tx.commit().await.map_err(auth::db_error)?;
        return Ok(());
    };
    let current: Option<(Option<String>, i64)> =
        sqlx::query_as("SELECT billing_subscription_id, billing_event_at FROM users WHERE id = $1 FOR UPDATE")
            .bind(user)
            .fetch_optional(&mut *tx)
            .await
            .map_err(auth::db_error)?;
    let Some((current_sub, last_at)) = current else {
        tracing::warn!(%user, "subscription event for a deleted user");
        tx.commit().await.map_err(auth::db_error)?;
        return Ok(());
    };
    let status = sub["status"].as_str().unwrap_or("");
    let product = sub["product_id"].as_str().or_else(|| sub["product"]["id"].as_str()).unwrap_or("");
    let entitlement = billing.plan_for_product(product)
        .or_else(|| (exact && product == NOTES_PLUS_YEARLY).then_some((PERSONAL, "year")));
    let interval = entitlement.map(|(_, interval)| interval);
    if interval.is_none() {
        tracing::error!(product, "subscription for a product we don't know");
        tx.commit().await.map_err(auth::db_error)?;
        return Ok(());
    }
    let effect = effect(status, kind == "subscription.revoked", interval);
    let skip = if at < last_at {
        Some("older than the last event applied")
    } else if effect == Effect::Free && current_sub.as_deref().is_some_and(|c| c != sub_id) {
        Some("ends a subscription that isn't the current one")
    } else {
        None
    };
    if let Some(why) = skip.filter(|_| effect != Effect::None) {
        tracing::info!(%user, delivery, status, why, "subscription event not applied");
        tx.commit().await.map_err(auth::db_error)?;
        return Ok(());
    }
    let renews = sub["current_period_end"].as_str().and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok()).map(|t| t.with_timezone(&chrono::Utc));
    let anchor = ["started_at", "current_period_start"].iter()
        .find_map(|key| sub[*key].as_str().and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok()))
        .map(|t| t.with_timezone(&chrono::Utc))
        .or_else(|| chrono::DateTime::from_timestamp_millis(at));
    let cancels = sub["cancel_at_period_end"].as_bool().unwrap_or(false);
    let (plan, interval, paid) = match effect {
        Effect::Paid(i) => (entitlement.expect("paid effect has a known product").0, Some(i), true),
        Effect::Free => ("free", None, false),
        Effect::None => {
            tx.commit().await.map_err(auth::db_error)?;
            return Ok(());
        }
    };
    sqlx::query(
        "UPDATE users SET plan_id = $2, plan_interval = $3, billing_status = $4, plan_renews_at = $5, plan_cancels = $6,
                          billing_customer_id = COALESCE($7, billing_customer_id),
                          billing_subscription_id = $8, billing_event_at = $9,
                          compute_cycle_anchor_at = CASE WHEN $11 THEN
                              CASE WHEN billing_subscription_id = $8 THEN COALESCE(compute_cycle_anchor_at, $10)
                                   ELSE $10 END ELSE NULL END
         WHERE id = $1",
    )
    .bind(user)
    .bind(plan)
    .bind(interval)
    .bind(status)
    .bind(if paid { renews } else { None })
    .bind(paid && cancels)
    .bind((!customer.is_empty()).then_some(customer))
    .bind(if paid { Some(sub_id).filter(|s| !s.is_empty()) } else { None })
    .bind(at)
    .bind(anchor)
    .bind(paid)
    .execute(&mut *tx)
    .await
    .map_err(auth::db_error)?;
    if !paid {
        sqlx::query("UPDATE users SET compute_overage_cap_cents=0, compute_overage_pending_cap_cents=0 WHERE id=$1")
            .bind(user).execute(&mut *tx).await.map_err(auth::db_error)?;
    }
    if paid {
        // Paying again stops the countdown to deleting files.
        sqlx::query("UPDATE users SET cleanup_keep='{}', cleanup_warned='{}', over_since = NULL, over_notices = 0, over_noticed_at = NULL, files_deleted_at = NULL WHERE id = $1")
            .bind(user)
            .execute(&mut *tx)
            .await
            .map_err(auth::db_error)?;
    }
    tx.commit().await.map_err(auth::db_error)?;
    tracing::info!(%user, plan, status, "subscription event applied");
    Ok(())
}

/// Forget webhook deliveries older than 90 days. Polar stops retrying long before that.
pub async fn prune_events(db: &sqlx::PgPool) -> anyhow::Result<u64> {
    Ok(sqlx::query("DELETE FROM billing_events WHERE received_at < now() - interval '90 days'").execute(db).await?.rows_affected())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sign(key: &[u8], id: &str, t: i64, body: &[u8]) -> String {
        let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(key).unwrap();
        mac.update(format!("{id}.{t}.").as_bytes());
        mac.update(body);
        format!("v1,{}", STANDARD.encode(mac.finalize().into_bytes()))
    }

    #[test]
    fn webhook_signatures() {
        let body = br#"{"type":"x"}"#;
        let secret = format!("whsec_{}", STANDARD.encode(b"0123456789abcdef"));
        let t = "1000";
        // newer endpoints: the key is the base64 after the prefix
        let new = sign(b"0123456789abcdef", "msg_1", 1000, body);
        assert!(signature_ok(&secret, "msg_1", t, &new, body, 1100));
        // older endpoints: the key is the whole secret string
        let old = sign(secret.as_bytes(), "msg_1", 1000, body);
        assert!(signature_ok(&secret, "msg_1", t, &old, body, 1100));
        // wrong secret, tampered body, wrong id, stale timestamp, junk
        assert!(!signature_ok("whsec_other", "msg_1", t, &new, body, 1100));
        assert!(!signature_ok(&secret, "msg_1", t, &new, br#"{"type":"y"}"#, 1100));
        assert!(!signature_ok(&secret, "msg_2", t, &new, body, 1100));
        assert!(!signature_ok(&secret, "msg_1", t, &new, body, 1000 + TOLERANCE_SECS + 1));
        assert!(!signature_ok(&secret, "msg_1", t, "", body, 1100));
        assert!(!signature_ok(&secret, "msg_1", "soon", &new, body, 1100));
        // several signatures while rotating: any match counts
        assert!(signature_ok(&secret, "msg_1", t, &format!("v1,AAAA {new}"), body, 1100));
    }
}
