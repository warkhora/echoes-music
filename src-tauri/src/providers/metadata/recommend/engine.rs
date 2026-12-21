//! Echoes' own recommendations: the scoring. No network and no app state here,
//! so every rule can be tested.
//!
//! A `Taste` is built from songs (a playlist, or everything you listen to):
//! which artists, genres and tempos, and how much of each. Every candidate is
//! scored against it:
//!
//! - artist: how much you like the artist, or how close it is to one you like
//! - genre: how well its genres and sub-genres match ("melodic dubstep" also
//!   counts as some "dubstep")
//! - tempo: how near its BPM is to yours (half and double time count as equal)
//! - freshness: songs you don't have yet first, much-played ones last
//!
//! What isn't known about a song (BPM is often missing) is left out of its
//! score instead of counting against it. `Exclusions` then has the last word:
//! nothing in the active playlist, the queue or your recent plays gets through.

use std::collections::{HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};

use crate::providers::metadata::model::TrackRow;

const W_ARTIST: f64 = 0.36;
const W_GENRE: f64 = 0.27;
const W_TEMPO: f64 = 0.15;
const W_FRESH: f64 = 0.22;
/// Day-to-day variation, so the same songs aren't on top every day.
const JITTER: f64 = 0.10;
/// A similar artist is worth a bit less than one you already play.
const SIMILAR: f64 = 0.85;
/// How much "dream pop" counts as "pop".
const PARENT_GENRE: f64 = 0.4;
/// Width of the tempo match, in octaves (0.1 is about 7%).
const TEMPO_WIDTH: f64 = 0.1;
const PER_ARTIST: usize = 2;

pub type Genres = Vec<(String, f64)>;

// ---------- Names ----------

/// Lowercase letters and digits only, words separated by one space.
fn plain(s: &str) -> String {
    let mapped: String = s.to_lowercase().replace('&', " and ").chars().filter(|c| *c != '\'' && *c != '’').map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect();
    mapped.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn artist_key(name: &str) -> String {
    let p = plain(name);
    if p.is_empty() { name.trim().to_lowercase() } else { p }
}

/// The song itself, whatever the release: "Yellow - Remastered 2020" and
/// "Yellow (Live)" are both "yellow".
fn title_key(title: &str) -> String {
    let mut out = String::new();
    let mut depth = 0;
    for c in title.chars() {
        match c {
            '(' | '[' => depth += 1,
            ')' | ']' if depth > 0 => depth -= 1,
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    let base = out.split(" - ").next().unwrap_or("");
    let lower = base.to_lowercase();
    let cut = [" feat. ", " ft. ", " feat "].iter().filter_map(|f| lower.find(f)).min();
    // (Byte offsets only match when lowercasing didn't change lengths.)
    let base = cut.filter(|_| lower.len() == base.len()).and_then(|i| base.get(..i)).unwrap_or(base);
    let key = plain(base);
    if key.is_empty() { title.trim().to_lowercase() } else { key }
}

pub fn song_key(title: &str, artist: &str) -> String {
    format!("{}|{}", title_key(title), artist_key(artist))
}

fn main_artist(t: &TrackRow) -> &str {
    t.artists.first().map(|a| a.name.as_str()).unwrap_or("")
}

pub fn row_key(t: &TrackRow) -> String {
    song_key(&t.title, main_artist(t))
}

// ---------- Never these ----------

/// Songs that must not be recommended: by link, and by title and artist, since
/// the same song often has several links (single, album, deluxe edition).
#[derive(Default)]
pub struct Exclusions {
    uris: HashSet<String>,
    songs: HashSet<String>,
}

impl Exclusions {
    pub fn add(&mut self, t: &TrackRow) {
        self.uris.insert(t.uri.clone());
        self.songs.insert(row_key(t));
    }

    pub fn add_uri(&mut self, uri: &str) {
        self.uris.insert(uri.to_string());
    }

    pub fn blocks(&self, t: &TrackRow) -> bool {
        self.uris.contains(&t.uri) || self.songs.contains(&row_key(t))
    }
}

// ---------- Facts and taste ----------

/// What is known about artists and songs (from the cache and the lookups).
#[derive(Default)]
pub struct Facts {
    /// By `artist_key`; strongest first, weights 0..1.
    pub genres: HashMap<String, Genres>,
    /// By `song_key`.
    pub bpm: HashMap<String, f64>,
}

impl Facts {
    /// Genres of a song's artists, with their parent genres, as a unit vector.
    fn vector(&self, t: &TrackRow) -> HashMap<String, f64> {
        let mut v: HashMap<String, f64> = HashMap::new();
        for a in &t.artists {
            for (g, w) in self.genres.get(&artist_key(&a.name)).into_iter().flatten() {
                *v.entry(g.clone()).or_default() += w;
                if let Some((_, parent)) = g.rsplit_once(' ') {
                    *v.entry(parent.to_string()).or_default() += w * PARENT_GENRE;
                }
            }
        }
        unit(v)
    }

    fn main_genre(&self, t: &TrackRow) -> Option<&str> {
        self.genres.get(&artist_key(main_artist(t)))?.first().map(|(g, _)| g.as_str())
    }
}

fn unit(mut v: HashMap<String, f64>) -> HashMap<String, f64> {
    let len = v.values().map(|x| x * x).sum::<f64>().sqrt();
    if len > 0.0 {
        v.values_mut().for_each(|x| *x /= len);
    }
    v
}

fn dot(a: &HashMap<String, f64>, b: &HashMap<String, f64>) -> f64 {
    a.iter().filter_map(|(k, x)| b.get(k).map(|y| x * y)).sum()
}

/// 0..1: how alike two tempos feel. 70 and 140 BPM count as the same.
pub fn tempo_match(a: f64, b: f64) -> f64 {
    let octaves = (a / b).log2();
    let off = octaves - octaves.round();
    (-(off / TEMPO_WIDTH).powi(2)).exp()
}

#[derive(Default)]
pub struct Taste {
    /// By `artist_key`, 0..1.
    artists: HashMap<String, f64>,
    genres: HashMap<String, f64>,
    /// (BPM, share); shares add up to 1.
    tempos: Vec<(f64, f64)>,
    /// The best any tempo in the taste itself does, to scale by.
    tempo_peak: f64,
}

impl Taste {
    /// `songs` with how much each one says about the taste.
    pub fn build(songs: &[(TrackRow, f64)], facts: &Facts) -> Self {
        let mut artists: HashMap<String, f64> = HashMap::new();
        let mut genres: HashMap<String, f64> = HashMap::new();
        let mut tempos = vec![];
        for (t, w) in songs {
            for (i, a) in t.artists.iter().enumerate() {
                // Featured artists say a little less.
                *artists.entry(artist_key(&a.name)).or_default() += if i == 0 { *w } else { w * 0.5 };
            }
            for (g, x) in facts.vector(t) {
                *genres.entry(g).or_default() += x * w;
            }
            if let Some(bpm) = facts.bpm.get(&row_key(t)) {
                tempos.push((*bpm, *w));
            }
        }
        // Square root: ten songs by an artist aren't ten times the love of one.
        let top = artists.values().copied().fold(0.0, f64::max);
        if top > 0.0 {
            artists.values_mut().for_each(|x| *x = (*x / top).sqrt());
        }
        let total: f64 = tempos.iter().map(|(_, w)| w).sum();
        if total > 0.0 {
            tempos.iter_mut().for_each(|(_, w)| *w /= total);
        }
        let mut taste = Self { artists, genres: unit(genres), tempos, tempo_peak: 0.0 };
        taste.tempo_peak = taste.tempos.iter().map(|(b, _)| taste.tempo_density(*b)).fold(0.0, f64::max);
        taste
    }

    fn tempo_density(&self, bpm: f64) -> f64 {
        self.tempos.iter().map(|(b, w)| w * tempo_match(bpm, *b)).sum()
    }

    /// The artists that matter most, best first.
    pub fn top_artists(&self, n: usize) -> Vec<String> {
        let mut all: Vec<(&String, &f64)> = self.artists.iter().collect();
        all.sort_by(|a, b| b.1.total_cmp(a.1).then_with(|| a.0.cmp(b.0)));
        all.into_iter().take(n).map(|(a, _)| a.clone()).collect()
    }

    pub fn likes(&self, artist: &str) -> f64 {
        self.artists.get(&artist_key(artist)).copied().unwrap_or(0.0)
    }
}

// ---------- Scoring ----------

#[derive(Clone, Debug)]
pub struct Candidate {
    /// `uri` is empty until the song has been found on Spotify.
    pub row: TrackRow,
    /// The song is already in your library.
    pub owned: bool,
    /// An artist you like that this one is similar to, and how close (0..1).
    pub similar_to: Option<(String, f64)>,
}

/// 0..1, the same all day for the same song.
fn daily(key: &str, day: &str) -> f64 {
    let mut h = DefaultHasher::new();
    (key, day).hash(&mut h);
    (h.finish() % 10_000) as f64 / 10_000.0
}

pub struct Scored {
    pub candidate: Candidate,
    pub score: f64,
    /// Why, for people: "Similar to X", "More dream pop", …
    pub reason: String,
}

pub fn score(c: &Candidate, taste: &Taste, facts: &Facts, day: &str) -> Scored {
    let t = &c.row;
    let own = t.artists.iter().map(|a| taste.likes(&a.name)).fold(0.0, f64::max);
    let similar = c.similar_to.as_ref().map(|(name, close)| SIMILAR * close * taste.likes(name).max(0.3)).unwrap_or(0.0);
    let artist = own.max(similar);
    let mut parts = vec![(W_ARTIST, artist)];

    let genres = facts.vector(t);
    let genre = (!genres.is_empty() && !taste.genres.is_empty()).then(|| dot(&genres, &taste.genres));
    parts.extend(genre.map(|g| (W_GENRE, g)));

    let tempo = facts.bpm.get(&row_key(t)).filter(|_| taste.tempo_peak > 0.0).map(|b| (taste.tempo_density(*b) / taste.tempo_peak).min(1.0));
    parts.extend(tempo.map(|x| (W_TEMPO, x)));

    let fresh = if !c.owned { 1.0 } else { 0.6 / (1.0 + f64::from(t.your_plays).ln_1p()) };
    parts.push((W_FRESH, fresh));

    let known: f64 = parts.iter().map(|(w, _)| w).sum();
    let sum: f64 = parts.iter().map(|(w, x)| w * x).sum();
    // Slightly favor songs we know more about.
    let total = sum / known * (0.85 + 0.15 * known);

    let reason = if own >= similar && own > 0.25 {
        if c.owned { "You play this artist, but not this song lately".into() } else { format!("More from {}", main_artist(t)) }
    } else if let Some((name, _)) = &c.similar_to {
        format!("Similar to {name}")
    } else if let Some(g) = facts.main_genre(t).filter(|_| genre.is_some_and(|g| g > 0.3)) {
        format!("More {g}")
    } else if tempo.is_some_and(|x| x > 0.7) {
        "A tempo you like".into()
    } else {
        "From your library".into()
    };
    Scored { score: total + JITTER * daily(&row_key(t), day), candidate: c.clone(), reason }
}

/// Scores, removes what's excluded and repeated, and arranges for variety:
/// few songs per artist, and no long run of one artist or genre.
pub fn rank(candidates: &[Candidate], taste: &Taste, facts: &Facts, never: &Exclusions, day: &str, limit: usize) -> Vec<Scored> {
    let mut seen = HashSet::new();
    let mut pool: Vec<Scored> = candidates
        .iter()
        .filter(|c| c.row.playable && !never.blocks(&c.row) && seen.insert(row_key(&c.row)))
        .map(|c| score(c, taste, facts, day))
        .collect();
    pool.sort_by(|a, b| b.score.total_cmp(&a.score).then_with(|| row_key(&a.candidate.row).cmp(&row_key(&b.candidate.row))));
    // Far more than needed is enough to choose from.
    pool.truncate(limit * 12 + 50);

    let mut out: Vec<Scored> = vec![];
    let mut per_artist: HashMap<String, usize> = HashMap::new();
    while out.len() < limit && !pool.is_empty() {
        let mut best: Option<(usize, f64)> = None;
        for (i, s) in pool.iter().enumerate() {
            let t = &s.candidate.row;
            let artist = artist_key(main_artist(t));
            let had = per_artist.get(&artist).copied().unwrap_or(0);
            if had >= PER_ARTIST {
                continue;
            }
            let mut value = s.score - 0.12 * had as f64;
            for (back, prev) in out.iter().rev().take(3).map(|p| &p.candidate.row).enumerate() {
                if artist_key(main_artist(prev)) == artist {
                    // Right after each other only when there's nothing else.
                    value -= if back == 0 { 10.0 } else { 0.3 };
                }
                if facts.main_genre(prev).is_some() && facts.main_genre(prev) == facts.main_genre(t) {
                    value -= 0.03;
                }
            }
            if best.is_none_or(|(_, b)| value > b) {
                best = Some((i, value));
            }
        }
        let Some((i, _)) = best else { break };
        let s = pool.remove(i);
        *per_artist.entry(artist_key(main_artist(&s.candidate.row))).or_default() += 1;
        out.push(s);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::metadata::model::EntityRef;

    fn song(title: &str, artist: &str) -> TrackRow {
        TrackRow {
            uri: format!("spotify:track:{}{}", plain(title).replace(' ', ""), plain(artist).replace(' ', "")),
            title: title.into(),
            artists: vec![EntityRef { uri: format!("spotify:artist:{artist}"), name: artist.into() }],
            playable: true,
            ..Default::default()
        }
    }
    fn new(title: &str, artist: &str) -> Candidate {
        Candidate { row: song(title, artist), owned: false, similar_to: None }
    }
    fn facts(genres: &[(&str, &[&str])], bpm: &[(&str, &str, f64)]) -> Facts {
        Facts {
            genres: genres.iter().map(|(a, g)| (artist_key(a), g.iter().map(|x| (x.to_string(), 1.0)).collect())).collect(),
            bpm: bpm.iter().map(|(t, a, b)| (song_key(t, a), *b)).collect(),
        }
    }
    fn first(c: &[Candidate], taste: &Taste, f: &Facts) -> String {
        // Averaged over days, so the daily variation can't decide.
        let mut wins: HashMap<String, usize> = HashMap::new();
        for d in 0..60 {
            let r = rank(c, taste, f, &Exclusions::default(), &format!("d{d}"), 1);
            *wins.entry(r[0].candidate.row.title.clone()).or_default() += 1;
        }
        wins.into_iter().max_by_key(|(_, n)| *n).unwrap().0
    }

    #[test]
    fn the_same_song_has_one_key_whatever_the_release() {
        let k = song_key("Yellow", "Coldplay");
        for t in ["Yellow - Remastered 2020", "yellow (Live in Buenos Aires)", "Yellow [Deluxe]", "Yellow feat. Someone"] {
            assert_eq!(song_key(t, "COLDPLAY"), k, "{t}");
        }
        assert_ne!(song_key("Yellow Submarine", "Coldplay"), k);
        assert_ne!(song_key("(Intro)", "X"), song_key("(Outro)", "X"), "a title that is all brackets is kept");
        assert_ne!(song_key("夜に駆ける", "YOASOBI"), song_key("群青", "YOASOBI"));
        assert_eq!(artist_key("Florence & The Machine"), artist_key("Florence and the Machine"));
    }

    #[test]
    fn never_what_is_in_the_playlist_queue_or_recent_plays() {
        let mut never = Exclusions::default();
        never.add(&song("In Playlist", "A"));
        never.add_uri(&song("Just Played", "B").uri);
        let mut other_release = new("In Playlist - Remastered", "A");
        other_release.row.uri = "spotify:track:anotherlink".into();
        let mut by_link = new("Renamed", "Z");
        by_link.row.uri = song("Just Played", "B").uri;
        let c = [new("In Playlist", "A"), other_release, by_link, new("Fine", "A")];
        let taste = Taste::build(&[(song("In Playlist", "A"), 1.0)], &Facts::default());
        let r = rank(&c, &taste, &Facts::default(), &never, "d", 10);
        assert_eq!(r.iter().map(|s| s.candidate.row.title.as_str()).collect::<Vec<_>>(), ["Fine"]);
    }

    #[test]
    fn genre_and_sub_genre_decide_between_unknown_artists() {
        let f = facts(&[("Seed", &["melodic dubstep"]), ("Close", &["dubstep"]), ("Exact", &["melodic dubstep"]), ("Far", &["country"])], &[]);
        let taste = Taste::build(&[(song("s", "Seed"), 1.0)], &f);
        let s = |a: &str| score(&new("x", a), &taste, &f, "d").score - JITTER * daily(&song_key("x", a), "d");
        assert!(s("Exact") > s("Close") && s("Close") > s("Far"));
    }

    #[test]
    fn tempo_counts_and_half_time_is_the_same() {
        assert!(tempo_match(70.0, 140.0) > 0.99);
        assert!(tempo_match(140.0, 143.0) > 0.9);
        assert!(tempo_match(100.0, 140.0) < 0.05);
        let f = facts(&[], &[("s", "Seed", 128.0), ("near", "A", 126.0), ("off", "B", 95.0)]);
        let taste = Taste::build(&[(song("s", "Seed"), 1.0)], &f);
        assert_eq!(first(&[new("off", "B"), new("near", "A")], &taste, &f), "near");
    }

    #[test]
    fn missing_facts_do_not_count_against_a_song() {
        let f = facts(&[("Seed", &["house"]), ("Off", &["country"])], &[("s", "Seed", 128.0), ("x", "Off", 95.0)]);
        let taste = Taste::build(&[(song("s", "Seed"), 1.0)], &f);
        let unknown = score(&new("x", "Nobody Knows"), &taste, &f, "d").score;
        let wrong = score(&new("x", "Off"), &taste, &f, "d").score;
        assert!(unknown > wrong);
    }

    #[test]
    fn similar_artists_and_new_songs_come_first() {
        let taste = Taste::build(&[(song("s", "Loved"), 5.0), (song("t", "Meh"), 0.2)], &Facts::default());
        let similar = Candidate { similar_to: Some(("Loved".into(), 0.9)), ..new("similar", "Friend") };
        let random = new("random", "Stranger");
        assert_eq!(first(&[random, similar.clone()], &taste, &Facts::default()), "similar");
        assert_eq!(score(&similar, &taste, &Facts::default(), "d").reason, "Similar to Loved");
        let mut worn = Candidate { owned: true, ..new("worn out", "Loved") };
        worn.row.your_plays = 80;
        assert_eq!(first(&[worn, new("new one", "Loved")], &taste, &Facts::default()), "new one");
    }

    #[test]
    fn varied_and_without_repeats() {
        let taste = Taste::build(&[(song("s", "Loved"), 1.0)], &Facts::default());
        let mut c: Vec<Candidate> = (0..10).map(|i| new(&format!("hit {i}"), "Loved")).collect();
        c.extend((0..10).map(|i| new(&format!("song {i}"), &format!("Artist {i}"))));
        c.push(new("hit 0 (Deluxe)", "Loved"));
        let r = rank(&c, &taste, &Facts::default(), &Exclusions::default(), "d", 8);
        assert_eq!(r.len(), 8);
        let loved: Vec<usize> = r.iter().enumerate().filter(|(_, s)| main_artist(&s.candidate.row) == "Loved").map(|(i, _)| i).collect();
        assert_eq!(loved.len(), PER_ARTIST);
        assert!(loved[1] - loved[0] > 1, "not back to back");
        let keys: HashSet<String> = r.iter().map(|s| row_key(&s.candidate.row)).collect();
        assert_eq!(keys.len(), r.len());
    }
}
