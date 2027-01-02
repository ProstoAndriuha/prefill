//! How the product services (Notes, Journal, …) use these accounts.
//!
//! - A product reads the session cookie on its own origin and asks `GET /internal/session`
//!   who it belongs to. The cookie never needs to leave the browser for anything else.
//! - Before a product stores anything, it reserves the bytes here with `POST /internal/usage`.
//!   The plan's storage limit covers every app together, so this is the one place it is
//!   checked. Only sizes are ever sent, never content.
//! - Each product recounts what it really stores now and then and sends the totals with
//!   `PUT /internal/usage`, which fixes any drift left by a crash between reserving and writing.
//! - When an account is deleted, every product is asked to delete that user's data first,
//!   with `POST {product}/internal/purge`.
//! - When a paid plan ended long ago and they still store more than the free plan holds, every
//!   product supplies a content-free inventory. Cleanup stops at the shared free allowance.
//!
//! Both directions carry `Authorization: Bearer INTERNAL_TOKEN`. The routes are also kept off
//! the public internet by the proxy, which only forwards `/api/…`.

use axum::{
    extract::State,
    http::{header, HeaderMap, StatusCode},
    Json,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{auth, util::{ct_eq, ApiError}, AppState};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apps_parse() {
        let apps = parse_apps("notes=https://notes.prefill.here/|http://notes-api:8080, journal=https://journal.prefill.here").unwrap();
        assert_eq!(apps[0], App { id: "notes".into(), url: "https://notes.prefill.here".into(), internal: Some("http://notes-api:8080".into()) });
        assert_eq!(apps[1].internal, None);
        assert!(parse_apps("").is_err());
        assert!(parse_apps("notes").is_err());
        assert!(parse_apps("notes=ftp://x").is_err());
    }

    #[test]
    fn apps_on_one_origin_pick_the_app_from_the_header() {
        let apps = parse_apps("notes=https://prefill.here/notes|http://notes-api:8080,journal=https://prefill.here/journal|http://journal-api:8080").unwrap();
        assert_eq!(apps[1].url, "https://prefill.here/journal");
        assert_eq!(select_app_url(&apps, Some("journal"), "https://prefill.here"), "https://prefill.here/journal");
        assert_eq!(select_app_url(&apps, Some("nope"), "https://prefill.here"), "https://prefill.here/notes");
        // Older subdomain deployments still work by Origin.
        let legacy = parse_apps("notes=https://notes.prefill.here|http://notes-api:8080,journal=https://journal.prefill.here").unwrap();
        assert_eq!(select_app_url(&legacy, None, "https://journal.prefill.here"), "https://journal.prefill.here");
    }

    #[test]
    fn usage_rules() {
        // within the limit, and exactly at it
        assert_eq!(decide(40, 10, 100, 60), Decision::Apply(70));
        assert_eq!(decide(40, 10, 100, 61), Decision::Full);
        // giving back is always allowed, even far over the limit after a downgrade
        assert_eq!(decide(500, 400, 100, -50), Decision::Apply(350));
        // and never goes below zero
        assert_eq!(decide(10, 10, 100, -50), Decision::Apply(0));
        // over the limit, nothing more fits, however small
        assert_eq!(decide(500, 400, 100, 1), Decision::Full);
        // a zero change always applies
        assert_eq!(decide(500, 400, 100, 0), Decision::Apply(400));
        // no overflow
        assert_eq!(decide(i64::MAX - 1, 0, i64::MAX, 5), Decision::Full);
        assert!(valid_app("notes") && !valid_app("") && !valid_app("Notes") && !valid_app("a/b"));
    }
}
mod sessions;
pub use sessions::*;
mod cleanup;
pub use cleanup::*;
mod usage;
pub use usage::*;
mod recount;
pub use recount::*;
