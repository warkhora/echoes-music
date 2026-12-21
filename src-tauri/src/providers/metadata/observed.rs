//! What Echoes Music has seen through Soloist: tracks, albums, artists and
//! playlists that played or were queued, plus how often you played each track.
//! This needs no extra login and works offline. It is kept on disk, so it
//! grows over time; it is only ever as complete as what has played.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::model::{EntityRef, TrackRow};
use crate::providers::playback::{PlaybackSnapshot, PlaybackStatus, Track};

const MAX_TRACKS: usize = 20_000;
const MAX_LIST: usize = 1_000;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub uri: String,
    pub name: String,
    pub image: Option<String>,
    pub artists: Vec<EntityRef>,
    /// Track URIs in the order first seen.
    pub tracks: Vec<String>,
    /// Album URIs (for artists).
    pub albums: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Observed {
    pub tracks: HashMap<String, TrackRow>,
    pub albums: HashMap<String, Collection>,
    pub artists: HashMap<String, Collection>,
    pub playlists: HashMap<String, Collection>,
    pub plays: HashMap<String, u32>,
    /// Track counted as a play most recently (so one listen counts once).
    last_counted: Option<String>,
    /// Bumped on every change; used to decide when to save.
    #[serde(skip)]
    pub revision: u64,
}

fn push_unique(list: &mut Vec<String>, uri: &str) {
    if !uri.is_empty() && !list.iter().any(|u| u == uri) && list.len() < MAX_LIST {
        list.push(uri.to_string());
    }
}

fn row_from(t: &Track) -> TrackRow {
    TrackRow {
        uri: t.uri.clone(),
        title: t.title.clone(),
        artists: t.artists.iter().map(|a| EntityRef { uri: a.uri.clone(), name: a.name.clone() }).collect(),
        album: t.album.as_ref().map(|a| EntityRef { uri: a.uri.clone(), name: a.name.clone() }),
        image: t.cover_small.clone().or_else(|| t.cover_large.clone()),
        duration_ms: t.duration_ms.max(0.0) as u64,
        explicit: t.explicit,
        track_number: None,
        disc_number: None,
        your_plays: 0,
        playable: true,
    }
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ArtistStat {
    pub uri: String,
    pub name: String,
    pub plays: u32,
}

/// Listening numbers for the Profile page (all counted in Echoes Music).
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProfileStats {
    pub total_plays: u32,
    pub tracks_played: u32,
    /// Plays × song length.
    pub listening_ms: u64,
    pub top_tracks: Vec<TrackRow>,
    pub top_artists: Vec<ArtistStat>,
}

impl Observed {
    pub fn stats(&self, top: usize) -> ProfileStats {
        let mut played: Vec<(&String, u32)> = self.plays.iter().map(|(u, n)| (u, *n)).filter(|(_, n)| *n > 0).collect();
        played.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        let mut artists: HashMap<&str, ArtistStat> = HashMap::new();
        let mut listening_ms = 0;
        for (uri, n) in &played {
            let Some(row) = self.tracks.get(*uri) else { continue };
            listening_ms += row.duration_ms * *n as u64;
            for a in row.artists.iter().filter(|a| !a.uri.is_empty()) {
                let s = artists.entry(a.uri.as_str()).or_insert_with(|| ArtistStat { uri: a.uri.clone(), name: a.name.clone(), plays: 0 });
                s.plays += n;
            }
        }
        let mut top_artists: Vec<ArtistStat> = artists.into_values().collect();
        top_artists.sort_by(|a, b| b.plays.cmp(&a.plays).then(a.name.cmp(&b.name)));
        top_artists.truncate(top);
        let top_uris: Vec<String> = played.iter().filter(|(u, _)| self.tracks.contains_key(*u)).take(top).map(|(u, _)| (*u).clone()).collect();
        ProfileStats {
            total_plays: played.iter().map(|(_, n)| n).sum(),
            tracks_played: played.len() as u32,
            listening_ms,
            top_tracks: self.rows(&top_uris),
            top_artists,
        }
    }

    fn add_track(&mut self, t: &Track) {
        if t.kind != "track" || !t.uri.starts_with("spotify:track:") {
            return;
        }
        if !self.tracks.contains_key(&t.uri) && self.tracks.len() >= MAX_TRACKS {
            return;
        }
        let row = row_from(t);
        let large = t.cover_large.clone().or_else(|| t.cover_small.clone());
        if let Some(album) = row.album.clone().filter(|a| !a.uri.is_empty()) {
            let c = self.albums.entry(album.uri.clone()).or_default();
            c.uri = album.uri.clone();
            c.name = album.name.clone();
            c.image = c.image.take().or(large);
            if c.artists.is_empty() {
                c.artists = row.artists.clone();
            }
            push_unique(&mut c.tracks, &t.uri);
            for a in &row.artists {
                if a.uri.is_empty() {
                    continue;
                }
                let artist = self.artists.entry(a.uri.clone()).or_default();
                artist.uri = a.uri.clone();
                artist.name = a.name.clone();
                push_unique(&mut artist.tracks, &t.uri);
                push_unique(&mut artist.albums, &album.uri);
            }
        }
        if self.tracks.get(&t.uri) != Some(&row) {
            self.tracks.insert(t.uri.clone(), row);
            self.revision += 1;
        }
    }

    /// Learns from one playback snapshot.
    pub fn observe(&mut self, s: &PlaybackSnapshot) {
        let before = self.revision;
        for t in s.track.iter().chain(s.queue.iter().map(|q| &q.track)).chain(s.history.iter().map(|q| &q.track)) {
            self.add_track(t);
        }

        if let Some(ctx) = s.context.as_ref().filter(|c| c.kind == "playlist" && c.uri.starts_with("spotify:playlist:")) {
            let p = self.playlists.entry(ctx.uri.clone()).or_default();
            p.uri = ctx.uri.clone();
            if !ctx.name.is_empty() {
                p.name = ctx.name.clone();
            }
            // Items that came from the playlist itself, oldest first.
            let from_context = s
                .history
                .iter()
                .rev()
                .filter(|q| q.source == "context")
                .map(|q| &q.track)
                .chain(s.track.iter())
                .chain(s.queue.iter().filter(|q| q.source == "context").map(|q| &q.track));
            for t in from_context {
                if t.uri.starts_with("spotify:track:") {
                    push_unique(&mut p.tracks, &t.uri);
                    if p.image.is_none() {
                        p.image = t.cover_large.clone();
                    }
                }
            }
        }

        // Count a play once per listen, when it actually starts playing.
        if let Some(t) = &s.track {
            if s.status == PlaybackStatus::Playing && self.last_counted.as_deref() != Some(t.uri.as_str()) {
                *self.plays.entry(t.uri.clone()).or_insert(0) += 1;
                self.last_counted = Some(t.uri.clone());
                self.revision += 1;
            }
        }
        // Collections can change without a new track, so always mark dirty;
        // the service throttles saving.
        self.revision = before + 1;
    }

    pub fn plays_of(&self, uri: &str) -> u32 {
        self.plays.get(uri).copied().unwrap_or(0)
    }

    pub fn rows(&self, uris: &[String]) -> Vec<TrackRow> {
        uris.iter()
            .filter_map(|u| self.tracks.get(u))
            .map(|r| TrackRow { your_plays: self.plays_of(&r.uri), ..r.clone() })
            .collect()
    }

    /// Fills in "your plays" for rows that came from elsewhere.
    pub fn annotate(&self, rows: &mut [TrackRow]) {
        for r in rows {
            r.your_plays = self.plays_of(&r.uri);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::playback::{NamedRef, PlaybackContext, QueueItem};

    fn track(id: &str, album: &str) -> Track {
        Track {
            uri: format!("spotify:track:{id}"),
            kind: "track".into(),
            title: format!("Song {id}"),
            artists: vec![NamedRef { name: "Artist".into(), uri: "spotify:artist:a1".into() }],
            album: Some(NamedRef { name: "Album".into(), uri: format!("spotify:album:{album}") }),
            duration_ms: 1000.0,
            cover_small: Some("s".into()),
            cover_large: Some("l".into()),
            explicit: false,
        }
    }

    #[test]
    fn learns_catalog_and_counts_each_listen_once() {
        let mut o = Observed::default();
        let mut s = PlaybackSnapshot {
            status: PlaybackStatus::Playing,
            track: Some(track("t1", "al1")),
            context: Some(PlaybackContext { uri: "spotify:playlist:p1".into(), kind: "playlist".into(), name: "Mix".into() }),
            queue: vec![QueueItem { uid: "u".into(), source: "context".into(), track: track("t2", "al1") }],
            ..Default::default()
        };
        o.observe(&s);
        o.observe(&s); // same listen, more events
        assert_eq!(o.plays_of("spotify:track:t1"), 1);
        assert_eq!(o.albums["spotify:album:al1"].tracks.len(), 2);
        assert_eq!(o.artists["spotify:artist:a1"].albums, vec!["spotify:album:al1".to_string()]);
        assert_eq!(o.playlists["spotify:playlist:p1"].tracks, vec!["spotify:track:t1".to_string(), "spotify:track:t2".to_string()]);

        s.track = Some(track("t2", "al1"));
        o.observe(&s);
        s.track = Some(track("t1", "al1"));
        o.observe(&s);
        assert_eq!(o.plays_of("spotify:track:t1"), 2, "a second listen later counts again");
    }
}
