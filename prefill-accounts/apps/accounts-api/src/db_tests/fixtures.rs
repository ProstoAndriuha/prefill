use super::*;

pub(super) async fn db() -> Option<PgPool> {
    let url = std::env::var("TEST_DATABASE_URL").ok().filter(|v| !v.is_empty())?;
    let schema = format!("t_{}", Uuid::new_v4().simple());
    let options = url.parse::<PgConnectOptions>().unwrap().options([("search_path", schema.as_str())]);
    let pool = PgPoolOptions::new().max_connections(20).connect_with(options).await.unwrap();
    crate::ensure_schema(&pool, &schema).await.unwrap();
    sqlx::migrate!("./migrations").run(&pool).await.unwrap();
    Some(pool)
}

pub(super) async fn user(db: &PgPool, verified: bool) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO users (id, email, auth_salt, auth_hash, kdf_salt, kdf_opslimit, kdf_memlimit_kib,
                            wrapped_account_key, recovery_wrapped_account_key, public_key, wrapped_private_key, email_verified_at)
         VALUES ($1, $2, '\\x00', '\\x00', '\\x00', 3, 65536, '\\x00', '\\x00', '\\x00', '\\x00', CASE WHEN $3 THEN now() END)",
    )
    .bind(id)
    .bind(format!("{id}@example.com"))
    .bind(verified)
    .execute(db)
    .await
    .unwrap();
    id
}

pub(super) fn state(db: PgPool, apps: &str) -> crate::AppState {
    crate::AppState {
        db,
        limits: Arc::new(crate::Limits::new()),
        trust_proxy: false,
        cookie_secure: false,
        cookie_domain: "".into(),
        secret: b"x".repeat(32).into(),
        dummy_auth: Arc::new(crate::auth::make_dummy_auth()),
        require_verification: true,
        mail: Arc::new(crate::mail::Mailer::Log),
        apps: internal::parse_apps(apps).unwrap().into(),
        internal_token: "s".repeat(32).into(),
        http: reqwest::Client::new(),
        billing: None,
    }
}

pub(super) const MB: i64 = 1024 * 1024;

pub(super) async fn total(db: &PgPool, u: Uuid) -> i64 {
    sqlx::query_scalar("SELECT COALESCE(sum(bytes), 0)::BIGINT FROM storage_usage WHERE user_id = $1").bind(u).fetch_one(db).await.unwrap()
}

pub(super) async fn plan(db: &PgPool, u: Uuid) -> (String, Option<String>, Option<String>) {
    sqlx::query_as("SELECT plan_id, plan_interval, billing_subscription_id FROM users WHERE id = $1").bind(u).fetch_one(db).await.unwrap()
}
