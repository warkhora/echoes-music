//! "Picked from your listening" on Home.
//!
//! Spotify doesn't offer recommendations to apps like this one, so the picks
//! come from music you already have around: liked songs, your playlists and
//! what has played in Echoes. Artists you play a lot come first, songs you
//! just heard come last, and the order changes from day to day.

use std::collections::{HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};

use serde::Serialize;

use super::model::{AlbumSummary, TrackRow};

const SONGS: usize = 18;
const ALBUMS: usize = 6;
const PER_ARTIST: usize = 2;
/// Songs this recent are held back.
const JUST_HEARD: usize = 20;

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Picks {
    pub tracks: Vec<TrackRow>,
    pub albums: Vec<AlbumSummary>,
}

/// 0..1, the same all day for the same thing.
fn daily(uri: &str, day: &str) -> f64 {
    let mut h = DefaultHasher::new();
    (uri, day).hash(&mut h);
    (h.finish() % 10_000) as f64 / 10_000.0
}

fn artist_of(t: &TrackRow) -> &str {
    t.artists.first().map(|a| a.uri.as_str()).unwrap_or("")
}

/// `candidates` carry "your plays"; `recent` is most recent first.
pub fn pick(candidates: Vec<TrackRow>, recent: &[String], day: &str) -> Picks {
    let mut seen = HashSet::new();
    let songs: Vec<TrackRow> = candidates.into_iter().filter(|t| t.playable && t.image.is_some() && seen.insert(t.uri.clone())).collect();

    let mut artist_plays: HashMap<String, u32> = HashMap::new();
    let mut in_album: HashMap<String, (u32, &TrackRow)> = HashMap::new();
    for t in &songs {
        for a in &t.artists {
            *artist_plays.entry(a.uri.clone()).or_default() += t.your_plays;
        }
        if let Some(a) = t.album.as_ref().filter(|a| !a.uri.is_empty()) {
            in_album.entry(a.uri.clone()).or_insert((0, t)).0 += 1 + 2 * t.your_plays;
        }
    }
    let liking = |t: &TrackRow| f64::from(artist_plays.get(artist_of(t)).copied().unwrap_or(0)).ln_1p();
    let just_heard: HashSet<&str> = recent.iter().take(JUST_HEARD).map(String::as_str).collect();

    let mut ranked: Vec<(f64, &TrackRow)> = songs
        .iter()
        .map(|t| {
            let held_back = if just_heard.contains(t.uri.as_str()) { 100.0 } else { 0.0 };
            (liking(t) + 0.3 * f64::from(t.your_plays).ln_1p() + 1.5 * daily(&t.uri, day) - held_back, t)
        })
        .collect();
    ranked.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.uri.cmp(&b.1.uri)));

    let mut per_artist: HashMap<&str, usize> = HashMap::new();
    let mut covers = HashSet::new();
    let mut tracks = vec![];
    for (_, t) in ranked {
        let n = per_artist.entry(artist_of(t)).or_default();
        // One song per album, so the row isn't the same cover over and over.
        let cover = t.album.as_ref().map(|a| a.uri.as_str()).unwrap_or(&t.uri);
        if *n >= PER_ARTIST || !covers.insert(cover) {
            continue;
        }
        *n += 1;
        tracks.push(t.clone());
        if tracks.len() == SONGS {
            break;
        }
    }

    // Albums you have several songs from, or play a lot.
    let mut albums: Vec<(f64, &TrackRow)> =
        in_album.iter().filter(|(uri, (n, _))| *n >= 3 && !covers.contains(uri.as_str())).map(|(uri, (n, t))| (f64::from(*n).ln_1p() + daily(uri, day), *t)).collect();
    albums.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.uri.cmp(&b.1.uri)));
    let albums = albums
        .into_iter()
        .take(ALBUMS)
        .filter_map(|(_, t)| {
            let a = t.album.as_ref()?;
            Some(AlbumSummary { uri: a.uri.clone(), name: a.name.clone(), image: t.image.clone(), artists: t.artists.iter().take(1).cloned().collect(), ..Default::default() })
        })
        .collect();
    Picks { tracks, albums }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::metadata::model::EntityRef;

    fn song(id: &str, artist: &str, album: &str, plays: u32) -> TrackRow {
        TrackRow {
            uri: format!("spotify:track:{id}"),
            title: id.into(),
            artists: vec![EntityRef { uri: artist.into(), name: artist.into() }],
            album: Some(EntityRef { uri: album.into(), name: album.into() }),
            image: Some("cover".into()),
            your_plays: plays,
            playable: true,
            ..Default::default()
        }
    }

    #[test]
    fn varied_and_leaning_toward_played_artists() {
        let mut c: Vec<TrackRow> = (0..30).map(|i| song(&format!("x{i}"), &format!("artist{i}"), &format!("al{i}"), 0)).collect();
        c.extend((0..5).map(|i| song(&format!("fav{i}"), "loved", &format!("loved{i}"), 40)));
        c.push(song("fav0", "loved", "loved0", 40)); // the same song from another playlist
        let p = pick(c.clone(), &[], "2026-12-21");
        assert_eq!(p.tracks.len(), SONGS);
        assert_eq!(p.tracks.iter().filter(|t| t.artists[0].name == "loved").count(), PER_ARTIST);
        assert!(p.tracks[0].artists[0].name == "loved");
        assert_eq!(p, pick(c.clone(), &[], "2026-12-21"), "the same all day");
        assert_ne!(p, pick(c, &[], "2026-12-22"), "new the next day");
    }

    #[test]
    fn holds_back_songs_just_heard() {
        let c = vec![song("a", "one", "al1", 50), song("b", "two", "al2", 0)];
        let p = pick(c, &["spotify:track:a".to_string()], "2026-12-21");
        assert_eq!(p.tracks[0].title, "b");
    }

    #[test]
    fn albums_need_several_songs() {
        let mut c: Vec<TrackRow> = (0..4).map(|i| song(&format!("s{i}"), "one", "big", 0)).collect();
        c.push(song("t", "two", "small", 0));
        // "big" already shows as a song's cover, so it isn't repeated as an album.
        assert!(pick(c.clone(), &[], "d").albums.is_empty());
        // Enough played songs to fill the row: "big" has no song in it, so it shows as an album.
        c.extend((0..SONGS).map(|i| song(&format!("p{i}"), &format!("q{i}"), &format!("z{i}"), 9)));
        assert_eq!(pick(c, &[], "d").albums[0].name, "big");
    }
}
