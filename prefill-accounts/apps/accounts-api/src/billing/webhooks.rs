use super::*;

/// Verify a Standard Webhooks delivery: `webhook-signature` holds one or more `v1,<base64>` values,
/// each the HMAC-SHA256 of `"{id}.{timestamp}.{body}"`. Polar's secret is a `whsec_…` string whose
/// key bytes are either that whole string (older endpoints) or the base64 after the prefix (newer
/// ones), so both keys are tried.
pub(super) fn signature_ok(secret: &str, id: &str, timestamp: &str, signatures: &str, body: &[u8], now: i64) -> bool {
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
