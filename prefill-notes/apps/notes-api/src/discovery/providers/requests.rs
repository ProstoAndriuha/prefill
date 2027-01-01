use super::*;

pub(super) async fn request(client: &Client, url: Url) -> Result<reqwest::Response, ProviderError> {
    client
        .get(url)
        .header(
            reqwest::header::USER_AGENT,
            "Prefill-Books/1.0 (+https://prefill.here/books/)",
        )
        .send()
        .await
        .map_err(|_| ProviderError::Upstream)
}

pub(super) async fn fetch(client: &Client, url: Url, limit: usize) -> Result<Vec<u8>, ProviderError> {
    read_response(request(client, url).await?, limit).await
}

pub(super) fn check_status(
    status: StatusCode,
    headers: &reqwest::header::HeaderMap,
) -> Result<(), ProviderError> {
    if status == StatusCode::TOO_MANY_REQUESTS
        || (status == StatusCode::FORBIDDEN
            && headers
                .get("x-ratelimit-remaining")
                .and_then(|v| v.to_str().ok())
                == Some("0"))
    {
        let wait = headers
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse().ok())
            .or_else(|| {
                let reset: u64 = headers
                    .get("x-ratelimit-reset")?
                    .to_str()
                    .ok()?
                    .parse()
                    .ok()?;
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .ok()?
                    .as_secs();
                Some(reset.saturating_sub(now).max(1))
            });
        return Err(ProviderError::RateLimited(wait));
    }
    if status == StatusCode::NOT_FOUND {
        return Err(ProviderError::Unavailable);
    }
    // Redirects are rejected here. Only the Open Library cover path handles
    // validated redirects explicitly.
    if !status.is_success() {
        return Err(ProviderError::Upstream);
    }
    Ok(())
}

pub(super) async fn read_response(
    mut response: reqwest::Response,
    limit: usize,
) -> Result<Vec<u8>, ProviderError> {
    check_status(response.status(), response.headers())?;
    if response.content_length().is_some_and(|n| n > limit as u64) {
        return Err(ProviderError::Upstream);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| ProviderError::Upstream)?
    {
        if chunk.len() > limit.saturating_sub(bytes.len()) {
            return Err(ProviderError::Upstream);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

// Open Library serves some covers through Internet Archive ZIP entries.
// Accept only the exact cover for this ID at each redirect.
pub(super) fn open_library_redirect(location: &str, id: u32) -> Result<Url, ProviderError> {
    let parsed = Url::parse(location).map_err(|_| ProviderError::Upstream)?;
    let authority = location
        .strip_prefix("https://")
        .and_then(|s| s.split(['/', '?', '#']).next())
        .ok_or(ProviderError::Upstream)?;
    let host = parsed.host_str().ok_or(ProviderError::Upstream)?;
    if parsed.scheme() != "https"
        || authority != host
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port().is_some()
        || parsed.fragment().is_some()
    {
        return Err(ProviderError::Upstream);
    }
    let storage = host
        .strip_prefix("ia")
        .and_then(|s| {
            s.strip_suffix(".us.archive.org")
                .or_else(|| s.strip_suffix(".archive.org"))
        })
        .is_some_and(|number| number.len() == 6 && number.bytes().all(|c| c.is_ascii_digit()));
    if host != "archive.org" && !storage {
        return Err(ProviderError::Upstream);
    }
    let item = format!("m_covers_{:04}", id / 1_000_000);
    let zip = format!("{item}_{:02}.zip", (id / 10_000) % 100);
    let image = format!("{id:010}-M.jpg");
    let download = format!("/download/{item}/{zip}/{image}");
    if parsed.path() == download && parsed.query().is_none() {
        return Ok(parsed);
    }
    if !storage || parsed.path() != "/view_archive.php" {
        return Err(ProviderError::Upstream);
    }
    let pairs: Vec<_> = parsed.query_pairs().collect();
    if pairs.len() != 2 {
        return Err(ProviderError::Upstream);
    }
    let archive = pairs
        .iter()
        .find(|(k, _)| k == "archive")
        .map(|(_, v)| v.as_ref());
    let file = pairs
        .iter()
        .find(|(k, _)| k == "file")
        .map(|(_, v)| v.as_ref());
    let archive = archive.ok_or(ProviderError::Upstream)?;
    let suffix = format!("/items/{item}/{zip}");
    let node = archive
        .strip_suffix(&suffix)
        .and_then(|s| s.strip_prefix('/'))
        .ok_or(ProviderError::Upstream)?;
    if !(1..=3).contains(&node.len())
        || !node.bytes().all(|c| c.is_ascii_digit())
        || file != Some(image.as_str())
    {
        return Err(ProviderError::Upstream);
    }
    drop(pairs);
    Ok(parsed)
}

pub(super) async fn open_library_cover(
    client: &Client,
    mut url: Url,
    id: u32,
) -> Result<Vec<u8>, ProviderError> {
    const MAX_COVER: usize = 2 * 1024 * 1024;
    for hop in 0..=3 {
        let response = request(client, url).await?;
        if response.status().is_redirection() {
            if hop == 3 {
                return Err(ProviderError::Upstream);
            }
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or(ProviderError::Upstream)?;
            url = open_library_redirect(location, id)?;
        } else {
            return read_response(response, MAX_COVER).await;
        }
    }
    Err(ProviderError::Upstream)
}
