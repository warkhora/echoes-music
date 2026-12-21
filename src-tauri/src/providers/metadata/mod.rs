//! MetadataProvider: playlists, albums, artists and tracks for the pages.
//!
//! Kept apart from playback on purpose: Soloist only plays, this module only
//! describes. Sources, best first:
//!
//! 1. `spotify_web`: the official Spotify Web API, after the user connects
//!    their own Spotify app (optional).
//! 2. `observed`: everything seen through Soloist while playing (always on,
//!    no login).
//! 3. `wikipedia`: artist biographies (optional setting; sends artist names).
//! 4. `lrclib`: song lyrics, time-synced where available.
//! 5. `kworb`: monthly listeners from kworb.net's daily chart (top ~27,500 artists).
//!
//! Everything goes through `cache` (memory + disk) so pages open instantly and
//! Spotify isn't asked twice. Fields no source has stay empty (typed
//! fallbacks), and each page carries `notes` that say why.

pub mod cache;
pub mod kworb;
pub mod lrclib;
pub mod model;
pub mod observed;
pub mod spotify_web;
pub mod wikipedia;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use self::cache::{Cache, Hit};
use self::model::*;
use self::observed::Observed;
use self::spotify_web::SpotifyWeb;
use crate::providers::playback::PlaybackSnapshot;

const USER_AGENT: &str = concat!("EchoesMusic/", env!("CARGO_PKG_VERSION"), " (desktop music player)");
const OBSERVED_FILE: &str = "observed.json";
const SETTINGS_FILE: &str = "metadata-settings.json";
const SAVE_EVERY: Duration = Duration::from_secs(10);

const TTL_LIBRARY: Duration = Duration::from_secs(10 * 60);
const TTL_ARTIST: Duration = Duration::from_secs(24 * 3600);
const TTL_ALBUM: Duration = Duration::from_secs(7 * 24 * 3600);
const TTL_BIO: Duration = Duration::from_secs(30 * 24 * 3600);
const TTL_LYRICS: Duration = Duration::from_secs(30 * 24 * 3600);
/// A song LRCLIB didn't have is asked about again after this.
const TTL_LYRICS_MISS: Duration = Duration::from_secs(3 * 24 * 3600);

const NOTE_CONNECT: &str = "Connect Spotify in Settings to see the full list. For now this shows what has played in Echoes Music.";
const NOTE_LISTENERS: &str = "Monthly listeners and global play counts aren't offered to apps by Spotify.";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct MetadataSettings {
    /// Look up artist biographies on Wikipedia (sends artist names to wikipedia.org).
    pub wikipedia_bios: bool,
}

impl Default for MetadataSettings {
    fn default() -> Self {
        Self { wikipedia_bios: true }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistsResult {
    pub playlists: Vec<PlaylistSummary>,
    pub source: Source,
    pub notes: Vec<String>,
}

pub struct MetadataService {
    app: AppHandle,
    http: reqwest::Client,
    cache: Cache,
    web: SpotifyWeb,
    kworb: kworb::Kworb,
    observed: Arc<Mutex<Observed>>,
    last_save: Mutex<(Instant, u64)>,
}

impl MetadataService {
    pub fn new(app: AppHandle) -> Self {
        let http = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_default();
        let cache_dir = app.path().app_cache_dir().ok().map(|d| d.join("metadata"));
        let observed = Self::observed_path(&app)
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str::<Observed>(&s).ok())
            .unwrap_or_default();
        Self {
            web: SpotifyWeb::new(app.clone(), http.clone()),
            kworb: kworb::Kworb::new(http.clone(), cache_dir.clone()),
            cache: Cache::new(cache_dir),
            http,
            observed: Arc::new(Mutex::new(observed)),
            last_save: Mutex::new((Instant::now(), 0)),
            app,
        }
    }

    fn observed_path(app: &AppHandle) -> Option<PathBuf> {
        app.path().app_data_dir().ok().map(|d| d.join(OBSERVED_FILE))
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

    // ---------- Observed catalog ----------

    /// Called for every playback snapshot Soloist produces.
    pub fn observe(&self, snapshot: &PlaybackSnapshot) {
        let revision = {
            let mut o = self.observed.lock().unwrap();
            o.observe(snapshot);
            o.revision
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
    }

    fn save_observed_in_background(&self) {
        let Some(path) = Self::observed_path(&self.app) else { return };
        let observed = self.observed.clone();
        std::thread::spawn(move || {
            let text = serde_json::to_string(&*observed.lock().unwrap());
            if let (Ok(text), Some(dir)) = (text, path.parent()) {
                let _ = std::fs::create_dir_all(dir);
                let tmp = path.with_extension("json.tmp");
                if std::fs::write(&tmp, text).is_ok() {
                    let _ = std::fs::rename(&tmp, &path);
                }
            }
        });
    }

    /// Saves now (on exit).
    pub fn flush(&self) {
        let Some(path) = Self::observed_path(&self.app) else { return };
        if let Ok(text) = serde_json::to_string(&*self.observed.lock().unwrap()) {
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(path, text);
        }
    }

    fn annotate(&self, rows: &mut [TrackRow]) {
        self.observed.lock().unwrap().annotate(rows);
    }

    // ---------- Cached Web API calls ----------

    /// Fresh cache → value; otherwise fetch; on failure fall back to stale.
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

    /// A page that's missing data because a request failed isn't kept.
    fn forget_if_partial(&self, key: &str, notes: &[String]) {
        if notes.iter().any(|n| n.starts_with(spotify_web::PARTIAL_PREFIX)) {
            self.cache.remove(key);
        }
    }

    fn web_ready(&self) -> bool {
        self.web.signed_in()
    }

    // ---------- Pages ----------

    pub async fn playlists(&self) -> PlaylistsResult {
        let mut notes = vec![];
        if self.web_ready() {
            match self.cached("web:playlists", TTL_LIBRARY, || self.web.playlists()).await {
                Ok(playlists) => return PlaylistsResult { playlists, source: Source::Spotify, notes },
                Err(e) => notes.push(format!("Couldn't load your Spotify playlists: {e}")),
            }
        } else {
            notes.push(NOTE_CONNECT.into());
        }
        let o = self.observed.lock().unwrap();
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
            })
            .collect();
        playlists.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        PlaylistsResult { playlists, source: Source::Observed, notes }
    }

    pub async fn playlist(&self, uri: &str) -> Result<PlaylistPage, String> {
        let mut notes = vec![];
        if self.web_ready() {
            let result = if uri == LIKED_SONGS_URI {
                self.cached("web:liked", TTL_LIBRARY, || self.web.liked_songs()).await
            } else {
                let (_, id) = split_uri(uri).filter(|(k, _)| *k == "playlist").ok_or("Not a playlist link.")?;
                let key = format!("web:playlist:{id}");
                self.cached(&key, TTL_LIBRARY, || self.web.playlist(id)).await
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
        let o = self.observed.lock().unwrap();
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
            let key = format!("web:album:{id}");
            match self.cached(&key, TTL_ALBUM, || self.web.album(id)).await {
                Ok(mut page) => {
                    self.forget_if_partial(&key, &page.notes);
                    self.annotate(&mut page.tracks);
                    page.notes.push(NOTE_LISTENERS.into());
                    return Ok(page);
                }
                Err(e) => notes.push(format!("Spotify: {e}")),
            }
        } else {
            notes.push(NOTE_CONNECT.into());
        }
        let o = self.observed.lock().unwrap();
        let a = o.albums.get(uri).ok_or("This album hasn't played in Echoes Music yet. Connect Spotify to open any album.")?;
        Ok(AlbumPage {
            album: AlbumSummary {
                uri: a.uri.clone(),
                name: a.name.clone(),
                album_type: None,
                image: a.image.clone(),
                release_date: None,
                artists: a.artists.clone(),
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
            let key = format!("web:track:{id}");
            match self.cached(&key, TTL_ALBUM, || self.web.track(id)).await {
                Ok(mut track) => {
                    track.your_plays = self.observed.lock().unwrap().plays_of(&track.uri);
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
            let o = self.observed.lock().unwrap();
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
            let key = format!("web:artist:{id}");
            match self.cached(&key, TTL_ARTIST, || self.web.artist(id)).await {
                Ok(p) => {
                    self.forget_if_partial(&key, &p.notes);
                    page = Some(p)
                }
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
        let o = self.observed.lock().unwrap();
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

    pub fn profile_stats(&self) -> observed::ProfileStats {
        let o = self.observed.lock().unwrap();
        let mut stats = o.stats(10);
        o.annotate(&mut stats.top_tracks);
        stats
    }

    // ---------- Spotify connection ----------

    pub fn web_status(&self) -> WebStatus {
        self.web.status()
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

#[tauri::command]
pub async fn metadata_track(svc: Svc<'_>, uri: String) -> Result<TrackPage, String> {
    svc.track(&uri).await
}

#[tauri::command]
pub async fn metadata_lyrics(svc: Svc<'_>, query: lrclib::LyricsQuery) -> Result<lrclib::Lyrics, String> {
    svc.lyrics(query).await
}

#[tauri::command]
pub fn metadata_profile_stats(svc: Svc<'_>) -> observed::ProfileStats {
    svc.profile_stats()
}

#[tauri::command]
pub fn metadata_settings(svc: Svc<'_>) -> MetadataSettings {
    svc.settings()
}

#[tauri::command]
pub fn metadata_save_settings(svc: Svc<'_>, settings: MetadataSettings) -> Result<(), String> {
    svc.save_settings(&settings)
}

#[tauri::command]
pub fn spotify_web_status(svc: Svc<'_>) -> WebStatus {
    svc.web_status()
}

#[tauri::command]
pub fn spotify_web_set_client_id(svc: Svc<'_>, client_id: String) -> Result<WebStatus, String> {
    svc.web.set_client_id(&client_id)?;
    svc.cache.clear();
    Ok(svc.web_status())
}

#[tauri::command]
pub fn spotify_web_use_builtin(svc: Svc<'_>) -> Result<WebStatus, String> {
    svc.web.use_builtin()?;
    svc.cache.clear();
    Ok(svc.web_status())
}

#[tauri::command]
pub async fn spotify_web_sign_in(svc: Svc<'_>) -> Result<WebStatus, String> {
    let status = svc.web.sign_in().await?;
    svc.cache.clear();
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
    svc.cache.clear();
    svc.web_status()
}
