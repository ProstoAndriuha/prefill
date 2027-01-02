//! The prefill plan, through Polar (merchant of record). One subscription unlocks every prefill
//! app. Polar's hosted checkout takes the payment and its customer portal handles card and
//! invoices, so no card detail reaches this server. What the server does: start a checkout, open
//! the portal, switch monthly and yearly, cancel and resume, and listen to Polar's webhook to move
//! the user between rows of the `plans` table. Apps read the result through `/internal/session`.
//!
//! Billing is off until `POLAR_ACCESS_TOKEN` and `POLAR_WEBHOOK_SECRET` are set; the endpoints then
//! answer `501 billing_unavailable` and the apps say paid plans aren't open yet.
//!
//! Personal and Pro each have monthly and yearly Polar products. The optional compute
//! overage product is a separate metered subscription.
//! A trial, if any, is set on those products in Polar. `POLAR_SERVER=sandbox` uses Polar's
//! isolated test environment.
//!
//! Webhooks are checked three ways before anything changes: the signature, the delivery id (each
//! one is applied once, in the same transaction as its effect), and the event time (an older event
//! can't undo a newer one). An event about a subscription that isn't the person's current one can
//! never take their plan away.

use std::collections::HashMap;

pub(crate) mod overage;
pub use overage::{configure as configure_overage, deliver_pending as deliver_overage};

use axum::{body::Bytes, extract::State, http::{HeaderMap, StatusCode}, Json};
use base64::{engine::general_purpose::STANDARD, Engine};
use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use uuid::Uuid;

use crate::{
    auth,
    util::{ct_eq, ApiError, Done},
    AppState,
};

#[cfg(test)]
mod tests {
    use super::*;

    fn sign(key: &[u8], id: &str, t: i64, body: &[u8]) -> String {
        let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(key).unwrap();
        mac.update(format!("{id}.{t}.").as_bytes());
        mac.update(body);
        format!("v1,{}", STANDARD.encode(mac.finalize().into_bytes()))
    }

    #[test]
    fn webhook_signatures() {
        let body = br#"{"type":"x"}"#;
        let secret = format!("whsec_{}", STANDARD.encode(b"0123456789abcdef"));
        let t = "1000";
        // newer endpoints: the key is the base64 after the prefix
        let new = sign(b"0123456789abcdef", "msg_1", 1000, body);
        assert!(signature_ok(&secret, "msg_1", t, &new, body, 1100));
        // older endpoints: the key is the whole secret string
        let old = sign(secret.as_bytes(), "msg_1", 1000, body);
        assert!(signature_ok(&secret, "msg_1", t, &old, body, 1100));
        // wrong secret, tampered body, wrong id, stale timestamp, junk
        assert!(!signature_ok("whsec_other", "msg_1", t, &new, body, 1100));
        assert!(!signature_ok(&secret, "msg_1", t, &new, br#"{"type":"y"}"#, 1100));
        assert!(!signature_ok(&secret, "msg_2", t, &new, body, 1100));
        assert!(!signature_ok(&secret, "msg_1", t, &new, body, 1000 + TOLERANCE_SECS + 1));
        assert!(!signature_ok(&secret, "msg_1", t, "", body, 1100));
        assert!(!signature_ok(&secret, "msg_1", "soon", &new, body, 1100));
        // several signatures while rotating: any match counts
        assert!(signature_ok(&secret, "msg_1", t, &format!("v1,AAAA {new}"), body, 1100));
    }
}
mod configuration;
pub use configuration::*;
mod checkout;
pub use checkout::*;
mod webhooks;
pub use webhooks::*;
