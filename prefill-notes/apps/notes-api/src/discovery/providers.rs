//! Public catalog adapters. Network destinations are constructed here from fixed hosts.
//! The Gutenberg index is built from the mirror's public RDF export, and is searched locally.
use std::{
    collections::HashSet,
    fmt,
    io::{Cursor, Read, Write},
    sync::{Arc, OnceLock, RwLock},
};

use chrono::NaiveDate;
use flate2::read::MultiGzDecoder;
use reqwest::{Client, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn open_library_redirects_require_the_exact_cover() {
        let id = 12_824_691;
        let download =
            "https://archive.org/download/m_covers_0012/m_covers_0012_82.zip/0012824691-M.jpg";
        let storage = "https://ia600505.us.archive.org/view_archive.php?archive=/5/items/m_covers_0012/m_covers_0012_82.zip&file=0012824691-M.jpg";
        assert!(open_library_redirect(download, id).is_ok());
        assert!(open_library_redirect(storage, id).is_ok());
        for bad in [
            download.replace("https:", "http:"),
            download.replace("archive.org", "archive.org.evil.example"),
            download.replace("archive.org", "archive.org:443"),
            download.replace("archive.org", "user@archive.org"),
            download.replace("0012824691-M.jpg", "0012824692-M.jpg"),
            download.replace(".zip/", ".zip/../"),
            format!("{download}?extra=1"),
            storage.replace(
                "ia600505.us.archive.org",
                "ia600505.us.archive.org.evil.example",
            ),
            storage.replace("ia600505.us.archive.org", "evil.archive.org"),
            storage.replace("/5/items/", "/5/other/"),
            storage.replace("file=0012824691-M.jpg", "file=../../secret"),
            format!("{storage}&file=0012824691-M.jpg"),
            format!("{storage}#fragment"),
        ] {
            assert!(open_library_redirect(&bad, id).is_err(), "{bad}");
        }
        assert!(open_library_redirect(download, id + 1).is_err());
        assert!(open_library_redirect(storage, id + 1).is_err());
    }

    #[test]
    fn generic_fetch_rejects_redirects() {
        let headers = reqwest::header::HeaderMap::new();
        for status in [
            StatusCode::MOVED_PERMANENTLY,
            StatusCode::FOUND,
            StatusCode::SEE_OTHER,
            StatusCode::TEMPORARY_REDIRECT,
            StatusCode::PERMANENT_REDIRECT,
        ] {
            assert!(matches!(
                check_status(status, &headers),
                Err(ProviderError::Upstream)
            ));
        }
    }

    #[test]
    fn rejects_untrusted_ids_and_bases() {
        for id in [
            "../etc",
            "a/b",
            "file:///x",
            "author_book?url=x",
            "AUTHOR_Book",
            "_bad",
            "a__b",
        ] {
            assert!(!valid_slug(id));
        }
        assert!(valid_slug("jane-austen_pride-and-prejudice"));
        assert!(numeric_id("1342").is_ok());
        assert!(numeric_id("0").is_err());
        assert!(numeric_id("1/../2").is_err());
        assert!(Providers::new(Some("http://127.0.0.1:8000/")).is_ok());
        assert!(Providers::new(Some("http://example.com/")).is_err());
        assert!(Providers::new(Some("https://user:pass@example.com/")).is_err());
    }
    #[test]
    fn only_public_epubs_are_readable() {
        let mut book = serde_json::json!({"id":1342,"title":"Pride","copyright":false,"formats":{"application/epub+zip":"ignored"}});
        assert!(pg_remote_book(&book).is_some());
        book["copyright"] = true.into();
        assert!(pg_remote_book(&book).is_none());
        book["copyright"] = false.into();
        book["formats"] = serde_json::json!({});
        assert!(pg_remote_book(&book).is_none());
        assert!(ol_book(&serde_json::json!({"key":"/works/../../evil","title":"X"})).is_none());
    }
    #[test]
    fn standard_metadata_requires_official_repository() {
        let mut v = serde_json::json!({"name":"jane-austen_pride","full_name":"standardebooks/jane-austen_pride",
            "description":"Epub source for the Standard Ebooks edition of Pride, by Jane Austen"});
        assert!(standard_book(&v).is_some());
        v["full_name"] = "someone/jane-austen_pride".into();
        assert!(standard_book(&v).is_none());
    }
    #[test]
    fn bundled_index_searches_and_pages() {
        let catalog = bundled_catalog();
        assert!(catalog.count() > 1000);
        let found = local_search(&catalog.books, "pride prejudice", 1, "en", "popular", "");
        assert!(found.books.iter().any(|b| b.id == "1342"));
        let first = local_search(&catalog.books, "", 1, "en", "popular", "");
        assert_eq!(first.books.len(), PAGE);
        assert_eq!(first.next_page, Some(2));
    }
}
mod catalog;
pub use catalog::*;
mod requests;
use requests::*;
mod search_helpers;
use search_helpers::*;
mod search;
use search::*;
mod files;
mod packaging;
use packaging::*;
