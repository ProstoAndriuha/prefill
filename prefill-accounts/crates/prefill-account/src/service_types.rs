use super::*;

/// The shared session cookie, set by the accounts service for every prefill subdomain.
pub const COOKIE: &str = "prefill_session";

/// Notes' own cookie from before the shared account, still read until it expires.
pub const LEGACY_COOKIE: &str = "session";

/// How long a session check is remembered. A signed-out device keeps working for at most this
/// long in a product; plans and storage are always checked fresh where it matters.
pub(super) const CACHE_FOR: Duration = Duration::from_secs(15);

pub(super) const CACHE_MAX: usize = 10_000;

/// The person behind a request.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Session {
    pub id: Uuid,
    pub email: String,
    /// Unverified accounts can sign in but can't store anything yet.
    pub email_verified: bool,
    pub plan: Plan,
}

/// The person's plan, which covers every prefill app, and what they store across all of them.
/// From a cached session check, so use it for display; [`Accounts::reserve`] is the real check.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Plan {
    pub id: String,
    pub name: String,
    /// True on a paid plan.
    pub paid: bool,
    pub storage_limit_bytes: i64,
    pub storage_used_bytes: i64,
    /// Included compute hours per monthly allowance cycle.
    #[serde(default = "default_compute_hours")]
    pub compute_hours_monthly: i64,
    /// UTC RFC3339 bounds of the current compute allowance cycle.
    #[serde(default)]
    pub compute_cycle_start: String,
    #[serde(default)]
    pub compute_cycle_end: String,
    #[serde(default)]
    pub compute_overage_active: bool,
    #[serde(default)]
    pub compute_overage_cap_cents: i64,
}

pub(super) fn default_compute_hours() -> i64 { 5 }

impl Session {
    /// Refuse with `403 email_unverified` until the address is confirmed.
    pub fn require_verified(&self) -> Result<(), Error> {
        if self.email_verified { Ok(()) } else { Err(Error::Unverified) }
    }
}

/// Storage across every app after a change.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
pub struct Usage {
    /// The person's total across every app.
    pub used: i64,
    pub limit: i64,
    /// This app's share.
    pub app_used: i64,
}

#[derive(Debug, PartialEq)]
pub enum Error {
    /// No session, or it ended. 401.
    Unauthorized,
    /// The address isn't confirmed yet. 403.
    Unverified,
    /// The plan's storage is full across every app. 413.
    StorageFull,
    /// The accounts service couldn't be reached or answered oddly. 503; try again.
    Unavailable,
}

impl Error {
    pub fn status(&self) -> StatusCode {
        match self {
            Error::Unauthorized => StatusCode::UNAUTHORIZED,
            Error::Unverified => StatusCode::FORBIDDEN,
            Error::StorageFull => StatusCode::PAYLOAD_TOO_LARGE,
            Error::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
        }
    }

    /// The `error` code in the JSON body, the same codes the accounts service uses.
    pub fn code(&self) -> &'static str {
        match self {
            Error::Unauthorized => "unauthorized",
            Error::Unverified => "email_unverified",
            Error::StorageFull => "storage_full",
            Error::Unavailable => "accounts_unavailable",
        }
    }
}

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.status(), Json(serde_json::json!({ "ok": false, "error": self.code() }))).into_response()
    }
}
