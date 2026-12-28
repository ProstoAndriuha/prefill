use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

#[derive(Debug)]
pub struct ApiError(pub StatusCode, pub &'static str);

impl ApiError {
    pub const BAD_REQUEST: Self = Self(StatusCode::BAD_REQUEST, "bad_request");
    pub const NOT_FOUND: Self = Self(StatusCode::NOT_FOUND, "not_found");
    pub const UNAUTHORIZED: Self = Self(StatusCode::UNAUTHORIZED, "unauthorized");
    pub const SERVER: Self = Self(StatusCode::INTERNAL_SERVER_ERROR, "internal_error");
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}
