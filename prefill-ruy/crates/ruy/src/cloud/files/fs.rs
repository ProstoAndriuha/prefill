//! Descriptor-relative workspace access. Every component rejects symbolic links.
use std::ffi::{CStr, CString};
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

const MAX_BYTES: u64 = 1_048_576;
const MAX_ENTRIES: usize = 12_000;
const MAX_VISITED: usize = 100_000;
const MAX_LIST_PATH_BYTES: usize = 1_048_576;
const SKIP: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    ".next",
    ".cache",
    "__pycache__",
];
static TEMP_ID: AtomicU64 = AtomicU64::new(0);

fn components(path: &str) -> Result<Vec<&str>, String> {
    if path.is_empty() || path.len() > 4096 || path.contains('\\') || path.contains('\0') {
        return Err("Invalid workspace path".into());
    }
    let parts: Vec<_> = path.split('/').collect();
    if parts
        .iter()
        .any(|p| p.is_empty() || *p == "." || *p == ".." || *p == ".git")
    {
        return Err("Invalid workspace path".into());
    }
    Ok(parts)
}
fn open_at(parent: &File, name: &str, flags: i32, mode: libc::mode_t) -> Result<File, String> {
    let name = CString::new(name).map_err(|_| "Invalid filename".to_string())?;
    // The parent descriptor is live and the C string is NUL terminated.
    let fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            name.as_ptr(),
            flags | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            mode as libc::c_uint,
        )
    };
    if fd < 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    // openat returned a new owned descriptor.
    Ok(unsafe { File::from_raw_fd(fd) })
}
fn directory(root: &Path, parts: &[&str]) -> Result<File, String> {
    let mut dir = File::open(root).map_err(|e| e.to_string())?;
    for name in parts {
        dir = open_at(&dir, name, libc::O_RDONLY | libc::O_DIRECTORY, 0)?;
    }
    Ok(dir)
}
fn read_at(dir: &File, name: &str) -> Result<(String, std::fs::Permissions), String> {
    let file = open_at(dir, name, libc::O_RDONLY | libc::O_NONBLOCK, 0)?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > MAX_BYTES {
        return Err("File is not a supported text file".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES || bytes.contains(&0) {
        return Err("File is not a supported text file".into());
    }
    let text = String::from_utf8(bytes).map_err(|_| "File is not UTF-8 text".to_string())?;
    Ok((text, meta.permissions()))
}
pub fn read(root: &Path, path: &str) -> Result<String, String> {
    let parts = components(path)?;
    let (name, parents) = parts.split_last().ok_or("Invalid workspace path")?;
    let dir = directory(root, parents)?;
    Ok(read_at(&dir, name)?.0)
}
pub fn save(root: &Path, path: &str, content: &str, expected: &str) -> Result<(), String> {
    if content.len() as u64 > MAX_BYTES
        || content.contains('\0')
        || expected.len() as u64 > MAX_BYTES
    {
        return Err("Text exceeds the supported size".into());
    }
    let parts = components(path)?;
    let (name, parents) = parts.split_last().ok_or("Invalid workspace path")?;
    let dir = directory(root, parents)?;
    let (current, permissions) = read_at(&dir, name)?;
    if current != expected {
        return Err("File changed on disk. Reload before saving.".into());
    }
    let temp = format!(
        ".prefill-edit-{}-{}",
        std::process::id(),
        TEMP_ID.fetch_add(1, Ordering::Relaxed)
    );
    let mut file = open_at(
        &dir,
        &temp,
        libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL,
        0o600,
    )?;
    let result = (|| {
        file.write_all(content.as_bytes())
            .map_err(|e| e.to_string())?;
        file.set_permissions(std::fs::Permissions::from_mode(permissions.mode() & 0o777))
            .map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        if read_at(&dir, name)?.0 != expected {
            return Err("File changed on disk. Reload before saving.".into());
        }
        let from = CString::new(temp.as_str()).map_err(|_| "Invalid filename")?;
        let to = CString::new(*name).map_err(|_| "Invalid filename")?;
        // Both names are relative to the same live directory descriptor.
        let result =
            unsafe { libc::renameat(dir.as_raw_fd(), from.as_ptr(), dir.as_raw_fd(), to.as_ptr()) };
        if result != 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(())
    })();
    if result.is_err()
        && let Ok(name) = CString::new(temp)
    {
        // Remove only the temporary file created above.
        unsafe {
            libc::unlinkat(dir.as_raw_fd(), name.as_ptr(), 0);
        }
    }
    result
}

fn names(dir: &File) -> Result<Vec<String>, String> {
    let fd = unsafe { libc::dup(dir.as_raw_fd()) };
    if fd < 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    // fdopendir takes ownership of the duplicate on success.
    let stream = unsafe { libc::fdopendir(fd) };
    if stream.is_null() {
        unsafe {
            libc::close(fd);
        }
        return Err(std::io::Error::last_os_error().to_string());
    }
    let mut entries = Vec::new();
    loop {
        let entry = unsafe { libc::readdir(stream) };
        if entry.is_null() {
            break;
        }
        // d_name is a NUL-terminated array owned by the directory stream.
        let name = unsafe { CStr::from_ptr((*entry).d_name.as_ptr()) };
        if let Ok(name) = name.to_str()
            && name != "."
            && name != ".."
            && !SKIP.contains(&name)
            && !name.starts_with(".prefill-edit-")
        {
            entries.push(name.to_owned());
            if entries.len() >= MAX_ENTRIES {
                break;
            }
        }
    }
    unsafe {
        libc::closedir(stream);
    }
    entries.sort();
    Ok(entries)
}
pub fn list(root: &Path, query: &str) -> Result<Vec<(String, bool)>, String> {
    fn walk(
        dir: File,
        prefix: &str,
        query: &str,
        depth: usize,
        out: &mut Vec<(String, bool)>,
        visited: &mut usize,
        path_bytes: &mut usize,
    ) -> Result<(), String> {
        if depth > 64 {
            return Ok(());
        }
        for name in names(&dir)? {
            if out.len() >= MAX_ENTRIES
                || *visited >= MAX_VISITED
                || *path_bytes >= MAX_LIST_PATH_BYTES
            {
                break;
            }
            *visited += 1;
            let path = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            if path.len() > 4096 || *path_bytes + path.len() > MAX_LIST_PATH_BYTES {
                continue;
            }
            // Opening each entry without following links excludes symlinks and special files.
            if let Ok(child) = open_at(&dir, &name, libc::O_RDONLY | libc::O_DIRECTORY, 0) {
                if query.is_empty() {
                    *path_bytes += path.len();
                    out.push((path.clone(), true));
                }
                walk(child, &path, query, depth + 1, out, visited, path_bytes)?;
            } else if let Ok(file) = open_at(&dir, &name, libc::O_RDONLY | libc::O_NONBLOCK, 0)
                && file.metadata().map(|m| m.is_file()).unwrap_or(false)
                && path.to_lowercase().contains(query)
            {
                *path_bytes += path.len();
                out.push((path, false));
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    let mut visited = 0;
    let mut path_bytes = 0;
    walk(
        directory(root, &[])?,
        "",
        &query.to_lowercase(),
        0,
        &mut out,
        &mut visited,
        &mut path_bytes,
    )?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn containment_and_conflicts() -> Result<(), String> {
        let root = tempfile::tempdir().map_err(|e| e.to_string())?;
        let outside = tempfile::tempdir().map_err(|e| e.to_string())?;
        std::fs::write(root.path().join("a"), "old").map_err(|e| e.to_string())?;
        std::fs::write(outside.path().join("secret"), "secret").map_err(|e| e.to_string())?;
        symlink(outside.path(), root.path().join("escape")).map_err(|e| e.to_string())?;
        symlink(outside.path().join("secret"), root.path().join("link"))
            .map_err(|e| e.to_string())?;
        assert!(read(root.path(), "../secret").is_err());
        assert!(read(root.path(), "escape/secret").is_err());
        assert!(read(root.path(), "link").is_err());
        assert!(save(root.path(), "link", "bad", "secret").is_err());
        assert!(save(root.path(), "a", "new", "stale").is_err());
        save(root.path(), "a", "new", "old")?;
        assert_eq!(read(root.path(), "a")?, "new");
        assert_eq!(list(root.path(), "")?, vec![("a".into(), false)]);
        Ok(())
    }
    #[test]
    fn binary_and_large_files_are_rejected() -> Result<(), String> {
        let root = tempfile::tempdir().map_err(|e| e.to_string())?;
        std::fs::write(root.path().join("binary"), [0, 1]).map_err(|e| e.to_string())?;
        std::fs::write(
            root.path().join("large"),
            vec![b'a'; MAX_BYTES as usize + 1],
        )
        .map_err(|e| e.to_string())?;
        assert!(read(root.path(), "binary").is_err());
        assert!(read(root.path(), "large").is_err());
        Ok(())
    }
}
