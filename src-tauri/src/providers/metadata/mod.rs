//! MetadataProvider: playlists, albums, artists and tracks for the pages.
//!
//! Kept apart from playback on purpose: Soloist only plays, this module only
//! describes. Sources, best first:
//!
//! 1. `spotify_web`: the official Spotify Web API, after the user connects
//!    their own Spotify app (optional).
//! 2. `observed`: everything seen through Soloist while playing (always on,
//!    no login).
//!    `listens` keeps when you listened to what, for your numbers.
//! 3. `wikipedia`: artist biographies (optional setting; sends artist names).
//! 4. `lrclib`: song lyrics, time-synced where available.
//! 5. `kworb`: monthly listeners from kworb.net's daily chart (top ~27,500 artists).
//!
//! Everything goes through `cache` (memory + disk) so pages open instantly and
//! Spotify isn't asked twice. Fields no source has stay empty (typed
//! fallbacks), and each page carries `notes` that say why.

pub mod cache;
pub mod kworb;
pub mod listens;
pub mod lrclib;
pub mod model;
pub mod motion;
pub mod observed;
pub mod picks;
pub mod recommend;
pub mod releases;
pub mod spotify_web;
pub mod wikipedia;

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};

use self::cache::{Cache, Hit};
use self::listens::{Log, Period, Wall, Wrapped};
use self::model::*;
use self::observed::Observed;
use self::spotify_web::SpotifyWeb;
use crate::providers::playback::{PlaybackSnapshot, Track};

const USER_AGENT: &str = concat!("EchoesMusic/", env!("CARGO_PKG_VERSION"), " (desktop music player)");
const OBSERVED_FILE: &str = "observed.json";
const SETTINGS_FILE: &str = "metadata-settings.json";
const SAVE_EVERY: Duration = Duration::from_secs(10);
/// Sent when a page was refreshed in the background: `{ "scope": <uri or "playlists"> }`.
pub const EVENT_UPDATED: &str = "metadata://updated";

// After these, a cached copy is still shown at once, and refreshed quietly.
const TTL_LIBRARY: Duration = Duration::from_secs(10 * 60);
const TTL_ARTIST: Duration = Duration::from_secs(24 * 3600);
const TTL_ALBUM: Duration = Duration::from_secs(7 * 24 * 3600);
const TTL_BIO: Duration = Duration::from_secs(30 * 24 * 3600);
const TTL_LYRICS: Duration = Duration::from_secs(30 * 24 * 3600);
/// A song LRCLIB didn't have is asked about again after this.
const TTL_LYRICS_MISS: Duration = Duration::from_secs(3 * 24 * 3600);
/// Spotify works out top artists and songs about once a day.
const TTL_TOP: Duration = Duration::from_secs(12 * 3600);
const TTL_FOLLOWS: Duration = Duration::from_secs(6 * 3600);
const TTL_SAVED_ALBUMS: Duration = Duration::from_secs(3600);
/// Spotify's periods for top lists.
const TOP_RANGES: [&str; 3] = ["short", "medium", "long"];
/// The library (playlists and their songs) is fetched ahead this often.
const PREFETCH_EVERY: Duration = Duration::from_secs(30 * 60);
/// A pause between prefetched pages, to stay well inside Spotify's rate limits.
const PREFETCH_GAP: Duration = Duration::from_millis(350);
/// Album pages fetched at once (artist pages need every album's songs).
const PARALLEL_ALBUMS: usize = 6;

/// Songs and artists on Echoes Wrapped's leaderboards.
const WRAPPED_TOP: usize = 10;

const NOTE_CONNECT: &str = "Connect Spotify in Settings to see the full list. For now this shows what has played in Echoes Music.";
const NOTE_LISTENERS: &str = "Global play counts aren't offered to apps by Spotify.";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct MetadataSettings {
    /// Look up artist biographies on Wikipedia (sends artist names to wikipedia.org).
    pub wikipedia_bios: bool,
    /// Look up animated album covers on Apple Music (sends artist and album names to apple.com).
    pub animated_covers: bool,
    /// Look up similar artists, tempo and genres for recommendations (sends artist
    /// names and song titles to deezer.com and musicbrainz.org).
    pub recommendation_lookups: bool,
}

impl Default for MetadataSettings {
    fn default() -> Self {
        Self { wikipedia_bios: true, animated_covers: true, recommendation_lookups: true }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistsResult {
    pub playlists: Vec<PlaylistSummary>,
    pub source: Source,
    pub notes: Vec<String>,
}

/// The listening history Echoes keeps, with the account it belongs to.
#[derive(Default)]
struct History {
    account: Option<String>,
    observed: Observed,
    log: Log,
}

impl History {
    /// Brings the log up to this moment, and "your plays" with it.
    fn catch_up(&mut self) {
        self.log.catch_up(Instant::now());
        for uri in self.log.take_new_plays() {
            *self.observed.plays.entry(uri).or_default() += 1;
        }
    }

    fn wrapped(&mut self, period: Period, back: u32, top: usize) -> Wrapped {
        self.catch_up();
        self.log.wrapped(period, back, chrono::Local::now().date_naive(), top, |uri| self.observed.tracks.get(uri).cloned())
    }
}

pub struct MetadataService {
    app: AppHandle,
    http: reqwest::Client,
    /// Pages and lookups. Spotify pages are keyed per account (`u:<uid>:…`);
    /// public lookups (lyrics, bios, animated covers) are shared.
    cache: Cache,
    web: SpotifyWeb,
    kworb: kworb::Kworb,
    lookup: recommend::lookup::Lookup,
    observed: Arc<Mutex<History>>,
    last_save: Mutex<(Instant, u64)>,
    /// Keys being refreshed in the background (so each is fetched once).
    refreshing: Mutex<HashSet<String>>,
    /// The track and next track prefetched last.
    prefetched: Mutex<(String, String)>,
    /// Wakes the library prefetch loop (sign-in, account switch).
    prefetch_now: tokio::sync::Notify,
}

fn observed_path(app: &AppHandle) -> Option<PathBuf> {
    crate::account::data_dir(app).map(|d| d.join(OBSERVED_FILE))
}

fn load_observed(path: Option<PathBuf>) -> Observed {
    path.and_then(|p| std::fs::read_to_string(p).ok()).and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// Moves the listening history from before 0.2.0 to the active account.
pub fn claim_legacy_history(app: &AppHandle) {
    let (Some(old), Some(new)) = (app.path().app_data_dir().ok().map(|d| d.join(OBSERVED_FILE)), observed_path(app)) else { return };
    if old.is_file() && !new.exists() {
        if let Some(d) = new.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        if std::fs::rename(&old, &new).is_ok() {
            if let Some(svc) = app.try_state::<MetadataService>() {
                svc.load_history();
            }
        }
    }
}

/// `web:album:ID` → the page it belongs to, for the frontend.
fn scope_of(tail: &str) -> String {
    match tail.split(':').collect::<Vec<_>>().as_slice() {
        ["web", "playlists"] => "playlists".into(),
        ["web", "liked"] => LIKED_SONGS_URI.into(),
        ["web", "follows" | "albums"] => "library".into(),
        ["web", kind, id] => format!("spotify:{kind}:{id}"),
        _ => tail.into(),
    }
}

fn is_partial(v: &Value) -> bool {
    v["notes"].as_array().is_some_and(|n| n.iter().any(|x| x.as_str().is_some_and(|s| s.starts_with(spotify_web::PARTIAL_PREFIX))))
}

impl MetadataService {
    pub fn new(app: AppHandle) -> Self {
        let http = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_default();
        let cache_dir = app.path().app_cache_dir().ok().map(|d| d.join("metadata"));
        Self {
            web: SpotifyWeb::new(app.clone(), http.clone()),
            kworb: kworb::Kworb::new(http.clone(), cache_dir.clone()),
            lookup: recommend::lookup::Lookup::new(http.clone()),
            cache: Cache::new(cache_dir),
            http,
            observed: Arc::new(Mutex::new(History::default())),
            last_save: Mutex::new((Instant::now(), 0)),
            refreshing: Mutex::default(),
            prefetched: Mutex::default(),
            prefetch_now: tokio::sync::Notify::new(),
            app,
        }
    }

    fn settings_path(&self) -> Option<PathBuf> {
        self.app.path().app_config_dir().ok().map(|d| d.join(SETTINGS_FILE))
    }

    pub fn settings(&self) -> MetadataSettings {
        self.settings_path()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    pub fn save_settings(&self, s: &MetadataSettings) -> Result<(), String> {
        let path = self.settings_path().ok_or("No config folder.")?;
        if let Some(d) = path.parent() {
            std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
        }
        std::fs::write(path, serde_json::to_string_pretty(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
    }

    // ---------- Accounts ----------

    /// The active account changed: forget everything in memory that was the
    /// previous account's, and load this one's history.
    pub fn switch_account(&self) {
        self.flush();
        self.web.forget_session();
        self.cache.forget_memory();
        *self.prefetched.lock().unwrap() = Default::default();
        self.load_history();
        self.prefetch_now.notify_one();
    }

    fn load_history(&self) {
        let account = crate::account::active();
        let mut history = History { account, ..Default::default() };
        if history.account.is_some() {
            let mut observed = load_observed(observed_path(&self.app));
            history.log = Log::open(crate::account::data_dir(&self.app).map(|d| d.join(listens::FILE)), || observed.earlier(), Wall::now());
            observed.plays = history.log.plays();
            history.observed = observed;
        }
        *self.observed.lock().unwrap() = history;
    }

    /// A cache key for the active account's Spotify data.
    fn user_key(&self, tail: &str) -> Option<String> {
        crate::account::active().map(|uid| format!("u:{uid}:{tail}"))
    }

    // ---------- Observed catalog ----------

    /// Called for every playback snapshot Soloist produces.
    pub fn observe(&self, snapshot: &PlaybackSnapshot) {
        let revision = {
            let mut h = self.observed.lock().unwrap();
            if h.account.is_none() {
                return;
            }
            h.observed.observe(snapshot);
            let song = snapshot.track.as_ref().filter(|t| t.kind == "track" && t.uri.starts_with("spotify:track:")).map(observed::row_from);
            h.log.observe(snapshot, song.as_ref(), Instant::now(), Wall::now());
            h.catch_up();
            h.observed.revision
        };
        let due = {
            let mut last = self.last_save.lock().unwrap();
            let due = last.1 != revision && last.0.elapsed() >= SAVE_EVERY;
            if due {
                *last = (Instant::now(), revision);
            }
            due
        };
        if due {
            self.save_observed_in_background();
        }
        self.prefetch_playing(snapshot);
    }

    /// Soloist's connection went away: whatever played can't be followed any more.
    pub fn playback_gone(&self) {
        let mut h = self.observed.lock().unwrap();
        h.log.stop(Instant::now());
        h.catch_up();
    }

    fn save_observed_in_background(&self) {
        let Some(path) = observed_path(&self.app) else { return };
        let account = crate::account::active();
        let observed = self.observed.clone();
        std::thread::spawn(move || {
            let text = {
                let h = observed.lock().unwrap();
                // The account changed since: this file isn't theirs.
                if h.account != account {
                    return;
                }
                serde_json::to_string(&h.observed)
            };
            if let (Ok(text), Some(dir)) = (text, path.parent()) {
                let _ = std::fs::create_dir_all(dir);
                let tmp = path.with_extension("json.tmp");
                if std::fs::write(&tmp, text).is_ok() {
                    let _ = std::fs::rename(&tmp, &path);
                }
            }
        });
    }

    /// Saves now (on exit and before switching accounts).
    pub fn flush(&self) {
        let mut h = self.observed.lock().unwrap();
        h.log.stop(Instant::now());
        h.catch_up();
        let Some(uid) = h.account.as_deref() else { return };
        let Some(path) = self.app.path().app_data_dir().ok().map(|d| d.join("accounts").join(uid).join(OBSERVED_FILE)) else { return };
        if let Ok(text) = serde_json::to_string(&h.observed) {
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(path, text);
        }
    }

    fn annotate(&self, rows: &mut [TrackRow]) {
        self.observed.lock().unwrap().observed.annotate(rows);
    }

    // ---------- Spotify pages: disk first, refreshed in the background ----------

    /// Fetches one Spotify page by its cache key (`web:playlist:ID`, …).
    async fn fetch_web(&self, tail: &str) -> Result<Value, String> {
        let parts: Vec<&str> = tail.split(':').collect();
        let value = match parts.as_slice() {
            ["web", "playlists"] => serde_json::to_value(self.web.playlists().await?),
            ["web", "liked"] => serde_json::to_value(self.web.liked_songs().await?),
            ["web", "playlist", id] => serde_json::to_value(self.web.playlist(id).await?),
            ["web", "album", id] => serde_json::to_value(self.web.album(id).await?),
            ["web", "top", range] if TOP_RANGES.contains(range) => serde_json::to_value(self.web.top(range).await?),
            ["web", "follows"] => serde_json::to_value(self.web.followed_artists().await?),
            ["web", "albums"] => serde_json::to_value(self.web.saved_albums().await?),
            ["web", "face", id] => serde_json::to_value(self.web.artist_summary(id).await?),
            ["web", "track", id] => serde_json::to_value(self.web.track(id).await?),
            ["web", "artist", id] => {
                let mut page = self.web.artist(id).await?;
                self.tidy_releases(&mut page).await;
                serde_json::to_value(page)
            }
            _ => return Err(format!("Unknown page {tail}.")),
        };
        value.map_err(|e| e.to_string())
    }

    /// Fetches `tail` now and stores it (unless it came back partial).
    async fn fetch_and_store(&self, tail: &str) -> Result<Value, String> {
        let key = self.user_key(tail).ok_or("No Echoes account is signed in.")?;
        let value = self.fetch_web(tail).await?;
        if crate::account::active().is_some_and(|uid| key.starts_with(&format!("u:{uid}:"))) && !is_partial(&value) {
            self.cache.put(&key, &value);
        }
        Ok(value)
    }

    /// A Spotify page from the disk cache when there is one (stale or not),
    /// refreshed quietly in the background when it's older than `ttl`.
    async fn web_page<T: serde::de::DeserializeOwned>(&self, tail: &str, ttl: Duration) -> Result<T, String> {
        let key = self.user_key(tail).ok_or("No Echoes account is signed in.")?;
        let value = match self.cache.get::<Value>(&key, ttl) {
            Hit::Fresh(v) => v,
            Hit::Stale(v) => {
                self.refresh_in_background(tail);
                v
            }
            Hit::Miss => self.fetch_and_store(tail).await?,
        };
        serde_json::from_value(value).map_err(|e| e.to_string())
    }

    /// Whether `tail` is missing or older than `ttl` in the cache.
    fn needs_fetch(&self, tail: &str, ttl: Duration) -> bool {
        self.user_key(tail).is_some_and(|k| !matches!(self.cache.get::<Value>(&k, ttl), Hit::Fresh(_)))
    }

    /// Refreshes `tail`, and tells the frontend when it changed.
    async fn refresh(&self, tail: &str) -> Result<(), String> {
        let Some(key) = self.user_key(tail) else { return Ok(()) };
        if !self.refreshing.lock().unwrap().insert(key.clone()) {
            return Ok(()); // already on its way
        }
        let before = match self.cache.get::<Value>(&key, Duration::ZERO) {
            Hit::Fresh(v) | Hit::Stale(v) => Some(v),
            Hit::Miss => None,
        };
        let result = self.fetch_and_store(tail).await;
        self.refreshing.lock().unwrap().remove(&key);
        let value = result?;
        if before.as_ref() != Some(&value) {
            let _ = self.app.emit(EVENT_UPDATED, serde_json::json!({ "scope": scope_of(tail) }));
        }
        Ok(())
    }

    fn refresh_in_background(&self, tail: &str) {
        let app = self.app.clone();
        let tail = tail.to_string();
        tauri::async_runtime::spawn(async move {
            let svc = app.state::<MetadataService>();
            let _ = svc.refresh(&tail).await;
        });
    }

    /// Artist pages: drop singles that are just songs from an album or EP,
    /// and tell EPs apart from singles. Needs each album's and EP's songs,
    /// which are cached as album pages (so those open instantly too).
    async fn tidy_releases(&self, page: &mut ArtistPage) {
        releases::mark_eps(&mut page.singles);
        if page.singles.is_empty() {
            return;
        }
        let collections: Vec<String> = page
            .albums
            .iter()
            .chain(page.singles.iter().filter(|a| a.album_type.as_deref() == Some(releases::EP)))
            .filter_map(|a| a.uri.strip_prefix("spotify:album:").map(String::from))
            .collect();
        let tracks: Vec<Vec<String>> = stream::iter(collections)
            .map(|id| async move {
                self.web_page::<AlbumPage>(&format!("web:album:{id}"), TTL_ALBUM)
                    .await
                    .map(|p| p.tracks.into_iter().map(|t| t.title).collect())
                    .unwrap_or_default()
            })
            .buffer_unordered(PARALLEL_ALBUMS)
            .collect()
            .await;
        let titles: Vec<String> = tracks.into_iter().flatten().collect();
        releases::drop_album_singles(&mut page.singles, &titles);
        releases::dedupe(&mut page.albums);
        releases::dedupe(&mut page.singles);
    }

    fn web_ready(&self) -> bool {
        crate::account::active().is_some() && self.web.signed_in()
    }

    // ---------- Prefetch ----------

    /// Runs for as long as Echoes does: keeps the library's playlists on disk
    /// so they open instantly. Wakes every half hour, and on sign-in.
    pub async fn prefetch_loop(app: AppHandle) {
        loop {
            {
                let svc = app.state::<MetadataService>();
                svc.prefetch_library().await;
            }
            let svc = app.state::<MetadataService>();
            let _ = tokio::time::timeout(PREFETCH_EVERY, svc.prefetch_now.notified()).await;
        }
    }

    async fn prefetch_library(&self) {
        let account = crate::account::active();
        let still_here = || crate::account::active() == account;
        if self.web_ready() {
            if self.needs_fetch("web:playlists", TTL_LIBRARY) {
                let _ = self.refresh("web:playlists").await;
            }
            self.import_recent_plays().await;
            let extras = TOP_RANGES.iter().map(|r| (format!("web:top:{r}"), TTL_TOP, Some(spotify_web::SCOPE_TOP)));
            let extras = extras.chain([("web:follows".to_string(), TTL_FOLLOWS, Some(spotify_web::SCOPE_FOLLOWS)), ("web:albums".to_string(), TTL_SAVED_ALBUMS, None)]);
            for (tail, ttl, scope) in extras {
                if !still_here() || !self.web_ready() {
                    return;
                }
                let allowed = match scope {
                    Some(s) => self.web.ensure_allowed(s).await.is_ok(),
                    None => true,
                };
                if allowed && self.needs_fetch(&tail, ttl) {
                    let _ = self.refresh(&tail).await;
                    tokio::time::sleep(PREFETCH_GAP).await;
                }
            }
            let lists: Vec<PlaylistSummary> = self.web_page("web:playlists", Duration::MAX).await.unwrap_or_default();
            for p in lists {
                if !still_here() || !self.web_ready() {
                    return;
                }
                let tail = if p.uri == LIKED_SONGS_URI {
                    "web:liked".to_string()
                } else if let Some(id) = p.uri.strip_prefix("spotify:playlist:") {
                    format!("web:playlist:{id}")
                } else {
                    continue;
                };
                if self.needs_fetch(&tail, TTL_LIBRARY) {
                    let _ = self.refresh(&tail).await;
                    tokio::time::sleep(PREFETCH_GAP).await;
                }
            }
        }
        // Kworb's chart is the same for everyone; one walk a day keeps it on disk.
        let _ = self.kworb.lookup("0000000000000000000000").await;
    }

    /// Adds songs played on the user's other devices to the listening log.
    async fn import_recent_plays(&self) {
        let (account, after) = {
            let h = self.observed.lock().unwrap();
            (h.account.clone(), h.log.last_import())
        };
        let Ok(plays) = self.web.recently_played(after).await else { return };
        let mut h = self.observed.lock().unwrap();
        if h.account == account && account.is_some() && h.log.import(plays) > 0 {
            h.catch_up();
        }
    }

    /// When a new song starts: its lyrics, artist, album and animated cover,
    /// and the next song's lyrics and cover, so they're ready when wanted.
    fn prefetch_playing(&self, s: &PlaybackSnapshot) {
        let Some(track) = s.track.clone().filter(|t| t.uri.starts_with("spotify:track:")) else { return };
        let next = s.queue.first().map(|q| q.track.clone()).filter(|t| t.uri.starts_with("spotify:track:"));
        {
            let mut last = self.prefetched.lock().unwrap();
            let key = (track.uri.clone(), next.as_ref().map(|t| t.uri.clone()).unwrap_or_default());
            if *last == key {
                return;
            }
            *last = key;
        }
        let app = self.app.clone();
        tauri::async_runtime::spawn(async move {
            let svc = app.state::<MetadataService>();
            let _ = svc.lyrics(lyrics_query(&track)).await;
            let _ = svc.motion_cover_for(&track).await;
            if let Some(a) = track.artists.first().filter(|a| a.uri.starts_with("spotify:artist:")) {
                let _ = svc.artist(&a.uri, Some(a.name.clone())).await;
                let _ = svc.kworb.lookup(a.uri.trim_start_matches("spotify:artist:")).await;
            }
            if let Some(album) = track.album.as_ref().filter(|a| a.uri.starts_with("spotify:album:")) {
                let _ = svc.album(&album.uri).await;
            }
            if let Some(next) = next {
                let _ = svc.lyrics(lyrics_query(&next)).await;
                let _ = svc.motion_cover_for(&next).await;
            }
        });
    }

    async fn motion_cover_for(&self, t: &Track) -> Option<String> {
        let (artist, album) = (t.artists.first()?, t.album.as_ref()?);
        self.motion_cover(&artist.name, &album.name).await.ok().flatten()
    }

    /// An animated album cover (HLS `.m3u8`) from Apple Music, when it has one.
    pub async fn motion_cover(&self, artist: &str, album: &str) -> Result<Option<String>, String> {
        if !self.settings().animated_covers {
            return Ok(None);
        }
        motion::lookup(&self.http, &self.cache, artist, album).await
    }

    // ---------- Pages ----------

    pub async fn playlists(&self) -> PlaylistsResult {
        let mut notes = vec![];
        if self.web_ready() {
            match self.web_page("web:playlists", TTL_LIBRARY).await {
                Ok(playlists) => return PlaylistsResult { playlists, source: Source::Spotify, notes },
                Err(e) => notes.push(format!("Couldn't load your Spotify playlists: {e}")),
            }
        } else {
            notes.push(NOTE_CONNECT.into());
        }
        let h = self.observed.lock().unwrap();
        let o = &h.observed;
        let mut playlists: Vec<PlaylistSummary> = o
            .playlists
            .values()
            .map(|p| PlaylistSummary {
                uri: p.uri.clone(),
                name: display_name(&p.name),
                description: Some("Seen while playing".into()),
                image: p.image.clone(),
                owner: None,
                track_count: Some(p.tracks.len() as u32),
                is_public: None,
                mine: false,
            })
            .collect();
        playlists.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        PlaylistsResult { playlists, source: Source::Observed, notes }
    }

    pub async fn playlist(&self, uri: &str) -> Result<PlaylistPage, String> {
        let mut notes = vec![];
        if self.web_ready() {
            let result = if uri == LIKED_SONGS_URI {
                self.web_page::<PlaylistPage>("web:liked", TTL_LIBRARY).await
            } else {
                let (_, id) = split_uri(uri).filter(|(k, _)| *k == "playlist").ok_or("Not a playlist link.")?;
                self.web_page::<PlaylistPage>(&format!("web:playlist:{id}"), TTL_LIBRARY).await
            };
            match result {
                Ok(mut page) => {
                    self.annotate(&mut page.tracks);
                    return Ok(page);
                }
                Err(e) => notes.push(format!("Spotify: {e}")),
            }
        } else {
            notes.push(NOTE_CONNECT.into());
        }
        let h = self.observed.lock().unwrap();
        let o = &h.observed;
        let p = o.playlists.get(uri).ok_or_else(|| {
            if self.web_ready() { notes.join(" ") } else { "This playlist hasn't played in Echoes Music yet. Connect Spotify to open any playlist.".into() }
        })?;
        Ok(PlaylistPage {
            playlist: PlaylistSummary {
                uri: p.uri.clone(),
                name: display_name(&p.name),
                description: None,
                image: p.image.clone(),
                owner: None,
                track_count: Some(p.tracks.len() as u32),
                is_public: None,
                mine: false,
            },
            tracks: o.rows(&p.tracks),
            playable_context: true,
            source: Source::Observed,
            notes,
        })
    }

    pub async fn album(&self, uri: &str) -> Result<AlbumPage, String> {
        let (_, id) = split_uri(uri).filter(|(k, _)| *k == "album").ok_or("Not an album link.")?;
        let mut notes = vec![];
        if self.web_ready() {
            match self.web_page::<AlbumPage>(&format!("web:album:{id}"), TTL_ALBUM).await {
                Ok(mut page) => {
                    self.annotate(&mut page.tracks);
                    page.notes.push(NOTE_LISTENERS.into());
                    return Ok(page);
                }
                Err(e) => notes.push(format!("Spotify: {e}")),
            }
        } else {
            notes.push(NOTE_CONNECT.into());
        }
        let h = self.observed.lock().unwrap();
        let o = &h.observed;
        let a = o.albums.get(uri).ok_or("This album hasn't played in Echoes Music yet. Connect Spotify to open any album.")?;
        Ok(AlbumPage {
            album: AlbumSummary {
                uri: a.uri.clone(),
                name: a.name.clone(),
                album_type: None,
                image: a.image.clone(),
                release_date: None,
                artists: a.artists.clone(),
                total_tracks: None,
            },
            label: None,
            total_tracks: None,
            copyrights: vec![],
            tracks: o.rows(&a.tracks),
            source: Source::Observed,
            notes,
        })
    }

    pub async fn track(&self, uri: &str) -> Result<TrackPage, String> {
        let (_, id) = split_uri(uri).filter(|(k, _)| *k == "track").ok_or("Not a track link.")?;
        let mut notes = vec![];
        if self.web_ready() {
            match self.web_page::<TrackRow>(&format!("web:track:{id}"), TTL_ALBUM).await {
                Ok(mut track) => {
                    track.your_plays = self.observed.lock().unwrap().observed.plays_of(&track.uri);
                    let album = match track.album.as_ref() {
                        Some(a) => self.album(&a.uri).await.ok(),
                        None => None,
                    };
                    return Ok(TrackPage { track, album, source: Source::Spotify, notes });
                }
                Err(e) => notes.push(format!("Spotify: {e}")),
            }
        }
        let (track, album_uri) = {
            let h = self.observed.lock().unwrap();
        let o = &h.observed;
            let row = o.rows(&[uri.to_string()]).pop().ok_or("This song hasn't played in Echoes Music yet.")?;
            let album_uri = row.album.as_ref().map(|a| a.uri.clone());
            (row, album_uri)
        };
        let album = match album_uri {
            Some(a) => self.album(&a).await.ok(),
            None => None,
        };
        Ok(TrackPage { track, album, source: Source::Observed, notes })
    }

    /// Shared (not per-account) lookups: fresh → value; otherwise fetch; on failure, stale.
    async fn cached<T, F, Fut>(&self, key: &str, ttl: Duration, fetch: F) -> Result<T, String>
    where
        T: Serialize + serde::de::DeserializeOwned + Clone,
        F: FnOnce() -> Fut,
        Fut: std::future::Future<Output = Result<T, String>>,
    {
        let stale = match self.cache.get::<T>(key, ttl) {
            Hit::Fresh(v) => return Ok(v),
            Hit::Stale(v) => Some(v),
            Hit::Miss => None,
        };
        match fetch().await {
            Ok(v) => {
                self.cache.put(key, &v);
                Ok(v)
            }
            Err(e) => stale.ok_or(e),
        }
    }

    async fn bio(&self, name: &str) -> Option<(Bio, Option<String>)> {
        if name.trim().is_empty() || !self.settings().wikipedia_bios {
            return None;
        }
        let key: String = format!("wiki:{}", name.to_lowercase());
        self.cached(&key, TTL_BIO, || async {
            // A miss is cached too, so unknown artists aren't looked up again.
            wikipedia::lookup(&self.http, name).await
        })
        .await
        .ok()
        .flatten()
    }

    /// `name_hint` lets an artist page open even before anything is known.
    pub async fn artist(&self, uri: &str, name_hint: Option<String>) -> Result<ArtistPage, String> {
        let (_, id) = split_uri(uri).filter(|(k, _)| *k == "artist").ok_or("Not an artist link.")?;
        let mut notes = vec![];
        let mut page = None;
        if self.web_ready() {
            match self.web_page::<ArtistPage>(&format!("web:artist:{id}"), TTL_ARTIST).await {
                Ok(p) => page = Some(p),
                Err(e) => notes.push(format!("Spotify: {e}")),
            }
        } else {
            notes.push(NOTE_CONNECT.into());
        }

        let mut page = match page {
            Some(p) => p,
            None => self.observed_artist(uri, name_hint),
        };
        self.annotate(&mut page.top_tracks);
        if page.source == Source::Spotify && page.top_tracks.is_empty() {
            // Fall back to your own most-played songs by this artist.
            page.top_tracks = self.observed_artist(uri, None).top_tracks;
        }

        if let Some((bio, image)) = self.bio(&page.name).await {
            if page.image.is_none() {
                page.image = image.clone();
            }
            if page.banner.is_none() {
                page.banner = image;
            }
            page.bio = Some(bio);
        }
        page.notes.extend(notes);
        page.notes.push(NOTE_LISTENERS.into());
        Ok(page)
    }

    fn observed_artist(&self, uri: &str, name_hint: Option<String>) -> ArtistPage {
        let h = self.observed.lock().unwrap();
        let o = &h.observed;
        let c = o.artists.get(uri);
        let mut top = c.map(|c| o.rows(&c.tracks)).unwrap_or_default();
        top.sort_by(|a, b| b.your_plays.cmp(&a.your_plays));
        top.truncate(10);
        let albums: Vec<AlbumSummary> = c
            .map(|c| {
                c.albums
                    .iter()
                    .filter_map(|a| o.albums.get(a))
                    .map(|a| AlbumSummary {
                        uri: a.uri.clone(),
                        name: a.name.clone(),
                        album_type: None,
                        image: a.image.clone(),
                        release_date: None,
                        artists: a.artists.clone(),
                        total_tracks: None,
                    })
                    .collect()
            })
            .unwrap_or_default();
        let image = albums.first().and_then(|a| a.image.clone());
        ArtistPage {
            uri: uri.to_string(),
            name: c.map(|c| c.name.clone()).filter(|n| !n.is_empty()).or(name_hint).unwrap_or_else(|| "Artist".into()),
            image: None,
            banner: image,
            monthly_listeners: None,
            followers: None,
            genres: vec![],
            bio: None,
            top_tracks: top,
            albums,
            singles: vec![],
            source: Source::Observed,
            notes: vec![],
        }
    }

    // ---------- Lyrics & stats ----------

    pub async fn lyrics(&self, q: lrclib::LyricsQuery) -> Result<lrclib::Lyrics, String> {
        // v2: lines carry word times (older cached copies may hold raw <mm:ss> tags).
        let key = format!("lrc2:{}", q.uri);
        let miss_key = format!("lrc-miss:{}", q.uri);
        let stale = match self.cache.get::<lrclib::Lyrics>(&key, TTL_LYRICS) {
            Hit::Fresh(v) => return Ok(v),
            Hit::Stale(v) => Some(v),
            Hit::Miss => None,
        };
        if stale.is_none() {
            if let Hit::Fresh(v) = self.cache.get::<lrclib::Lyrics>(&miss_key, TTL_LYRICS_MISS) {
                return Ok(v);
            }
        }
        match lrclib::fetch(&self.http, &q).await {
            Ok(Some(l)) => {
                self.cache.put(&key, &l);
                Ok(l)
            }
            Ok(None) => {
                let none = lrclib::Lyrics::none();
                self.cache.put(&miss_key, &none);
                Ok(none)
            }
            Err(e) => stale.ok_or(e),
        }
    }

    pub fn profile_stats(&self) -> ProfileStats {
        self.stats(&mut self.observed.lock().unwrap(), 10)
    }

    /// The "all time" numbers of Echoes Wrapped, so every page shows the same ones.
    fn stats(&self, h: &mut History, top: usize) -> ProfileStats {
        let w = h.wrapped(Period::All, 0, top);
        ProfileStats {
            total_plays: w.plays,
            tracks_played: w.songs,
            listening_ms: w.listening_ms,
            streak_days: w.current_streak.days,
            plays_today: h.log.plays_on(chrono::Local::now().date_naive()),
            top_tracks: w.top_songs.into_iter().map(|s| s.track).collect(),
            top_artists: w.top_artists,
        }
    }

    /// Echoes Wrapped for a period. Pictures of artists come from the cache;
    /// `artist_images` looks up the rest.
    pub fn wrapped(&self, period: Period, back: u32) -> Wrapped {
        let mut w = self.observed.lock().unwrap().wrapped(period, back, WRAPPED_TOP);
        for a in w.top_artists.iter_mut().chain(w.artist_streak.as_mut().map(|s| &mut s.artist)) {
            a.image = self.cached_artist_image(&a.uri).or(a.image.take());
        }
        w
    }

    /// `known` → the picture; None → not known yet.
    fn cached_artist_image(&self, uri: &str) -> Option<String> {
        let (_, id) = split_uri(uri)?;
        let from = |tail: String| {
            self.user_key(&tail).and_then(|k| match self.cache.get::<Value>(&k, Duration::MAX) {
                Hit::Fresh(v) | Hit::Stale(v) => v["image"].as_str().map(String::from),
                Hit::Miss => None,
            })
        };
        from(format!("web:artist:{id}")).or_else(|| from(format!("web:face:{id}")))
    }

    /// Pictures of these artists, asking Spotify for the ones not cached yet.
    pub async fn artist_images(&self, uris: Vec<String>) -> HashMap<String, String> {
        stream::iter(uris.into_iter().take(WRAPPED_TOP * 2))
            .map(|uri| async move {
                let image = match self.cached_artist_image(&uri) {
                    Some(i) => Some(i),
                    None if self.web_ready() => {
                        let (_, id) = split_uri(&uri).filter(|(k, _)| *k == "artist")?;
                        self.web_page::<ArtistSummary>(&format!("web:face:{id}"), TTL_BIO).await.ok().and_then(|a| a.image)
                    }
                    None => None,
                };
                image.map(|i| (uri, i))
            })
            .buffer_unordered(PARALLEL_ALBUMS)
            .filter_map(|x| async move { x })
            .collect()
            .await
    }

    /// Your numbers and what played last, for Home.
    pub fn listening(&self) -> Listening {
        let mut h = self.observed.lock().unwrap();
        Listening { stats: self.stats(&mut h, 0), recent: h.observed.recent_rows() }
    }

    /// Songs and albums for "Picked from your listening": from your liked
    /// songs, your playlists and what has played here, leaning toward the
    /// artists you play most. Nothing is fetched, so Home opens at once.
    pub async fn picks(&self) -> picks::Picks {
        let mut candidates = vec![];
        if self.web_ready() {
            let cached = |tail: &str| {
                self.user_key(tail).and_then(|k| match self.cache.get::<PlaylistPage>(&k, Duration::MAX) {
                    Hit::Fresh(p) | Hit::Stale(p) => Some(p.tracks),
                    Hit::Miss => None,
                })
            };
            candidates.extend(self.cached_top("short").tracks);
            candidates.extend(cached("web:liked").unwrap_or_default());
            let lists: Vec<PlaylistSummary> = self
                .user_key("web:playlists")
                .and_then(|k| match self.cache.get(&k, Duration::MAX) {
                    Hit::Fresh(v) | Hit::Stale(v) => Some(v),
                    Hit::Miss => None,
                })
                .unwrap_or_default();
            for p in lists.iter().filter_map(|p| p.uri.strip_prefix("spotify:playlist:")) {
                candidates.extend(cached(&format!("web:playlist:{p}")).unwrap_or_default());
            }
        }
        let h = self.observed.lock().unwrap();
        candidates.extend(h.observed.tracks.values().cloned());
        h.observed.annotate(&mut candidates);
        picks::pick(candidates, &h.observed.recent, &chrono::Local::now().date_naive().to_string())
    }

    // ---------- More from Spotify: favorites, follows, saved albums ----------

    /// A Spotify page as cached, or empty. Nothing is fetched.
    fn cached_page<T: serde::de::DeserializeOwned + Default>(&self, tail: &str) -> T {
        if !self.web_ready() {
            return T::default();
        }
        self.user_key(tail)
            .and_then(|k| match self.cache.get::<T>(&k, Duration::MAX) {
                Hit::Fresh(v) | Hit::Stale(v) => Some(v),
                Hit::Miss => None,
            })
            .unwrap_or_default()
    }

    fn cached_top(&self, range: &str) -> TopLists {
        self.cached_page(&format!("web:top:{range}"))
    }

    pub async fn spotify_top(&self, range: &str) -> SpotifyTop {
        if !self.web_ready() {
            return SpotifyTop::default();
        }
        match self.web_page::<TopLists>(&format!("web:top:{range}"), TTL_TOP).await {
            Ok(mut lists) => {
                self.annotate(&mut lists.tracks);
                SpotifyTop { connected: true, lists, ..Default::default() }
            }
            Err(e) => SpotifyTop { connected: true, more_to_allow: e == spotify_web::NEEDS_NEW_SIGN_IN || e == spotify_web::FORBIDDEN, error: Some(e), ..Default::default() },
        }
    }

    /// Saved albums and followed artists (each empty when Spotify doesn't give them).
    pub async fn spotify_saved(&self) -> SpotifySaved {
        if !self.web_ready() {
            return SpotifySaved::default();
        }
        let (albums, artists) = tokio::join!(self.web_page("web:albums", TTL_SAVED_ALBUMS), self.web_page("web:follows", TTL_FOLLOWS));
        SpotifySaved { albums: albums.unwrap_or_default(), artists: artists.unwrap_or_default() }
    }

    /// What an artist is to the user. From the cache and the listening log
    /// only, so it's there at once and works offline.
    pub fn artist_and_you(&self, uri: &str) -> ArtistAndYou {
        let by_them = |artists: &[EntityRef]| artists.iter().any(|a| a.uri == uri);
        let rank = TOP_RANGES.iter().find_map(|r| self.cached_top(r).artists.iter().position(|a| a.uri == uri).map(|i| TopRank { rank: i as u32 + 1, range: r.to_string() }));
        let follows = self.cached_page::<Vec<ArtistSummary>>("web:follows").iter().any(|a| a.uri == uri);
        let albums = self.cached_page::<Vec<AlbumSummary>>("web:albums").into_iter().filter(|a| by_them(&a.artists)).collect();
        let (liked, mine, _) = self.spotify_library();
        let mut seen = HashSet::new();
        let mut songs: Vec<TrackRow> = liked.into_iter().chain(mine).filter(|t| by_them(&t.artists) && seen.insert(recommend::engine::row_key(t))).collect();
        let mut h = self.observed.lock().unwrap();
        h.catch_up();
        h.observed.annotate(&mut songs);
        let (plays, ms) = h.log.artist_totals(uri, |u| h.observed.tracks.get(u).cloned());
        songs.sort_by(|a, b| b.your_plays.cmp(&a.your_plays));
        ArtistAndYou { plays, ms, follows, rank, albums, songs }
    }

    // ---------- Search ----------

    /// All of Spotify when it's connected; otherwise what has played here.
    pub async fn search(&self, text: &str, more: usize) -> Result<SearchResults, String> {
        let mut notes = vec![];
        if self.web_ready() {
            match self.web.search(text, more).await {
                Ok(mut r) => {
                    self.annotate(&mut r.tracks);
                    return Ok(r);
                }
                Err(e) if more > 0 => return Err(e),
                Err(e) => notes.push(format!("Spotify search didn't work, so this is only what has played here. {e}")),
            }
        }
        let h = self.observed.lock().unwrap();
        Ok(h.observed.search(text, notes))
    }

    // ---------- Spotify connection ----------

    pub fn web_status(&self) -> WebStatus {
        self.web.status()
    }

    /// Drops the active account's cached Spotify pages (after connecting or disconnecting).
    fn forget_spotify_pages(&self) {
        if let Some(prefix) = self.user_key("") {
            self.cache.clear_prefix(&prefix);
        }
        self.prefetch_now.notify_one();
    }
}

/// What Home shows about your listening.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Listening {
    pub stats: ProfileStats,
    pub recent: Vec<TrackRow>,
}

/// Your listening numbers for Home and the Profile page.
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
    pub top_artists: Vec<listens::ArtistStat>,
}

/// Spotify's own top lists; `more_to_allow`: the user has to reconnect first.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyTop {
    pub connected: bool,
    pub more_to_allow: bool,
    pub error: Option<String>,
    #[serde(flatten)]
    pub lists: TopLists,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SpotifySaved {
    pub albums: Vec<AlbumSummary>,
    pub artists: Vec<ArtistSummary>,
}

/// A place in the user's top artists on Spotify.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TopRank {
    pub rank: u32,
    /// "short", "medium" or "long".
    pub range: String,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ArtistAndYou {
    pub plays: u32,
    pub ms: u64,
    pub follows: bool,
    pub rank: Option<TopRank>,
    /// Saved albums by them, and songs by them that are liked or in the user's playlists.
    pub albums: Vec<AlbumSummary>,
    pub songs: Vec<TrackRow>,
}

fn lyrics_query(t: &Track) -> lrclib::LyricsQuery {
    lrclib::LyricsQuery {
        uri: t.uri.clone(),
        title: t.title.clone(),
        artist: t.artists.first().map(|a| a.name.clone()).unwrap_or_default(),
        album: t.album.as_ref().map(|a| a.name.clone()),
        duration_ms: t.duration_ms,
    }
}

/// Spotify sometimes sends a playlist context without its name.
fn display_name(name: &str) -> String {
    if name.trim().is_empty() { "Untitled playlist".into() } else { name.to_string() }
}

// ---------- Tauri commands ----------

type Svc<'a> = State<'a, MetadataService>;

#[tauri::command]
pub async fn metadata_playlists(svc: Svc<'_>) -> Result<PlaylistsResult, String> {
    Ok(svc.playlists().await)
}

#[tauri::command]
pub async fn metadata_playlist(svc: Svc<'_>, uri: String) -> Result<PlaylistPage, String> {
    svc.playlist(&uri).await
}

#[tauri::command]
pub async fn metadata_album(svc: Svc<'_>, uri: String) -> Result<AlbumPage, String> {
    svc.album(&uri).await
}

#[tauri::command]
pub async fn metadata_artist(svc: Svc<'_>, uri: String, name: Option<String>) -> Result<ArtistPage, String> {
    svc.artist(&uri, name).await
}

/// Monthly listeners for `spotify:artist:ID` (None when Kworb doesn't list the artist).
#[tauri::command]
pub async fn metadata_monthly_listeners(svc: Svc<'_>, uri: String) -> Result<Option<kworb::MonthlyListeners>, String> {
    let Some(id) = uri.strip_prefix("spotify:artist:") else { return Ok(None) };
    svc.kworb.lookup(id).await
}

/// An animated cover (`.m3u8`) for the album, or None to show the normal cover.
#[tauri::command]
pub async fn metadata_motion_cover(svc: Svc<'_>, artist: String, album: String) -> Result<Option<String>, String> {
    svc.motion_cover(&artist, &album).await
}

#[tauri::command]
pub async fn metadata_track(svc: Svc<'_>, uri: String) -> Result<TrackPage, String> {
    svc.track(&uri).await
}

#[tauri::command]
pub async fn metadata_lyrics(svc: Svc<'_>, query: lrclib::LyricsQuery) -> Result<lrclib::Lyrics, String> {
    svc.lyrics(query).await
}

#[tauri::command]
pub fn metadata_profile_stats(svc: Svc<'_>) -> ProfileStats {
    svc.profile_stats()
}

#[tauri::command]
pub fn metadata_listening(svc: Svc<'_>) -> Listening {
    svc.listening()
}

/// Echoes Wrapped: `back` = 1 is the week, month or year before this one.
#[tauri::command]
pub fn metadata_wrapped(svc: Svc<'_>, period: Period, back: u32) -> Wrapped {
    svc.wrapped(period, back)
}

/// The genres of that listening, strongest first (may ask Deezer and MusicBrainz).
#[tauri::command]
pub async fn metadata_wrapped_genres(svc: Svc<'_>, period: Period, back: u32) -> Result<Vec<recommend::GenreShare>, String> {
    Ok(svc.wrapped_genres(period, back).await)
}

#[tauri::command]
pub async fn metadata_artist_images(svc: Svc<'_>, uris: Vec<String>) -> Result<HashMap<String, String>, String> {
    Ok(svc.artist_images(uris).await)
}

/// `range`: "short" (4 weeks), "medium" (6 months) or "long" (a year).
#[tauri::command]
pub async fn spotify_web_top(svc: Svc<'_>, range: String) -> Result<SpotifyTop, String> {
    Ok(svc.spotify_top(&range).await)
}

#[tauri::command]
pub async fn spotify_web_saved(svc: Svc<'_>) -> Result<SpotifySaved, String> {
    Ok(svc.spotify_saved().await)
}

#[tauri::command]
pub async fn metadata_artist_and_you(svc: Svc<'_>, uri: String) -> Result<ArtistAndYou, String> {
    Ok(svc.artist_and_you(&uri))
}

#[tauri::command]
pub async fn metadata_picks(svc: Svc<'_>) -> Result<picks::Picks, String> {
    Ok(svc.picks().await)
}

/// `offset` > 0 asks for more songs only.
#[tauri::command]
pub async fn metadata_search(svc: Svc<'_>, text: String, offset: usize) -> Result<SearchResults, String> {
    svc.search(&text, offset).await
}

#[tauri::command]
pub fn metadata_settings(svc: Svc<'_>) -> MetadataSettings {
    svc.settings()
}

#[tauri::command]
pub fn metadata_save_settings(svc: Svc<'_>, settings: MetadataSettings) -> Result<(), String> {
    svc.save_settings(&settings)
}

/// Which songs are in the user's Spotify Liked Songs (empty when Spotify isn't connected).
#[tauri::command]
pub async fn spotify_web_liked_contains(svc: Svc<'_>, uris: Vec<String>) -> Result<Vec<bool>, String> {
    if !svc.web.signed_in() {
        return Ok(Vec::new());
    }
    svc.web.liked_contains(&uris).await
}

/// Likes or unlikes a song on Spotify, then refreshes the cached Liked Songs page.
#[tauri::command]
pub async fn spotify_web_set_liked(svc: Svc<'_>, uri: String, liked: bool) -> Result<(), String> {
    svc.web.set_liked(&uri, liked).await?;
    svc.refresh_in_background("web:liked");
    Ok(())
}

fn own_playlist_id(uri: &str) -> Result<&str, String> {
    split_uri(uri).filter(|(k, _)| *k == "playlist").map(|(_, id)| id).ok_or_else(|| "Not a playlist link.".into())
}

/// Adds songs that aren't in it yet to one of the user's own Spotify playlists; returns how many.
#[tauri::command]
pub async fn spotify_web_playlist_add(svc: Svc<'_>, uri: String, uris: Vec<String>) -> Result<usize, String> {
    let id = own_playlist_id(&uri)?;
    let tail = format!("web:playlist:{id}");
    let page: PlaylistPage = svc.web_page(&tail, TTL_LIBRARY).await?;
    let mut have: HashSet<String> = page.tracks.into_iter().map(|t| t.uri).collect();
    let fresh: Vec<String> = uris.into_iter().filter(|u| split_uri(u).is_some_and(|(k, _)| k == "track") && have.insert(u.clone())).collect();
    if fresh.is_empty() {
        return Ok(0);
    }
    svc.web.playlist_add(id, &fresh).await?;
    svc.refresh_in_background(&tail);
    svc.refresh_in_background("web:playlists");
    Ok(fresh.len())
}

/// Removes a song from one of the user's own Spotify playlists.
#[tauri::command]
pub async fn spotify_web_playlist_remove(svc: Svc<'_>, uri: String, track: String) -> Result<(), String> {
    let id = own_playlist_id(&uri)?;
    split_uri(&track).filter(|(k, _)| *k == "track").ok_or("Not a song link.")?;
    svc.web.playlist_remove(id, &track).await?;
    svc.refresh_in_background(&format!("web:playlist:{id}"));
    svc.refresh_in_background("web:playlists");
    Ok(())
}

#[tauri::command]
pub fn spotify_web_status(svc: Svc<'_>) -> WebStatus {
    svc.web_status()
}

#[tauri::command]
pub fn spotify_web_set_client_id(svc: Svc<'_>, client_id: String) -> Result<WebStatus, String> {
    svc.web.set_client_id(&client_id)?;
    svc.forget_spotify_pages();
    Ok(svc.web_status())
}

#[tauri::command]
pub fn spotify_web_use_builtin(svc: Svc<'_>) -> Result<WebStatus, String> {
    svc.web.use_builtin()?;
    svc.forget_spotify_pages();
    Ok(svc.web_status())
}

#[tauri::command]
pub async fn spotify_web_sign_in(svc: Svc<'_>) -> Result<WebStatus, String> {
    let status = svc.web.sign_in().await?;
    svc.forget_spotify_pages();
    Ok(status)
}

#[tauri::command]
pub async fn spotify_web_refresh_status(svc: Svc<'_>) -> Result<WebStatus, String> {
    if svc.web.signed_in() {
        svc.web.load_user_name().await?;
    }
    Ok(svc.web_status())
}

#[tauri::command]
pub fn spotify_web_sign_out(svc: Svc<'_>) -> WebStatus {
    svc.web.sign_out();
    svc.forget_spotify_pages();
    svc.web_status()
}
