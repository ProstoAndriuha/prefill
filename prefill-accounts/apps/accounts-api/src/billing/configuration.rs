use super::*;

/// Legacy prefill subscriptions retain Personal entitlements.
pub const PERSONAL: &str = "personal";

/// Refuse webhook deliveries whose timestamp is further than this from now, to blunt replays.
pub(super) const TOLERANCE_SECS: i64 = 300;

/// Retired Notes Plus yearly SKU. Only renew an explicitly linked subscription.
/// Never offer this product at checkout or infer ownership from an email.
pub(crate) const NOTES_PLUS_YEARLY: &str = "0471f80e-470e-49d2-8bde-242736ffb5da";

pub struct Billing {
    pub(super) token: String,
    pub(super) webhook_secret: String,
    pub(super) api: &'static str,
    /// (plan, interval) -> Polar product id.
    pub(super) products: HashMap<(&'static str, &'static str), String>,
    pub(super) legacy_products: HashMap<String, (&'static str, &'static str)>,
    pub(super) overage_product: Option<String>,
    pub(super) http: reqwest::Client,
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

    pub(super) fn plan_for_product(&self, product: &str) -> Option<(&'static str, &'static str)> {
        self.products.iter().find(|(_, id)| id.as_str() == product).map(|(k, _)| *k)
            .or_else(|| self.legacy_products.get(product).copied())
    }

    pub(super) async fn post(&self, path: &str, body: &Value) -> Result<Value, ApiError> {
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
    pub(super) async fn patch(&self, path: &str, body: &Value) -> Result<Value, ApiError> {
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

pub(super) fn unavailable() -> ApiError {
    ApiError(StatusCode::NOT_IMPLEMENTED, "billing_unavailable")
}

#[derive(Serialize)]
pub struct PlanInfo {
    pub(super) id: String,
    pub(super) name: String,
    /// True for the paid plan, whatever price it shows (a price may not be set yet).
    pub(super) paid: bool,
    pub(super) storage_limit_bytes: i64,
    pub(super) compute_hours_monthly: i64,
    pub(super) price_monthly_cents: i32,
    pub(super) price_yearly_cents: i32,
}

#[derive(Serialize)]
pub struct Current {
    pub(super) plan_id: String,
    pub(super) interval: Option<String>,
    pub(super) status: Option<String>,
    /// RFC 3339.
    pub(super) renews_at: Option<String>,
    /// The subscription ends at the end of the paid period.
    pub(super) cancels: bool,
    /// There is a customer to open the portal for (invoices, card).
    pub(super) can_manage: bool,
    /// A subscription is live, so plan changes go through the portal, not a new checkout.
    pub(super) subscribed: bool,
    /// What the user stores right now across every app, so an app can say how much to free
    /// before a downgrade.
    pub(super) storage_used_bytes: i64,
    pub(super) storage_limit_bytes: i64,
    /// RFC 3339. Set when the plan has ended with more stored than the free plan holds: the day
    /// the files are deleted.
    pub(super) files_deletion_at: Option<String>,
    pub(super) compute_overage_active: bool,
    pub(super) compute_overage_cap_cents: i64,
}

#[derive(Serialize)]
pub struct BillingInfo {
    pub(super) enabled: bool,
    pub(super) overage_enabled: bool,
    pub(super) plans: Vec<PlanInfo>,
    pub(super) current: Current,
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
