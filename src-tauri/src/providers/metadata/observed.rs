//! What Echoes Music has seen through Soloist: tracks, albums, artists and
//! playlists that played or were queued, plus how often you played each track.
//! This needs no extra login and works offline. It is kept on disk, so it
//! grows over time; it is only ever as complete as what has played.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

use super::listens::Earlier;
use super::model::{AlbumSummary, ArtistSummary, EntityRef, SearchResults, Source, TrackRow};
use crate::providers::playback::{PlaybackSnapshot, PlaybackStatus, Track};

const MAX_TRACKS: usize = 20_000;
const MAX_LIST: usize = 1_000;
const MAX_RECENT: usize = 50;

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
    /// Your plays per song, kept in step with the listening log (`listens`).
    pub plays: HashMap<String, u32>,
    /// Songs that played, most recent first.
    pub recent: Vec<String>,
    /// Before 2.3.0: plays per day, and the time listened. The listening log
    /// took these over; they're only read once, to start it.
    days: BTreeMap<String, u32>,
    listened_ms: Option<u64>,
    /// Bumped on every change; used to decide when to save.
    #[serde(skip)]
    pub revision: u64,
}

fn push_unique(list: &mut Vec<String>, uri: &str) {
    if !uri.is_empty() && !list.iter().any(|u| u == uri) && list.len() < MAX_LIST {
        list.push(uri.to_string());
    }
}

pub fn row_from(t: &Track) -> TrackRow {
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

impl Observed {
    /// What was counted here before the listening log existed.
    pub fn earlier(&self) -> Earlier {
        // The oldest versions only counted plays: plays × song length is the best guess for those.
        let guess = || self.plays.iter().filter_map(|(u, n)| self.tracks.get(u).map(|t| t.duration_ms * u64::from(*n))).sum();
        Earlier { plays: self.plays.clone(), days: self.days.clone(), listened_ms: self.listened_ms.unwrap_or_else(guess) }
    }

    /// Songs that played, most recent first, without repeats.
    pub fn recent_rows(&self) -> Vec<TrackRow> {
        self.rows(&self.recent)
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
                .chain(s.track.iter().filter(|_| s.track_source.is_empty() || s.track_source == "context"))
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

        if let Some(t) = s.track.as_ref().filter(|t| s.status == PlaybackStatus::Playing && self.recent.first() != Some(&t.uri)) {
            self.recent.retain(|u| u != &t.uri);
            self.recent.insert(0, t.uri.clone());
            self.recent.truncate(MAX_RECENT);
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

    /// Searches what has played here (when Spotify isn't connected).
    pub fn search(&self, text: &str, notes: Vec<String>) -> SearchResults {
        const MAX: usize = 20;
        let needle = text.trim().to_lowercase();
        let hit = |s: &str| !needle.is_empty() && s.to_lowercase().contains(&needle);
        let mut uris: Vec<String> = self
            .tracks
            .values()
            .filter(|t| hit(&t.title) || t.artists.iter().any(|a| hit(&a.name)) || t.album.as_ref().is_some_and(|a| hit(&a.name)))
            .map(|t| t.uri.clone())
            .collect();
        uris.sort_by(|a, b| self.plays_of(b).cmp(&self.plays_of(a)).then(a.cmp(b)));
        uris.truncate(MAX);
        let mut artists: Vec<ArtistSummary> =
            self.artists.values().filter(|a| hit(&a.name)).map(|a| ArtistSummary { uri: a.uri.clone(), name: a.name.clone(), image: None }).collect();
        artists.sort_by(|a, b| a.name.cmp(&b.name));
        artists.truncate(MAX);
        let mut albums: Vec<AlbumSummary> = self
            .albums
            .values()
            .filter(|a| hit(&a.name) || a.artists.iter().any(|x| hit(&x.name)))
            .map(|a| AlbumSummary { uri: a.uri.clone(), name: a.name.clone(), image: a.image.clone(), artists: a.artists.clone(), ..Default::default() })
            .collect();
        albums.sort_by(|a, b| a.name.cmp(&b.name));
        albums.truncate(MAX);
        SearchResults { tracks: self.rows(&uris), artists, albums, singles: vec![], more_tracks: false, source: Source::Observed, notes }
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
    fn learns_the_catalog_and_what_played_last() {
        let mut o = Observed::default();
        let mut s = PlaybackSnapshot {
            status: PlaybackStatus::Playing,
            track: Some(track("t1", "al1")),
            context: Some(PlaybackContext { uri: "spotify:playlist:p1".into(), kind: "playlist".into(), name: "Mix".into() }),
            queue: vec![QueueItem { uid: "u".into(), source: "context".into(), track: track("t2", "al1") }],
            ..Default::default()
        };
        o.observe(&s);
        o.observe(&s); // the same song, more events
        assert_eq!(o.albums["spotify:album:al1"].tracks.len(), 2);
        assert_eq!(o.artists["spotify:artist:a1"].albums, vec!["spotify:album:al1".to_string()]);
        assert_eq!(o.playlists["spotify:playlist:p1"].tracks, vec!["spotify:track:t1".to_string(), "spotify:track:t2".to_string()]);

        s.track = Some(track("t2", "al1"));
        o.observe(&s);
        s.track = Some(track("t1", "al1"));
        o.observe(&s);
        assert_eq!(o.recent, vec!["spotify:track:t1".to_string(), "spotify:track:t2".to_string()], "most recent first, no repeats");
    }

    #[test]
    fn hands_its_old_counts_to_the_log() {
        let old = r#"{"tracks":{},"plays":{"spotify:track:t1":4},"days":{"2026-12-21":4},"listenedMs":9000,"lastCounted":"spotify:track:t1"}"#;
        let e = serde_json::from_str::<Observed>(old).unwrap().earlier();
        assert_eq!((e.plays["spotify:track:t1"], e.days["2026-12-21"], e.listened_ms), (4, 4, 9000));
    }
}
