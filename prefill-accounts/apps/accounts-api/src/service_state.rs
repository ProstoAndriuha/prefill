use super::*;

/// The schema this service owns inside a shared Postgres. One schema per product.
pub(super) const DEFAULT_SCHEMA: &str = "prefill_accounts";

pub(super) const TEN_MINUTES: Duration = Duration::from_secs(10 * 60);

pub struct Limits {
    pub prelogin: RateLimiter,
    pub signup: RateLimiter,
    pub login_ip: RateLimiter,
    pub login_email: RateLimiter,
    pub verify: RateLimiter,
    pub resend: RateLimiter,
    pub recover_ip: RateLimiter,
    pub recover_email: RateLimiter,
    pub account: RateLimiter,
    pub lookup: RateLimiter,
}

impl Limits {
    pub(crate) fn new() -> Self {
        Self {
            prelogin: RateLimiter::new(60, TEN_MINUTES),
            signup: RateLimiter::new(10, TEN_MINUTES),
            login_ip: RateLimiter::new(30, TEN_MINUTES),
            login_email: RateLimiter::new(10, TEN_MINUTES),
            verify: RateLimiter::new(30, TEN_MINUTES),
            resend: RateLimiter::new(3, TEN_MINUTES),
            recover_ip: RateLimiter::new(20, TEN_MINUTES),
            recover_email: RateLimiter::new(8, TEN_MINUTES),
            account: RateLimiter::new(5, TEN_MINUTES),
            lookup: RateLimiter::new(120, TEN_MINUTES),
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub limits: Arc<Limits>,
    pub trust_proxy: bool,
    pub cookie_secure: bool,
    /// `Domain` of the session cookie, e.g. `prefill.here`, so one sign-in covers every
    /// product's subdomain. Empty means a host-only cookie (local dev, a single product).
    pub cookie_domain: Arc<str>,
    /// Server secret: makes the salts shown for unknown emails unguessable.
    pub secret: Arc<[u8]>,
    /// Salt and hash burned on logins for unknown emails.
    pub dummy_auth: Arc<([u8; 16], [u8; 32])>,
    /// New accounts must confirm their email before they can store anything.
    pub require_verification: bool,
    pub mail: Arc<mail::Mailer>,
    /// The products that use these accounts: their public address (for links in emails) and
    /// where to ask them to delete a user's data. The first one is the default.
    pub apps: Arc<[internal::App]>,
    /// Shared with the product services; they send it to read sessions and this service sends
    /// it when it asks them to delete a user's data.
    pub internal_token: Arc<str>,
    pub http: reqwest::Client,
    /// Polar, when paid plans are open.
    pub billing: Option<Arc<billing::Billing>>,
}

/// Schema names are interpolated into `CREATE SCHEMA`, so only allow plain identifiers.
pub(super) fn valid_schema(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_lowercase() || c == '_')
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
        && name.len() <= 63
        && !name.starts_with("pg_")
}

/// Create the schema if it is missing. Checks first, so a role that owns an
/// existing schema but cannot create schemas in the database still starts.
pub(super) async fn ensure_schema(db: &PgPool, schema: &str) -> anyhow::Result<()> {
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1)")
        .bind(schema)
        .fetch_one(db)
        .await?;
    if !exists {
        // Safe: `schema` passed `valid_schema` (lowercase letters, digits, `_`).
        sqlx::query(sqlx::AssertSqlSafe(format!("CREATE SCHEMA \"{schema}\"")))
            .execute(db)
            .await?;
        tracing::info!(schema, "created schema");
    }
    Ok(())
}
