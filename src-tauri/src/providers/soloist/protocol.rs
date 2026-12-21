//! Spotify Soloist WebSocket wire format, and its translation to the
//! normalized playback model.
//!
//! Reference: https://developer.spotify.com/documentation/soloist/reference/websocket-api
//! Client -> server: `{"type":"command","command":"<name>", ...fields}`.
//! Server -> client: messages with a `type` (events, `command_result`, `error`).

use serde::Deserialize;
use serde_json::{json, Map, Value};

use crate::providers::playback::{
    Capabilities, NamedRef, PlaybackCommand, PlaybackContext, PlaybackSnapshot, PlaybackStatus,
    PositionAnchor, QueueItem, RepeatMode, Track, PLAY_LIST_QUEUE_MAX,
};

// ---------- Raw types (lenient: every field defaults) ----------

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Entity {
    pub uri: String,
    pub entity_type: String,
    pub decorations: Decorations,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Decorations {
    pub identity: Option<Identity>,
    pub visual_identity: Option<VisualIdentity>,
    pub parent: Option<Box<EntityRef>>,
    pub creators: Vec<EntityRef>,
    pub playback: Option<PlaybackDecoration>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Identity {
    pub name: String,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct VisualIdentity {
    pub cover: Vec<Cover>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Cover {
    pub url: String,
    pub size: String,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct EntityRef {
    pub entity: Entity,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct PlaybackDecoration {
    pub duration_ms: f64,
    pub content_ratings: Vec<String>,
}

#[derive(Deserialize, Default, Clone, Copy, Debug)]
#[serde(default)]
pub struct Position {
    pub position_ms: f64,
    pub timestamp_ms: f64,
    pub speed: f64,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Options {
    pub shuffle: bool,
    pub repeat: String,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct QueueEntry {
    pub uid: String,
    pub source: String,
    pub item: Entity,
}

#[derive(Deserialize, Debug)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMessage {
    AuthState {
        #[serde(default)]
        logged_in: bool,
        #[serde(default)]
        is_active: bool,
        #[serde(default)]
        device_name: String,
    },
    PlaybackState {
        #[serde(default)]
        status: String,
        item: Option<Entity>,
        context: Option<Entity>,
        position: Option<Position>,
        volume: Option<f64>,
        is_active: Option<bool>,
        options: Option<Options>,
        available_actions: Option<Map<String, Value>>,
    },
    TrackChanged {
        item: Option<Entity>,
    },
    PlaybackChanged {
        #[serde(default)]
        status: String,
    },
    VolumeChanged {
        #[serde(default)]
        volume: f64,
    },
    DeviceChanged {
        #[serde(default)]
        is_active: bool,
        #[serde(default)]
        device_name: String,
    },
    ContextChanged {
        context: Option<Entity>,
    },
    OptionsChanged {
        #[serde(default)]
        options: Options,
    },
    PositionSync {
        #[serde(default)]
        position: Position,
    },
    QueueChanged {
        #[serde(default)]
        previous: Vec<QueueEntry>,
        #[serde(default)]
        upcoming: Vec<QueueEntry>,
    },
    CommandResult {
        #[serde(default)]
        #[allow(dead_code)]
        command: String,
    },
    Error {
        #[serde(default)]
        message: String,
    },
    #[serde(other)]
    Unknown,
}

pub fn parse(text: &str) -> Option<ServerMessage> {
    serde_json::from_str(text).ok()
}

// ---------- Normalization ----------

fn name_of(e: &Entity) -> String {
    e.decorations.identity.as_ref().map(|i| i.name.clone()).unwrap_or_default()
}

fn pick_cover(covers: &[Cover], prefs: &[&str]) -> Option<String> {
    prefs
        .iter()
        .find_map(|p| covers.iter().find(|c| c.size == *p))
        .or_else(|| covers.first())
        .map(|c| c.url.clone())
        .filter(|u| !u.is_empty())
}

/// None when the entity is empty (Soloist sends an empty uri for "nothing").
pub fn track_from(e: &Entity) -> Option<Track> {
    let title = name_of(e);
    if e.uri.is_empty() && title.is_empty() {
        return None;
    }
    let d = &e.decorations;
    let covers: &[Cover] = d.visual_identity.as_ref().map(|v| v.cover.as_slice()).unwrap_or(&[]);
    let album_entity = d.parent.as_ref().map(|p| &p.entity);
    // Episodes and some tracks may only have art on the parent (album/show).
    let parent_covers: &[Cover] = album_entity
        .and_then(|a| a.decorations.visual_identity.as_ref())
        .map(|v| v.cover.as_slice())
        .unwrap_or(&[]);
    let covers = if covers.is_empty() { parent_covers } else { covers };

    Some(Track {
        uri: e.uri.clone(),
        kind: e.entity_type.clone(),
        title,
        artists: d
            .creators
            .iter()
            .map(|c| NamedRef { name: name_of(&c.entity), uri: c.entity.uri.clone() })
            .filter(|a| !a.name.is_empty())
            .collect(),
        album: album_entity
            .map(|a| NamedRef { name: name_of(a), uri: a.uri.clone() })
            .filter(|a| !a.name.is_empty()),
        duration_ms: d.playback.as_ref().map(|p| p.duration_ms).unwrap_or(0.0),
        cover_small: pick_cover(covers, &["small", "default", "large", "xlarge"]),
        cover_large: pick_cover(covers, &["xlarge", "large", "default", "small"]),
        explicit: d
            .playback
            .as_ref()
            .is_some_and(|p| p.content_ratings.iter().any(|r| r == "explicit")),
    })
}

pub fn context_from(e: &Entity) -> Option<PlaybackContext> {
    if e.uri.is_empty() {
        return None;
    }
    Some(PlaybackContext { uri: e.uri.clone(), kind: e.entity_type.clone(), name: name_of(e) })
}

pub fn position_from(p: Position) -> PositionAnchor {
    PositionAnchor { position_ms: p.position_ms, timestamp_ms: p.timestamp_ms, speed: p.speed }
}

pub fn queue_from(entries: &[QueueEntry]) -> Vec<QueueItem> {
    entries
        .iter()
        .filter_map(|q| {
            track_from(&q.item).map(|track| QueueItem {
                uid: if q.uid.is_empty() { q.item.uri.clone() } else { q.uid.clone() },
                source: q.source.clone(),
                track,
            })
        })
        .collect()
}

pub fn capabilities_from(actions: &Map<String, Value>) -> Capabilities {
    let has = |k: &str| actions.contains_key(k);
    Capabilities {
        play: has("play"),
        pause: has("pause"),
        seek: has("seek"),
        skip_next: has("skip_next"),
        skip_prev: has("skip_prev"),
        shuffle: has("shuffle"),
        repeat: has("set_repeat"),
    }
}

/// Builds a fresh snapshot from a `playback_state` message, keeping the
/// queue/history we already know (the snapshot doesn't carry them).
#[allow(clippy::too_many_arguments)]
pub fn snapshot_from_state(
    previous: Option<&PlaybackSnapshot>,
    status: &str,
    item: Option<&Entity>,
    context: Option<&Entity>,
    position: Option<Position>,
    volume: Option<f64>,
    is_active: Option<bool>,
    options: Option<&Options>,
    actions: Option<&Map<String, Value>>,
) -> PlaybackSnapshot {
    PlaybackSnapshot {
        status: PlaybackStatus::parse(status),
        track: item.and_then(track_from),
        context: context.and_then(context_from),
        position: position.map(position_from).unwrap_or_default(),
        volume: volume.unwrap_or_else(|| previous.map(|p| p.volume).unwrap_or(100.0)),
        is_active: is_active.unwrap_or(false),
        shuffle: options.map(|o| o.shuffle).unwrap_or(false),
        repeat: options.map(|o| RepeatMode::parse(&o.repeat)).unwrap_or_default(),
        capabilities: actions.map(capabilities_from).unwrap_or_default(),
        queue: previous.map(|p| p.queue.clone()).unwrap_or_default(),
        history: previous.map(|p| p.history.clone()).unwrap_or_default(),
    }
}

// ---------- Commands ----------

fn cmd(name: &str) -> Value {
    json!({ "type": "command", "command": name })
}

fn cmd_with(name: &str, field: &str, value: Value) -> Value {
    let mut v = cmd(name);
    v[field] = value;
    v
}

pub fn get_state() -> Value {
    cmd("get_state")
}

pub fn get_queue(limit: u32) -> Value {
    cmd_with("get_queue", "limit", json!(limit))
}

/// One normalized command can need several Soloist commands (repeat mode).
pub fn to_wire(command: &PlaybackCommand) -> Vec<Value> {
    match command {
        PlaybackCommand::Play { uri: Some(uri) } if !uri.is_empty() => vec![cmd_with("play", "uri", json!(uri))],
        PlaybackCommand::Play { .. } => vec![cmd("play")],
        PlaybackCommand::Pause => vec![cmd("pause")],
        PlaybackCommand::Next => vec![cmd("skip_next")],
        PlaybackCommand::Previous => vec![cmd("skip_prev")],
        PlaybackCommand::Seek { position_ms } => {
            vec![cmd_with("seek", "position_ms", json!(position_ms.max(0.0).round() as u64))]
        }
        PlaybackCommand::SetVolume { volume } => {
            vec![cmd_with("set_volume", "volume", json!(volume.clamp(0.0, 100.0).round() as u64))]
        }
        PlaybackCommand::SetShuffle { enabled } => vec![cmd_with("set_shuffle", "enabled", json!(enabled))],
        // Order matters, per the Soloist docs.
        PlaybackCommand::SetRepeat { mode } => match mode {
            RepeatMode::Off => vec![
                cmd_with("set_repeat_track", "enabled", json!(false)),
                cmd_with("set_repeat_context", "enabled", json!(false)),
            ],
            RepeatMode::Context => vec![
                cmd_with("set_repeat_track", "enabled", json!(false)),
                cmd_with("set_repeat_context", "enabled", json!(true)),
            ],
            RepeatMode::Track => vec![
                cmd_with("set_repeat_context", "enabled", json!(false)),
                cmd_with("set_repeat_track", "enabled", json!(true)),
            ],
        },
        PlaybackCommand::Activate => vec![cmd("activate")],
        PlaybackCommand::AddToQueue { uris } => uris
            .iter()
            .filter(|u| u.starts_with("spotify:track:"))
            .map(|u| cmd_with("add_to_queue", "uri", json!(u)))
            .collect(),
        PlaybackCommand::PlayList { context_uri, track_uris, index } => {
            let spotify = |u: &&String| u.starts_with("spotify:track:");
            match context_uri.as_deref().filter(|c| !c.is_empty()) {
                Some(ctx) if *index == 0 => vec![cmd_with("play", "uri", json!(ctx))],
                _ => {
                    let Some(first) = track_uris.get(*index).filter(|u| spotify(u)) else { return vec![] };
                    let mut out = vec![cmd_with("play", "uri", json!(first))];
                    out.extend(
                        track_uris[*index + 1..]
                            .iter()
                            .filter(spotify)
                            .take(PLAY_LIST_QUEUE_MAX)
                            .map(|u| cmd_with("add_to_queue", "uri", json!(u))),
                    );
                    out
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn play_list_uses_context_at_start_and_queues_otherwise() {
        let uris: Vec<String> = (0..30).map(|i| format!("spotify:track:t{i}")).collect();
        let at_start = to_wire(&PlaybackCommand::PlayList { context_uri: Some("spotify:playlist:p".into()), track_uris: uris.clone(), index: 0 });
        assert_eq!(at_start.len(), 1);
        assert_eq!(at_start[0]["uri"], "spotify:playlist:p");

        let mid = to_wire(&PlaybackCommand::PlayList { context_uri: Some("spotify:playlist:p".into()), track_uris: uris.clone(), index: 3 });
        assert_eq!(mid[0]["command"], "play");
        assert_eq!(mid[0]["uri"], "spotify:track:t3");
        assert_eq!(mid.len(), 1 + PLAY_LIST_QUEUE_MAX);
        assert!(mid[1..].iter().all(|c| c["command"] == "add_to_queue"));
        assert_eq!(mid[1]["uri"], "spotify:track:t4");

        let q = to_wire(&PlaybackCommand::AddToQueue { uris: vec!["spotify:track:a".into(), "mock:track:b".into()] });
        assert_eq!(q, vec![json!({"type": "command", "command": "add_to_queue", "uri": "spotify:track:a"})]);
        let bad = to_wire(&PlaybackCommand::PlayList { context_uri: None, track_uris: vec!["mock:track:1".into()], index: 0 });
        assert!(bad.is_empty());
    }

    const TRACK: &str = r#"{
      "uri": "spotify:track:1", "entity_type": "track",
      "decorations": {
        "identity": {"name": "Song"},
        "visual_identity": {"cover": [{"url": "s.jpg", "size": "small"}, {"url": "xl.jpg", "size": "xlarge"}]},
        "parent": {"entity": {"uri": "spotify:album:9", "entity_type": "album", "decorations": {"identity": {"name": "Album"}}}},
        "creators": [{"entity": {"uri": "spotify:artist:a", "entity_type": "artist", "decorations": {"identity": {"name": "Artist A"}}}},
                     {"entity": {"uri": "spotify:artist:b", "entity_type": "artist", "decorations": {"identity": {"name": "Artist B"}}}}],
        "playback": {"duration_ms": 215000, "content_ratings": ["explicit"]}
      }}"#;

    #[test]
    fn normalizes_a_track() {
        let e: Entity = serde_json::from_str(TRACK).unwrap();
        let t = track_from(&e).unwrap();
        assert_eq!(t.title, "Song");
        assert_eq!(t.artists.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), ["Artist A", "Artist B"]);
        assert_eq!(t.album.unwrap().name, "Album");
        assert_eq!(t.duration_ms, 215000.0);
        assert_eq!(t.cover_small.as_deref(), Some("s.jpg"));
        assert_eq!(t.cover_large.as_deref(), Some("xl.jpg"));
        assert!(t.explicit);
    }

    #[test]
    fn empty_entity_is_no_track() {
        let e: Entity = serde_json::from_str(r#"{"uri":"","entity_type":"","decorations":{}}"#).unwrap();
        assert!(track_from(&e).is_none());
    }

    #[test]
    fn parses_events() {
        let s = format!(
            r#"{{"type":"playback_state","status":"playing","item":{TRACK},"context":{{"uri":"spotify:playlist:p","entity_type":"playlist","decorations":{{"identity":{{"name":"Mix"}}}}}},
               "position":{{"position_ms":1000,"timestamp_ms":5,"speed":1.0}},"volume":64,"is_active":true,
               "options":{{"shuffle":true,"repeat":"track","playback_speed":1.0,"modes":{{}}}},
               "available_actions":{{"pause":{{}},"seek":{{}},"skip_next":{{}}}}}}"#
        );
        let Some(ServerMessage::PlaybackState { status, item, context, position, volume, is_active, options, available_actions }) = parse(&s) else {
            panic!("not a playback_state");
        };
        let snap = snapshot_from_state(None, &status, item.as_ref(), context.as_ref(), position, volume, is_active, options.as_ref(), available_actions.as_ref());
        assert_eq!(snap.status, PlaybackStatus::Playing);
        assert_eq!(snap.track.unwrap().title, "Song");
        assert_eq!(snap.context.unwrap().name, "Mix");
        assert_eq!(snap.volume, 64.0);
        assert!(snap.shuffle);
        assert_eq!(snap.repeat, RepeatMode::Track);
        assert!(snap.capabilities.pause && snap.capabilities.seek && !snap.capabilities.skip_prev);

        assert!(matches!(parse(r#"{"type":"auth_state","logged_in":true,"is_active":false,"device_name":"X"}"#),
            Some(ServerMessage::AuthState { logged_in: true, .. })));
        assert!(matches!(parse(r#"{"type":"position_sync","position":{"position_ms":5,"timestamp_ms":1,"speed":0}}"#),
            Some(ServerMessage::PositionSync { .. })));
        assert!(matches!(parse(r#"{"type":"error","message":"command requires authentication"}"#),
            Some(ServerMessage::Error { .. })));
        assert!(matches!(parse(r#"{"type":"something_new","x":1}"#), Some(ServerMessage::Unknown)));
    }

    #[test]
    fn builds_wire_commands() {
        let v = to_wire(&PlaybackCommand::SetVolume { volume: 150.4 });
        assert_eq!(v[0], json!({"type":"command","command":"set_volume","volume":100}));
        let v = to_wire(&PlaybackCommand::Seek { position_ms: 1234.6 });
        assert_eq!(v[0], json!({"type":"command","command":"seek","position_ms":1235}));
        let v = to_wire(&PlaybackCommand::SetRepeat { mode: RepeatMode::Track });
        assert_eq!(v[0]["command"], "set_repeat_context");
        assert_eq!(v[1], json!({"type":"command","command":"set_repeat_track","enabled":true}));
        let v = to_wire(&PlaybackCommand::Play { uri: None });
        assert_eq!(v[0], json!({"type":"command","command":"play"}));

        let parsed: PlaybackCommand = serde_json::from_str(r#"{"type":"seek","positionMs":42}"#).unwrap();
        assert_eq!(parsed, PlaybackCommand::Seek { position_ms: 42.0 });
        let parsed: PlaybackCommand = serde_json::from_str(r#"{"type":"setRepeat","mode":"context"}"#).unwrap();
        assert_eq!(parsed, PlaybackCommand::SetRepeat { mode: RepeatMode::Context });
    }
}
