use super::*;

pub(super) fn inject_overlay(html_bytes: &[u8]) -> Vec<u8> {
    let mut html = String::from_utf8_lossy(html_bytes).into_owned();
    let lower = html.to_ascii_lowercase();
    let index = lower.find("<head>").map(|i| i + 6)
        .or_else(|| lower.find("<script"))
        .unwrap_or_else(|| lower.find("<body>").map(|i| i + 6).unwrap_or(0));
    html.insert_str(index, OVERLAY_SCRIPT);
    html.into_bytes()
}

/// Serves the prebuilt Linux `x86_64` `ruy` binary so Agent37 sandboxes can self-bootstrap in <1s.
pub async fn download_ruy_binary(State(state): State<AppState>) -> Result<Response, ApiError> {
    let bytes = tokio::fs::read(&state.ruy_bin_path).await.map_err(|_| {
        ApiError(StatusCode::NOT_FOUND, "ruy_binary_not_found")
    })?;
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(bytes))
        .map_err(|_| ApiError::SERVER)
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let digits = b"0123456789abcdef";
    Sha256::digest(bytes).iter().flat_map(|byte| [
        digits[(byte >> 4) as usize] as char,
        digits[(byte & 15) as usize] as char,
    ]).collect()
}

/// Identifies the exact binary served by the download endpoint.
pub async fn ruy_binary_checksum(State(state): State<AppState>) -> Result<Response, ApiError> {
    let bytes = tokio::fs::read(&state.ruy_bin_path).await.map_err(|_| {
        ApiError(StatusCode::NOT_FOUND, "ruy_binary_not_found")
    })?;
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(sha256_hex(&bytes)))
        .map_err(|_| ApiError::SERVER)
}
