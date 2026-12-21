//! Spotify Soloist playback provider.
//!
//! `SoloistService` supervises everything: it reuses a Soloist that's already
//! running with `--ws`, or starts `soloist.exe --ws 127.0.0.1:0` itself, finds
//! the port through `ws.addr`/`ws.port`, runs a `SoloistClient` session, keeps
//! the normalized `PlaybackSnapshot` up to date and emits it to the frontend.

pub mod client;
pub mod config;
pub mod process;
pub mod protocol;

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, oneshot};

use self::client::SoloistClient;
use self::config::SoloistConfig;
use self::process::{LogBuffer, EXIT_BUILD_EXPIRED};
use self::protocol::ServerMessage;
use crate::providers::playback::{
    PlaybackCommand, PlaybackSnapshot, PlaybackStatus, RepeatMode, EVENT_ERROR, EVENT_SNAPSHOT,
};

use crate::providers::metadata::MetadataService;

pub const EVENT_CONNECTION: &str = "soloist://connection";
/// How long to wait for a freshly started Soloist to open its WebSocket.
const STARTUP_TIMEOUT: Duration = Duration::from_secs(25);

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// Not started (or stopped by the user).
    #[default]
    Stopped,
    /// soloist.exe or the API key is missing.
    NotConfigured,
    /// soloist.exe is starting.
    Starting,
    /// Socket opening / waiting for the first auth_state.
    Connecting,
    /// Talking to Soloist (see `logged_in` for pairing).
    Connected,
    /// The Soloist build is older than 90 days.
    Expired,
    /// soloist.exe exited or couldn't be reached.
    Error,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionInfo {
    pub phase: Phase,
    pub logged_in: bool,
    pub is_active: bool,
    pub device_name: String,
    pub message: Option<String>,
    /// True when connected to a Soloist that Echoes Music didn't start.
    pub external: bool,
    pub port: Option<u16>,
    pub exit_code: Option<i32>,
    /// Last lines of soloist.exe output (only for Error/Expired).
    pub log_tail: Vec<String>,
}

#[derive(Default)]
struct Inner {
    conn: ConnectionInfo,
    snapshot: Option<PlaybackSnapshot>,
    ws_tx: Option<mpsc::UnboundedSender<String>>,
    /// Bumped by start/stop so old tasks know to quit.
    generation: u64,
    child_pid: Option<u32>,
    child_exited: bool,
    kill_tx: Option<oneshot::Sender<()>>,
}

#[derive(Clone)]
pub struct SoloistService {
    app: AppHandle,
    inner: Arc<Mutex<Inner>>,
    logs: LogBuffer,
}

enum Emit {
    Connection(ConnectionInfo),
    Snapshot(Option<PlaybackSnapshot>),
    Error(String),
}

impl SoloistService {
    pub fn new(app: AppHandle) -> Self {
        Self { app, inner: Arc::default(), logs: LogBuffer::default() }
    }

    pub fn connection(&self) -> ConnectionInfo {
        self.inner.lock().unwrap().conn.clone()
    }

    pub fn snapshot(&self) -> Option<PlaybackSnapshot> {
        self.inner.lock().unwrap().snapshot.clone()
    }

    pub fn is_current(&self, generation: u64) -> bool {
        self.inner.lock().unwrap().generation == generation
    }

    fn emit(&self, events: Vec<Emit>) {
        for e in events {
            let _ = match e {
                Emit::Connection(c) => self.app.emit(EVENT_CONNECTION, c),
                Emit::Snapshot(s) => {
                    if let (Some(snap), Some(meta)) = (s.as_ref(), self.app.try_state::<MetadataService>()) {
                        meta.observe(snap);
                    }
                    self.app.emit(EVENT_SNAPSHOT, s)
                }
                Emit::Error(m) => self.app.emit(EVENT_ERROR, m),
            };
        }
    }

    /// Updates the connection info (if `generation` is still current) and emits it.
    fn update_conn(&self, generation: u64, f: impl FnOnce(&mut ConnectionInfo)) {
        let conn = {
            let mut inner = self.inner.lock().unwrap();
            if inner.generation != generation {
                return;
            }
            f(&mut inner.conn);
            inner.conn.clone()
        };
        self.emit(vec![Emit::Connection(conn)]);
    }

    fn fail(&self, generation: u64, phase: Phase, message: String, exit_code: Option<i32>) {
        let tail = self.logs.tail(20);
        let snapshot_cleared = {
            let mut inner = self.inner.lock().unwrap();
            if inner.generation != generation {
                return;
            }
            inner.ws_tx = None;
            inner.snapshot.take().is_some()
        };
        self.update_conn(generation, |c| {
            *c = ConnectionInfo {
                phase,
                message: Some(message),
                exit_code,
                log_tail: if phase == Phase::NotConfigured { vec![] } else { tail },
                ..Default::default()
            }
        });
        if snapshot_cleared {
            self.emit(vec![Emit::Snapshot(None)]);
        }
    }

    // ---------- Lifecycle ----------

    /// Stops whatever runs now and starts again from scratch.
    pub fn start(&self) {
        let generation = self.reset(Phase::Starting, None);
        let svc = self.clone();
        tauri::async_runtime::spawn(async move { svc.supervise(generation).await });
    }

    pub fn stop(&self) {
        self.reset(Phase::Stopped, None);
    }

    /// The Soloist process, when Echoes started it.
    pub fn pid(&self) -> Option<u32> {
        self.inner.lock().unwrap().child_pid
    }

    /// Synchronous kill for app shutdown.
    pub fn shutdown(&self) {
        let pid = {
            let mut inner = self.inner.lock().unwrap();
            inner.generation += 1;
            inner.ws_tx = None;
            inner.kill_tx.take();
            inner.child_pid.take()
        };
        if let Some(pid) = pid {
            process::kill_pid(pid);
        }
    }

    fn reset(&self, phase: Phase, message: Option<String>) -> u64 {
        let (generation, kill, had_snapshot) = {
            let mut inner = self.inner.lock().unwrap();
            inner.generation += 1;
            inner.ws_tx = None;
            inner.child_pid = None;
            inner.child_exited = false;
            inner.conn = ConnectionInfo { phase, message, ..Default::default() };
            (inner.generation, inner.kill_tx.take(), inner.snapshot.take().is_some())
        };
        if let Some(kill) = kill {
            let _ = kill.send(());
        }
        self.logs.clear();
        let mut events = vec![Emit::Connection(self.connection())];
        if had_snapshot {
            events.push(Emit::Snapshot(None));
        }
        self.emit(events);
        generation
    }

    async fn supervise(&self, generation: u64) {
        let config = config::load(&self.app);
        let data_dir = config::data_dir(&self.app, &config);
        let mut launched_at: Option<(SystemTime, Instant)> = None;

        loop {
            if !self.is_current(generation) || self.inner.lock().unwrap().child_exited {
                return;
            }

            // 1. Is there a Soloist WebSocket to talk to (ours, or one already running)?
            if let Some((addr, _written)) = data_dir.as_deref().and_then(process::discover) {
                let external = launched_at.is_none();
                self.update_conn(generation, |c| {
                    c.phase = Phase::Connecting;
                    c.external = external;
                });
                if SoloistClient::run(self.clone(), generation, addr).await.is_ok() {
                    // A session ran and ended; look again (Soloist may have restarted).
                    tokio::time::sleep(Duration::from_millis(800)).await;
                    continue;
                }
                // Couldn't connect: stale files, or our Soloist is still starting.
            }

            // 2. Nothing to connect to: start soloist.exe ourselves.
            match launched_at {
                None => match self.launch(generation, &config) {
                    Ok(()) => launched_at = Some((SystemTime::now(), Instant::now())),
                    Err((phase, msg)) => return self.fail(generation, phase, msg, None),
                },
                Some((_, started)) if started.elapsed() > STARTUP_TIMEOUT => {
                    return self.fail(
                        generation,
                        Phase::Error,
                        "Soloist is running but never opened its WebSocket.".into(),
                        None,
                    );
                }
                Some(_) => {}
            }
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
    }

    fn launch(&self, generation: u64, config: &SoloistConfig) -> Result<(), (Phase, String)> {
        let exe = config
            .exe_path
            .clone()
            .ok_or((Phase::NotConfigured, "Choose where soloist.exe is.".to_string()))?;
        config::validate_exe(&exe).map_err(|e| (Phase::NotConfigured, e))?;
        let key = config::api_key()
            .ok_or((Phase::NotConfigured, "Add your Soloist API key.".to_string()))?;

        let volume = config::startup_volume(config);
        let data_dir = config::data_dir(&self.app, config)
            .ok_or((Phase::NotConfigured, "Sign in to Echoes Music first.".to_string()))?;
        let _ = std::fs::create_dir_all(&data_dir);
        let mut child = process::launch(&exe, &config.device_name, &key, volume, Some(&data_dir), &self.logs)
            .map_err(|e| (Phase::Error, e))?;
        let (kill_tx, kill_rx) = oneshot::channel();
        {
            let mut inner = self.inner.lock().unwrap();
            inner.child_pid = child.id();
            inner.kill_tx = Some(kill_tx);
        }
        self.update_conn(generation, |c| c.phase = Phase::Starting);

        let svc = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::select! {
                status = child.wait() => {
                    let code = status.ok().and_then(|s| s.code());
                    {
                        let mut inner = svc.inner.lock().unwrap();
                        if inner.generation != generation { return; }
                        inner.child_exited = true;
                        inner.child_pid = None;
                        inner.kill_tx = None;
                    }
                    // Give the output pipes a moment to flush into the log.
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    if code == Some(EXIT_BUILD_EXPIRED) {
                        svc.fail(generation, Phase::Expired,
                            "This Soloist build has expired (builds last 90 days). Download the latest build.".into(), code);
                    } else {
                        let msg = match code {
                            Some(0) => "Soloist stopped.".to_string(),
                            Some(c) => format!("Soloist exited with code {c}."),
                            None => "Soloist stopped unexpectedly.".to_string(),
                        };
                        svc.fail(generation, Phase::Error, msg, code);
                    }
                }
                _ = kill_rx => {
                    let _ = child.kill().await;
                }
            }
        });
        Ok(())
    }

    // ---------- Session callbacks (from SoloistClient) ----------

    pub fn on_connected(&self, generation: u64, tx: mpsc::UnboundedSender<String>, port: u16) {
        {
            let mut inner = self.inner.lock().unwrap();
            if inner.generation != generation {
                return;
            }
            inner.ws_tx = Some(tx);
        }
        self.update_conn(generation, |c| {
            c.phase = Phase::Connecting;
            c.port = Some(port);
            c.message = None;
        });
    }

    pub fn on_disconnected(&self, generation: u64) {
        let had_snapshot = {
            let mut inner = self.inner.lock().unwrap();
            if inner.generation != generation {
                return;
            }
            inner.ws_tx = None;
            inner.snapshot.take().is_some()
        };
        self.update_conn(generation, |c| {
            c.phase = Phase::Connecting;
            c.logged_in = false;
            c.message = Some("Lost the connection to Soloist. Reconnecting…".into());
        });
        if had_snapshot {
            self.emit(vec![Emit::Snapshot(None)]);
        }
    }

    pub fn handle(&self, generation: u64, msg: ServerMessage) {
        let mut events = Vec::new();
        let mut outgoing = Vec::new();
        {
            let mut inner = self.inner.lock().unwrap();
            if inner.generation != generation {
                return;
            }
            let inner = &mut *inner;
            let mut snapshot_changed = true;

            match msg {
                ServerMessage::AuthState { logged_in, is_active, device_name } => {
                    inner.conn.phase = Phase::Connected;
                    inner.conn.logged_in = logged_in;
                    inner.conn.is_active = is_active;
                    inner.conn.device_name = device_name;
                    inner.conn.message = None;
                    events.push(Emit::Connection(inner.conn.clone()));
                    if logged_in {
                        outgoing.push(protocol::get_state());
                        outgoing.push(protocol::get_queue(30));
                        snapshot_changed = false;
                    } else {
                        snapshot_changed = inner.snapshot.take().is_some();
                    }
                }
                ServerMessage::PlaybackState {
                    status, item, context, position, volume, is_active, options, available_actions,
                } => {
                    inner.snapshot = Some(protocol::snapshot_from_state(
                        inner.snapshot.as_ref(),
                        &status,
                        item.as_ref(),
                        context.as_ref(),
                        position,
                        volume,
                        is_active,
                        options.as_ref(),
                        available_actions.as_ref(),
                    ));
                }
                ServerMessage::DeviceChanged { is_active, device_name } => {
                    inner.conn.is_active = is_active;
                    inner.conn.device_name = device_name;
                    events.push(Emit::Connection(inner.conn.clone()));
                    match inner.snapshot.as_mut() {
                        Some(s) => s.is_active = is_active,
                        None => snapshot_changed = false,
                    }
                }
                ServerMessage::CommandResult { .. } | ServerMessage::Unknown => snapshot_changed = false,
                ServerMessage::Error { message } => {
                    events.push(Emit::Error(message));
                    snapshot_changed = false;
                }
                other => match inner.snapshot.as_mut() {
                    None => {
                        // An event before the first snapshot: ask for one.
                        outgoing.push(protocol::get_state());
                        snapshot_changed = false;
                    }
                    Some(s) => match other {
                        ServerMessage::TrackChanged { item } => s.track = item.as_ref().and_then(protocol::track_from),
                        ServerMessage::PlaybackChanged { status } => s.status = PlaybackStatus::parse(&status),
                        ServerMessage::VolumeChanged { volume } => s.volume = volume,
                        ServerMessage::ContextChanged { context } => {
                            s.context = context.as_ref().and_then(protocol::context_from)
                        }
                        ServerMessage::OptionsChanged { options } => {
                            s.shuffle = options.shuffle;
                            s.repeat = RepeatMode::parse(&options.repeat);
                        }
                        ServerMessage::PositionSync { position } => s.position = protocol::position_from(position),
                        ServerMessage::QueueChanged { previous, upcoming } => {
                            s.queue = protocol::queue_from(&upcoming);
                            s.history = protocol::queue_from(&previous);
                        }
                        _ => snapshot_changed = false,
                    },
                },
            }

            if snapshot_changed {
                events.push(Emit::Snapshot(inner.snapshot.clone()));
            }
            if let Some(tx) = &inner.ws_tx {
                for v in outgoing {
                    client::dev_log(">>", &v.to_string());
                    let _ = tx.send(v.to_string());
                }
            }
        }
        self.emit(events);
    }

    // ---------- Commands ----------

    pub fn send(&self, command: &PlaybackCommand) -> Result<(), String> {
        let inner = self.inner.lock().unwrap();
        let tx = inner.ws_tx.as_ref().ok_or("Soloist isn't connected.")?;
        if !inner.conn.logged_in {
            return Err("Pair Echoes Music in Spotify first.".into());
        }
        for v in protocol::to_wire(command) {
            client::dev_log(">>", &v.to_string());
            tx.send(v.to_string()).map_err(|_| "Soloist isn't connected.".to_string())?;
        }
        Ok(())
    }
}
