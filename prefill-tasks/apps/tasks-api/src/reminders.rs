//! Reminders, sent as Web Push while the app is closed.
//!
//! The browser tells us *when* to remind about a record (and nothing else about it), and which
//! push endpoints belong to the person. At that time we send each endpoint an empty push, signed
//! with our VAPID key (RFC 8292). Empty means there is nothing to encrypt and nothing to leak:
//! the service worker shows a plain "A task is due" and opens the app, which decrypts the rest.

use std::{collections::HashMap, time::Duration};

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::{DateTime, Utc};
use p256::ecdsa::{signature::Signer, Signature, SigningKey};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    AppState,
};

#[cfg(test)]
mod tests {
    use super::*;
    use p256::ecdsa::{signature::Verifier, VerifyingKey};

    #[tokio::test]
    async fn disabled_sender_keeps_due_reminders_for_recovery() {
        let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
            eprintln!("TEST_DATABASE_URL not set; skipping");
            return;
        };
        let schema = format!("t_{}", Uuid::new_v4().simple());
        let db = crate::connect(&url, &schema).await.unwrap();
        let due_user = Uuid::new_v4();
        let expired_user = Uuid::new_v4();

        sqlx::query(
            "INSERT INTO reminders (user_id, record_id, fire_at)
             VALUES ($1, $2, now() - interval '1 minute')",
        )
        .bind(due_user)
        .bind(Uuid::new_v4())
        .execute(&db)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO reminders (user_id, record_id, fire_at)
             SELECT $1, gen_random_uuid(), now() - interval '13 hours'
             FROM generate_series(1, 1001)",
        )
        .bind(expired_user)
        .execute(&db)
        .await
        .unwrap();

        let deliveries = std::sync::Mutex::new(Vec::new());
        let deliver = |user| {
            deliveries.lock().unwrap().push(user);
            std::future::ready(Ok(1))
        };
        let disabled = None::<fn(Uuid) -> std::future::Ready<anyhow::Result<usize>>>;
        assert_eq!(send_due_with(&db, disabled).await.unwrap(), 0);
        let claimed: i64 =
            sqlx::query_scalar("SELECT count(*) FROM reminders WHERE sent_at IS NOT NULL")
                .fetch_one(&db)
                .await
                .unwrap();
        assert_eq!(claimed, 0, "a disabled sender must not consume reminders");
        assert_eq!(send_due_with(&db, Some(&deliver)).await.unwrap(), 1);
        assert_eq!(send_due_with(&db, Some(&deliver)).await.unwrap(), 0);
        assert_eq!(*deliveries.lock().unwrap(), vec![due_user]);
    }

    #[test]
    fn only_browser_push_services() {
        assert!(allowed_endpoint("https://fcm.googleapis.com/fcm/send/abc:def"));
        assert!(allowed_endpoint("https://updates.push.services.mozilla.com/wpush/v2/xyz"));
        assert!(allowed_endpoint("https://web.push.apple.com/QGx"));
        assert!(allowed_endpoint("https://wns2-par02p.notify.windows.com/w/?token=abc"));
        assert!(!allowed_endpoint("http://fcm.googleapis.com/x"));
        assert!(!allowed_endpoint("https://fcm.googleapis.com.evil.example/x"));
        assert!(!allowed_endpoint("https://evil.example/fcm.googleapis.com"));
        assert!(!allowed_endpoint("https://user@fcm.googleapis.com/x"));
        assert!(!allowed_endpoint("https://fcm.googleapis.com:8443/x"));
        assert!(!allowed_endpoint("https://169.254.169.254/latest"));
    }

    #[test]
    fn vapid_header_is_a_signed_jwt_for_the_push_origin() {
        let key = SigningKey::from_slice(&[7u8; 32]).unwrap();
        let push = Push::new(key.clone(), "mailto:a@b.c".into(), reqwest::Client::new());
        let h = push.authorization("https://fcm.googleapis.com/fcm/send/x", 1_000);
        let (t, k) = h.strip_prefix("vapid t=").unwrap().split_once(", k=").unwrap();
        assert_eq!(k, push.public);
        let parts: Vec<&str> = t.split('.').collect();
        assert_eq!(parts.len(), 3);
        let claims: serde_json::Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(parts[1]).unwrap()).unwrap();
        assert_eq!(claims["aud"], "https://fcm.googleapis.com");
        assert_eq!(claims["exp"], 1_000 + 12 * 3600);
        let sig = Signature::from_slice(&URL_SAFE_NO_PAD.decode(parts[2]).unwrap()).unwrap();
        let vk = VerifyingKey::from(&key);
        vk.verify(format!("{}.{}", parts[0], parts[1]).as_bytes(), &sig).unwrap();
    }

    async fn spawn_mock_push_provider(routes: Vec<(&'static str, StatusCode)>) -> (String, tokio::task::JoinHandle<()>) {
        let mut app = axum::Router::new();
        for (path, status) in routes {
            app = app.route(path, axum::routing::post(move || async move { status }));
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (format!("http://{addr}"), handle)
    }

    fn test_push_client() -> Push {
        let key = SigningKey::from_slice(&[9u8; 32]).unwrap();
        Push::new(key, "mailto:test@prefill.here".into(), reqwest::Client::new())
    }

    #[tokio::test]
    async fn push_send_and_delivery_handle_provider_statuses() {
        let (base, server) = spawn_mock_push_provider(vec![
            ("/s201", StatusCode::CREATED),
            ("/s403", StatusCode::FORBIDDEN),
            ("/s404", StatusCode::NOT_FOUND),
            ("/s410", StatusCode::GONE),
            ("/s429", StatusCode::TOO_MANY_REQUESTS),
            ("/s503", StatusCode::SERVICE_UNAVAILABLE),
        ])
        .await;
        let push = test_push_client();

        let cases = [
            ("/s201", Sent { sent: 1, attempted: 1, failed: 0, expired: 0 }, true, false),
            ("/s403", Sent { sent: 0, attempted: 1, failed: 1, expired: 0 }, false, false),
            ("/s404", Sent { sent: 0, attempted: 1, failed: 0, expired: 1 }, false, true),
            ("/s410", Sent { sent: 0, attempted: 1, failed: 0, expired: 1 }, false, true),
            ("/s429", Sent { sent: 0, attempted: 1, failed: 1, expired: 0 }, false, false),
            ("/s503", Sent { sent: 0, attempted: 1, failed: 1, expired: 0 }, false, false),
        ];

        for (path, expected, expect_timestamp, expect_deleted) in cases {
            let endpoint = format!("{base}{path}");
            let updated = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
            let deleted = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
            let u = updated.clone();
            let d = deleted.clone();

            let report = deliver_to_endpoints(
                vec![endpoint.clone()],
                |ep| {
                    let push_ref = &push;
                    async move { push_ref.send(&ep).await }
                },
                move |ep| {
                    let u = u.clone();
                    async move {
                        u.lock().unwrap().push(ep);
                        Ok(())
                    }
                },
                move |ep| {
                    let d = d.clone();
                    async move {
                        d.lock().unwrap().push(ep);
                        Ok(())
                    }
                },
            )
            .await
            .unwrap();

            assert_eq!(report, expected, "unexpected report for {path}");
            assert_eq!(updated.lock().unwrap().len() == 1, expect_timestamp, "timestamp mismatch for {path}");
            assert_eq!(deleted.lock().unwrap().len() == 1, expect_deleted, "deletion mismatch for {path}");
        }

        server.abort();
    }

    #[tokio::test]
    async fn push_delivery_mixed_devices_updates_only_accepted_and_deletes_only_expired() {
        let (base, server) = spawn_mock_push_provider(vec![
            ("/ok1", StatusCode::CREATED),
            ("/rate", StatusCode::TOO_MANY_REQUESTS),
            ("/gone", StatusCode::GONE),
            ("/down", StatusCode::SERVICE_UNAVAILABLE),
            ("/ok2", StatusCode::CREATED),
        ])
        .await;
        let push = test_push_client();

        let endpoints: Vec<String> = ["/ok1", "/rate", "/gone", "/down", "/ok2"]
            .into_iter()
            .map(|p| format!("{base}{p}"))
            .collect();
        let updated = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let deleted = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let u = updated.clone();
        let d = deleted.clone();

        let report = deliver_to_endpoints(
            endpoints.clone(),
            |ep| {
                let push_ref = &push;
                async move { push_ref.send(&ep).await }
            },
            move |ep| {
                let u = u.clone();
                async move {
                    u.lock().unwrap().push(ep);
                    Ok(())
                }
            },
            move |ep| {
                let d = d.clone();
                async move {
                    d.lock().unwrap().push(ep);
                    Ok(())
                }
            },
        )
        .await
        .unwrap();

        assert_eq!(report, Sent { sent: 2, attempted: 5, failed: 2, expired: 1 });
        assert_eq!(*updated.lock().unwrap(), vec![endpoints[0].clone(), endpoints[4].clone()]);
        assert_eq!(*deleted.lock().unwrap(), vec![endpoints[2].clone()]);

        let json = serde_json::to_string(&report).unwrap();
        assert!(!json.contains(&base), "report must never expose endpoint URLs");

        server.abort();
    }
}
mod push;
pub use push::*;
mod devices;
pub use devices::*;
mod reminders;
pub use reminders::*;
mod delivery;
pub use delivery::*;
