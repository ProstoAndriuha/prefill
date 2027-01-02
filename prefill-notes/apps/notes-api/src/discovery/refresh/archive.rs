use super::*;

pub(super) const SOURCE: &str = "https://mirror.cs.odu.edu/gutenberg-epub/feeds/rdf-files.tar.bz2";

pub(super) const PARSER: &str = include_str!("../gutenberg_index.py");

pub(super) const MAX_ARCHIVE: u64 = 256 * 1024 * 1024;

pub(super) const MAX_INDEX: u64 = 32 * 1024 * 1024;

pub(super) const MIN_RECORDS: usize = 60_000;

pub(super) const POLL: Duration = Duration::from_secs(60);

pub(super) const WORK_TIMEOUT: Duration = Duration::from_secs(25 * 60);

pub(super) struct Scratch(pub(super) PathBuf);

impl Scratch {
    pub(super) fn create() -> Result<Self> {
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
pub(super) struct Manifest {
    pub(super) source: String,
    pub(super) sha256: String,
    pub(super) records: usize,
}

pub(super) struct Publication {
    pub(super) catalog: Catalog,
    pub(super) bytes: Vec<u8>,
    pub(super) source_sha256: String,
}

pub(super) fn hex(bytes: impl AsRef<[u8]>) -> String {
    bytes.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

pub(super) async fn build(client: &Client, source: &str, minimum: usize) -> Result<Publication> {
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
