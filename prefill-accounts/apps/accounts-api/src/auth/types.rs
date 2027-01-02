use super::*;

/// One cookie for every prefill product (with `Domain` set, it reaches every subdomain).
pub(crate) const COOKIE: &str = "prefill_session";

/// The host-only cookie prefill Notes used before accounts were shared. Still read, so people
/// signed in to Notes then stay signed in after their sessions move here.
pub(crate) const LEGACY_COOKIE: &str = "session";

pub(super) const SESSION_DAYS: i64 = 30;

pub(super) const VERIFY_HOURS: i64 = 24;

/// Defaults the browser uses for new accounts (libsodium's interactive-plus
/// profile). The server only enforces the bounds in `valid_kdf`.
pub(super) const DEFAULT_OPS: u32 = 3;

pub(super) const DEFAULT_MEM_KIB: u32 = 65_536;

/// Server-side hash of the auth key: Argon2id, OWASP's minimum profile.
pub(super) const AUTH_MEM_KIB: u32 = 19_456;

pub(super) const AUTH_OPS: u32 = 2;

/// xchacha20poly1305: 24-byte nonce + 32-byte key + 16-byte tag.
pub(super) const WRAPPED_KEY_LEN: usize = 72;

#[derive(Serialize, Deserialize)]
pub struct Kdf {
    pub(crate) salt: String,
    pub(crate) opslimit: u32,
    pub(crate) memlimit_kib: u32,
}

#[derive(Deserialize)]
pub struct Keys {
    pub(super) wrapped_account_key: String,
    pub(super) recovery_wrapped_account_key: String,
    pub(super) public_key: String,
    pub(super) wrapped_private_key: String,
    /// Proof of holding the recovery key; we keep only a hash of it.
    pub(super) recovery_auth_key: String,
}

#[derive(Deserialize)]
pub struct SignupRequest {
    pub(super) email: String,
    pub(super) auth_key: String,
    pub(super) kdf: Kdf,
    pub(super) keys: Keys,
}

#[derive(Deserialize)]
pub struct VerifyRequest {
    pub(super) token: String,
}

#[derive(Deserialize)]
pub struct PreloginRequest {
    pub(super) email: String,
}

#[derive(Deserialize)]
pub struct LoginRequest {
    pub(super) email: String,
    pub(super) auth_key: String,
}

#[derive(FromRow)]
pub(crate) struct UserRow {
    pub(crate) id: Uuid,
    pub(crate) email: String,
    pub(crate) email_verified_at: Option<DateTime<Utc>>,
    pub(super) recovery_key_set: bool,
    pub(crate) auth_salt: Vec<u8>,
    pub(crate) auth_hash: Vec<u8>,
    pub(super) kdf_salt: Vec<u8>,
    pub(super) kdf_opslimit: i32,
    pub(super) kdf_memlimit_kib: i32,
    pub(super) wrapped_account_key: Vec<u8>,
    pub(super) public_key: Vec<u8>,
    pub(super) wrapped_private_key: Vec<u8>,
    pub(crate) plan_id: String,
    pub(crate) plan_name: String,
    pub(crate) storage_limit_bytes: i64,
    pub(crate) compute_hours_monthly: i64,
    pub(crate) compute_cycle_anchor_at: Option<DateTime<Utc>>,
    pub(crate) compute_overage_active: bool,
    pub(crate) compute_overage_cap_cents: i64,
    pub(crate) storage_used_bytes: i64,
}

#[derive(Serialize)]
pub struct Me {
    pub(super) user: MeUser,
    pub(super) kdf: Kdf,
    pub(super) keys: MeKeys,
    pub(super) plan: MePlan,
}

/// The person's plan, which covers every prefill app, and what they store across all of them.
#[derive(Serialize)]
pub(super) struct MePlan {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) storage_limit_bytes: i64,
    pub(super) storage_used_bytes: i64,
    pub(super) compute_hours_monthly: i64,
    pub(super) compute_overage_active: bool,
    pub(super) compute_overage_cap_cents: i64,
}

#[derive(Serialize)]
pub(super) struct MeUser {
    pub(super) id: Uuid,
    pub(super) email: String,
    /// Unverified accounts can sign in but can't store anything yet.
    pub(super) email_verified: bool,
    /// False for accounts made before recovery keys could be used; they can make one in Security.
    pub(super) recovery_key_set: bool,
}

#[derive(Serialize)]
pub(super) struct MeKeys {
    pub(super) wrapped_account_key: String,
    pub(super) public_key: String,
    pub(super) wrapped_private_key: String,
}

impl From<UserRow> for Me {
    fn from(u: UserRow) -> Self {
        Me {
            user: MeUser { id: u.id, email: u.email, email_verified: u.email_verified_at.is_some(), recovery_key_set: u.recovery_key_set },
            kdf: Kdf {
                salt: b64_encode(&u.kdf_salt),
                opslimit: u.kdf_opslimit as u32,
                memlimit_kib: u.kdf_memlimit_kib as u32,
            },
            keys: MeKeys {
                wrapped_account_key: b64_encode(&u.wrapped_account_key),
                public_key: b64_encode(&u.public_key),
                wrapped_private_key: b64_encode(&u.wrapped_private_key),
            },
            plan: MePlan { id: u.plan_id, name: u.plan_name, storage_limit_bytes: u.storage_limit_bytes, storage_used_bytes: u.storage_used_bytes, compute_hours_monthly: u.compute_hours_monthly, compute_overage_active: u.compute_overage_active, compute_overage_cap_cents: u.compute_overage_cap_cents },
        }
    }
}
