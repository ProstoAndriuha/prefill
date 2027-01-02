use super::*;

/// The body the accounts service sends to `POST {product}/internal/purge`.
#[derive(Debug, Deserialize)]
pub struct Purge {
    pub user_id: Uuid,
}

/// The signed-in person, as an axum extractor. Rejects with 401 when there is no session.
pub struct Signed(pub Session);

impl<S> FromRequestParts<S> for Signed
where
    Arc<Accounts>: FromRef<S>,
    S: Send + Sync,
{
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let accounts = Arc::<Accounts>::from_ref(state);
        accounts.session(&parts.headers).await.map(Signed)
    }
}

/// The session token from the shared cookie, or from Notes' older cookie.
pub fn cookie_token(headers: &HeaderMap) -> Option<&str> {
    named_cookie(headers, COOKIE).or_else(|| named_cookie(headers, LEGACY_COOKIE))
}

pub(super) fn named_cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|p| p.trim().split_once('='))
        .find(|(k, v)| *k == name && !v.is_empty())
        .map(|(_, v)| v)
}

pub(super) fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}
