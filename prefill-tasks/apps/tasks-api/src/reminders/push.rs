use super::*;

/// More than anyone needs; keeps one account from filling the table.
pub(in super::super) const MAX_REMINDERS: i64 = 5000;

pub(super) const MAX_DEVICES: i64 = 20;

/// A reminder this late (the server was down) is skipped rather than sent.
pub(super) const TOO_LATE: chrono::Duration = chrono::Duration::hours(12);

/// Our VAPID key, from `VAPID_PRIVATE_KEY` (32 raw bytes, base64url). Without it reminders are
/// still kept, but nothing is sent.
pub struct Push {
    pub(super) key: SigningKey,
    /// The uncompressed public key, base64url, as browsers want it for `applicationServerKey`.
    pub(super) public: String,
    pub(super) subject: String,
    pub(super) http: reqwest::Client,
}

/// Outcome of delivering a single Web Push request to a push service.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in super::super) enum PushOutcome {
    /// Push service accepted the message (2xx).
    Accepted,
    /// Subscription is permanently gone (404/410) and should be removed.
    Expired,
    /// Push service rejected the request (e.g. 403, 429, 503); keep subscription.
    Rejected(u16),
}

pub(in super::super) fn classify_push_status(status: StatusCode) -> PushOutcome {
    if status.is_success() {
        PushOutcome::Accepted
    } else if matches!(status.as_u16(), 404 | 410) {
        PushOutcome::Expired
    } else {
        PushOutcome::Rejected(status.as_u16())
    }
}

/// Summary of a push delivery run across a user's enabled devices (never includes endpoint URLs).
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Sent {
    pub sent: usize,
    pub attempted: usize,
    pub failed: usize,
    pub expired: usize,
}

impl Push {
    pub fn from_config(config: &prefill_service_config::Config) -> anyhow::Result<Option<Self>> {
        let Some(raw) = config.var("VAPID_PRIVATE_KEY").ok().filter(|v| !v.is_empty()) else {
            tracing::warn!("VAPID_PRIVATE_KEY is not set: reminders are stored but no pushes are sent");
            return Ok(None);
        };
        let bytes = URL_SAFE_NO_PAD.decode(raw.trim())?;
        let key = SigningKey::from_slice(&bytes)?;
        let subject = config.var("VAPID_SUBJECT").unwrap_or_else(|_| "mailto:support@prefill.here".into());
        let http = reqwest::Client::builder().timeout(Duration::from_secs(10)).build()?;
        Ok(Some(Self::new(key, subject, http)))
    }

    pub(super) fn new(key: SigningKey, subject: String, http: reqwest::Client) -> Self {
        let public = URL_SAFE_NO_PAD.encode(key.verifying_key().to_encoded_point(false).as_bytes());
        Self { key, public, subject, http }
    }

    /// The `Authorization` header for one push service: a short-lived ES256 JWT for its origin.
    pub(super) fn authorization(&self, endpoint: &str, now: i64) -> String {
        let aud = origin(endpoint).unwrap_or_default();
        let header = URL_SAFE_NO_PAD.encode(br#"{"typ":"JWT","alg":"ES256"}"#);
        let claims = serde_json::json!({ "aud": aud, "exp": now + 12 * 3600, "sub": self.subject });
        let claims = URL_SAFE_NO_PAD.encode(claims.to_string());
        let unsigned = format!("{header}.{claims}");
        let sig: Signature = self.key.sign(unsigned.as_bytes());
        format!("vapid t={unsigned}.{}, k={}", URL_SAFE_NO_PAD.encode(sig.to_bytes()), self.public)
    }

    /// Deliver an empty Web Push to `endpoint` and classify the provider response.
    pub(super) async fn send(&self, endpoint: &str) -> Result<PushOutcome, reqwest::Error> {
        let res = self
            .http
            .post(endpoint)
            .header("Authorization", self.authorization(endpoint, Utc::now().timestamp()))
            .header("TTL", "43200")
            .header("Urgency", "high")
            .header("Content-Length", "0")
            .send()
            .await?;
        Ok(classify_push_status(res.status()))
    }
}

/// "https://fcm.googleapis.com/fcm/send/abc" -> "https://fcm.googleapis.com"
pub(super) fn origin(endpoint: &str) -> Option<String> {
    let rest = endpoint.strip_prefix("https://")?;
    let host = rest.split('/').next()?;
    Some(format!("https://{host}"))
}

/// Push endpoints we send to are the browsers' own push services, never any other address, so a
/// subscription can't make this server call somewhere else.
pub fn allowed_endpoint(endpoint: &str) -> bool {
    if endpoint.len() > 1024 || endpoint.contains(['@', ' ', '\\']) {
        return false;
    }
    let Some(rest) = endpoint.strip_prefix("https://") else { return false };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.contains(':') {
        return false;
    }
    host == "fcm.googleapis.com"
        || host == "updates.push.services.mozilla.com"
        || host == "web.push.apple.com"
        || host.ends_with(".push.apple.com")
        || host.ends_with(".notify.windows.com")
}
