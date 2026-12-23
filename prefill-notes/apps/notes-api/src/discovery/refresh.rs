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

const SOURCE: &str = "https://mirror.cs.odu.edu/gutenberg-epub/feeds/rdf-files.tar.bz2";
const PARSER: &str = include_str!("gutenberg_index.py");
const MAX_ARCHIVE: u64 = 256 * 1024 * 1024;
const MAX_INDEX: u64 = 32 * 1024 * 1024;
const MIN_RECORDS: usize = 60_000;
const POLL: Duration = Duration::from_secs(60);
const WORK_TIMEOUT: Duration = Duration::from_secs(25 * 60);

struct Scratch(PathBuf);

impl Scratch {
    fn create() -> Result<Self> {
        let path = std::env::temp_dir().join(format!("prefill-gutenberg-{}", Uuid::new_v4()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            std::fs::DirBuilder::new().mode(0o700).create(&path)?;
        }
        #[cfg(not(unix))]
        std::fs::create_dir(&path)?;
        Ok(Self(path))
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[derive(Deserialize)]
struct Manifest {
    source: String,
    sha256: String,
    records: usize,
}

struct Publication {
    catalog: Catalog,
    bytes: Vec<u8>,
    source_sha256: String,
}

fn hex(bytes: impl AsRef<[u8]>) -> String {
    bytes.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

async fn build(client: &Client, source: &str, minimum: usize) -> Result<Publication> {
    let scratch = Scratch::create()?;
    let archive = scratch.0.join("catalog.tar.bz2");
    let mut response = client.get(source).send().await?.error_for_status()?;
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|size| size > MAX_ARCHIVE)
    {
        bail!("Catalog download rejected");
    }
    let mut file = tokio::fs::File::create(&archive).await?;
    let mut size = 0_u64;
    let mut hash = Sha256::new();
    while let Some(chunk) = response.chunk().await? {
        size += chunk.len() as u64;
        if size > MAX_ARCHIVE {
            bail!("Catalog archive exceeds limit");
        }
        hash.update(&chunk);
        file.write_all(&chunk).await?;
    }
    file.flush().await?;
    drop(file);
    let source_sha256 = hex(hash.finalize());
    // The embedded parser is also used by the manual index builder. Arguments are
    // passed directly to the executable, and the child is killed if work times out.
    let output = tokio::process::Command::new("python3")
        .arg("-c")
        .arg(PARSER)
        .arg(&archive)
        .arg("--output-dir")
        .arg(&scratch.0)
        .kill_on_drop(true)
        .output()
        .await
        .context("Cannot start catalog parser")?;
    if !output.status.success() {
        bail!("Catalog parser rejected the archive");
    }
    let manifest: Manifest = serde_json::from_slice(
        &tokio::fs::read(scratch.0.join("gutenberg-index-source.json")).await?,
    )?;
    if manifest.sha256 != source_sha256 || manifest.source != SOURCE {
        bail!("Catalog provenance mismatch");
    }
    let index = scratch.0.join("gutenberg-index.jsonl.gz");
    if tokio::fs::metadata(&index).await?.len() > MAX_INDEX {
        bail!("Catalog index exceeds limit");
    }
    let bytes = tokio::fs::read(index).await?;
    let (catalog, bytes) = tokio::task::spawn_blocking(move || {
        Catalog::decode(&bytes, minimum).map(|catalog| (catalog, bytes))
    })
    .await?
    .map_err(anyhow::Error::msg)?;
    if catalog.count() != manifest.records {
        bail!("Catalog record count mismatch");
    }
    Ok(Publication {
        catalog,
        bytes,
        source_sha256,
    })
}

async fn claim(pool: &PgPool) -> Result<Option<Uuid>> {
    let token = Uuid::new_v4();
    let claimed: Option<Uuid> = sqlx::query_scalar(
        "UPDATE gutenberg_catalog SET lease_token = $1, lease_until = now() + interval '30 minutes'
         WHERE singleton AND next_refresh_at <= now()
           AND (lease_until IS NULL OR lease_until <= now())
         RETURNING lease_token",
    )
    .bind(token)
    .fetch_optional(pool)
    .await?;
    Ok(claimed)
}

async fn publish(pool: &PgPool, token: Uuid, source: &str, publication: Publication) -> Result<()> {
    let result = sqlx::query(
        "UPDATE gutenberg_catalog SET version = $2, index_bytes = $3, source_url = $4,
             source_sha256 = $5, records = $6, published_at = now(),
             next_refresh_at = now() + interval '7 days', failures = 0, last_error = NULL,
             lease_token = NULL, lease_until = NULL
         WHERE singleton AND lease_token = $1 AND lease_until > now()",
    )
    .bind(token)
    .bind(&publication.catalog.version)
    .bind(publication.bytes)
    .bind(source)
    .bind(publication.source_sha256)
    .bind(publication.catalog.count() as i32)
    .execute(pool)
    .await?;
    if result.rows_affected() != 1 {
        bail!("Catalog refresh lease expired");
    }
    Ok(())
}

async fn failed(pool: &PgPool, token: Uuid) -> Result<()> {
    let jitter = i32::from(token.as_bytes()[0] % 31);
    sqlx::query(
        "UPDATE gutenberg_catalog
         SET failures = LEAST(failures + 1, 16),
             next_refresh_at = now() + make_interval(secs => LEAST(21600, 300 * (1 << LEAST(failures, 6))) + $2),
             last_error = 'Refresh failed; previous catalog retained',
             lease_token = NULL, lease_until = NULL
         WHERE singleton AND lease_token = $1",
    )
    .bind(token)
    .bind(jitter)
    .execute(pool)
    .await?;
    Ok(())
}

async fn run_claimed(
    pool: &PgPool,
    client: &Client,
    source: &str,
    token: Uuid,
    minimum: usize,
    previous_latest: Option<NaiveDate>,
) -> Result<()> {
    let result = async {
        let publication = tokio::time::timeout(WORK_TIMEOUT, build(client, source, minimum))
            .await
            .context("Catalog refresh timed out")??;
        if let Some(previous) = previous_latest {
            let latest = publication
                .catalog
                .latest_issued
                .context("Catalog has no issue dates")?;
            if previous.signed_duration_since(latest).num_days() > 30 {
                bail!("Catalog issue dates have regressed");
            }
        }
        let count = publication.catalog.count();
        publish(pool, token, source, publication).await?;
        tracing::info!(records = count, "Gutenberg catalog published");
        Ok(())
    }
    .await;
    if let Err(ref error) = result {
        tracing::warn!(error = %error, "Gutenberg catalog refresh failed");
        if let Err(error) = failed(pool, token).await {
            tracing::warn!(error = %error, "Could not record catalog refresh failure");
        }
    }
    result
}

async fn reload(pool: &PgPool, providers: &Providers) -> Result<()> {
    reload_minimum(pool, providers, MIN_RECORDS).await
}

async fn reload_minimum(pool: &PgPool, providers: &Providers, minimum: usize) -> Result<()> {
    let row: Option<(String, Vec<u8>, i32)> = sqlx::query_as(
        "SELECT version, index_bytes, records FROM gutenberg_catalog
         WHERE singleton AND version IS NOT NULL AND version <> $1",
    )
    .bind(providers.catalog_version())
    .fetch_optional(pool)
    .await?;
    if let Some((version, bytes, count)) = row {
        let catalog = tokio::task::spawn_blocking(move || Catalog::decode(&bytes, minimum))
            .await?
            .map_err(anyhow::Error::msg)?;
        if catalog.version != version || catalog.count() != count as usize {
            bail!("Published catalog failed integrity validation");
        }
        providers.install_catalog(catalog);
        tracing::info!(%version, records = count, "Gutenberg catalog reloaded");
    }
    Ok(())
}

/// Start on Drive replicas only. Disabling downloads still permits version propagation.
pub fn start(pool: PgPool, providers: Providers, enabled: bool) {
    let client = match Client::builder()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(WORK_TIMEOUT)
        .user_agent("Prefill-Books-Catalog/1.0")
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            tracing::error!(%error, "Could not initialize catalog refresh client");
            return;
        }
    };
    prefill_service_config::spawn(async move {
        let mut interval = tokio::time::interval(POLL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            if let Err(error) = reload(&pool, &providers).await {
                tracing::warn!(%error, "Could not reload Gutenberg catalog");
                // A damaged published snapshot must not prevent a future lease
                // owner from replacing it. Database outages also fail claim().
            }
            if !enabled {
                continue;
            }
            match claim(&pool).await {
                Ok(Some(token)) => {
                    // Reject a large unexplained decrease, even for otherwise valid archives.
                    // Only use the validated in-memory count. A damaged database
                    // snapshot may carry an incorrect count as well as bad bytes.
                    let baseline_count = providers.catalog_count();
                    let minimum = MIN_RECORDS.max(baseline_count.saturating_mul(80) / 100);
                    let previous_latest = providers.catalog_latest_issued();
                    let pool = pool.clone();
                    let client = client.clone();
                    prefill_service_config::spawn(async move {
                        let _ =
                            run_claimed(&pool, &client, SOURCE, token, minimum, previous_latest)
                                .await;
                    });
                }
                Ok(None) => {}
                Err(error) => tracing::warn!(%error, "Could not acquire catalog refresh lease"),
            }
        }
    });
}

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
