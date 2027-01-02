use super::*;

impl Providers {
    pub async fn file(
        &self,
        client: &Client,
        source: &str,
        id: &str,
    ) -> Result<Vec<u8>, ProviderError> {
        match source {
            "gutenberg" => {
                let id = numeric_id(id)?;
                if local_book(&self.catalog().books, id).is_none() {
                    let Some(base) = &self.gutendex else {
                        return Err(ProviderError::Unavailable);
                    };
                    let u = base
                        .join(&format!("books/{id}/"))
                        .map_err(|_| ProviderError::Invalid)?;
                    let v = json(client, u).await?;
                    if pg_remote_book(&v).is_none() {
                        return Err(ProviderError::Unavailable);
                    }
                }
                let bytes =
                    fetch(client, url(&format!("{MIRROR}/{id}/pg{id}.epub")), MAX_BOOK).await?;
                if !bytes.starts_with(&[0x50, 0x4b, 0x03, 0x04]) {
                    return Err(ProviderError::Upstream);
                }
                Ok(bytes)
            }
            "standard" => {
                if !valid_slug(id) {
                    return Err(ProviderError::Invalid);
                }
                let v = json(
                    client,
                    url(&format!("https://api.github.com/repos/standardebooks/{id}")),
                )
                .await?;
                if standard_book(&v).is_none() {
                    return Err(ProviderError::Unavailable);
                }
                let branch = v["default_branch"]
                    .as_str()
                    .ok_or(ProviderError::Upstream)?;
                if branch.is_empty()
                    || branch.len() > 80
                    || !branch
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
                {
                    return Err(ProviderError::Upstream);
                }
                let bytes = fetch(
                    client,
                    url(&format!(
                        "https://codeload.github.com/standardebooks/{id}/zip/refs/heads/{branch}"
                    )),
                    MAX_SOURCE,
                )
                .await?;
                let id = id.to_owned();
                tokio::task::spawn_blocking(move || package_standard(bytes, &id))
                    .await
                    .map_err(|_| ProviderError::Upstream)?
            }
            _ => Err(ProviderError::Invalid),
        }
    }

    pub async fn cover(
        &self,
        client: &Client,
        source: &str,
        id: &str,
    ) -> Result<Vec<u8>, ProviderError> {
        // Bound validation and body retrieval together so an unavailable image service
        // cannot hold the cover queue open.
        let timeout_secs = if source == "openlibrary" { 12 } else { 5 };
        let data = tokio::time::timeout(std::time::Duration::from_secs(timeout_secs), async {
            let u = match source {
                "gutenberg" => {
                    let number = numeric_id(id)?;
                    if local_book(&self.catalog().books, number).is_none() {
                        let base = self.gutendex.as_ref().ok_or(ProviderError::Unavailable)?;
                        let metadata = base
                            .join(&format!("books/{number}/"))
                            .map_err(|_| ProviderError::Invalid)?;
                        if pg_remote_book(&json(client, metadata).await?).is_none() {
                            return Err(ProviderError::Unavailable);
                        }
                    }
                    url(&format!("{MIRROR}/{number}/pg{number}.cover.medium.jpg"))
                }
                "openlibrary" => {
                    let id = numeric_id(id)?;
                    url(&format!(
                        "https://covers.openlibrary.org/b/id/{id}-M.jpg?default=false"
                    ))
                }
                "standard" if valid_slug(id) => {
                    // Standard Ebooks publishes thumbnails at the canonical edition path.
                    url(&format!(
                        "https://standardebooks.org/ebooks/{}/downloads/cover-thumbnail.jpg",
                        id.replace('_', "/")
                    ))
                }
                _ => return Err(ProviderError::Invalid),
            };
            if source == "openlibrary" {
                open_library_cover(client, u, numeric_id(id)?).await
            } else {
                fetch(client, u, 2 * 1024 * 1024).await
            }
        })
        .await
        .map_err(|_| ProviderError::Unavailable)??;
        if !(data.starts_with(&[0xff, 0xd8, 0xff])
            || data.starts_with(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        {
            return Err(ProviderError::Upstream);
        }
        Ok(data)
    }
}
