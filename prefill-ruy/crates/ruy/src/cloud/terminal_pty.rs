use std::{
    collections::VecDeque,
    fs::File,
    io::{Read, Write},
    os::unix::{
        io::{AsRawFd, FromRawFd},
        process::CommandExt,
    },
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
};

const REPLAY_BYTES: usize = 256 * 1024;

#[derive(Default)]
pub struct Replay {
    bytes: VecDeque<u8>,
    end: u64,
    closed: bool,
}

impl Replay {
    fn append(&mut self, data: &[u8]) {
        self.end = self.end.saturating_add(data.len() as u64);
        self.bytes.extend(data);
        let excess = self.bytes.len().saturating_sub(REPLAY_BYTES);
        self.bytes.drain(..excess);
    }

    pub fn read(&self, cursor: u64) -> (Vec<u8>, u64, bool, bool) {
        let start = self.end.saturating_sub(self.bytes.len() as u64);
        let offset = cursor.clamp(start, self.end).saturating_sub(start) as usize;
        (
            self.bytes
                .iter()
                .skip(offset)
                .take(32 * 1024)
                .copied()
                .collect(),
            start + offset as u64,
            cursor < start || cursor > self.end,
            self.closed,
        )
    }
}

pub struct Pty {
    _cache: tempfile::TempDir,
    master: Mutex<File>,
    child: Mutex<Child>,
    replay: Arc<Mutex<Replay>>,
    stopped: Arc<AtomicBool>,
}

fn size(cols: u16, rows: u16) -> libc::winsize {
    libc::winsize {
        ws_row: rows,
        ws_col: cols,
        ws_xpixel: 0,
        ws_ypixel: 0,
    }
}

fn ready(file: &File, events: libc::c_short, timeout: i32) -> Result<bool, String> {
    let mut descriptor = libc::pollfd {
        fd: file.as_raw_fd(),
        events,
        revents: 0,
    };
    let result = unsafe { libc::poll(&mut descriptor, 1, timeout) };
    if result < 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(result > 0)
}

impl Pty {
    pub fn spawn(workspace: &Path, cols: u16, rows: u16) -> Result<Self, String> {
        let mut master = -1;
        let mut slave = -1;
        let mut dimensions = size(cols, rows);
        // openpty initializes both descriptors on success.
        if unsafe {
            libc::openpty(
                &mut master,
                &mut slave,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &mut dimensions,
            )
        } != 0
        {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let master = unsafe { File::from_raw_fd(master) };
        let slave = unsafe { File::from_raw_fd(slave) };
        let flags = unsafe { libc::fcntl(master.as_raw_fd(), libc::F_GETFL) };
        if flags < 0
            || unsafe { libc::fcntl(master.as_raw_fd(), libc::F_SETFL, flags | libc::O_NONBLOCK) }
                < 0
        {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let mut reader = master.try_clone().map_err(|e| e.to_string())?;
        let shell = if Path::new("/bin/bash").is_file() {
            "/bin/bash"
        } else {
            "/bin/sh"
        };
        // Tools launched by the shell must not add their caches to the project diff.
        let cache = tempfile::tempdir().map_err(|e| e.to_string())?;
        let mut cmd = Command::new(shell);
        if shell == "/bin/bash" {
            cmd.args(["--noprofile", "--norc"]);
        }
        cmd.arg("-i")
            .current_dir(workspace)
            .env_clear()
            .env("HOME", workspace)
            .env("npm_config_cache", cache.path().join("npm"))
            .env("XDG_CACHE_HOME", cache.path())
            .env("HISTFILE", "/dev/null")
            .env("PATH", "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin")
            .env("TERM", "xterm-256color")
            .env("LANG", "C.UTF-8")
            .stdin(Stdio::from(slave.try_clone().map_err(|e| e.to_string())?))
            .stdout(Stdio::from(slave.try_clone().map_err(|e| e.to_string())?))
            .stderr(Stdio::from(slave));
        // The child creates a session and acquires the PTY as its controlling terminal.
        unsafe {
            cmd.pre_exec(|| {
                if libc::setsid() < 0 || libc::ioctl(0, libc::TIOCSCTTY as _, 0) < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let child = cmd.spawn().map_err(|e| e.to_string())?;
        let replay = Arc::new(Mutex::new(Replay::default()));
        let output = Arc::clone(&replay);
        let stopped = Arc::new(AtomicBool::new(false));
        let stop_reader = Arc::clone(&stopped);
        thread::spawn(move || {
            let mut buf = [0u8; 8192];
            while !stop_reader.load(Ordering::Relaxed) {
                match ready(&reader, libc::POLLIN, 250) {
                    Ok(true) => (),
                    Ok(false) => continue,
                    Err(_) => break,
                }
                match reader.read(&mut buf) {
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => continue,
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if let Ok(mut replay) = output.lock() {
                            replay.append(&buf[..n]);
                        }
                    }
                }
            }
            if let Ok(mut replay) = output.lock() {
                replay.closed = true;
            }
        });
        Ok(Self {
            _cache: cache,
            master: Mutex::new(master),
            child: Mutex::new(child),
            replay,
            stopped,
        })
    }

    pub fn read(&self, cursor: u64) -> Result<(Vec<u8>, u64, bool, bool), String> {
        self.replay
            .lock()
            .map(|r| r.read(cursor))
            .map_err(|e| e.to_string())
    }

    pub fn write(&self, bytes: &[u8]) -> Result<(), String> {
        let mut master = self.master.lock().map_err(|e| e.to_string())?;
        let mut remaining = bytes;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
        while !remaining.is_empty() {
            let timeout = deadline
                .saturating_duration_since(std::time::Instant::now())
                .as_millis() as i32;
            if timeout <= 0 || !ready(&master, libc::POLLOUT, timeout)? {
                return Err("terminal input timed out".into());
            }
            match master.write(remaining) {
                Ok(0) => return Err("terminal closed".into()),
                Ok(n) => remaining = &remaining[n..],
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => continue,
                Err(e) => return Err(e.to_string()),
            }
        }
        Ok(())
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), String> {
        let master = self.master.lock().map_err(|e| e.to_string())?;
        let dimensions = size(cols, rows);
        if unsafe { libc::ioctl(master.as_raw_fd(), libc::TIOCSWINSZ as _, &dimensions) } < 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(())
    }
}

impl Drop for Pty {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Relaxed);
        if let Ok(child) = self.child.get_mut()
            && matches!(child.try_wait(), Ok(None))
        {
            // Terminate the child process group, including foreground shell jobs.
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGHUP);
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replay_is_bounded_and_detects_gaps() {
        let mut replay = Replay::default();
        replay.append(&vec![b'x'; REPLAY_BYTES + 10]);
        let (bytes, start, gap, _) = replay.read(0);
        assert_eq!(start, 10);
        assert!(gap);
        assert_eq!(bytes.len(), 32 * 1024);
        assert_eq!(replay.read((REPLAY_BYTES + 10) as u64).0.len(), 0);
    }

    #[test]
    fn interactive_shell_accepts_input_and_resize() {
        let dir = tempfile::tempdir().unwrap();
        let pty = Pty::spawn(dir.path(), 80, 24).unwrap();
        assert!(!pty._cache.path().starts_with(dir.path()));
        pty.resize(100, 30).unwrap();
        pty.write(b"printf '\\nPTY_%s_OK\\n' \"$TERM\"\n").unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut cursor = 0;
        let mut output = Vec::new();
        while std::time::Instant::now() < deadline {
            let (bytes, start, _, _) = pty.read(cursor).unwrap();
            cursor = start + bytes.len() as u64;
            output.extend(bytes);
            if String::from_utf8_lossy(&output).contains("PTY_xterm-256color_OK") {
                return;
            }
            thread::sleep(std::time::Duration::from_millis(20));
        }
        panic!("interactive shell did not return expected output");
    }
}
