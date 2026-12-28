use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListeningPort {
    pub port: u16,
    pub protocol: String,
}

/// Discovers local TCP ports listening inside the sandbox or runner host.
pub async fn list_listening_ports() -> Result<Value, String> {
    let ports = discover_ports().await;
    let items: Vec<ListeningPort> = ports
        .into_iter()
        .filter(|&p| p >= 1024 && p != 5432 && p != 6379)
        .map(|port| ListeningPort {
            port,
            protocol: "http".to_string(),
        })
        .collect();
    serde_json::to_value(items).map_err(|e| e.to_string())
}

async fn discover_ports() -> Vec<u16> {
    #[cfg(target_os = "linux")]
    {
        let mut set = BTreeSet::new();
        for path in ["/proc/net/tcp", "/proc/net/tcp6"] {
            if let Ok(raw) = tokio::fs::read_to_string(path).await {
                for port in parse_proc_net_tcp(&raw) {
                    set.insert(port);
                }
            }
        }
        return set.into_iter().collect();
    }

    #[cfg(not(target_os = "linux"))]
    {
        let mut set = BTreeSet::new();
        if let Ok(out) = tokio::process::Command::new("lsof")
            .args(["-iTCP", "-sTCP:LISTEN", "-P", "-n"])
            .output()
            .await
            && out.status.success()
        {
            let stdout = String::from_utf8_lossy(&out.stdout);
            for port in parse_lsof_ports(&stdout) {
                set.insert(port);
            }
        }
        set.into_iter().collect()
    }
}

/// Parses Linux `/proc/net/tcp` or `/proc/net/tcp6` for sockets in `LISTEN` state (`0A`).
#[cfg(any(target_os = "linux", test))]
pub fn parse_proc_net_tcp(raw: &str) -> Vec<u16> {
    raw.lines()
        .skip(1)
        .filter_map(|line| {
            let mut cols = line.split_whitespace();
            let _slot = cols.next()?;
            let local_addr = cols.next()?;
            let _rem_addr = cols.next()?;
            let state = cols.next()?;
            if state != "0A" {
                return None;
            }
            let (_, port_hex) = local_addr.rsplit_once(':')?;
            u16::from_str_radix(port_hex, 16).ok()
        })
        .collect()
}

#[cfg(not(target_os = "linux"))]
fn parse_lsof_ports(raw: &str) -> Vec<u16> {
    raw.lines()
        .skip(1)
        .filter_map(|line| {
            let token = line.split_whitespace().rev().nth(1)?;
            let (_, port_str) = token.rsplit_once(':')?;
            port_str.parse::<u16>().ok()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::parse_proc_net_tcp;

    #[test]
    fn parses_listening_ports_from_proc_net_tcp() {
        let sample = "\
  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 00000000:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 12345
   1: 0100007F:1435 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 12346
   2: 0100007F:0050 0100007F:C000 01 00000000:00000000 00:00000000 00000000  1000        0 12347
";
        assert_eq!(parse_proc_net_tcp(sample), vec![3000, 5173]);
    }
}
