use crate::sandbox::shell_quote;

/// Install the content-addressed runner into the same directory as the old
/// binary, so a failed download never damages the installed executable.
pub fn command(origin: &str) -> String {
    let binary = format!("{}/api/bin/ruy", origin.trim_end_matches('/'));
    let checksum = format!("{binary}/checksum");
    r#"(
expected=$(curl -fsSL -- @CHECKSUM@) || exit 1
case "$expected" in *[!0-9a-f]*|'') exit 1;; esac
[ "${#expected}" -eq 64 ] || exit 1
checksum_file() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi
}
bin="$HOME/.local/bin/ruy"
current=
if [ -x "$bin" ]; then
  current=$(checksum_file "$bin") || exit 1
  current=${current%% *}
fi
if [ "$current" != "$expected" ]; then
  tmp=$(mktemp "$bin.XXXXXX") || exit 1
  trap 'rm -f "$tmp"' EXIT
  curl -fsSL -o "$tmp" -- @BINARY@ || exit 1
  actual=$(checksum_file "$tmp") || exit 1
  [ "${actual%% *}" = "$expected" ] || exit 1
  chmod 755 "$tmp" && mv -f "$tmp" "$bin" || exit 1
fi
)"#.replace("@CHECKSUM@", &shell_quote(&checksum)).replace("@BINARY@", &shell_quote(&binary))
}

#[cfg(all(test, unix))]
mod tests {
    use super::command;
    use crate::portals::sha256_hex;
    use std::{fs, os::unix::fs::PermissionsExt, process::Command};

    #[test]
    fn updates_only_after_verified_download() {
        let root = std::env::temp_dir().join(format!("ruy-install-test-{}", uuid::Uuid::new_v4()));
        let bin = root.join(".local/bin");
        let tools = root.join("tools");
        fs::create_dir_all(&bin).unwrap();
        fs::create_dir_all(&tools).unwrap();
        let installed = bin.join("ruy");
        let payload = root.join("payload");
        fs::write(&installed, b"old").unwrap();
        fs::set_permissions(&installed, fs::Permissions::from_mode(0o755)).unwrap();
        fs::write(&payload, b"new").unwrap();
        let curl = tools.join("curl");
        fs::write(&curl, r#"#!/bin/sh
case "$*" in
  */checksum*) printf '%s' "$EXPECTED";;
  *) while [ "$#" -gt 0 ]; do
       if [ "$1" = "-o" ]; then cp "$PAYLOAD" "$2"; exit $?; fi
       shift
     done
     exit 1;;
esac
"#).unwrap();
        fs::set_permissions(curl, fs::Permissions::from_mode(0o755)).unwrap();
        let run = |hash: &str| Command::new("/bin/sh").arg("-c").arg(command("https://example.test/code"))
            .env("HOME", &root).env("PATH", format!("{}:/usr/bin:/bin", tools.display()))
            .env("PAYLOAD", &payload).env("EXPECTED", hash).status().unwrap().success();
        assert!(!run(&sha256_hex(b"different")));
        assert_eq!(fs::read(&installed).unwrap(), b"old");
        assert!(run(&sha256_hex(b"new")));
        assert_eq!(fs::read(&installed).unwrap(), b"new");
        assert!(run(&sha256_hex(b"new")));
        fs::remove_dir_all(root).unwrap();
    }
}
