use super::*;

pub(super) const SECRET: &str = "test-internal-token-0123456789abcdef";

pub(super) const TOKEN: &str = "test-session-token";

/// The account service's ledger for one person: what each app uses and the plan's limit.
#[derive(Default)]
pub(super) struct Ledger {
    pub(super) limit: i64,
    /// Bytes the person stores in other prefill apps.
    pub(super) elsewhere: i64,
    pub(super) this_app: i64,
    pub(super) unverified: bool,
    /// When set, every usage call fails, as if the account service were down.
    pub(super) down: bool,
    pub(super) ops: HashSet<Uuid>,
    pub(super) calls: Vec<String>,
}

pub(super) type Shared = Arc<Mutex<Ledger>>;

pub(super) fn authorized(h: &HeaderMap) -> bool {
    h.get("authorization").and_then(|v| v.to_str().ok()) == Some(&format!("Bearer {SECRET}"))
}

pub(super) fn usage_out(l: &Ledger) -> Value {
    json!({ "used": l.elsewhere + l.this_app, "limit": l.limit, "app_used": l.this_app })
}

pub(super) async fn session(State(s): State<(Shared, Uuid)>, h: HeaderMap) -> (StatusCode, Json<Value>) {
    if !authorized(&h) {
        return (StatusCode::FORBIDDEN, Json(json!({ "ok": false, "error": "forbidden" })));
    }
    if h.get("x-prefill-session").and_then(|v| v.to_str().ok()) != Some(TOKEN) {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "ok": false, "error": "unauthorized" })));
    }
    let l = s.0.lock().unwrap();
    (
        StatusCode::OK,
        Json(json!({
            "id": s.1, "email": "someone@example.com", "email_verified": !l.unverified,
            "plan": { "id": "free", "name": "Free", "paid": false, "storage_limit_bytes": l.limit, "storage_used_bytes": l.elsewhere + l.this_app }
        })),
    )
}

/// `POST /internal/usage`: reserve (positive delta) or give back (negative).
pub(super) async fn adjust(State(s): State<(Shared, Uuid)>, h: HeaderMap, Json(b): Json<Value>) -> (StatusCode, Json<Value>) {
    assert!(authorized(&h));
    assert_eq!(b["app"], "notes");
    assert_eq!(b["user_id"], json!(s.1));
    let mut l = s.0.lock().unwrap();
    let n = b["delta"].as_i64().unwrap();
    let op: Uuid = serde_json::from_value(b["op_id"].clone()).unwrap();
    l.calls.push(if n >= 0 { format!("reserve {n}") } else { format!("release {}", -n) });
    if l.down {
        return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "ok": false, "error": "down" })));
    }
    if !l.ops.insert(op) {
        return (StatusCode::OK, Json(usage_out(&l)));
    }
    if n > 0 && l.unverified {
        l.ops.remove(&op);
        return (StatusCode::FORBIDDEN, Json(json!({ "ok": false, "error": "email_unverified" })));
    }
    if n > 0 && l.elsewhere + l.this_app + n > l.limit {
        l.ops.remove(&op);
        return (StatusCode::PAYLOAD_TOO_LARGE, Json(json!({ "ok": false, "error": "storage_full" })));
    }
    l.this_app = (l.this_app + n).max(0);
    (StatusCode::OK, Json(usage_out(&l)))
}

/// `PUT /internal/usage`: the app's recount replaces its share.
pub(super) async fn recount(State(s): State<(Shared, Uuid)>, h: HeaderMap, Json(b): Json<Value>) -> (StatusCode, Json<Value>) {
    assert!(authorized(&h));
    assert_eq!(b["app"], "notes");
    let mut l = s.0.lock().unwrap();
    if l.down {
        return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "ok": false, "error": "down" })));
    }
    let mut fixed = 0;
    for row in b["totals"].as_array().unwrap() {
        if row["user_id"] == json!(s.1) {
            let n = row["bytes"].as_i64().unwrap();
            l.calls.push(format!("recount {n}"));
            if n != l.this_app {
                l.this_app = n;
                fixed += 1;
            }
        }
    }
    (StatusCode::OK, Json(json!({ "fixed": fixed, "busy": 0 })))
}

pub(super) async fn serve(app: Router) -> SocketAddr {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap() });
    addr
}

pub(super) struct Harness {
    pub(super) api: String,
    pub(super) http: reqwest::Client,
    pub(super) ledger: Shared,
    pub(super) state: AppState,
    pub(super) user: Uuid,
}

pub(super) fn cookie() -> String {
    format!("prefill_session={TOKEN}")
}

impl Harness {
    pub(super) async fn new(limit: i64, elsewhere: i64) -> Option<Self> {
        Self::with_store(limit, elsewhere, None).await
    }

    pub(super) async fn with_store(limit: i64, elsewhere: i64, store: Option<Arc<crate::s3::ObjectStore>>) -> Option<Self> {
        let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
            eprintln!("TEST_DATABASE_URL not set; skipping");
            return None;
        };
        let schema = format!("t_{}", Uuid::new_v4().simple());
        let db = crate::connect(&url, &schema).await.unwrap();
        let user = Uuid::new_v4();
        let ledger: Shared = Arc::new(Mutex::new(Ledger { limit, elsewhere, ..Default::default() }));
        let accounts_app = Router::new()
            .route("/internal/session", get(session))
            .route("/internal/usage", post(adjust).put(recount))
            .with_state((ledger.clone(), user));
        let accounts_addr = serve(accounts_app).await;
        let state = AppState {
            db,
            limits: Arc::new(Limits::new()),
            trust_proxy: false,
            discovery: Arc::new(crate::discovery::Gateway::new(&prefill_service_config::Config::from_env()).unwrap()),
            accounts: Arc::new(Accounts::new(&format!("http://{accounts_addr}"), SECRET, "notes").unwrap()),
            store,
        };
        let api = format!("http://{}", serve(crate::router(state.clone(), true)).await);
        Some(Self { api, http: reqwest::Client::new(), ledger, state, user })
    }

    pub(super) async fn put(&self, id: Uuid, base: i64, bytes: usize) -> (StatusCode, Value) {
        let ct = crate::util::b64_encode(&vec![7u8; bytes]);
        let res = self
            .http
            .put(format!("{}/api/records/{id}", self.api))
            .header("cookie", cookie())
            .json(&json!({ "base_version": base, "ciphertext": ct }))
            .send()
            .await
            .unwrap();
        (res.status(), res.json().await.unwrap_or(Value::Null))
    }

    pub(super) async fn delete(&self, id: Uuid, base: i64) -> (StatusCode, Value) {
        let res = self
            .http
            .delete(format!("{}/api/records/{id}?base_version={base}", self.api))
            .header("cookie", cookie())
            .send()
            .await
            .unwrap();
        (res.status(), res.json().await.unwrap_or(Value::Null))
    }

    pub(super) fn app_in_ledger(&self) -> i64 {
        self.ledger.lock().unwrap().this_app
    }

    pub(super) async fn stored(&self) -> i64 {
        members::totals(&self.state.db)
            .await
            .unwrap()
            .into_iter()
            .find(|(u, _)| *u == self.user)
            .map_or(0, |(_, n)| n)
    }
}
