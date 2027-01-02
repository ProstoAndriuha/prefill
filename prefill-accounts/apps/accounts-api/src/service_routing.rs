use super::*;

pub(super) async fn health(State(state): State<AppState>) -> StatusCode {
    match sqlx::query("SELECT 1").execute(&state.db).await {
        Ok(_) => StatusCode::OK,
        Err(_) => StatusCode::SERVICE_UNAVAILABLE,
    }
}

pub(crate) fn router(state: AppState) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/auth/prelogin", post(auth::prelogin))
        .route("/api/auth/signup", post(auth::signup))
        .route("/api/auth/login", post(auth::login))
        .route("/api/auth/logout", post(auth::logout))
        .route("/api/auth/verify-email", post(auth::verify_email))
        .route("/api/auth/resend-verification", post(auth::resend_verification))
        .route("/api/auth/recover/start", post(recovery::start))
        .route("/api/auth/recover/finish", post(recovery::finish))
        .route("/api/account/password", post(account::change_password))
        .route("/api/account/recovery-key", post(account::rotate_recovery_key))
        .route("/api/account/delete", post(account::delete_account))
        .route("/api/account/sessions", get(account::list_sessions))
        .route("/api/account/sessions/revoke-others", post(account::revoke_other_sessions))
        .route("/api/account/sessions/{id}", axum::routing::delete(account::revoke_session))
        .route("/api/account/email", post(account::start_email_change))
        .route("/api/auth/confirm-email-change", post(account::confirm_email_change))
        .route("/api/account/cleanup", post(internal::preview).get(internal::preview))
        .route("/api/account/me", get(auth::me))
        .route("/api/account/lookup", post(account::lookup))
        .route("/api/billing", get(billing::info))
        .route("/api/billing/checkout", post(billing::checkout))
        .route("/api/billing/portal", post(billing::portal))
        .route("/api/billing/change", post(billing::change))
        .route("/api/billing/overage", post(billing::configure_overage))
        .route("/api/billing/cancel", post(billing::cancel))
        .route("/api/billing/resume", post(billing::resume))
        .route("/api/billing/webhook", post(billing::webhook))
        .route("/internal/session", get(internal::session))
        .route("/internal/plan/{id}", get(internal::plan))
        .route("/internal/usage", post(internal::adjust).put(internal::recount))
        // One line per request: status and time, inside the request's own span (id, route).
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(tower_http::trace::DefaultMakeSpan::new().level(tracing::Level::DEBUG))
                .on_response(tower_http::trace::DefaultOnResponse::new().level(tracing::Level::INFO))
                // handlers log the cause themselves; this line is only context for it
                .on_failure(tower_http::trace::DefaultOnFailure::new().level(tracing::Level::WARN)),
        )
        .layer(axum::middleware::from_fn(observe::request))
        .with_state(state)
}

pub(super) fn env_flag(config: &Config, name: &str, default: bool) -> bool {
    match config.var(name).as_deref() {
        Ok("1" | "true") => true,
        Ok("0" | "false") => false,
        _ => default,
    }
}

/// Email settings. Verification needs a way to send mail: Loops, Resend, SMTP,
/// or `LOG_EMAILS=true` to print links in the log (local dev). A self-hoster with
/// no mail server can set `REQUIRE_EMAIL_VERIFICATION=false` instead.
pub(super) fn mail_config(config: &Config, require_verification: bool) -> anyhow::Result<mail::Mailer> {
    if !require_verification {
        tracing::warn!("email verification is off: anyone can use any address");
        return Ok(mail::Mailer::Log);
    }
    let smtp_url = config.var("SMTP_URL").unwrap_or_default();
    let resend_key = config.var("RESEND_API_KEY").unwrap_or_default();
    let loops_key = config.var("LOOPS_API_KEY").unwrap_or_default();
    let mailer = if !loops_key.is_empty() {
        mail::Mailer::Loops(mail::Loops::new(config, loops_key)?)
    } else if !resend_key.is_empty() {
        let from = config.var("MAIL_FROM").unwrap_or_default();
        anyhow::ensure!(!from.is_empty(), "MAIL_FROM is required with RESEND_API_KEY, e.g. `prefill <no-reply@example.com>`");
        mail::Mailer::resend(&resend_key, &from)?
    } else if !smtp_url.is_empty() {
        let from = config.var("MAIL_FROM").unwrap_or_default();
        anyhow::ensure!(!from.is_empty(), "MAIL_FROM is required with SMTP_URL, e.g. `prefill <no-reply@example.com>`");
        mail::Mailer::smtp(&smtp_url, &from)?
    } else if env_flag(config, "LOG_EMAILS", false) {
        tracing::warn!("LOG_EMAILS is on: verification links are written to the log, not emailed");
        mail::Mailer::Log
    } else {
        anyhow::bail!(
            "email verification is on but no mail is configured. Configure Loops or set RESEND_API_KEY (or SMTP_URL) and MAIL_FROM, \
             or LOG_EMAILS=true for local dev, or REQUIRE_EMAIL_VERIFICATION=false"
        );
    };
    Ok(mailer)
}
