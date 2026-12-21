//! Running soloist.exe and finding its WebSocket endpoint.

use std::collections::VecDeque;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::Path;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::process::{Child, Command};

/// Exit code Soloist uses when its build is older than 90 days.
pub const EXIT_BUILD_EXPIRED: i32 = 10;
const MAX_LOG_LINES: usize = 80;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Recent output lines from soloist.exe, with the API key masked.
#[derive(Clone, Default)]
pub struct LogBuffer(Arc<Mutex<VecDeque<String>>>);

impl LogBuffer {
    pub fn push(&self, line: String, secret: Option<&str>) {
        let line = match secret {
            Some(s) if !s.is_empty() => line.replace(s, "••••"),
            _ => line,
        };
        let mut q = self.0.lock().unwrap();
        if q.len() == MAX_LOG_LINES {
            q.pop_front();
        }
        q.push_back(line);
    }

    pub fn tail(&self, n: usize) -> Vec<String> {
        let q = self.0.lock().unwrap();
        q.iter().skip(q.len().saturating_sub(n)).cloned().collect()
    }

    pub fn clear(&self) {
        self.0.lock().unwrap().clear();
    }
}

/// Reads ws.addr / ws.port from Soloist's data directory. Returns the address
/// to connect to, plus when ws.port was written (to tell fresh from stale).
pub fn discover(data_dir: &Path) -> Option<(SocketAddr, SystemTime)> {
    let port_file = data_dir.join("ws.port");
    let port: u16 = std::fs::read_to_string(&port_file).ok()?.trim().parse().ok()?;
    if port == 0 {
        return None;
    }
    let written = std::fs::metadata(&port_file).and_then(|m| m.modified()).unwrap_or(SystemTime::UNIX_EPOCH);
    let addr: IpAddr = std::fs::read_to_string(data_dir.join("ws.addr"))
        .ok()
        .and_then(|a| a.trim().parse().ok())
        .unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));
    // We only ever talk to Soloist over loopback. If it's bound to all
    // interfaces (0.0.0.0 / ::), connect via loopback anyway.
    let addr = if addr.is_loopback() {
        addr
    } else if addr.is_unspecified() {
        IpAddr::V4(Ipv4Addr::LOCALHOST)
    } else {
        return None;
    };
    Some((SocketAddr::new(addr, port), written))
}

fn pipe_lines<R: AsyncRead + Unpin + Send + 'static>(reader: R, logs: LogBuffer, secret: String) {
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(reader).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let line = if secret.is_empty() { line } else { line.replace(&secret, "••••") };
            if cfg!(debug_assertions) {
                // Dev builds: show Soloist's own log (audio driver, login) in the terminal.
                eprintln!("[soloist.exe] {line}");
            }
            logs.push(line, None);
        }
    });
}

/// Starts `soloist.exe -n NAME -k KEY -i VOLUME --ws 127.0.0.1:0 [-D DATA_DIR]`.
pub fn launch(
    exe: &Path,
    device_name: &str,
    api_key: &str,
    initial_volume: u8,
    data_dir: Option<&Path>,
    logs: &LogBuffer,
) -> Result<Child, String> {
    let mut cmd = Command::new(exe);
    cmd.arg("--device-name")
        .arg(device_name)
        .arg("--api-key")
        .arg(api_key)
        // Soloist always starts at 40 otherwise, whatever the user chose last time.
        .arg("--initial-volume")
        .arg(initial_volume.to_string())
        .arg("--ws")
        .arg("127.0.0.1:0");
    if let Some(dir) = data_dir {
        cmd.arg("--data-dir").arg(dir);
    }
    if let Some(dir) = exe.parent() {
        cmd.current_dir(dir);
    }
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd.spawn().map_err(|e| format!("Couldn't start soloist.exe: {e}"))?;
    if let Some(out) = child.stdout.take() {
        pipe_lines(out, logs.clone(), api_key.to_string());
    }
    if let Some(err) = child.stderr.take() {
        pipe_lines(err, logs.clone(), api_key.to_string());
    }
    Ok(child)
}

/// Runs `soloist.exe --version` to check the file works and the build hasn't expired.
pub async fn check_version(exe: &Path) -> Result<String, (Option<i32>, String)> {
    let mut cmd = Command::new(exe);
    cmd.arg("--version").stdin(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = tokio::time::timeout(std::time::Duration::from_secs(10), cmd.output())
        .await
        .map_err(|_| (None, "soloist.exe didn't answer.".to_string()))?
        .map_err(|e| (None, format!("Couldn't run soloist.exe: {e}")))?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if out.status.success() {
        Ok(if text.is_empty() { err } else { text })
    } else {
        Err((out.status.code(), if err.is_empty() { text } else { err }))
    }
}

/// Force-stops a process by id (used when the app is closing).
pub fn kill_pid(pid: u32) {
    let mut cmd = std::process::Command::new("taskkill");
    cmd.args(["/PID", &pid.to_string(), "/T", "/F"]).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _ = cmd.status();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovery_reads_loopback_only() {
        let dir = std::env::temp_dir().join(format!("echoes-soloist-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("ws.addr"), "127.0.0.1\n").unwrap();
        std::fs::write(dir.join("ws.port"), "50123\n").unwrap();
        assert_eq!(discover(&dir).unwrap().0, "127.0.0.1:50123".parse().unwrap());

        std::fs::write(dir.join("ws.addr"), "0.0.0.0").unwrap();
        assert_eq!(discover(&dir).unwrap().0, "127.0.0.1:50123".parse().unwrap());

        std::fs::write(dir.join("ws.addr"), "192.168.1.20").unwrap();
        assert!(discover(&dir).is_none(), "must not connect to a LAN address");

        std::fs::remove_file(dir.join("ws.port")).unwrap();
        assert!(discover(&dir).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn logs_mask_the_key() {
        let logs = LogBuffer::default();
        logs.push("login with key abc123 ok".into(), Some("abc123"));
        assert_eq!(logs.tail(5), vec!["login with key •••• ok".to_string()]);
    }
}
