use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use chrono::Utc;
use ring::{
    aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN},
    hmac,
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::util::ApiError;

/// AES-256-GCM envelope encryption key for BYOK API keys and repo secrets.
#[derive(Clone)]
pub struct VaultKey {
    raw: [u8; 32],
}

impl VaultKey {
    pub fn from_base64(encoded: &str) -> anyhow::Result<Self> {
        let bytes = STANDARD
            .decode(encoded.trim())
            .or_else(|_| URL_SAFE_NO_PAD.decode(encoded.trim()))?;
        let raw: [u8; 32] = bytes
            .try_into()
            .map_err(|_| anyhow::anyhow!("VAULT_MASTER_KEY must decode to exactly 32 bytes"))?;
        Ok(Self { raw })
    }

    pub fn ephemeral() -> Self {
        let mut raw = [0u8; 32];
        let _ = SystemRandom::new().fill(&mut raw);
        Self { raw }
    }

    /// Encrypts `plaintext` bound to `user_id` via AAD, returning `(ciphertext, nonce)`.
    pub fn encrypt(&self, user_id: Uuid, plaintext: &[u8]) -> Result<(Vec<u8>, Vec<u8>), ApiError> {
        let mut nonce_bytes = [0u8; NONCE_LEN];
        SystemRandom::new()
            .fill(&mut nonce_bytes)
            .map_err(|_| ApiError::SERVER)?;
        let unbound = UnboundKey::new(&AES_256_GCM, &self.raw).map_err(|_| ApiError::SERVER)?;
        let key = LessSafeKey::new(unbound);
        let nonce = Nonce::assume_unique_for_key(nonce_bytes);
        let mut in_out = plaintext.to_vec();
        key.seal_in_place_append_tag(nonce, Aad::from(user_id.as_bytes()), &mut in_out)
            .map_err(|_| ApiError::SERVER)?;
        Ok((in_out, nonce_bytes.to_vec()))
    }

    /// Decrypts ciphertext bound to `user_id` via AAD.
    pub fn decrypt(
        &self,
        user_id: Uuid,
        ciphertext: &[u8],
        nonce_slice: &[u8],
    ) -> Result<Vec<u8>, ApiError> {
        let nonce_bytes: [u8; NONCE_LEN] = nonce_slice.try_into().map_err(|_| ApiError::SERVER)?;
        let unbound = UnboundKey::new(&AES_256_GCM, &self.raw).map_err(|_| ApiError::SERVER)?;
        let key = LessSafeKey::new(unbound);
        let nonce = Nonce::assume_unique_for_key(nonce_bytes);
        let mut buf = ciphertext.to_vec();
        let plain = key
            .open_in_place(nonce, Aad::from(user_id.as_bytes()), &mut buf)
            .map_err(|_| ApiError::SERVER)?;
        Ok(plain.to_vec())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TokenClaims {
    pub aud: String,
    pub uid: Uuid,
    pub tid: Uuid,
    pub exp: i64,
}

/// HS256 JWT minter/verifier for short-lived sandbox runner and LLM proxy tokens.
#[derive(Clone)]
pub struct RunnerTokens {
    secret: Vec<u8>,
}

impl RunnerTokens {
    pub fn from_secret(secret: &str) -> Self {
        Self {
            secret: secret.as_bytes().to_vec(),
        }
    }

    pub fn ephemeral() -> Self {
        let mut raw = [0u8; 32];
        let _ = SystemRandom::new().fill(&mut raw);
        Self {
            secret: raw.to_vec(),
        }
    }

    pub fn mint(&self, claims: &TokenClaims) -> Result<String, ApiError> {
        let header = URL_SAFE_NO_PAD.encode(br#"{"alg":"HS256","typ":"JWT"}"#);
        let payload_json = serde_json::to_vec(claims).map_err(|_| ApiError::SERVER)?;
        let payload = URL_SAFE_NO_PAD.encode(payload_json);
        let signing_input = format!("{header}.{payload}");
        let key = hmac::Key::new(hmac::HMAC_SHA256, &self.secret);
        let tag = hmac::sign(&key, signing_input.as_bytes());
        let sig = URL_SAFE_NO_PAD.encode(tag.as_ref());
        Ok(format!("{signing_input}.{sig}"))
    }

    pub fn verify(&self, token: &str, expected_aud: &str) -> Result<TokenClaims, ApiError> {
        let mut parts = token.split('.');
        let (Some(header), Some(payload), Some(sig), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            return Err(ApiError::UNAUTHORIZED);
        };
        let signing_input = format!("{header}.{payload}");
        let sig_bytes = URL_SAFE_NO_PAD
            .decode(sig)
            .map_err(|_| ApiError::UNAUTHORIZED)?;
        let key = hmac::Key::new(hmac::HMAC_SHA256, &self.secret);
        hmac::verify(&key, signing_input.as_bytes(), &sig_bytes)
            .map_err(|_| ApiError::UNAUTHORIZED)?;
        let payload_bytes = URL_SAFE_NO_PAD
            .decode(payload)
            .map_err(|_| ApiError::UNAUTHORIZED)?;
        let claims: TokenClaims =
            serde_json::from_slice(&payload_bytes).map_err(|_| ApiError::UNAUTHORIZED)?;
        if claims.aud != expected_aud || claims.exp <= Utc::now().timestamp() {
            return Err(ApiError::UNAUTHORIZED);
        }
        Ok(claims)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vault_encrypts_and_binds_to_user_aad() {
        let vault = VaultKey::ephemeral();
        let u1 = Uuid::new_v4();
        let u2 = Uuid::new_v4();
        let (ct, nonce) = vault.encrypt(u1, b"sk-ant-secret-123").unwrap();
        assert_ne!(ct, b"sk-ant-secret-123");
        let pt = vault.decrypt(u1, &ct, &nonce).unwrap();
        assert_eq!(pt, b"sk-ant-secret-123");
        assert!(vault.decrypt(u2, &ct, &nonce).is_err());
    }

    #[test]
    fn jwt_mint_verify_and_reject_tampering_or_expiry() {
        let tokens = RunnerTokens::from_secret("test-secret-32-bytes-minimum-12345");
        let claims = TokenClaims {
            aud: "code-llm".into(),
            uid: Uuid::new_v4(),
            tid: Uuid::new_v4(),
            exp: Utc::now().timestamp() + 600,
        };
        let jwt = tokens.mint(&claims).unwrap();
        assert_eq!(tokens.verify(&jwt, "code-llm").unwrap(), claims);
        assert!(tokens.verify(&jwt, "runner").is_err());

        let tampered = format!("{jwt}x");
        assert!(tokens.verify(&tampered, "code-llm").is_err());

        let expired = TokenClaims {
            exp: Utc::now().timestamp() - 10,
            ..claims
        };
        let exp_jwt = tokens.mint(&expired).unwrap();
        assert!(tokens.verify(&exp_jwt, "code-llm").is_err());
    }
}
