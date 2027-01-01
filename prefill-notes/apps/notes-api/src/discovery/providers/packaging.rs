use super::*;

pub(super) fn package_standard(bytes: Vec<u8>, id: &str) -> Result<Vec<u8>, ProviderError> {
    use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|_| ProviderError::Upstream)?;
    if archive.len() > 12_000 {
        return Err(ProviderError::Upstream);
    }
    let mut files = Vec::new();
    let mut seen = HashSet::new();
    let mut license = false;
    let mut total = 0u64;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|_| ProviderError::Upstream)?;
        let name = entry.name().to_owned();
        let Some((root, path)) = name.split_once('/') else {
            continue;
        };
        if !root.starts_with(&format!("{id}-"))
            || root.contains("..")
            || path.split('/').any(|p| p == ".." || p == ".")
            || name.contains('\\')
            || entry.is_dir()
        {
            continue;
        }
        if entry.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000) {
            return Err(ProviderError::Upstream);
        }
        if path == "LICENSE.md" {
            let mut text = String::new();
            entry
                .take(128 * 1024)
                .read_to_string(&mut text)
                .map_err(|_| ProviderError::Upstream)?;
            license = text.contains("CC0") && text.contains("United States");
            continue;
        }
        let Some(path) = path.strip_prefix("src/") else {
            continue;
        };
        if path.is_empty() || path == "mimetype" {
            continue;
        }
        total = total.saturating_add(entry.size());
        if entry.size() > 32 * 1024 * 1024
            || total > 192 * 1024 * 1024
            || !seen.insert(path.to_owned())
        {
            return Err(ProviderError::Upstream);
        }
        let mut data = Vec::new();
        entry
            .by_ref()
            .take(32 * 1024 * 1024 + 1)
            .read_to_end(&mut data)
            .map_err(|_| ProviderError::Upstream)?;
        if data.len() > 32 * 1024 * 1024 {
            return Err(ProviderError::Upstream);
        }
        files.push((path.to_owned(), data));
    }
    if !license || !seen.contains("META-INF/container.xml") || !seen.contains("epub/content.opf") {
        return Err(ProviderError::Unavailable);
    }
    let mut out = ZipWriter::new(Cursor::new(Vec::new()));
    out.start_file(
        "mimetype",
        SimpleFileOptions::default().compression_method(CompressionMethod::Stored),
    )
    .map_err(|_| ProviderError::Upstream)?;
    out.write_all(b"application/epub+zip")
        .map_err(|_| ProviderError::Upstream)?;
    for (path, data) in files {
        out.start_file(
            path,
            SimpleFileOptions::default().compression_method(CompressionMethod::Deflated),
        )
        .map_err(|_| ProviderError::Upstream)?;
        out.write_all(&data).map_err(|_| ProviderError::Upstream)?;
    }
    let bytes = out
        .finish()
        .map_err(|_| ProviderError::Upstream)?
        .into_inner();
    if bytes.len() > MAX_BOOK {
        return Err(ProviderError::Unavailable);
    }
    Ok(bytes)
}
