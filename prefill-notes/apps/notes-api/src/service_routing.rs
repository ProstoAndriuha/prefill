use super::*;

pub(super) async fn health(State(state): State<AppState>) -> StatusCode {
    match sqlx::query("SELECT 1").execute(&state.db).await {
        Ok(_) => StatusCode::OK,
        Err(_) => StatusCode::SERVICE_UNAVAILABLE,
    }
}

pub(super) fn router(state: AppState, books_enabled: bool) -> Router {
    let discovery = if books_enabled { discovery::routes() } else { Router::new() };
    Router::new()
        .route("/api/health", get(health))
        .route("/api/waitlist", post(waitlist::signup))
        .route("/api/records", get(records::list))
        .route(
            "/api/records/{id}",
            put(records::put).get(records::one)
                .delete(records::delete)
                .layer(axum::extract::DefaultBodyLimit::max(records::MAX_RECORD_BYTES * 4 / 3 + 4096)),
        )
        .merge(discovery)
        .route("/api/blobs", get(blobs::info).post(blobs::reserve))
        .route("/api/blobs/{id}", get(blobs::download).delete(blobs::remove))
        .route("/api/blobs/{id}/parts", post(blobs::parts))
        .route("/api/blobs/{id}/commit", post(blobs::commit))
        .route(
            "/api/shares",
            get(shares::list).post(shares::create)
                .layer(axum::extract::DefaultBodyLimit::max(shares::MAX_SHARE_BYTES * 4 / 3 + 4096)),
        )
        .route(
            "/api/shares/{id}",
            put(shares::update).delete(shares::delete)
                .layer(axum::extract::DefaultBodyLimit::max(shares::MAX_SHARE_BYTES * 4 / 3 + 4096)),
        )
        .route("/api/shares/item/{item_id}", get(shares::item_share))
        .route("/api/shares/{id}/grants/{user_id}", put(shares::add_grant).delete(shares::remove_grant))
        .route("/api/shared/{token}", get(shares::shared))
        .route("/internal/purge", post(members::purge))
        .route("/internal/cleanup-list", post(blobs::inventory))
        .route("/internal/cleanup-item", post(blobs::evict))
        // One line per request: status and time, inside the request's own span (id, route).
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(|request: &axum::http::Request<axum::body::Body>| {
                    tracing::debug_span!("http", method = %request.method(), route = %observe::route_of(request.uri().path()))
                })
                .on_response(tower_http::trace::DefaultOnResponse::new().level(tracing::Level::INFO))
                // handlers log the cause themselves; this line is only context for it
                .on_failure(tower_http::trace::DefaultOnFailure::new().level(tracing::Level::WARN)),
        )
        .layer(axum::middleware::from_fn(observe::request))
        .with_state(state)
}
