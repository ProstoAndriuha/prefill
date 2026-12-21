//! The launch waitlist: stores an email, the product and a plan preference.
//! Duplicate signups get the same answer as new ones, so the endpoint can't be
//! used to check who is on the list.

use std::net::SocketAddr;

use axum::{
    extract::{ConnectInfo, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::Deserialize;

use crate::{
    util::{client_ip, normalize_email, ApiError, Done},
    AppState,
};

const PRODUCTS: &[&str] = &["notes"];

#[derive(Deserialize)]
pub struct SignupRequest {
    email: String,
    #[serde(default)]
    product: Option<String>,
    #[serde(default)]
    plan: Option<String>,
    /// Honeypot: hidden from people, filled in by naive bots.
    #[serde(default)]
    website: Option<String>,
}

fn normalize_plan(raw: Option<&str>) -> Option<&'static str> {
    match raw.map(str::trim).unwrap_or("") {
        "" | "undecided" => Some("undecided"),
        "self-host" => Some("self-host"),
        "hosted" => Some("hosted"),
        _ => None,
    }
}

pub async fn signup(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<SignupRequest>,
) -> Result<Json<Done>, ApiError> {
    let ip = client_ip(&headers, peer, state.trust_proxy).to_string();
    if let Err(wait) = state.limits.waitlist.check(&ip) {
        return Err(ApiError::rate_limited(wait));
    }
    // Pretend success for bots so they don't adapt.
    if req.website.as_deref().is_some_and(|w| !w.trim().is_empty()) {
        return Ok(Json(Done { ok: true }));
    }
    let Some(email) = normalize_email(&req.email) else {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_email"));
    };
    let Some(plan) = normalize_plan(req.plan.as_deref()) else {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_plan"));
    };
    let product = req.product.as_deref().unwrap_or("notes");
    if !PRODUCTS.contains(&product) {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_product"));
    }

    let result = sqlx::query(
        "INSERT INTO waitlist (id, email, product, plan) VALUES ($1, $2, $3, $4)
         ON CONFLICT (email, product) DO UPDATE SET plan = CASE
             WHEN EXCLUDED.plan = 'undecided' THEN waitlist.plan
             ELSE EXCLUDED.plan
         END",
    )
    .bind(uuid::Uuid::new_v4())
    .bind(&email)
    .bind(product)
    .bind(plan)
    .execute(&state.db)
    .await;

    match result {
        Ok(_) => {
            tracing::info!(product, plan, "waitlist signup");
            Ok(Json(Done { ok: true }))
        }
        Err(err) => {
            tracing::error!(error = %err, "waitlist insert failed");
            Err(ApiError::SERVER)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plans() {
        assert_eq!(normalize_plan(None), Some("undecided"));
        assert_eq!(normalize_plan(Some("self-host")), Some("self-host"));
        assert_eq!(normalize_plan(Some("hosted")), Some("hosted"));
        assert_eq!(normalize_plan(Some("free")), None);
    }
}
