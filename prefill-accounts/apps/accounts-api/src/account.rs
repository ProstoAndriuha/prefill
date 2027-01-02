//! Changes a signed-in user makes to their own keys. Both ask for the current
//! password again (as the auth key the browser derives from it), so a stolen
//! session alone can't lock the owner out or swap their recovery key.

use std::net::SocketAddr;

use axum::{
    extract::{ConnectInfo, Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, Duration, Utc};
use serde::Serialize;
use uuid::Uuid;
use serde::Deserialize;

use crate::{
    auth::{self, token_hash, Kdf},
    util::{b64_decode, b64_encode, client_ip, normalize_email, ApiError, Done},
    AppState,
};
mod password;
pub use password::*;
mod sessions;
pub use sessions::*;
mod email;
pub use email::*;
