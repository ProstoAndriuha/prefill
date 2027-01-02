use super::*;

pub(super) const DEFAULT_SCHEMA: &str = "prefill_code";

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub accounts: Arc<accounts::Accounts>,
    pub vault: vault::VaultKey,
    pub tokens: vault::RunnerTokens,
    pub http: reqwest::Client,
    pub platform_keys: Arc<HashMap<String, String>>,
    pub hub: hub::ThreadHub,
    pub sandbox: Option<Arc<dyn sandbox::SandboxProvider>>,
    pub default_sandbox_template: String,
    pub public_origin: String,
    pub github_app: Option<github_app::Config>,
    pub ruy_bin_path: String,
}

pub(super) fn valid_schema(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_lowercase() || c == '_')
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
        && name.len() <= 63
        && !name.starts_with("pg_")
}

pub(super) async fn ensure_schema(db: &PgPool, schema: &str) -> anyhow::Result<()> {
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1)")
            .bind(schema)
            .fetch_one(db)
            .await?;
    if !exists {
        sqlx::query(sqlx::AssertSqlSafe(format!("CREATE SCHEMA \"{schema}\"")))
            .execute(db)
            .await?;
        tracing::info!(schema, "created schema");
    }
    Ok(())
}

pub async fn connect(database_url: &str, schema: &str) -> anyhow::Result<PgPool> {
    anyhow::ensure!(
        valid_schema(schema),
        "DATABASE_SCHEMA must be a lowercase identifier, got {schema:?}"
    );
    let options = database_url
        .parse::<PgConnectOptions>()?
        .options([("search_path", schema)]);
    let db = PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(options)
        .await?;
    ensure_schema(&db, schema).await?;
    sqlx::migrate!("./migrations").run(&db).await?;
    prefill_compute::initialize(&db).await?;
    // Register retained environments created before compute metering was introduced.
    sqlx::query("INSERT INTO prefill_compute.disks(app,resource_id,user_id,retention_hours,weight,expires_at)
        SELECT 'code',id,user_id,24,compute_requested_weight,updated_at+interval '24 hours'
        FROM threads WHERE runner_mode='agent37' AND sandbox_state='sleeping' AND sandbox_id IS NOT NULL
        ON CONFLICT(app,resource_id) DO NOTHING").execute(&db).await?;
    Ok(db)
}

pub(super) async fn health(State(state): State<AppState>) -> StatusCode {
    match sqlx::query("SELECT 1").execute(&state.db).await {
        Ok(_) => StatusCode::OK,
        Err(_) => StatusCode::SERVICE_UNAVAILABLE,
    }
}
