use super::*;

pub(super) const MAX_IMAGE_BYTES: usize = 256 * 1024;

pub(super) const MAX_IMAGE_TOTAL: usize = 2 * 1024 * 1024;

pub(super) const MAX_IMAGES: usize = 16;

pub(super) fn image_previews(
    workspace: &Path,
    files: &[GitFileChange],
    index: &str,
) -> BTreeMap<String, String> {
    let tracked: std::collections::HashSet<&str> = index
        .split('\0')
        .filter_map(|entry| {
            let (metadata, path) = entry.split_once('\t')?;
            let mut fields = metadata.split_whitespace();
            let mode = fields.next()?;
            fields.next()?; // object ID
            let stage = fields.next()?;
            (matches!(mode, "100644" | "100755") && stage == "0").then_some(path)
        })
        .collect();
    let mut images = BTreeMap::new();
    let mut total = 0;
    for file in files {
        if images.len() >= MAX_IMAGES
            || file.status == "D"
            || !tracked.contains(file.path.as_str())
            || file.path.contains('\u{fffd}')
        {
            continue;
        }
        let extension = Path::new(&file.path)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
            continue;
        }
        let Some(bytes) = read_workspace_image(workspace, &file.path) else {
            continue;
        };
        let mime = match extension.as_str() {
            "png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => "image/png",
            "jpg" | "jpeg" if bytes.starts_with(&[0xff, 0xd8, 0xff]) => "image/jpeg",
            "gif" if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") => "image/gif",
            "webp" if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" => {
                "image/webp"
            }
            _ => continue,
        };
        if total + bytes.len() > MAX_IMAGE_TOTAL {
            continue;
        }
        total += bytes.len();
        images.insert(
            file.path.clone(),
            format!("data:{mime};base64,{}", encode_base64(&bytes)),
        );
    }
    images
}

// Open every component relative to an already-open directory without following
// symlinks. This also prevents races between checking a path and opening it.
#[cfg(unix)]
pub(super) fn read_workspace_image(workspace: &Path, path: &str) -> Option<Vec<u8>> {
    use std::ffi::CString;
    use std::io::Read;
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    if path.contains('\\')
        || path
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return None;
    }
    let root = std::fs::File::open(workspace).ok()?;
    let mut directory: OwnedFd = root.into();
    let mut parts = path.split('/').peekable();
    while let Some(part) = parts.next() {
        let name = CString::new(part).ok()?;
        let last = parts.peek().is_none();
        let flags = libc::O_RDONLY
            | libc::O_NOFOLLOW
            | libc::O_CLOEXEC
            | libc::O_NONBLOCK
            | if last { 0 } else { libc::O_DIRECTORY };
        let fd = unsafe { libc::openat(directory.as_raw_fd(), name.as_ptr(), flags) };
        if fd < 0 {
            return None;
        }
        let opened = unsafe { OwnedFd::from_raw_fd(fd) };
        if last {
            let file = std::fs::File::from(opened);
            let metadata = file.metadata().ok()?;
            if !metadata.is_file() || metadata.len() > MAX_IMAGE_BYTES as u64 {
                return None;
            }
            let mut bytes = Vec::new();
            file.take((MAX_IMAGE_BYTES + 1) as u64)
                .read_to_end(&mut bytes)
                .ok()?;
            return (bytes.len() <= MAX_IMAGE_BYTES).then_some(bytes);
        }
        directory = opened;
    }
    None
}

#[cfg(not(unix))]
pub(super) fn read_workspace_image(_workspace: &Path, _path: &str) -> Option<Vec<u8>> {
    // Omit previews where secure no-follow traversal is unavailable.
    None
}

pub(super) fn base64_basic_token(token: &str) -> String {
    encode_base64(format!("x-access-token:{token}").as_bytes())
}

pub(super) fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = chunk.get(1).copied().map(u32::from).unwrap_or(0);
        let b2 = chunk.get(2).copied().map(u32::from).unwrap_or(0);
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}
