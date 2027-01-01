//! Accounts and sessions.
//!
//! The browser derives an *auth key* and an *encryption key* from the password
//! (Argon2id, then a KDF split). Only the auth key is sent, and it is hashed
//! again here, so the server can check a login but can't decrypt anything.
//! Everything else in the key bundle is ciphertext or a public key.

use std::net::SocketAddr;

use argon2::{Algorithm, Argon2, Params, Version};
use axum::{
    extract::{ConnectInfo, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{DateTime, Duration, Utc};
use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::{
    util::{b64_decode, b64_encode, client_ip, ct_eq, normalize_email, ApiError, Done},
    AppState,
};

macro_rules! select_user {
    ($where:literal) => {
        concat!(
            "SELECT u.id, u.email, u.email_verified_at, (u.recovery_auth_hash IS NOT NULL) AS recovery_key_set, u.auth_salt, u.auth_hash, u.kdf_salt, u.kdf_opslimit, u.kdf_memlimit_kib,
                    u.wrapped_account_key, u.public_key, u.wrapped_private_key,
                    u.plan_id, p.name AS plan_name, p.storage_limit_bytes, p.compute_hours_monthly, u.compute_cycle_anchor_at,
                    (u.compute_overage_active AND u.compute_overage_cap_cents > 0 AND u.plan_id <> 'free') AS compute_overage_active,
                    u.compute_overage_cap_cents,
                    COALESCE((SELECT sum(s.bytes) FROM storage_usage s WHERE s.user_id = u.id), 0)::BIGINT AS storage_used_bytes
             FROM users u JOIN plans p ON p.id = u.plan_id WHERE ",
            $where
        )
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kdf_bounds() {
        assert!(valid_kdf(DEFAULT_OPS, DEFAULT_MEM_KIB));
        assert!(!valid_kdf(1, DEFAULT_MEM_KIB));
        assert!(!valid_kdf(3, 1024));
        assert!(!valid_kdf(3, 4_000_000));
    }

    #[test]
    fn fake_salt_is_stable_and_secret_dependent() {
        let a = fake_kdf_salt(b"secret-one", "ada@example.com");
        assert_eq!(a, fake_kdf_salt(b"secret-one", "ada@example.com"));
        assert_ne!(a, fake_kdf_salt(b"secret-one", "bob@example.com"));
        assert_ne!(a, fake_kdf_salt(b"secret-two", "ada@example.com"));
    }

    #[test]
    fn auth_hash_depends_on_key_and_salt() {
        let h = hash_auth_key(&[1u8; 32], &[9u8; 16]).unwrap();
        assert_eq!(h, hash_auth_key(&[1u8; 32], &[9u8; 16]).unwrap());
        assert_ne!(h, hash_auth_key(&[2u8; 32], &[9u8; 16]).unwrap());
        assert_ne!(h, hash_auth_key(&[1u8; 32], &[8u8; 16]).unwrap());
    }

    #[test]
    fn session_cookie_flags() {
        let c = session_cookie("tok", 100, true, "prefill.here");
        let c = c.to_str().unwrap();
        for flag in ["prefill_session=tok", "HttpOnly", "SameSite=Strict", "Path=/", "Max-Age=100", "Secure", "Domain=prefill.here"] {
            assert!(c.contains(flag), "{c} is missing {flag}");
        }
        assert!(!session_cookie("tok", 100, false, "").to_str().unwrap().contains("Secure"));
        // no domain: a host-only cookie
        assert!(!session_cookie("tok", 100, true, "").to_str().unwrap().contains("Domain"));
    }

    #[test]
    fn cookie_parsing() {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, HeaderValue::from_static("theme=dark; prefill_session=abc123; other=1"));
        assert_eq!(cookie_token(&h), Some("abc123"));
        // the shared cookie wins over an older Notes-only one
        h.insert(header::COOKIE, HeaderValue::from_static("session=old; prefill_session=new"));
        assert_eq!(cookie_token(&h), Some("new"));
        // the older Notes-only cookie still works until it expires
        h.insert(header::COOKIE, HeaderValue::from_static("theme=dark; session=abc123; other=1"));
        assert_eq!(cookie_token(&h), Some("abc123"));
        h.insert(header::COOKIE, HeaderValue::from_static("sessionx=abc; other=1"));
        assert_eq!(cookie_token(&h), None);
        h.insert(header::COOKIE, HeaderValue::from_static("session="));
        assert_eq!(cookie_token(&h), None);
    }
}
mod types;
pub use types::*;
mod crypto;
pub(crate) use crypto::*;
mod sessions;
pub(crate) use sessions::*;
mod signup;
pub use signup::*;
mod verification;
pub use verification::*;
mod keys;
pub use keys::*;
