//! What Echoes Music has seen through Soloist: tracks, albums, artists and
//! playlists that played or were queued, plus how often you played each track.
//! This needs no extra login and works offline. It is kept on disk, so it
//! grows over time; it is only ever as complete as what has played.

use std::collections::{BTreeMap, HashMap};
use std::time::{Duration, Instant};

use chrono::NaiveDate;

use serde::{Deserialize, Serialize};

use super::model::{AlbumSummary, ArtistSummary, EntityRef, SearchResults, Source, TrackRow};
use crate::providers::playback::{PlaybackSnapshot, PlaybackStatus, Track};

const MAX_TRACKS: usize = 20_000;
const MAX_LIST: usize = 1_000;
const MAX_RECENT: usize = 50;
const MAX_DAYS: usize = 800;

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
    /// Songs that played, most recent first.
    pub recent: Vec<String>,
    /// Plays per day ("2026-12-21", local time), for the streak.
    pub days: BTreeMap<String, u32>,
    /// Time actually listened. None until counted (files from before 0.3.0).
    listened_ms: Option<u64>,
    /// When the current stretch of playing began, and the most it can last.
    #[serde(skip)]
    playing_since: Option<(Instant, Duration)>,
    /// Bumped on every change; used to decide when to save.
    #[serde(skip)]
    pub revision: u64,
}

fn today() -> NaiveDate {
    chrono::Local::now().date_naive()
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
    pub listening_ms: u64,
    /// Days in a row with music, up to today (or yesterday, if today is still quiet).
    pub streak_days: u32,
    pub plays_today: u32,
    pub top_tracks: Vec<TrackRow>,
    pub top_artists: Vec<ArtistStat>,
}

impl Observed {
    pub fn stats(&self, top: usize) -> ProfileStats {
        let mut played: Vec<(&String, u32)> = self.plays.iter().map(|(u, n)| (u, *n)).filter(|(_, n)| *n > 0).collect();
        played.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        let mut artists: HashMap<&str, ArtistStat> = HashMap::new();
        for (uri, n) in &played {
            let Some(row) = self.tracks.get(*uri) else { continue };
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
            listening_ms: self.listened(Instant::now()),
            streak_days: self.streak(today()),
            plays_today: self.days.get(&today().to_string()).copied().unwrap_or(0),
            top_tracks: self.rows(&top_uris),
            top_artists,
        }
    }

    /// Older versions only counted plays: plays × song length is the best guess for those.
    fn estimated_ms(&self) -> u64 {
        self.plays.iter().filter_map(|(u, n)| self.tracks.get(u).map(|t| t.duration_ms * *n as u64)).sum()
    }

    fn listened(&self, now: Instant) -> u64 {
        let current = self.playing_since.map(|(at, most)| now.saturating_duration_since(at).min(most).as_millis() as u64).unwrap_or(0);
        self.listened_ms.unwrap_or_else(|| self.estimated_ms()) + current
    }

    fn streak(&self, today: NaiveDate) -> u32 {
        let played = |d: NaiveDate| self.days.contains_key(&d.to_string());
        let start = if played(today) { Some(today) } else { today.pred_opt().filter(|d| played(*d)) };
        std::iter::successors(start, |d| d.pred_opt()).take_while(|d| played(*d)).count() as u32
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
        self.observe_at(s, Instant::now(), today());
    }

    fn observe_at(&mut self, s: &PlaybackSnapshot, now: Instant, today: NaiveDate) {
        let before = self.revision;
        // Close the stretch of playing since the last snapshot, and start the next.
        self.listened_ms = Some(self.listened(now));
        self.playing_since = s.track.as_ref().filter(|_| s.status == PlaybackStatus::Playing).map(|t| (now, Duration::from_millis(t.duration_ms.max(0.0) as u64)));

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
                self.recent.retain(|u| u != &t.uri);
                self.recent.insert(0, t.uri.clone());
                self.recent.truncate(MAX_RECENT);
                *self.days.entry(today.to_string()).or_insert(0) += 1;
                while self.days.len() > MAX_DAYS {
                    self.days.pop_first();
                }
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
        assert_eq!(o.recent, vec!["spotify:track:t1".to_string(), "spotify:track:t2".to_string()], "most recent first, no repeats");
    }

    #[test]
    fn counts_time_listened_not_song_length() {
        let mut o = Observed::default();
        let day = NaiveDate::from_ymd_opt(2026, 12, 21).unwrap();
        let start = Instant::now();
        let at = |ms: u64| start + Duration::from_millis(ms);
        let mut s = PlaybackSnapshot { status: PlaybackStatus::Playing, track: Some(track("t1", "al1")), ..Default::default() };
        o.observe_at(&s, at(0), day);
        s.status = PlaybackStatus::Paused;
        o.observe_at(&s, at(400), day);
        o.observe_at(&s, at(90_000), day); // paused: nothing counts
        assert_eq!(o.listened(at(90_000)), 400);
        s.status = PlaybackStatus::Playing;
        o.observe_at(&s, at(90_000), day);
        // The PC slept: never more than the song's own length (1 s here).
        assert_eq!(o.listened(at(9_000_000)), 1_400);
    }

    #[test]
    fn streak_counts_days_in_a_row() {
        let day = |d: u32| NaiveDate::from_ymd_opt(2026, 12, d).unwrap();
        let mut o = Observed::default();
        assert_eq!(o.streak(day(21)), 0);
        for d in [15, 18, 19, 20] {
            o.days.insert(day(d).to_string(), 1);
        }
        assert_eq!(o.streak(day(21)), 3, "today can still be quiet");
        o.days.insert(day(21).to_string(), 1);
        assert_eq!(o.streak(day(21)), 4);
        assert_eq!(o.streak(day(23)), 0, "a missed day ends it");
    }
}
