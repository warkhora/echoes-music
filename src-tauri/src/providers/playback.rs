//! Normalized playback model. This is the only playback shape the frontend
//! sees (mirrored in `src/providers/playback/types.ts`).

use serde::{Deserialize, Serialize};

/// Frontend event carrying `Option<PlaybackSnapshot>` (None = nothing to show).
pub const EVENT_SNAPSHOT: &str = "playback://snapshot";
/// Frontend event carrying a human-readable error from the playback provider.
pub const EVENT_ERROR: &str = "playback://error";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum PlaybackStatus {
    #[default]
    Idle,
    Playing,
    Paused,
    Buffering,
}

impl PlaybackStatus {
    pub fn parse(s: &str) -> Self {
        match s {
            "playing" => Self::Playing,
            "paused" => Self::Paused,
            "buffering" => Self::Buffering,
            _ => Self::Idle,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum RepeatMode {
    #[default]
    Off,
    Context,
    Track,
}

impl RepeatMode {
    pub fn parse(s: &str) -> Self {
        match s {
            "context" => Self::Context,
            "track" => Self::Track,
            _ => Self::Off,
        }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct NamedRef {
    pub name: String,
    pub uri: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub uri: String,
    /// "track", "episode", "ad", ...
    pub kind: String,
    pub title: String,
    pub artists: Vec<NamedRef>,
    pub album: Option<NamedRef>,
    pub duration_ms: f64,
    pub cover_small: Option<String>,
    pub cover_large: Option<String>,
    pub explicit: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackContext {
    pub uri: String,
    pub kind: String,
    pub name: String,
}

/// Position at a moment in time; the frontend interpolates from it:
/// `position_ms + (now - timestamp_ms) * speed`.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PositionAnchor {
    pub position_ms: f64,
    pub timestamp_ms: f64,
    pub speed: f64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub play: bool,
    pub pause: bool,
    pub seek: bool,
    pub skip_next: bool,
    pub skip_prev: bool,
    pub shuffle: bool,
    pub repeat: bool,
}

impl Default for Capabilities {
    fn default() -> Self {
        Self { play: true, pause: true, seek: true, skip_next: true, skip_prev: true, shuffle: true, repeat: true }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QueueItem {
    pub uid: String,
    /// "context", "queue" or "autoplay"
    pub source: String,
    pub track: Track,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackSnapshot {
    pub status: PlaybackStatus,
    pub track: Option<Track>,
    pub context: Option<PlaybackContext>,
    pub position: PositionAnchor,
    /// 0..=100
    pub volume: f64,
    pub is_active: bool,
    pub shuffle: bool,
    pub repeat: RepeatMode,
    pub capabilities: Capabilities,
    /// Next to play onward.
    pub queue: Vec<QueueItem>,
    /// Most recently played first.
    pub history: Vec<QueueItem>,
}

/// Provider-independent commands the frontend can send.
#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum PlaybackCommand {
    /// Resume, or start `uri` (track, album, playlist or episode).
    Play { uri: Option<String> },
    Pause,
    Next,
    Previous,
    Seek { position_ms: f64 },
    /// 0..=100
    SetVolume { volume: f64 },
    SetShuffle { enabled: bool },
    SetRepeat { mode: RepeatMode },
    /// Make this device the active Spotify Connect device.
    Activate,
    /// Start a list at `index`. Soloist can't start a context at an offset or
    /// clear the queue, so: index 0 with a context plays the context itself;
    /// otherwise the chosen track plays and the next few are queued.
    PlayList { context_uri: Option<String>, track_uris: Vec<String>, index: usize },
    /// Add songs to the end of the user queue (Spotify track URIs only).
    AddToQueue { uris: Vec<String> },
}

/// How many following tracks `PlayList` queues when it can't use the context.
pub const PLAY_LIST_QUEUE_MAX: usize = 20;
