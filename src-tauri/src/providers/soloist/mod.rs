//! Spotify Soloist playback provider.
//!
//! `SoloistService` supervises everything: it reuses a Soloist that's already
//! running with `--ws`, or starts `soloist.exe --ws 127.0.0.1:0` itself, finds
//! the port through `ws.addr`/`ws.port`, and runs a `SoloistClient` session.
//! What plays next is the `conductor`'s decision alone: this file only brings
//! it Soloist's messages, the user's commands and the time, and carries out
//! what it answers.

pub mod client;
pub mod conductor;
pub mod config;
pub mod process;
pub mod protocol;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, oneshot, Notify};

use self::client::SoloistClient;
use self::conductor::{Act, Conductor, PickRequest, Saved};
use self::config::SoloistConfig;
use self::process::{LogBuffer, EXIT_BUILD_EXPIRED};
use self::protocol::ServerMessage;
use crate::providers::metadata::recommend::Request;
use crate::providers::metadata::MetadataService;
use crate::providers::playback::{PlaybackCommand, PlaybackSnapshot, PlaybackStatus, RepeatMode, EVENT_ERROR, EVENT_SNAPSHOT};

pub const EVENT_CONNECTION: &str = "soloist://connection";
/// How long to wait for a freshly started Soloist to open its WebSocket.
const STARTUP_TIMEOUT: Duration = Duration::from_secs(25);
/// The list, the queue and the place in them, per account.
const QUEUE_FILE: &str = "queue.json";
const SAVE_EVERY: Duration = Duration::from_secs(5);
/// Recommendations fetched at once for "Keep playing".
const PICKS: usize = 12;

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

struct Inner {
    conn: ConnectionInfo,
    conductor: Conductor,
    /// Where `conductor.saved()` goes, and the last revision that went there.
    queue_file: Option<PathBuf>,
    queue_saved: (u64, Instant),
    ws_tx: Option<mpsc::UnboundedSender<String>>,
    /// Bumped by start/stop so old tasks know to quit.
    generation: u64,
    child_pid: Option<u32>,
    child_exited: bool,
    kill_tx: Option<oneshot::Sender<()>>,
}

fn now_ms() -> f64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_secs_f64() * 1000.0
}

impl Inner {
    fn view(&self) -> Option<PlaybackSnapshot> {
        self.conductor.view(now_ms())
    }

    /// Sends the conductor's decisions; returns what isn't Soloist's business.
    fn carry_out(&mut self, acts: Vec<Act>) -> (Vec<Emit>, Vec<(u64, PickRequest)>) {
        let (mut events, mut picks) = (vec![], vec![]);
        for a in acts {
            match (protocol::to_wire(&a), a) {
                (Some(v), _) => {
                    if let Some(tx) = &self.ws_tx {
                        client::dev_log(">>", &v.to_string());
                        let _ = tx.send(v.to_string());
                    }
                }
                (None, Act::Recommend(session)) => picks.push((session, self.conductor.pick_request())),
                (None, Act::Notice(m)) => events.push(Emit::Error(m)),
                _ => {}
            }
        }
        (events, picks)
    }

    /// The queue as text, when it changed since the last save.
    fn unsaved_queue(&mut self, now: bool) -> Option<(PathBuf, String)> {
        let path = self.queue_file.clone()?;
        let revision = self.conductor.revision;
        if self.queue_saved.0 == revision || !(now || self.queue_saved.1.elapsed() >= SAVE_EVERY) {
            return None;
        }
        self.queue_saved = (revision, Instant::now());
        Some((path, serde_json::to_string(self.conductor.saved()).ok()?))
    }
}

fn write_queue((path, text): (PathBuf, String)) {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, text).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
    }
}

#[derive(Clone)]
pub struct SoloistService {
    app: AppHandle,
    inner: Arc<Mutex<Inner>>,
    logs: LogBuffer,
    /// The conductor's next deadline may have changed.
    rescheduled: Arc<Notify>,
}

enum Emit {
    Connection(ConnectionInfo),
    Snapshot(Option<PlaybackSnapshot>),
    Error(String),
}

impl SoloistService {
    pub fn new(app: AppHandle) -> Self {
        let inner = Inner {
            conn: Default::default(),
            conductor: Conductor::new(now_ms() as u64),
            queue_file: None,
            queue_saved: (0, Instant::now()),
            ws_tx: None,
            generation: 0,
            child_pid: None,
            child_exited: false,
            kill_tx: None,
        };
        Self { app, inner: Arc::new(Mutex::new(inner)), logs: LogBuffer::default(), rescheduled: Arc::default() }
    }

    pub fn connection(&self) -> ConnectionInfo {
        self.inner.lock().unwrap().conn.clone()
    }

    pub fn snapshot(&self) -> Option<PlaybackSnapshot> {
        self.inner.lock().unwrap().view()
    }

    pub fn is_current(&self, generation: u64) -> bool {
        self.inner.lock().unwrap().generation == generation
    }

    fn emit(&self, events: Vec<Emit>) {
        for e in events {
            let _ = match e {
                Emit::Connection(c) => self.app.emit(EVENT_CONNECTION, c),
                Emit::Snapshot(s) => {
                    if let Some(meta) = self.app.try_state::<MetadataService>() {
                        match s.as_ref() {
                            Some(snap) => meta.observe(snap),
                            None => meta.playback_gone(),
                        }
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
            let had = inner.conductor.raw.is_some();
            inner.conductor.disconnected();
            had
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
        {
            // Go on where this account left off.
            let mut inner = self.inner.lock().unwrap();
            inner.queue_file = crate::account::data_dir(&self.app).map(|d| d.join(QUEUE_FILE));
            let saved: Option<Saved> = inner.queue_file.as_ref().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|s| serde_json::from_str(&s).ok());
            inner.conductor.restore(saved.unwrap_or_default());
            inner.queue_saved = (inner.conductor.revision, Instant::now());
        }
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
            if let Some(q) = inner.unsaved_queue(true) {
                write_queue(q);
            }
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
            if let Some(q) = inner.unsaved_queue(true) {
                write_queue(q);
            }
            inner.queue_file = None;
            let had_snapshot = inner.conductor.raw.is_some();
            inner.conductor.disconnected();
            inner.conductor.restore(Saved::default());
            (inner.generation, inner.kill_tx.take(), had_snapshot)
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
        let svc = self.clone();
        tauri::async_runtime::spawn(async move { svc.keep_time(generation).await });
    }

    pub fn on_disconnected(&self, generation: u64) {
        let had_snapshot = {
            let mut inner = self.inner.lock().unwrap();
            if inner.generation != generation {
                return;
            }
            inner.ws_tx = None;
            let had = inner.conductor.raw.is_some();
            inner.conductor.disconnected();
            had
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

    /// Wakes the conductor when it asked to be, until the session ends.
    async fn keep_time(&self, generation: u64) {
        loop {
            let wake = {
                let inner = self.inner.lock().unwrap();
                if inner.generation != generation || inner.ws_tx.is_none() {
                    return;
                }
                inner.conductor.next_wake(now_ms())
            };
            let sleep = Duration::from_secs_f64(wake.unwrap_or(3_600_000.0) / 1000.0);
            tokio::select! {
                _ = tokio::time::sleep(sleep) => self.with_conductor(generation, |c, now| c.tick(now)),
                _ = self.rescheduled.notified() => {}
            }
        }
    }

    /// Lets the conductor decide something, does it, and shows the result.
    fn with_conductor(&self, generation: u64, f: impl FnOnce(&mut Conductor, f64) -> Vec<Act>) {
        let (events, picks, save) = {
            let mut inner = self.inner.lock().unwrap();
            if inner.generation != generation {
                return;
            }
            let acts = f(&mut inner.conductor, now_ms());
            let (mut events, picks) = inner.carry_out(acts);
            if inner.conductor.raw.is_some() && inner.conductor.settled() {
                events.push(Emit::Snapshot(inner.view()));
            }
            (events, picks, inner.unsaved_queue(false))
        };
        self.rescheduled.notify_one();
        if let Some(q) = save {
            std::thread::spawn(move || write_queue(q));
        }
        self.emit(events);
        for (session, request) in picks {
            self.find_picks(generation, session, request);
        }
    }

    /// Asks Echoes' own recommendation engine for songs to go on with.
    fn find_picks(&self, generation: u64, session: u64, r: PickRequest) {
        let svc = self.clone();
        tauri::async_runtime::spawn(async move {
            let request = Request {
                context_uri: r.context_uri,
                seeds: r.seeds,
                avoid: r.avoid,
                library: r.prefs.library,
                favorites: r.prefs.favorites,
                disliked: r.prefs.disliked,
                recent: r.prefs.recent,
                only_new: true,
                limit: PICKS,
                ..Default::default()
            };
            let found = svc.app.state::<MetadataService>().recommend(request).await;
            let rows = found.songs.into_iter().map(|s| s.track).collect();
            svc.with_conductor(generation, |c, now| c.picks_ready(session, rows, now));
        });
    }

    pub fn handle(&self, generation: u64, msg: ServerMessage) {
        match msg {
            ServerMessage::AuthState { logged_in, is_active, device_name } => {
                self.update_conn(generation, |c| {
                    c.phase = Phase::Connected;
                    c.logged_in = logged_in;
                    c.is_active = is_active;
                    c.device_name = device_name;
                    c.message = None;
                });
                if logged_in {
                    self.ask(generation, &[protocol::get_state(), protocol::get_queue()]);
                } else {
                    let had_snapshot = {
                        let mut inner = self.inner.lock().unwrap();
                        let had = inner.generation == generation && inner.conductor.raw.is_some();
                        if had {
                            inner.conductor.disconnected();
                        }
                        had
                    };
                    if had_snapshot {
                        self.emit(vec![Emit::Snapshot(None)]);
                    }
                }
            }
            ServerMessage::PlaybackState { status, item, context, position, volume, is_active, options, available_actions } => {
                self.with_conductor(generation, |c, now| {
                    let s = protocol::snapshot_from_state(
                        c.raw.as_ref(),
                        &status,
                        item.as_ref(),
                        context.as_ref(),
                        position,
                        volume,
                        is_active,
                        options.as_ref(),
                        available_actions.as_ref(),
                    );
                    c.state(s, now)
                });
            }
            ServerMessage::DeviceChanged { is_active, device_name } => {
                self.update_conn(generation, |c| {
                    c.is_active = is_active;
                    c.device_name = device_name;
                });
                self.with_conductor(generation, |c, _| {
                    if let Some(s) = c.raw.as_mut() {
                        s.is_active = is_active;
                    }
                    vec![]
                });
            }
            ServerMessage::CommandResult { .. } | ServerMessage::Unknown => {}
            ServerMessage::Error { message } => self.emit(vec![Emit::Error(message)]),
            other => {
                if self.inner.lock().unwrap().conductor.raw.is_none() {
                    // An event before the first state: ask for one.
                    return self.ask(generation, &[protocol::get_state()]);
                }
                self.with_conductor(generation, |c, now| match other {
                    ServerMessage::TrackChanged { item } => {
                        c.track_changed(item.as_ref().and_then(protocol::track_from), now);
                        vec![]
                    }
                    ServerMessage::ContextChanged { context } => {
                        c.context_changed(context.as_ref().and_then(protocol::context_from), now);
                        vec![]
                    }
                    ServerMessage::OptionsChanged { options } => c.options_changed(options.shuffle, RepeatMode::parse(&options.repeat), now),
                    ServerMessage::QueueChanged { previous, upcoming } => {
                        c.queue_changed(protocol::queue_from(&upcoming), protocol::queue_from(&previous), now);
                        c.tick(now)
                    }
                    event => {
                        if let Some(s) = c.raw.as_mut() {
                            match event {
                                ServerMessage::PlaybackChanged { status } => s.status = PlaybackStatus::parse(&status),
                                ServerMessage::VolumeChanged { volume } => s.volume = volume,
                                ServerMessage::PositionSync { position } => s.position = protocol::position_from(position),
                                _ => {}
                            }
                        }
                        vec![]
                    }
                });
            }
        }
    }

    fn ask(&self, generation: u64, messages: &[serde_json::Value]) {
        let inner = self.inner.lock().unwrap();
        if let Some(tx) = inner.ws_tx.as_ref().filter(|_| inner.generation == generation) {
            for v in messages {
                client::dev_log(">>", &v.to_string());
                let _ = tx.send(v.to_string());
            }
        }
    }

    // ---------- Commands ----------

    pub fn command(&self, command: PlaybackCommand) -> Result<(), String> {
        let generation = {
            let inner = self.inner.lock().unwrap();
            if !Conductor::is_local(&command) {
                if inner.ws_tx.is_none() {
                    return Err("Soloist isn't connected.".into());
                }
                if !inner.conn.logged_in {
                    return Err("Pair Echoes Music in Spotify first.".into());
                }
            }
            inner.generation
        };
        let mut result = Ok(());
        self.with_conductor(generation, |c, now| {
            c.command(command, now).unwrap_or_else(|e| {
                result = Err(e);
                vec![]
            })
        });
        result
    }
}
