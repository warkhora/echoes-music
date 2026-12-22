//! Echoes' own recommendations (not Spotify's): gathers what you have and
//! play, finds candidates, and lets `engine` choose.
//!
//! Candidates are songs from your own library that the active playlist doesn't
//! have, and new ones: popular songs of artists similar to the ones you like
//! (`lookup`), which are then found on Spotify by title and artist, the same
//! as typing them in Search.

pub mod engine;
pub mod lookup;

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use futures_util::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};
use tauri::{Manager, State};

use self::engine::{artist_key, row_key, song_key, Candidate, Exclusions, Facts, Genres, Taste};
use super::cache::Hit;
use super::listens::Period;
use super::model::*;
use super::MetadataService;
use crate::providers::soloist::SoloistService;

const DAY: u64 = 24 * 3600;
const TTL_FACTS: Duration = Duration::from_secs(120 * DAY);
const TTL_ARTISTS: Duration = Duration::from_secs(30 * DAY);
const TTL_FOUND: Duration = Duration::from_secs(60 * DAY);

const MAX_LIMIT: usize = 30;
/// Songs of a long playlist used for its taste, spread over the whole list.
const MAX_SEEDS: usize = 300;
/// Songs of your own used for the taste (the ones you like most), and as candidates.
const MAX_TASTE: usize = 800;
const MAX_OWN: usize = 1200;
/// Liked artists whose similar artists are explored.
const EXPLORE: usize = 8;
const SIMILAR_EACH: usize = 5;
/// Tempo and genre lookups per request (the rest come from the cache).
const TEMPO_LOOKUPS: usize = 24;
const SEED_TEMPOS: usize = 10;
const GENRE_LOOKUPS: usize = 14;
/// Artists whose sub-genres are fetched quietly afterwards.
const TAG_LOOKUPS: usize = 25;
const PARALLEL: usize = 6;
/// Artists whose genres count for Echoes Wrapped, and genres shown there.
const WRAPPED_ARTISTS: usize = 40;
const WRAPPED_GENRES: usize = 6;

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Request {
    /// The active Spotify playlist, when there is one: all of it is excluded.
    pub context_uri: Option<String>,
    /// For Home: what plays now. Its songs are left out, but don't decide the taste.
    pub playing_uri: Option<String>,
    /// The active playlist's songs. Empty: recommend for your whole library.
    pub seeds: Vec<TrackRow>,
    /// Also never these: the queue, what just played, and so on.
    pub avoid: Vec<TrackRow>,
    /// Songs in your Echoes library (favorites count extra).
    pub library: Vec<TrackRow>,
    pub favorites: Vec<TrackRow>,
    pub disliked: Vec<String>,
    /// Links of songs that just played (they still say something about your taste).
    pub recent: Vec<String>,
    /// Only songs that aren't in any of your playlists, favorites or liked songs
    /// ("Keep playing"). `context_uri` has then just played to its end.
    pub only_new: bool,
    pub limit: usize,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Recommendation {
    pub track: TrackRow,
    pub reason: String,
    /// Not in your library yet.
    pub is_new: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Recommendations {
    pub songs: Vec<Recommendation>,
    pub notes: Vec<String>,
}

/// Part of your listening time, 0..1.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GenreShare {
    pub name: String,
    pub share: f64,
}

/// Each artist's time, split over their genres by how strongly they're tagged.
fn genre_shares(artists: &[(String, u64)], genres: &HashMap<String, Genres>) -> Vec<GenreShare> {
    let mut sums: HashMap<&str, f64> = HashMap::new();
    let mut total = 0.0;
    for (key, ms) in artists {
        let Some(list) = genres.get(key).filter(|g| !g.is_empty()) else { continue };
        let weight: f64 = list.iter().map(|g| g.1).sum();
        if weight <= 0.0 || *ms == 0 {
            continue;
        }
        total += *ms as f64;
        list.iter().for_each(|(name, w)| *sums.entry(name).or_default() += *ms as f64 * w / weight);
    }
    let mut out: Vec<GenreShare> = sums.into_iter().map(|(name, ms)| GenreShare { name: name.to_string(), share: ms / total }).collect();
    out.sort_by(|a, b| b.share.total_cmp(&a.share).then_with(|| a.name.cmp(&b.name)));
    out.truncate(WRAPPED_GENRES);
    out
}

static TAGGING: AtomicBool = AtomicBool::new(false);

/// At most `n` items, evenly spread over the list.
fn spread<T: Clone>(items: &[T], n: usize) -> Vec<T> {
    if items.len() <= n {
        return items.to_vec();
    }
    (0..n).map(|i| items[i * items.len() / n].clone()).collect()
}

fn artist_of(t: &TrackRow) -> &str {
    t.artists.first().map(|a| a.name.as_str()).unwrap_or("")
}

impl MetadataService {
    fn peek<T: serde::de::DeserializeOwned>(&self, key: &str) -> Option<T> {
        match self.cache.get::<T>(key, Duration::MAX) {
            Hit::Fresh(v) | Hit::Stale(v) => Some(v),
            Hit::Miss => None,
        }
    }

    /// Songs in Liked Songs, in your own Spotify playlists, and in those you
    /// only follow, as far as cached (nothing is fetched).
    pub(super) fn spotify_library(&self) -> (Vec<TrackRow>, Vec<TrackRow>, Vec<TrackRow>) {
        if !self.web_ready() {
            return Default::default();
        }
        let page = |tail: &str| self.user_key(tail).and_then(|k| self.peek::<PlaylistPage>(&k)).map(|p| p.tracks).unwrap_or_default();
        let lists: Vec<PlaylistSummary> = self.user_key("web:playlists").and_then(|k| self.peek(&k)).unwrap_or_default();
        let songs = |mine: bool| lists.iter().filter(|p| p.mine == mine).filter_map(|p| p.uri.strip_prefix("spotify:playlist:")).flat_map(|id| page(&format!("web:playlist:{id}"))).collect();
        (page("web:liked"), songs(true), songs(false))
    }

    // ---------- Facts ----------

    /// What the cache knows about these songs' artists and tempos.
    fn known_facts(&self, songs: &[&TrackRow]) -> Facts {
        let mut facts = Facts::default();
        for t in songs {
            for a in &t.artists {
                let key = artist_key(&a.name);
                if facts.genres.contains_key(&key) {
                    continue;
                }
                let page = split_uri(&a.uri).and_then(|(_, id)| self.user_key(&format!("web:artist:{id}"))).and_then(|k| self.peek::<ArtistPage>(&k));
                let spotify: Genres = page.map(|p| p.genres.into_iter().map(|g| (g.to_lowercase(), 1.0)).collect()).unwrap_or_default();
                let genres = Some(self.peek::<Genres>(&format!("rec:tags:{key}")).unwrap_or_default())
                    .filter(|g| !g.is_empty())
                    .or(Some(spotify).filter(|g| !g.is_empty()))
                    .or_else(|| self.peek::<Genres>(&format!("rec:genre:{key}")))
                    .unwrap_or_default();
                facts.genres.insert(key, genres);
            }
            let key = row_key(t);
            if let Some(Some(bpm)) = self.peek::<Option<f64>>(&format!("rec:bpm:{key}")) {
                facts.bpm.insert(key, bpm);
            }
        }
        facts.genres.retain(|_, g| !g.is_empty());
        facts
    }

    async fn find_song(&self, title: &str, artist: &str) -> Option<lookup::Song> {
        self.cached(&format!("rec:song:{}", song_key(title, artist)), TTL_FACTS, || self.lookup.find(title, artist)).await.ok().flatten()
    }

    async fn look_up_tempo(&self, t: &TrackRow, known_id: Option<u64>) {
        let (title, artist) = (t.title.clone(), artist_of(t).to_string());
        let _ = self
            .cached(&format!("rec:bpm:{}", row_key(t)), TTL_FACTS, || async move {
                match known_id {
                    Some(id) => self.lookup.bpm(id).await,
                    None => match self.find_song(&title, &artist).await {
                        Some(s) => self.lookup.bpm(s.id).await,
                        None => Ok(None),
                    },
                }
            })
            .await;
    }

    /// Broad genres from the album of a song by the artist.
    async fn look_up_genre(&self, artist: &str, album: u64) {
        let _ = self.cached(&format!("rec:genre:{}", artist_key(artist)), TTL_FACTS, || self.lookup.album_genres(album)).await;
    }

    async fn similar_artists(&self, name: &str) -> Vec<lookup::Artist> {
        self.cached(&format!("rec:similar:{}", artist_key(name)), TTL_ARTISTS, || async move {
            match self.lookup.artist(name).await? {
                Some(a) => self.lookup.related(a.id).await,
                None => Ok(vec![]),
            }
        })
        .await
        .unwrap_or_default()
    }

    /// Sub-genre tags, one a second in the background, so the next
    /// recommendations know more.
    fn fetch_tags_later(&self, artists: Vec<String>) {
        let missing: Vec<String> =
            artists.into_iter().filter(|a| !a.is_empty() && !matches!(self.cache.get::<Genres>(&format!("rec:tags:{}", artist_key(a)), TTL_FACTS), Hit::Fresh(_))).take(TAG_LOOKUPS).collect();
        if missing.is_empty() || TAGGING.swap(true, Ordering::SeqCst) {
            return;
        }
        let app = self.app.clone();
        tauri::async_runtime::spawn(async move {
            let svc = app.state::<MetadataService>();
            for a in missing {
                match svc.lookup.tags(&a).await {
                    Ok(tags) => svc.cache.put(&format!("rec:tags:{}", artist_key(&a)), &tags),
                    // Busy or offline: leave it for next time.
                    Err(_) => break,
                }
                tokio::time::sleep(lookup::MUSICBRAINZ_GAP).await;
            }
            TAGGING.store(false, Ordering::SeqCst);
        });
    }

    /// The genres you listened to in a period, strongest first. Unknown
    /// artists are looked up (if that's allowed in Settings), a few at a time.
    pub async fn wrapped_genres(&self, period: Period, back: u32) -> Vec<GenreShare> {
        let w = self.observed.lock().unwrap().wrapped(period, back, WRAPPED_ARTISTS * 2);
        let artists: Vec<(String, u64)> = w.top_artists.iter().take(WRAPPED_ARTISTS).map(|a| (artist_key(&a.name), a.ms)).collect();
        // One song by each artist, to look the genre up with.
        let mut songs: HashMap<String, TrackRow> = HashMap::new();
        for s in w.top_songs {
            if let Some(a) = s.track.artists.first() {
                songs.entry(artist_key(&a.name)).or_insert(s.track.clone());
            }
        }
        let rows: Vec<TrackRow> = w.top_artists.iter().take(WRAPPED_ARTISTS).map(|a| TrackRow { artists: vec![EntityRef { uri: a.uri.clone(), name: a.name.clone() }], ..Default::default() }).collect();
        let known = |rows: &[TrackRow]| self.known_facts(&rows.iter().collect::<Vec<_>>()).genres;
        let mut genres = known(&rows);
        if self.settings().recommendation_lookups {
            let missing: Vec<&TrackRow> = artists.iter().filter(|(k, _)| !genres.contains_key(k)).filter_map(|(k, _)| songs.get(k)).take(GENRE_LOOKUPS).collect();
            if !missing.is_empty() {
                stream::iter(missing)
                    .for_each_concurrent(PARALLEL, |t| async move {
                        if let Some(album) = self.find_song(&t.title, artist_of(t)).await.and_then(|s| s.album_id) {
                            self.look_up_genre(artist_of(t), album).await;
                        }
                    })
                    .await;
                genres = known(&rows);
            }
            self.fetch_tags_later(w.top_artists.iter().take(TAG_LOOKUPS).map(|a| a.name.clone()).collect());
        }
        genre_shares(&artists, &genres)
    }

    // ---------- New songs ----------

    /// Popular songs by artists similar to the ones in the taste.
    async fn discover(&self, taste: &Taste, names: &HashMap<String, String>) -> Vec<(Candidate, lookup::Song)> {
        let liked: Vec<String> = taste.top_artists(EXPLORE).into_iter().filter_map(|k| names.get(&k).cloned()).collect();
        let similar: Vec<(String, Vec<lookup::Artist>)> = stream::iter(liked).map(|a| async move { (a.clone(), self.similar_artists(&a).await) }).buffered(PARALLEL).collect().await;
        let mut seen = HashSet::new();
        let mut artists: Vec<(lookup::Artist, String, f64)> = vec![];
        for (from, list) in similar {
            for (i, a) in list.into_iter().take(SIMILAR_EACH).enumerate() {
                if seen.insert(a.id) {
                    // Deezer lists the closest first.
                    artists.push((a, from.clone(), 1.0 - i as f64 * 0.08));
                }
            }
        }
        let found: Vec<Vec<(Candidate, lookup::Song)>> = stream::iter(artists)
            .map(|(a, from, close)| async move {
                let songs = self.cached(&format!("rec:top:{}", a.id), TTL_ARTISTS, || self.lookup.top_songs(a.id)).await.unwrap_or_default();
                songs
                    .into_iter()
                    .filter(|s| artist_key(&s.artist) == artist_key(&a.name))
                    .map(|s| {
                        let row = TrackRow {
                            title: s.title.clone(),
                            artists: vec![EntityRef { uri: String::new(), name: s.artist.clone() }],
                            duration_ms: s.duration_ms,
                            playable: true,
                            ..Default::default()
                        };
                        (Candidate { row, owned: false, similar_to: Some((from.clone(), close)) }, s)
                    })
                    .collect()
            })
            .buffered(PARALLEL)
            .collect()
            .await;
        found.into_iter().flatten().collect()
    }

    /// The same song on Spotify, so it can be played.
    async fn on_spotify(&self, t: &TrackRow) -> Option<TrackRow> {
        let (title, artist, key) = (t.title.as_str(), artist_of(t), row_key(t));
        let wanted = key.clone();
        self.cached(&format!("rec:found:{key}"), TTL_FOUND, || async move {
            let found = self.web.find_tracks(title, artist).await?;
            Ok(found.into_iter().find(|f| f.playable && row_key(f) == wanted))
        })
        .await
        .ok()
        .flatten()
    }

    /// Every song of the Spotify playlist or album that's active. None when it
    /// can't be read in full; empty when there's nothing to read (an Echoes
    /// playlist comes whole with the request).
    async fn active_list(&self, uri: Option<&str>) -> Option<Vec<TrackRow>> {
        let uri = uri.unwrap_or("");
        if uri == LIKED_SONGS_URI || uri.starts_with("spotify:playlist:") {
            let page = self.playlist(uri).await.ok()?;
            return (page.source == Source::Spotify).then_some(page.tracks);
        }
        if uri.starts_with("spotify:album:") {
            return self.album(uri).await.ok().filter(|a| a.source == Source::Spotify).map(|a| a.tracks);
        }
        Some(vec![])
    }

    // ---------- All together ----------

    pub async fn recommend(&self, req: Request) -> Recommendations {
        let limit = req.limit.clamp(1, MAX_LIMIT);
        let account = crate::account::active();
        let mut notes = vec![];

        // The active playlist, whole, whatever the frontend had loaded of it.
        let mut playlist = req.seeds.clone();
        match self.active_list(req.context_uri.as_deref()).await {
            Some(tracks) => playlist.extend(tracks),
            // It played to its end here, so all of it has been seen.
            None if req.only_new => playlist.extend(self.playlist(req.context_uri.as_deref().unwrap_or("")).await.map(|p| p.tracks).unwrap_or_default()),
            // Without knowing all of it, a song could be repeated: rather nothing.
            None => {
                notes.push("Echoes couldn't read this whole playlist from Spotify, so it can't tell which songs are new to it.".into());
                return Recommendations { songs: vec![], notes };
            }
        }

        // Never: the playlist, the queue, what plays now, recent plays, dislikes.
        let mut never = Exclusions::default();
        playlist.iter().chain(&req.avoid).for_each(|t| never.add(t));
        if let Some(uri) = req.playing_uri.as_deref() {
            let tracks = match self.active_list(Some(uri)).await {
                Some(t) => t,
                // Spotify doesn't let apps read this one: leave out what has been seen of it.
                None => self.playlist(uri).await.map(|p| p.tracks).unwrap_or_default(),
            };
            tracks.iter().for_each(|t| never.add(t));
        }
        req.disliked.iter().chain(&req.recent).for_each(|u| never.add_uri(u));
        if let Some(s) = self.app.try_state::<SoloistService>().and_then(|s| s.snapshot()) {
            let queued = s.queue.iter().filter(|q| q.source != "autoplay").chain(s.history.iter()).map(|q| &q.track);
            for t in s.track.iter().chain(queued) {
                never.add_uri(&t.uri);
                never.add(&TrackRow {
                    uri: t.uri.clone(),
                    title: t.title.clone(),
                    artists: t.artists.iter().map(|a| EntityRef { uri: a.uri.clone(), name: a.name.clone() }).collect(),
                    ..Default::default()
                });
            }
        }

        // Your library, once each, with how much you like each song.
        let (liked, from_playlists, followed) = self.spotify_library();
        if req.only_new {
            req.favorites.iter().chain(&req.library).chain(&liked).chain(&from_playlists).chain(&followed).for_each(|t| never.add(t));
        }
        // What Spotify says you play most, on every device: a strong hint of your taste.
        let top_songs: Vec<TrackRow> = super::TOP_RANGES.iter().flat_map(|r| self.cached_top(r).tracks).collect();
        let mut library: HashMap<String, (TrackRow, f64)> = HashMap::new();
        {
            let h = self.observed.lock().unwrap();
            h.observed.recent_rows().iter().for_each(|t| never.add(t));
            let played = h.observed.tracks.values().filter(|t| h.observed.plays_of(&t.uri) > 0).cloned().collect::<Vec<_>>();
            let sources = [(req.favorites.clone(), 2.0), (liked, 1.5), (req.library.clone(), 1.0), (from_playlists, 0.7), (played, 0.0), (top_songs, 1.6)];
            for (songs, weight) in sources {
                for mut t in songs.into_iter().filter(|t| t.uri.starts_with("spotify:track:")) {
                    t.your_plays = h.observed.plays_of(&t.uri);
                    let plays = 1.2 * f64::from(t.your_plays).ln_1p();
                    library.entry(row_key(&t)).and_modify(|e| e.1 = e.1.max(weight + plays)).or_insert((t, weight + plays));
                }
            }
        }
        let disliked: HashSet<&str> = req.disliked.iter().map(String::as_str).collect();
        library.retain(|_, (t, _)| !disliked.contains(t.uri.as_str()));

        // The taste: the playlist's, with a little of yours; or all yours.
        let mut songs: Vec<(TrackRow, f64)> = library.values().cloned().collect();
        songs.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.uri.cmp(&b.0.uri)));
        songs.truncate(MAX_TASTE);
        let seeds = spread(&playlist, MAX_SEEDS);
        if !seeds.is_empty() {
            let total: f64 = songs.iter().map(|(_, w)| w).sum::<f64>().max(1.0);
            let share = 0.25 * seeds.len() as f64 / total;
            songs.iter_mut().for_each(|(_, w)| *w *= share);
            songs.extend(seeds.iter().map(|t| (t.clone(), 1.0)));
        }
        if songs.is_empty() {
            notes.push("Play some music or connect Spotify, and recommendations show up here.".into());
            return Recommendations { songs: vec![], notes };
        }

        let lookups = self.settings().recommendation_lookups;
        let names: HashMap<String, String> = songs.iter().flat_map(|(t, _)| &t.artists).map(|a| (artist_key(&a.name), a.name.clone())).collect();
        let song_rows: Vec<&TrackRow> = songs.iter().map(|(t, _)| t).collect();
        let mut taste = Taste::build(&songs, &self.known_facts(&song_rows));

        let mut ids: HashMap<String, lookup::Song> = HashMap::new();
        let mut candidates: Vec<Candidate> = {
            let mut own: Vec<&TrackRow> = library.values().map(|(t, _)| t).filter(|t| !never.blocks(t)).collect();
            own.sort_by(|a, b| a.uri.cmp(&b.uri));
            spread(&own, MAX_OWN).into_iter().map(|t| Candidate { row: t.clone(), owned: true, similar_to: None }).collect()
        };
        // New songs need Spotify to be found and played.
        if lookups && self.web_ready() {
            for (c, s) in self.discover(&taste, &names).await {
                let key = row_key(&c.row);
                if !library.contains_key(&key) {
                    ids.insert(key, s);
                    candidates.push(c);
                }
            }
        }

        let day = chrono::Local::now().date_naive().to_string();
        let everything = |c: &[Candidate]| -> Facts { self.known_facts(&c.iter().map(|c| &c.row).chain(song_rows.iter().copied()).collect::<Vec<_>>()) };
        let mut facts = everything(&candidates);
        if lookups {
            // A first round finds who's in the running; look up what's missing about those.
            let first = engine::rank(&candidates, &taste, &facts, &never, &day, limit * 2);
            let wanting: Vec<TrackRow> = spread(&seeds, SEED_TEMPOS).into_iter().chain(first.iter().map(|s| s.candidate.row.clone())).take(SEED_TEMPOS + TEMPO_LOOKUPS).collect();
            let genreless: Vec<(String, u64)> = first
                .iter()
                .map(|s| artist_of(&s.candidate.row).to_string())
                .filter(|a| !facts.genres.contains_key(&artist_key(a)))
                .collect::<HashSet<_>>()
                .into_iter()
                .filter_map(|a| ids.values().find(|s| s.artist == a).and_then(|s| s.album_id).map(|id| (a, id)))
                .take(GENRE_LOOKUPS)
                .collect();
            let ids = &ids;
            let tempos = stream::iter(wanting).map(|t| async move { self.look_up_tempo(&t, ids.get(&row_key(&t)).map(|s| s.id)).await }).buffer_unordered(PARALLEL).collect::<Vec<_>>();
            let genres = stream::iter(genreless).map(|(a, id)| async move { self.look_up_genre(&a, id).await }).buffer_unordered(PARALLEL).collect::<Vec<_>>();
            tokio::join!(tempos, genres);
            facts = everything(&candidates);
            taste = Taste::build(&songs, &facts);
            let later = taste.top_artists(TAG_LOOKUPS).into_iter().filter_map(|k| names.get(&k).cloned()).chain(first.iter().map(|s| artist_of(&s.candidate.row).to_string())).collect();
            self.fetch_tags_later(later);
        }

        // More than needed: some new songs won't be on Spotify.
        let ranked = engine::rank(&candidates, &taste, &facts, &never, &day, limit * 2);
        let mut found = stream::iter(ranked)
            .map(|s| async move {
                let row = if s.candidate.row.uri.is_empty() { self.on_spotify(&s.candidate.row).await } else { Some(s.candidate.row.clone()) };
                row.map(|track| Recommendation { track, reason: s.reason, is_new: !s.candidate.owned })
            })
            .buffered(PARALLEL);
        let mut out: Vec<Recommendation> = vec![];
        while let Some(r) = found.next().await {
            // The last word, now that the song's link is known.
            if let Some(r) = r.filter(|r| !never.blocks(&r.track) && !out.iter().any(|o| o.track.uri == r.track.uri)) {
                out.push(r);
            }
            if out.len() == limit {
                break;
            }
        }
        if crate::account::active() != account {
            return Recommendations::default();
        }
        if !lookups {
            notes.push("Only from your own library: looking up new music is off in Settings.".into());
        } else if !self.web_ready() {
            notes.push("Connect Spotify in Settings to also get new songs.".into());
        }
        Recommendations { songs: out, notes }
    }
}

/// Songs for you, or for a playlist; never one that's in it, queued or just played.
#[tauri::command]
pub async fn recommend_songs(svc: State<'_, MetadataService>, request: Request) -> Result<Recommendations, String> {
    Ok(svc.recommend(request).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_long_playlist_is_sampled_from_start_to_end() {
        let all: Vec<usize> = (0..1000).collect();
        let s = spread(&all, 10);
        assert_eq!((s.len(), s[0], s[9]), (10, 0, 900));
        assert_eq!(spread(&all[..3], 10), [0, 1, 2]);
    }

    #[test]
    fn genres_are_weighed_by_listening_time() {
        let genres = HashMap::from([
            ("a".to_string(), vec![("dubstep".to_string(), 1.0), ("bass".to_string(), 0.5)]),
            ("b".to_string(), vec![("bass".to_string(), 0.5)]),
        ]);
        let shares = genre_shares(&[("a".into(), 300), ("b".into(), 100), ("unknown".into(), 9_000)], &genres);
        assert_eq!(shares, [GenreShare { name: "bass".into(), share: 0.5 }, GenreShare { name: "dubstep".into(), share: 0.5 }]);
        assert!(genre_shares(&[("unknown".into(), 5)], &genres).is_empty());
    }

    #[test]
    fn a_request_may_leave_things_out() {
        let r: Request = serde_json::from_str(r#"{"contextUri":"spotify:playlist:p","limit":5}"#).unwrap();
        assert!(r.seeds.is_empty() && r.limit == 5);
    }
}
