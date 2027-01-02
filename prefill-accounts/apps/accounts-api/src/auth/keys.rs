use super::*;

/// A fresh salt and the Argon2id hash of `key` under it, as stored for logins and recovery.
pub(crate) async fn new_auth_hash(key: Vec<u8>) -> Result<([u8; 16], [u8; 32]), ApiError> {
    let salt = random_bytes::<16>();
    let hash = tokio::task::spawn_blocking(move || hash_auth_key(&key, &salt))
        .await
        .ok()
        .flatten()
        .ok_or(ApiError::SERVER)?;
    Ok((salt, hash))
}

/// Whether `key` hashes to `expected` under `salt`, without leaking where they differ.
pub(crate) async fn argon_matches(key: Vec<u8>, salt: Vec<u8>, expected: Vec<u8>) -> Result<bool, ApiError> {
    let actual = tokio::task::spawn_blocking(move || hash_auth_key(&key, &salt))
        .await
        .ok()
        .flatten()
        .ok_or(ApiError::SERVER)?;
    Ok(ct_eq(&actual, &expected))
}

pub(crate) async fn load_user(db: &PgPool, id: Uuid) -> Result<UserRow, ApiError> {
    sqlx::query_as::<_, UserRow>(select_user!("u.id = $1"))
        .bind(id)
        .fetch_one(db)
        .await
        .map_err(db_error)
}

/// A key-derivation setup from the browser, checked and decoded: (salt, opslimit, memlimit_kib).
pub(crate) fn parse_kdf(kdf: &Kdf) -> Option<(Vec<u8>, i32, i32)> {
    let salt = b64_decode(&kdf.salt, 16..=16)?;
    valid_kdf(kdf.opslimit, kdf.memlimit_kib).then_some((salt, kdf.opslimit as i32, kdf.memlimit_kib as i32))
}

/// A wrapped key from the browser, checked for the exact size the cipher produces.
pub(crate) fn parse_wrapped(text: &str) -> Option<Vec<u8>> {
    b64_decode(text, WRAPPED_KEY_LEN..=WRAPPED_KEY_LEN)
}

/// Email the account owner about a security-relevant change, in the background.
pub(crate) fn notify(state: &AppState, email: &str, what: &str) {
    let (subject, body) = crate::mail::security_notice_email(what);
    let (mail, to) = (state.mail.clone(), email.to_owned());
    prefill_service_config::spawn(async move {
        if let Err(e) = mail.send(&to, subject, body).await {
            tracing::error!(error = ?e, "sending security notice failed");
        }
    });
}

/// Salt and hash used to burn the same time when the email is unknown.
pub fn make_dummy_auth() -> ([u8; 16], [u8; 32]) {
    let salt = random_bytes::<16>();
    let hash = hash_auth_key(&random_bytes::<32>(), &salt).expect("argon2 params are valid");
    (salt, hash)
}
