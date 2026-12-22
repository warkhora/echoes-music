//! Normalized playback model. This is the only playback shape the frontend
//! sees (mirrored in `src/providers/playback/types.ts`).

use serde::{Deserialize, Serialize};

use super::metadata::model::{EntityRef, TrackRow};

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

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum ShuffleMode {
    #[default]
    Off,
    /// Any order, every song once.
    Shuffle,
    /// Favorites sooner, recently played later, disliked last.
    Smart,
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

impl From<&TrackRow> for Track {
    fn from(r: &TrackRow) -> Self {
        let named = |e: &EntityRef| NamedRef { name: e.name.clone(), uri: e.uri.clone() };
        Self {
            uri: r.uri.clone(),
            kind: "track".into(),
            title: r.title.clone(),
            artists: r.artists.iter().map(named).collect(),
            album: r.album.as_ref().map(named),
            duration_ms: r.duration_ms as f64,
            cover_small: r.image.clone(),
            cover_large: r.image.clone(),
            explicit: r.explicit,
        }
    }
}

impl From<&Track> for TrackRow {
    fn from(t: &Track) -> Self {
        let entity = |n: &NamedRef| EntityRef { uri: n.uri.clone(), name: n.name.clone() };
        Self {
            uri: t.uri.clone(),
            title: t.title.clone(),
            artists: t.artists.iter().map(entity).collect(),
            album: t.album.as_ref().map(entity),
            image: t.cover_small.clone().or_else(|| t.cover_large.clone()),
            duration_ms: t.duration_ms.max(0.0) as u64,
            explicit: t.explicit,
            playable: true,
            ..Default::default()
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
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
    /// "context" (the list), "queue" (added by you), "recommended" (picked by
    /// Echoes) or "autoplay" (Spotify's own; Echoes never shows or plays those)
    pub source: String,
    pub track: Track,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackSnapshot {
    pub status: PlaybackStatus,
    pub track: Option<Track>,
    /// Where the current song came from; the same words as `QueueItem::source`.
    pub track_source: String,
    pub context: Option<PlaybackContext>,
    pub position: PositionAnchor,
    /// 0..=100
    pub volume: f64,
    pub is_active: bool,
    pub shuffle: bool,
    pub shuffle_mode: ShuffleMode,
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
    SetShuffle { mode: ShuffleMode },
    SetRepeat { mode: RepeatMode },
    /// Make this device the active Spotify Connect device.
    Activate,
    /// Play these songs, from `index` (None: wherever the shuffle starts).
    /// `shuffle` overrides the shuffle setting for this list only.
    PlayList {
        context: Option<PlaybackContext>,
        rows: Vec<TrackRow>,
        index: Option<usize>,
        #[serde(default)]
        shuffle: Option<ShuffleMode>,
    },
    /// Add songs to the end of the user's queue (Spotify songs only).
    AddToQueue { rows: Vec<TrackRow> },
    /// Jump to a song in the snapshot's `queue`.
    SkipTo { uid: String },
    RemoveFromQueue { uid: String },
    /// Forget the songs the user queued (the list itself stays).
    ClearQueue,
    /// What choosing the next song depends on.
    SetPrefs { prefs: QueuePrefs },
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct QueuePrefs {
    /// "Keep playing": Echoes picks a song when a list is over.
    pub autoplay: bool,
    pub skip_disliked: bool,
    pub favorites: Vec<TrackRow>,
    /// Songs in the user's Echoes playlists: recommendations are never one of these.
    pub library: Vec<TrackRow>,
    /// Track links.
    pub disliked: Vec<String>,
    /// Most recent first.
    pub recent: Vec<String>,
}

impl Default for QueuePrefs {
    fn default() -> Self {
        Self { autoplay: true, skip_disliked: true, favorites: vec![], library: vec![], disliked: vec![], recent: vec![] }
    }
}
