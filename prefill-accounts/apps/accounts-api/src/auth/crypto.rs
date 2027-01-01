use super::*;

// ── hashing ─────────────────────────────────────────────────────────────

pub(crate) fn hash_auth_key(auth_key: &[u8], salt: &[u8]) -> Option<[u8; 32]> {
    let params = Params::new(AUTH_MEM_KIB, AUTH_OPS, 1, Some(32)).ok()?;
    let mut out = [0u8; 32];
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(auth_key, salt, &mut out)
        .ok()?;
    Some(out)
}

/// Salt shown for emails that have no account, so `prelogin` looks the same
/// for everyone. Stable per email, unguessable without the server secret.
pub(super) fn fake_kdf_salt(secret: &[u8], email: &str) -> [u8; 16] {
    let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(secret).expect("hmac takes any key length");
    mac.update(b"prelogin-salt:");
    mac.update(email.as_bytes());
    let mut salt = [0u8; 16];
    salt.copy_from_slice(&mac.finalize().into_bytes()[..16]);
    salt
}

pub(super) fn valid_kdf(opslimit: u32, memlimit_kib: u32) -> bool {
    (2..=10).contains(&opslimit) && (32_768..=524_288).contains(&memlimit_kib)
}

pub(crate) fn random_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    rand::fill(&mut b[..]);
    b
}

// ── sessions ────────────────────────────────────────────────────────────

pub(crate) fn token_hash(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

pub(crate) fn session_cookie(token: &str, max_age: i64, secure: bool, domain: &str) -> HeaderValue {
    let secure = if secure { "; Secure" } else { "" };
    let domain = if domain.is_empty() { String::new() } else { format!("; Domain={domain}") };
    HeaderValue::from_str(&format!(
        "{COOKIE}={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={max_age}{domain}{secure}"
    ))
    .expect("cookie is ascii")
}

/// Expires the old host-only Notes cookie, on sign-out.
pub(crate) fn clear_legacy_cookie(secure: bool) -> HeaderValue {
    let secure = if secure { "; Secure" } else { "" };
    HeaderValue::from_str(&format!("{LEGACY_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0{secure}")).expect("cookie is ascii")
}

/// The session token from the shared cookie, or from Notes' old cookie when that is all there is.
pub(crate) fn cookie_token(headers: &HeaderMap) -> Option<&str> {
    named_cookie(headers, COOKIE).or_else(|| named_cookie(headers, LEGACY_COOKIE))
}

pub(super) fn named_cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|pair| pair.trim().strip_prefix(name)?.strip_prefix('='))
        .find(|t| !t.is_empty() && t.len() <= 128)
}
