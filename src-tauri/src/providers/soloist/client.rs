//! `SoloistClient`: one WebSocket session with a running Soloist.
//!
//! Connects to the loopback endpoint, forwards outgoing command frames, and
//! hands every incoming message to the service, which normalizes it.

use std::net::SocketAddr;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use tokio::sync::mpsc;
use tokio_tungstenite::{connect_async, tungstenite::Message};

use super::{protocol, SoloistService};

pub struct SoloistClient;

impl SoloistClient {
    /// Err if the connection couldn't be opened; Ok once an opened session ends.
    pub async fn run(service: SoloistService, generation: u64, addr: SocketAddr) -> Result<(), String> {
        if !addr.ip().is_loopback() {
            return Err("Refusing to connect to a non-loopback address.".into());
        }
        let url = format!("ws://{addr}");
        let (socket, _) = tokio::time::timeout(Duration::from_secs(3), connect_async(url.as_str()))
            .await
            .map_err(|_| "Timed out connecting to Soloist.".to_string())?
            .map_err(|e| e.to_string())?;

        let (mut write, mut read) = socket.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        service.on_connected(generation, tx, addr.port());

        let writer = tauri::async_runtime::spawn(async move {
            while let Some(text) = rx.recv().await {
                if write.send(Message::Text(text.into())).await.is_err() {
                    break;
                }
            }
            let _ = write.close().await;
        });

        while let Some(frame) = read.next().await {
            if !service.is_current(generation) {
                break;
            }
            match frame {
                Ok(Message::Text(text)) => {
                    dev_log("<<", text.as_str());
                    // Unreadable frames are skipped; the protocol has no versioning.
                    if let Some(msg) = protocol::parse(text.as_str()) {
                        service.handle(generation, msg);
                    }
                }
                Ok(Message::Close(_)) | Err(_) => break,
                Ok(_) => {}
            }
        }

        writer.abort();
        service.on_disconnected(generation);
        Ok(())
    }
}

/// Dev builds only: prints Soloist traffic to the terminal running `tauri dev`,
/// shortened so a playback_state doesn't print kilobytes of cover URLs.
/// Commands and events carry no secrets (the API key only goes on the command line).
pub(super) fn dev_log(dir: &str, text: &str) {
    if cfg!(debug_assertions) {
        eprintln!("[soloist {dir}] {}", summarize(text));
    }
}

fn summarize(text: &str) -> String {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else {
        return text.chars().take(200).collect();
    };
    if v["type"] == "playback_state" {
        let name = v["item"]["decorations"]["identity"]["name"].as_str().unwrap_or("-");
        return format!(
            "playback_state status={} track={name:?} volume={} is_active={}",
            v["status"], v["volume"], v["is_active"]
        );
    }
    if v["type"] == "track_changed" {
        let name = v["item"]["decorations"]["identity"]["name"].as_str().unwrap_or("-");
        return format!("track_changed track={name:?}");
    }
    if v["type"] == "queue_changed" {
        let n = |k: &str| v[k].as_array().map_or(0, |a| a.len());
        return format!("queue_changed previous={} upcoming={}", n("previous"), n("upcoming"));
    }
    text.chars().take(240).collect()
}

#[cfg(test)]
mod tests {
    use super::summarize;

    #[test]
    fn summarizes_playback_state() {
        let s = summarize(r#"{"type":"playback_state","status":"playing","volume":40,"is_active":true,"item":{"decorations":{"identity":{"name":"Monster"}}}}"#);
        assert_eq!(s, r#"playback_state status="playing" track="Monster" volume=40 is_active=true"#);
        assert_eq!(summarize(r#"{"type":"volume_changed","volume":0}"#), r#"{"type":"volume_changed","volume":0}"#);
    }
}
