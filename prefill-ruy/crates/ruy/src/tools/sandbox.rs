use std::ffi::OsString;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use anyhow::{bail, Context, Result};
use async_trait::async_trait;
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandOutput {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
    pub timed_out: bool,
    pub truncated: bool,
}

#[async_trait]
pub trait Sandbox: Send + Sync {
    fn root(&self) -> &Path;

    fn resolve_path(&self, rel_or_abs: &str) -> Result<PathBuf>;

    async fn read_to_string(&self, path: &Path) -> Result<String>;

    async fn write_string(&self, path: &Path, content: &str) -> Result<()>;

    async fn run_command(
        &self,
        command: &str,
        timeout: Duration,
        max_output_bytes: usize,
    ) -> Result<CommandOutput>;

    async fn run_command_streaming(
        &self,
        command: &str,
        timeout: Duration,
        max_output_bytes: usize,
        _on_output: Option<tokio::sync::mpsc::UnboundedSender<String>>,
    ) -> Result<CommandOutput> {
        self.run_command(command, timeout, max_output_bytes).await
    }
}

#[derive(Debug, Clone)]
pub struct LocalSandbox {
    root: PathBuf,
}

impl LocalSandbox {
    pub fn new(root: impl AsRef<Path>) -> Result<Self> {
        let canonical = std::fs::canonicalize(root.as_ref())
            .with_context(|| format!("failed to canonicalize sandbox root '{}'", root.as_ref().display()))?;
        Ok(Self { root: canonical })
    }

    fn ensure_inside_root(&self, path: &Path) -> Result<PathBuf> {
        if path.starts_with(&self.root) && !path.components().any(|c| matches!(c, Component::ParentDir)) {
            return Ok(path.to_path_buf());
        }
        let s = path
            .to_str()
            .context("path contains invalid UTF-8")?;
        self.resolve_path(s)
    }
}

static TEMP_WRITE_COUNTER: AtomicUsize = AtomicUsize::new(0);

#[async_trait]
impl Sandbox for LocalSandbox {
    fn root(&self) -> &Path {
        &self.root
    }

    fn resolve_path(&self, rel_or_abs: &str) -> Result<PathBuf> {
        if rel_or_abs.is_empty() {
            bail!("path cannot be empty");
        }

        let input = Path::new(rel_or_abs);
        let candidate = if input.is_absolute() {
            input.to_path_buf()
        } else {
            self.root.join(input)
        };

        // Walk up until we hit an existing canonicalizable ancestor, collecting
        // trailing components to resolve lexically afterwards.
        let mut current = candidate.as_path();
        let mut tail: Vec<Component<'_>> = Vec::new();
        let mut base: Option<PathBuf> = None;

        loop {
            match std::fs::canonicalize(current) {
                Ok(canonical) => {
                    base = Some(canonical);
                    break;
                }
                Err(_) => {
                    // Reject unresolvable/dangling symlinks instead of bypassing them.
                    if let Ok(meta) = std::fs::symlink_metadata(current)
                        && meta.file_type().is_symlink()
                    {
                        bail!(
                            "path '{}' traverses an unresolvable symlink '{}'",
                            rel_or_abs,
                            current.display()
                        );
                    }

                    if let Some(last) = current.components().next_back() {
                        tail.push(last);
                        if let Some(parent) = current.parent() {
                            if parent.as_os_str().is_empty() {
                                break;
                            }
                            current = parent;
                        } else {
                            break;
                        }
                    } else {
                        break;
                    }
                }
            }
        }

        let mut resolved = match base {
            Some(path) => path,
            None => bail!("could not resolve any existing ancestor for '{rel_or_abs}'"),
        };

        for component in tail.into_iter().rev() {
            match component {
                Component::CurDir => {}
                Component::ParentDir => {
                    resolved.pop();
                }
                Component::Normal(segment) => {
                    let seg: OsString = segment.to_os_string();
                    resolved.push(seg);
                }
                Component::RootDir | Component::Prefix(_) => {
                    resolved = PathBuf::from(component.as_os_str());
                }
            }
        }

        if !resolved.starts_with(&self.root) {
            bail!(
                "path '{rel_or_abs}' escapes workspace root '{}'",
                self.root.display()
            );
        }

        Ok(resolved)
    }

    async fn read_to_string(&self, path: &Path) -> Result<String> {
        let checked = self.ensure_inside_root(path)?;
        let display = checked.display().to_string();
        tokio::task::spawn_blocking(move || {
            std::fs::read_to_string(&checked)
                .with_context(|| format!("failed to read '{display}'"))
        })
        .await
        .context("read_to_string task panicked")?
    }

    async fn write_string(&self, path: &Path, content: &str) -> Result<()> {
        let checked = self.ensure_inside_root(path)?;
        let content = content.to_string();
        let display = checked.display().to_string();
        tokio::task::spawn_blocking(move || {
            if let Some(parent) = checked.parent()
                && !parent.as_os_str().is_empty()
            {
                std::fs::create_dir_all(parent).with_context(|| {
                    format!("failed to create parent directories for '{display}'")
                })?;
                let nonce = TEMP_WRITE_COUNTER.fetch_add(1, Ordering::Relaxed);
                let file_name = checked
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("tmp");
                let tmp_path =
                    parent.join(format!(".{file_name}.ruy-tmp-{}-{nonce}", std::process::id()));
                if let Err(err) = std::fs::write(&tmp_path, &content) {
                    let _ = std::fs::remove_file(&tmp_path);
                    return Err(err).with_context(|| format!("failed to write '{display}'"));
                }
                if let Err(err) = std::fs::rename(&tmp_path, &checked) {
                    let _ = std::fs::remove_file(&tmp_path);
                    return Err(err).with_context(|| format!("failed to write '{display}'"));
                }
                return Ok(());
            }
            std::fs::write(&checked, content)
                .with_context(|| format!("failed to write '{display}'"))
        })
        .await
        .context("write_string task panicked")?
    }

    async fn run_command(
        &self,
        command: &str,
        timeout: Duration,
        max_output_bytes: usize,
    ) -> Result<CommandOutput> {
        self.run_command_streaming(command, timeout, max_output_bytes, None)
            .await
    }

    async fn run_command_streaming(
        &self,
        command: &str,
        timeout: Duration,
        max_output_bytes: usize,
        on_output: Option<tokio::sync::mpsc::UnboundedSender<String>>,
    ) -> Result<CommandOutput> {
        let mut cmd = Command::new("sh");
        cmd.arg("-c")
            .arg(command)
            .current_dir(&self.root)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(unix)]
        cmd.process_group(0);

        let mut child = cmd
            .spawn()
            .with_context(|| format!("failed to spawn command: {command}"))?;
        let mut pg_guard = ProcessGroupGuard::new(child.id());

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let stdout_task = stdout.map(|s| {
            let tx = on_output.clone();
            tokio::spawn(read_stream_capped(s, max_output_bytes, tx))
        });
        let stderr_task = stderr.map(|s| {
            let tx = on_output.clone();
            tokio::spawn(read_stream_capped(s, max_output_bytes, tx))
        });
        drop(on_output);

        let mut timed_out = false;
        let exit_code = match tokio::time::timeout(timeout, child.wait()).await {
            Ok(Ok(status)) => {
                pg_guard.disarm();
                status.code().unwrap_or(-1)
            }
            Ok(Err(err)) => return Err(err).context("failed waiting for command"),
            Err(_) => {
                timed_out = true;
                #[cfg(unix)]
                if let Some(pid) = child.id() {
                    terminate_process_group(pid);
                }
                let _ = child.kill().await;
                let _ = tokio::time::timeout(Duration::from_millis(500), child.wait()).await;
                pg_guard.disarm();
                -1
            }
        };

        let drain_timeout = Duration::from_millis(250);
        let (stdout_str, stdout_trunc) = collect_stream(stdout_task, drain_timeout, max_output_bytes).await;
        let (stderr_str, stderr_trunc) = collect_stream(stderr_task, drain_timeout, max_output_bytes).await;

        let truncated = stdout_trunc || stderr_trunc;

        Ok(CommandOutput {
            stdout: stdout_str,
            stderr: stderr_str,
            exit_code,
            timed_out,
            truncated,
        })
    }
}

struct ProcessGroupGuard {
    pid: Option<u32>,
}

impl ProcessGroupGuard {
    fn new(pid: Option<u32>) -> Self {
        Self { pid }
    }

    fn disarm(&mut self) {
        self.pid = None;
    }
}

impl Drop for ProcessGroupGuard {
    fn drop(&mut self) {
        if let Some(pid) = self.pid.take() {
            terminate_process_group(pid);
        }
    }
}

#[cfg(unix)]
fn terminate_process_group(pid: u32) {
    let pgid = format!("-{pid}");
    let _ = std::process::Command::new("kill")
        .args(["-TERM", &pgid])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();

    for _ in 0..5 {
        let alive = std::process::Command::new("kill")
            .args(["-0", &pgid])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success());
        if !alive {
            return;
        }
        std::thread::sleep(Duration::from_millis(5));
    }

    let _ = std::process::Command::new("kill")
        .args(["-KILL", &pgid])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

#[cfg(not(unix))]
fn terminate_process_group(_pid: u32) {}

struct StreamCapture {
    head: Vec<u8>,
    tail: std::collections::VecDeque<u8>,
    total_bytes: usize,
    truncated: bool,
}

const HEAD_TAIL_MARKER_MIN_CAP: usize = 128;

async fn read_stream_capped<R: AsyncRead + Unpin>(
    mut reader: R,
    max_bytes: usize,
    on_output: Option<tokio::sync::mpsc::UnboundedSender<String>>,
) -> StreamCapture {
    let use_head_tail = max_bytes >= HEAD_TAIL_MARKER_MIN_CAP;
    let head_cap = if use_head_tail {
        max_bytes / 2
    } else {
        max_bytes
    };
    let tail_cap = if use_head_tail {
        max_bytes - head_cap
    } else {
        0
    };

    let mut head = Vec::with_capacity(head_cap.min(8192));
    let mut tail = std::collections::VecDeque::new();
    let mut chunk = [0u8; 4096];
    let mut total_bytes = 0usize;
    let mut truncated = false;

    loop {
        match reader.read(&mut chunk).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                total_bytes = total_bytes.saturating_add(n);
                let remaining_head = head_cap.saturating_sub(head.len());
                if remaining_head > 0 {
                    let take = remaining_head.min(n);
                    head.extend_from_slice(&chunk[..take]);
                    if let Some(tx) = &on_output {
                        let text = String::from_utf8_lossy(&chunk[..take]).into_owned();
                        if !text.is_empty() {
                            let _ = tx.send(text);
                        }
                    }
                    if take < n {
                        truncated = true;
                        if tail_cap > 0 {
                            push_tail(&mut tail, tail_cap, &chunk[take..n]);
                        }
                    }
                } else {
                    truncated = true;
                    if tail_cap > 0 {
                        push_tail(&mut tail, tail_cap, &chunk[..n]);
                    }
                }
            }
        }
    }

    StreamCapture {
        head,
        tail,
        total_bytes,
        truncated,
    }
}

fn push_tail(tail: &mut std::collections::VecDeque<u8>, cap: usize, bytes: &[u8]) {
    if bytes.len() >= cap {
        tail.clear();
        tail.extend(&bytes[bytes.len() - cap..]);
    } else {
        let overflow = (tail.len() + bytes.len()).saturating_sub(cap);
        if overflow > 0 {
            tail.drain(..overflow);
        }
        tail.extend(bytes);
    }
}

fn finalize_stream(capture: StreamCapture, max_bytes: usize) -> (String, bool) {
    if !capture.truncated {
        let lossy = String::from_utf8_lossy(&capture.head);
        let (trimmed, trunc_utf8) = truncate_utf8(&lossy, max_bytes);
        return (trimmed.to_string(), trunc_utf8);
    }

    if max_bytes < HEAD_TAIL_MARKER_MIN_CAP || capture.tail.is_empty() {
        let lossy = String::from_utf8_lossy(&capture.head);
        let (trimmed, _) = truncate_utf8(&lossy, max_bytes);
        return (trimmed.to_string(), true);
    }

    let kept_raw = capture.head.len() + capture.tail.len();
    if capture.total_bytes <= max_bytes && kept_raw <= max_bytes {
        let mut combined = capture.head;
        combined.extend(capture.tail);
        let lossy = String::from_utf8_lossy(&combined);
        let (trimmed, trunc_utf8) = truncate_utf8(&lossy, max_bytes);
        return (trimmed.to_string(), trunc_utf8);
    }

    let tail_bytes: Vec<u8> = capture.tail.into_iter().collect();
    // Skip leading UTF-8 continuation bytes so the tail starts cleanly on a char boundary.
    let mut tail_start = 0;
    while tail_start < tail_bytes.len() && (tail_bytes[tail_start] & 0b1100_0000) == 0b1000_0000 {
        tail_start += 1;
    }

    let omitted = capture.total_bytes.saturating_sub(capture.head.len() + tail_bytes.len());
    let marker = format!("\n... [truncated {omitted} bytes] ...\n");

    let avail = max_bytes.saturating_sub(marker.len());
    let head_budget = avail / 2;
    let tail_budget = avail - head_budget;

    let head_lossy = String::from_utf8_lossy(&capture.head);
    let (head_str, _) = truncate_utf8(&head_lossy, head_budget);

    let tail_slice = &tail_bytes[tail_start..];
    let tail_lossy = String::from_utf8_lossy(tail_slice);
    let tail_str = truncate_utf8_tail(&tail_lossy, tail_budget);

    let mut out = String::with_capacity(head_str.len() + marker.len() + tail_str.len());
    out.push_str(head_str);
    out.push_str(&marker);
    out.push_str(tail_str);
    (out, true)
}

async fn collect_stream(
    task: Option<tokio::task::JoinHandle<StreamCapture>>,
    drain_timeout: Duration,
    max_bytes: usize,
) -> (String, bool) {
    let Some(mut handle) = task else {
        return (String::new(), false);
    };
    match tokio::time::timeout(drain_timeout, &mut handle).await {
        Ok(Ok(capture)) => finalize_stream(capture, max_bytes),
        Ok(Err(_)) => (String::new(), false),
        Err(_) => {
            handle.abort();
            (String::new(), true)
        }
    }
}

pub(crate) fn truncate_utf8(s: &str, max_bytes: usize) -> (&str, bool) {
    if s.len() <= max_bytes {
        return (s, false);
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    (&s[..end], true)
}

fn truncate_utf8_tail(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    let mut start = s.len() - max_bytes;
    while start < s.len() && !s.is_char_boundary(start) {
        start += 1;
    }
    &s[start..]
}

#[cfg(test)]
pub(crate) mod test_util {
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicUsize, Ordering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    pub struct TempDir {
        path: PathBuf,
    }

    impl TempDir {
        pub fn new(prefix: &str) -> Self {
            let id = COUNTER.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "ruy-{prefix}-{}-{id}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).expect("create temp dir");
            Self { path }
        }

        pub fn path(&self) -> &Path {
            &self.path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use test_util::TempDir;

    #[test]
    fn resolves_valid_relative_path() {
        let dir = TempDir::new("sandbox-rel");
        let file = dir.path().join("hello.txt");
        std::fs::write(&file, "hi").unwrap();

        let sandbox = LocalSandbox::new(dir.path()).unwrap();
        let resolved = sandbox.resolve_path("hello.txt").unwrap();
        assert_eq!(resolved, std::fs::canonicalize(&file).unwrap());
    }

    #[test]
    fn rejects_parent_traversal() {
        let dir = TempDir::new("sandbox-trav");
        let sandbox = LocalSandbox::new(dir.path()).unwrap();

        assert!(sandbox.resolve_path("../escape.txt").is_err());
        assert!(sandbox.resolve_path("sub/../../escape.txt").is_err());
    }

    #[test]
    fn rejects_absolute_path_outside_root() {
        let dir = TempDir::new("sandbox-abs");
        let sandbox = LocalSandbox::new(dir.path()).unwrap();

        assert!(sandbox.resolve_path("/etc/passwd").is_err());
    }

    #[test]
    fn resolves_nonexistent_nested_file_inside_root() {
        let dir = TempDir::new("sandbox-nested");
        let sandbox = LocalSandbox::new(dir.path()).unwrap();

        let resolved = sandbox.resolve_path("a/b/c/new.rs").unwrap();
        assert_eq!(resolved, sandbox.root().join("a/b/c/new.rs"));
        assert!(resolved.starts_with(sandbox.root()));
    }

    #[tokio::test]
    async fn executes_command_in_root() {
        let dir = TempDir::new("sandbox-cmd");
        let sandbox = LocalSandbox::new(dir.path()).unwrap();

        let out = sandbox
            .run_command("echo hello && pwd", Duration::from_secs(5), 4096)
            .await
            .unwrap();

        assert_eq!(out.exit_code, 0);
        assert!(!out.timed_out);
        assert!(!out.truncated);
        assert!(out.stdout.contains("hello"));
        assert!(out.stdout.contains(&sandbox.root().display().to_string()));
    }

    #[tokio::test]
    async fn enforces_command_timeout() {
        let dir = TempDir::new("sandbox-timeout");
        let sandbox = LocalSandbox::new(dir.path()).unwrap();

        let out = sandbox
            .run_command("sleep 5", Duration::from_millis(150), 4096)
            .await
            .unwrap();

        assert!(out.timed_out);
        assert_ne!(out.exit_code, 0);
    }

    #[tokio::test]
    async fn truncates_output_preserving_utf8_boundaries() {
        let dir = TempDir::new("sandbox-trunc");
        let sandbox = LocalSandbox::new(dir.path()).unwrap();

        // Each 'é' is 2 bytes in UTF-8; 100 bytes with an odd cap must stay valid UTF-8.
        let out = sandbox
            .run_command(
                "printf 'é%.0s' $(seq 1 200)",
                Duration::from_secs(5),
                51,
            )
            .await
            .unwrap();

        assert_eq!(out.exit_code, 0);
        assert!(out.truncated);
        assert!(out.stdout.len() <= 51);
        assert!(out.stdout.chars().all(|c| c == 'é'));
    }

    #[tokio::test]
    async fn truncates_large_output_keeping_head_and_tail() {
        let dir = TempDir::new("sandbox-head-tail");
        let sandbox = LocalSandbox::new(dir.path()).unwrap();

        let out = sandbox
            .run_command(
                "echo HEAD_ERROR_LINE; printf 'filler-line-content-0123456789\\n%.0s' $(seq 1 200); echo TAIL_SUMMARY_LINE",
                Duration::from_secs(5),
                512,
            )
            .await
            .unwrap();

        assert_eq!(out.exit_code, 0);
        assert!(out.truncated);
        assert!(out.stdout.len() <= 512, "len was {}", out.stdout.len());
        assert!(
            out.stdout.contains("HEAD_ERROR_LINE"),
            "missing head marker: {:?}",
            out.stdout
        );
        assert!(
            out.stdout.contains("TAIL_SUMMARY_LINE"),
            "missing tail marker: {:?}",
            out.stdout
        );
        assert!(
            out.stdout.contains("[truncated"),
            "missing truncation marker: {:?}",
            out.stdout
        );
    }

    #[tokio::test]
    async fn dropping_command_future_cancels_process_group_promptly() {
        let dir = TempDir::new("sandbox-cancel-pg");
        let sandbox = LocalSandbox::new(dir.path()).unwrap();

        let start = std::time::Instant::now();
        let res = tokio::time::timeout(
            Duration::from_millis(50),
            sandbox.run_command("sleep 30", Duration::from_secs(30), 4096),
        )
        .await;
        let elapsed = start.elapsed();

        assert!(res.is_err(), "expected cancellation via outer timeout");
        assert!(
            elapsed < Duration::from_secs(2),
            "cancellation took too long: {elapsed:?}"
        );
    }

    #[tokio::test]
    async fn run_command_streaming_emits_incremental_chunks_before_exit() {
        let dir = TempDir::new("sandbox-stream");
        let sandbox = LocalSandbox::new(dir.path()).unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();

        let task = tokio::spawn(async move {
            sandbox
                .run_command_streaming(
                    "echo line1; sleep 0.15; echo line2",
                    Duration::from_secs(5),
                    4096,
                    Some(tx),
                )
                .await
                .unwrap()
        });

        let first = tokio::time::timeout(Duration::from_secs(2), rx.recv())
            .await
            .expect("timed out waiting for first streamed chunk")
            .expect("channel closed before emitting line1");
        assert!(first.contains("line1"), "unexpected first chunk: {first:?}");
        assert!(
            !task.is_finished(),
            "expected first chunk to arrive before command finished"
        );

        let mut combined = first;
        while let Some(chunk) = rx.recv().await {
            combined.push_str(&chunk);
        }

        let out = task.await.unwrap();
        assert_eq!(out.exit_code, 0);
        assert!(combined.contains("line1"));
        assert!(combined.contains("line2"));
        assert!(out.stdout.contains("line1"));
        assert!(out.stdout.contains("line2"));
    }
}
