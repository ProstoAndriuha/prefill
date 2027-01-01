use super::*;

/// The schema this service owns inside a shared Postgres. One schema per product.
pub(super) const DEFAULT_SCHEMA: &str = "prefill_notes";

pub(super) const TEN_MINUTES: Duration = Duration::from_secs(10 * 60);

pub struct Limits {
    pub waitlist: RateLimiter,
    pub writes: RateLimiter,
}

impl Limits {
    pub(super) fn new() -> Self {
        Self {
            waitlist: RateLimiter::new(5, TEN_MINUTES),
            // Editing autosaves, so this is generous: 2 writes a second, sustained.
            writes: RateLimiter::new(1200, TEN_MINUTES),
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub limits: Arc<Limits>,
    pub trust_proxy: bool,
    pub(crate) discovery: Arc<discovery::Gateway>,
    /// The shared prefill account service: sessions, plans and storage.
    pub accounts: Arc<prefill_account::Accounts>,
    /// None until R2 (or another S3-compatible bucket) is configured.
    pub store: Option<Arc<s3::ObjectStore>>,
}

impl FromRef<AppState> for Arc<prefill_account::Accounts> {
    fn from_ref(state: &AppState) -> Self {
        state.accounts.clone()
    }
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

/// Connect with every name resolved in `schema` only, creating it if needed, and run the
/// migrations there. The tests use it too, each with a schema of its own.
pub(super) async fn connect(database_url: &str, schema: &str) -> anyhow::Result<PgPool> {
    anyhow::ensure!(valid_schema(schema), "DATABASE_SCHEMA must be a lowercase identifier, got {schema:?}");
    // Every connection resolves unqualified names in this schema only, so the
    // tables and sqlx's own `_sqlx_migrations` never land in `public` or in
    // another product's schema.
    let options = database_url.parse::<PgConnectOptions>()?.options([("search_path", schema)]);
    let db = PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(options)
        .await?;
    ensure_schema(&db, schema).await?;
    sqlx::migrate!("./migrations").run(&db).await?;
    Ok(db)
}
