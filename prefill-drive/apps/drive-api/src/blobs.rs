//! Large encrypted files in object storage.
//!
//! The browser encrypts a file and uploads the ciphertext straight to the bucket with a signed
//! URL from here. The server never sees the bytes or what the file is. It keeps a ledger of
//! sizes, so a file counts against the plan (across every prefill app) from the moment it is
//! reserved, and it deletes the object when the browser says the file is gone (or when an
//! upload is never finished).

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use prefill_account::Purge;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth, members,
    records::check_can_write,
    s3::ObjectStore,
    util::{ApiError, Done},
    AppState,
};
mod uploads;
pub use uploads::*;
mod downloads;
pub use downloads::*;
mod inventory;
pub use inventory::*;
