//! Distributed Gutenberg catalog refresh. The database holds the last good snapshot.
//! Every Drive replica polls for published versions. Only the lease owner downloads.
use std::{path::PathBuf, time::Duration};

use anyhow::{bail, Context, Result};
use chrono::NaiveDate;
use reqwest::{redirect::Policy, Client};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use tokio::io::AsyncWriteExt;
use uuid::Uuid;

use super::providers::{Catalog, Providers};

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Bytes, http::StatusCode, routing::get, Router};
    use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
    use std::str::FromStr;

    // A synthetic RDF export meets the production parser's minimum record count.
    const FIXTURE: &str = r#"
import io, tarfile, sys
xml = '''<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
 xmlns:p="http://www.gutenberg.org/2009/pgterms/"
 xmlns:d="http://purl.org/dc/terms/">
 <p:ebook><d:rights>Public domain in the USA.</d:rights>
 <d:title>Fixture Title {n}</d:title><d:issued>2026-01-02</d:issued>
 <d:format><rdf:Description><rdf:value>application/epub+zip</rdf:value></rdf:Description></d:format>
 <d:language><rdf:Description><rdf:value>en</rdf:value></rdf:Description></d:language>
 </p:ebook></rdf:RDF>'''
with tarfile.open(sys.argv[1], 'w:bz2') as archive:
    for n in range(900001, 960001):
        data = xml.format(n=n).encode()
        item = tarfile.TarInfo('cache/epub/pg%d.rdf' % n)
        item.size = len(data)
        archive.addfile(item, io.BytesIO(data))
"#;

    // Set PREFILL_DISCOVERY_TEST_DATABASE_URL to a disposable PostgreSQL database.
    // Set PREFILL_GUTENBERG_TEST_ARCHIVE to exercise the full public export.
    #[tokio::test]
    #[ignore = "requires a disposable PostgreSQL database and python3"]
    async fn postgres_refresh_publish_and_propagate() {
        let url = std::env::var("PREFILL_DISCOVERY_TEST_DATABASE_URL").expect("test database URL");
        let admin = PgPoolOptions::new()
            .max_connections(1)
            .connect(&url)
            .await
            .unwrap();
        let schema = format!("book_refresh_test_{}", Uuid::new_v4().simple());
        sqlx::query(sqlx::AssertSqlSafe(format!("CREATE SCHEMA {schema}")))
            .execute(&admin)
            .await
            .unwrap();
        let options = PgConnectOptions::from_str(&url)
            .unwrap()
            .options([("search_path", schema.as_str())]);
        let a = PgPoolOptions::new()
            .max_connections(2)
            .connect_with(options.clone())
            .await
            .unwrap();
        let b = PgPoolOptions::new()
            .max_connections(2)
            .connect_with(options)
            .await
            .unwrap();
        let check = tokio::spawn(async move {
            sqlx::raw_sql(include_str!("../../migrations/0018_gutenberg_refresh.sql"))
                .execute(&a)
                .await
                .unwrap();
            let scratch = Scratch::create().unwrap();
            let fixture = scratch.0.join("fixture.tar.bz2");
            let real = std::env::var_os("PREFILL_GUTENBERG_TEST_ARCHIVE").map(PathBuf::from);
            let full = real.is_some();
            let archive = if let Some(path) = real {
                path
            } else {
                let status = tokio::process::Command::new("python3")
                    .arg("-c")
                    .arg(FIXTURE)
                    .arg(&fixture)
                    .status()
                    .await
                    .unwrap();
                assert!(status.success());
                fixture
            };
            let data = Bytes::from(tokio::fs::read(archive).await.unwrap());
            let router = Router::new()
                .route(
                    "/catalog",
                    get(move || {
                        let data = data.clone();
                        async move { data }
                    }),
                )
                .route(
                    "/broken",
                    get(|| async { (StatusCode::OK, "invalid archive") }),
                );
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let address = listener.local_addr().unwrap();
            let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
            let client = Client::builder().redirect(Policy::none()).build().unwrap();
            let source = format!("http://{address}/catalog");
            let bad = format!("http://{address}/broken");
            let p = Providers::new(None).unwrap();
            let q = Providers::new(None).unwrap();
            let original = p.catalog_version();
            // Initial scheduling does not download on each application startup.
            assert!(claim(&a).await.unwrap().is_none());
            sqlx::query("UPDATE gutenberg_catalog SET next_refresh_at = now() WHERE singleton")
                .execute(&a)
                .await
                .unwrap();
            let (first, second) = tokio::join!(claim(&a), claim(&b));
            let leases = [first.unwrap(), second.unwrap()];
            assert_eq!(leases.iter().filter(|x| x.is_some()).count(), 1);
            let token = leases.into_iter().flatten().next().unwrap();
            let minimum = MIN_RECORDS;
            run_claimed(&a, &client, &source, token, minimum, None)
                .await
                .unwrap();
            assert!(claim(&b).await.unwrap().is_none());
            reload_minimum(&a, &p, minimum).await.unwrap();
            reload_minimum(&b, &q, minimum).await.unwrap();
            if !full {
                assert_ne!(p.catalog_version(), original);
            }
            assert_eq!(p.catalog_version(), q.catalog_version());
            assert!(p.contains_gutenberg(if full { 1342 } else { 900001 }));
            let saved = q.catalog_version();
            let records: i32 =
                sqlx::query_scalar("SELECT records FROM gutenberg_catalog WHERE singleton")
                    .fetch_one(&a)
                    .await
                    .unwrap();
            assert!(records >= minimum as i32);

            // A failed refresh retains the previous snapshot and delays the next attempt.
            sqlx::query("UPDATE gutenberg_catalog SET next_refresh_at = now() WHERE singleton")
                .execute(&a)
                .await
                .unwrap();
            let token = claim(&b).await.unwrap().unwrap();
            assert!(run_claimed(&b, &client, &bad, token, minimum, None)
                .await
                .is_err());
            let (version, failures, delayed): (String, i32, bool) = sqlx::query_as(
                "SELECT version, failures, next_refresh_at > now() FROM gutenberg_catalog WHERE singleton",
            ).fetch_one(&a).await.unwrap();
            assert_eq!(version, saved);
            assert_eq!(failures, 1);
            assert!(delayed);
            reload_minimum(&b, &q, minimum).await.unwrap();
            assert_eq!(q.catalog_version(), saved);

            // Corrupt data cannot replace the in-memory last known good snapshot.
            let (good_bytes, good_sha): (Vec<u8>, String) = sqlx::query_as(
                "SELECT index_bytes, source_sha256 FROM gutenberg_catalog WHERE singleton",
            )
            .fetch_one(&a)
            .await
            .unwrap();
            sqlx::query("UPDATE gutenberg_catalog SET version = 'bad-version', index_bytes = $1 WHERE singleton")
                .bind(&b"invalid gzip"[..]).execute(&a).await.unwrap();
            assert!(reload_minimum(&b, &q, minimum).await.is_err());
            assert_eq!(q.catalog_version(), saved);
            // The corrupt database snapshot can still be replaced by a new lease owner.
            sqlx::query("UPDATE gutenberg_catalog SET next_refresh_at = now() WHERE singleton")
                .execute(&a)
                .await
                .unwrap();
            let token = claim(&a).await.unwrap().unwrap();
            let catalog = Catalog::decode(&good_bytes, minimum).unwrap();
            publish(
                &a,
                token,
                &source,
                Publication {
                    catalog,
                    bytes: good_bytes,
                    source_sha256: good_sha,
                },
            )
            .await
            .unwrap();
            reload_minimum(&b, &q, minimum).await.unwrap();
            assert_eq!(q.catalog_version(), saved);
            server.abort();
            a.close().await;
            b.close().await;
        });
        let outcome = check.await;
        sqlx::query(sqlx::AssertSqlSafe(format!("DROP SCHEMA {schema} CASCADE")))
            .execute(&admin)
            .await
            .unwrap();
        admin.close().await;
        outcome.unwrap();
    }

    #[test]
    fn catalog_validation_rejects_incomplete_and_unordered_rows() {
        use flate2::{write::GzEncoder, Compression};
        use std::io::Write;
        fn compressed(data: &[u8]) -> Vec<u8> {
            let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
            encoder.write_all(data).unwrap();
            encoder.finish().unwrap()
        }
        let row = br#"[2,"Title","Author","en","","2026-01-02",0]
[1,"Title","Author","en","","2026-01-02",0]
"#;
        assert!(Catalog::decode(&compressed(row), 1).is_err());
        assert!(Catalog::decode(&compressed(&row[..0]), 1).is_err());
        assert!(Catalog::decode(b"invalid gzip", 1).is_err());
    }
}
mod archive;
use archive::*;
mod publication;
use publication::*;
mod scheduler;
pub use scheduler::*;
