use super::*;

pub(super) fn router(state: AppState) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/catalog/models", get(model_catalog::models))
        .route("/api/threads", get(threads::list).post(threads::create))
        .route(
            "/api/threads/{id}",
            get(threads::one).patch(threads::rename).delete(threads::delete),
        )
        .route("/api/threads/{id}/cleanup", patch(threads::set_cleanup))
        .route("/api/threads/{id}/diff", get(hub::thread_diff))
        .route("/api/threads/{id}/ready", get(hub::thread_ready))
        .route("/api/threads/{id}/events", get(hub::thread_events))
        .route("/api/threads/{id}/stream", get(hub::thread_stream))
        .route("/api/threads/{id}/commands", post(commands::thread_commands))
        .route("/api/threads/{id}/portals", get(portals::list_portals))
        .route("/api/threads/{id}/terminal", post(terminal::handle))
        .route("/api/threads/{id}/workspace-files", post(workspace_files::handle).layer(axum::extract::DefaultBodyLimit::max(16 * 1024 * 1024)))
        .route("/api/threads/{id}/wake", post(sandbox::wake_thread))
        .route("/api/threads/{id}/pr", get(github::pr_status).post(github::create_pr).put(github::save_pr_draft))
        .route("/api/bin/ruy", get(portals::download_ruy_binary))
        .route("/api/bin/ruy/checksum", get(portals::ruy_binary_checksum))
        .route("/portal/{id}/{port}", any(portals::proxy_root))
        .route("/portal/{id}/{port}/", any(portals::proxy_root))
        .route("/portal/{id}/{port}/{*rest}", any(portals::proxy_path))
        .route("/api/github/status", get(github_app::status))
        .route("/api/github/connect", get(github_app::connect))
        .route("/api/github/callback", get(github_app::callback))
        .route("/api/github/repositories", get(github_app::repositories))
        .route("/api/github/disconnect", post(github_app::disconnect))
        .route("/api/repos", get(github::list_repos).post(github::upsert_repo))
        .route("/api/repos/{id}", patch(github::update_repo).delete(github::delete_repo))
        .route("/api/ws/threads/{id}", get(hub::ws_thread))
        .route("/api/ws/runner", get(hub::ws_runner))
        .route(
            "/api/providers",
            get(providers::list).post(providers::upsert),
        )
        .route("/api/providers/{id}", delete(providers::delete))
        .route("/api/usage", get(usage::summary))
        .route("/api/compute", get(usage::compute))
        .route("/llm/v1/chat/completions", post(llm_proxy::chat_completions))
        .route("/llm/v1/messages", post(llm_proxy::anthropic_messages))
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(
                    tower_http::trace::DefaultMakeSpan::new().level(tracing::Level::DEBUG),
                )
                .on_response(
                    tower_http::trace::DefaultOnResponse::new().level(tracing::Level::INFO),
                )
                .on_failure(tower_http::trace::DefaultOnFailure::new().level(tracing::Level::WARN)),
        )
        .with_state(state)
}
