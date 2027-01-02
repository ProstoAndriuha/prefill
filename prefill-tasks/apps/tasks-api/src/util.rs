//! Small pieces shared by the endpoints.

use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::Serialize;

/// Every error the API returns: a status and a stable machine-readable code.
#[derive(Debug)]
pub struct ApiError(pub StatusCode, pub &'static str);

#[derive(Serialize)]
struct ErrorBody {
    ok: bool,
    error: &'static str,
}

/// `{"ok": true}` for calls that return nothing else.
#[derive(Serialize)]
pub struct Done {
    pub ok: bool,
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(ErrorBody { ok: false, error: self.1 })).into_response()
    }
}

impl ApiError {
    pub const RATE_LIMITED: Self = Self(StatusCode::TOO_MANY_REQUESTS, "rate_limited");
    pub const SERVER: Self = Self(StatusCode::INTERNAL_SERVER_ERROR, "server_error");
}

/// Fixed-window, in-memory limiter. Keys (IPs, emails) never touch the database.
pub struct RateLimiter {
    limit: u32,
    window: Duration,
    hits: Mutex<HashMap<String, (Instant, u32)>>,
}

impl RateLimiter {
    pub fn new(limit: u32, window: Duration) -> Self {
        Self { limit, window, hits: Mutex::new(HashMap::new()) }
    }

    pub fn allow(&self, key: &str) -> bool {
        let now = Instant::now();
        let mut hits = self.hits.lock().unwrap();
        if hits.len() > 10_000 {
            hits.retain(|_, (start, _)| now.duration_since(*start) < self.window);
        }
        let entry = hits.entry(key.to_owned()).or_insert((now, 0));
        if now.duration_since(entry.0) >= self.window {
            *entry = (now, 0);
        }
        entry.1 += 1;
        entry.1 <= self.limit
    }
}

#[cfg(test)]
pub fn b64_encode(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Decode URL-safe base64 and require an exact length (`exact`) or a range.
pub fn b64_decode(s: &str, len: std::ops::RangeInclusive<usize>) -> Option<Vec<u8>> {
    let bytes = URL_SAFE_NO_PAD.decode(s.trim()).ok()?;
    len.contains(&bytes.len()).then_some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rate_limit() {
        let limiter = RateLimiter::new(3, Duration::from_secs(60));
        for _ in 0..3 {
            assert!(limiter.allow("a"));
        }
        assert!(!limiter.allow("a"));
        assert!(limiter.allow("b"));
    }

    #[test]
    fn base64_lengths() {
        let enc = b64_encode(&[7u8; 32]);
        assert_eq!(b64_decode(&enc, 32..=32), Some(vec![7u8; 32]));
        assert_eq!(b64_decode(&enc, 16..=16), None);
        assert_eq!(b64_decode("not base64!", 1..=64), None);
    }

}
