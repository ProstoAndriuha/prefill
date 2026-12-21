//! Small pieces shared by the waitlist and account endpoints.

use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    sync::Mutex,
    time::{Duration, Instant},
};

use axum::{
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::Serialize;

/// Every error the API returns: a status and a stable machine-readable code.
#[derive(Debug)]
pub struct ApiError {
    pub status: StatusCode,
    pub code: &'static str,
    pub retry_after_secs: Option<u64>,
}

#[derive(Serialize)]
struct ErrorBody {
    ok: bool,
    error: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    retry_after_secs: Option<u64>,
}

/// `{"ok": true}` for calls that return nothing else.
#[derive(Serialize)]
pub struct Done {
    pub ok: bool,
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut res = (
            self.status,
            Json(ErrorBody {
                ok: false,
                error: self.code,
                retry_after_secs: self.retry_after_secs,
            }),
        )
            .into_response();
        if let Some(secs) = self.retry_after_secs {
            if let Ok(val) = HeaderValue::from_str(&secs.to_string()) {
                res.headers_mut().insert(header::RETRY_AFTER, val);
            }
        }
        res
    }
}

#[allow(non_snake_case)]
pub const fn ApiError(status: StatusCode, code: &'static str) -> ApiError {
    ApiError { status, code, retry_after_secs: None }
}

impl ApiError {
    pub const RATE_LIMITED: Self = Self {
        status: StatusCode::TOO_MANY_REQUESTS,
        code: "rate_limited",
        retry_after_secs: None,
    };
    pub const SERVER: Self = Self {
        status: StatusCode::INTERNAL_SERVER_ERROR,
        code: "server_error",
        retry_after_secs: None,
    };

    pub fn rate_limited(wait: Duration) -> Self {
        let secs = wait.as_secs().max(1);
        Self {
            status: StatusCode::TOO_MANY_REQUESTS,
            code: "rate_limited",
            retry_after_secs: Some(secs),
        }
    }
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
        self.check(key).is_ok()
    }

    pub fn check(&self, key: &str) -> Result<(), Duration> {
        self.check_at(key, Instant::now())
    }

    pub fn check_at(&self, key: &str, now: Instant) -> Result<(), Duration> {
        let mut hits = self.hits.lock().unwrap();
        if hits.len() > 10_000 {
            hits.retain(|_, (start, _)| now.saturating_duration_since(*start) < self.window);
        }
        let entry = hits.entry(key.to_owned()).or_insert((now, 0));
        if now.saturating_duration_since(entry.0) >= self.window {
            *entry = (now, 0);
        }
        if entry.1 >= self.limit {
            let elapsed = now.saturating_duration_since(entry.0);
            let remaining = self.window.saturating_sub(elapsed).max(Duration::from_secs(1));
            return Err(remaining);
        }
        entry.1 += 1;
        Ok(())
    }
}

pub fn client_ip(headers: &HeaderMap, peer: SocketAddr, trust_proxy: bool) -> IpAddr {
    if trust_proxy {
        if let Some(ip) = headers
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.split(',').next())
            .and_then(|v| v.trim().parse().ok())
        {
            return ip;
        }
    }
    peer.ip()
}

pub fn normalize_email(raw: &str) -> Option<String> {
    let email = raw.trim().to_lowercase();
    if email.len() > 254 || email.chars().any(char::is_whitespace) {
        return None;
    }
    let (local, domain) = email.split_once('@')?;
    let domain_ok = !domain.contains('@')
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !domain.contains("..");
    (!local.is_empty() && local.len() <= 64 && domain_ok).then_some(email)
}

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
    fn emails() {
        assert_eq!(normalize_email("  Ada@Example.COM "), Some("ada@example.com".into()));
        assert_eq!(normalize_email("a@b.co"), Some("a@b.co".into()));
        for bad in ["", "ada", "ada@", "@example.com", "ada@example", "a b@c.com", "a@b@c.com", "a@.com", "a@b..com"] {
            assert_eq!(normalize_email(bad), None, "{bad}");
        }
    }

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
    fn rate_limit_reports_remaining_wait_and_resets_after_window() {
        let limiter = RateLimiter::new(2, Duration::from_secs(60));
        let t0 = Instant::now();
        assert!(limiter.check_at("u1", t0).is_ok());
        assert!(limiter.check_at("u1", t0 + Duration::from_secs(5)).is_ok());
        let wait = limiter.check_at("u1", t0 + Duration::from_secs(15)).unwrap_err();
        assert_eq!(wait, Duration::from_secs(45));
        assert!(limiter.check_at("u1", t0 + Duration::from_secs(60)).is_ok());
    }

    #[test]
    fn rate_limited_response_sets_retry_after_header() {
        let res = ApiError::rate_limited(Duration::from_secs(42)).into_response();
        assert_eq!(res.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(res.headers().get(header::RETRY_AFTER).unwrap(), "42");
    }

    #[test]
    fn base64_lengths() {
        let enc = b64_encode(&[7u8; 32]);
        assert_eq!(b64_decode(&enc, 32..=32), Some(vec![7u8; 32]));
        assert_eq!(b64_decode(&enc, 16..=16), None);
        assert_eq!(b64_decode("not base64!", 1..=64), None);
    }

}
