//! The official Spotify Web API, with the user's own app ("Personal" tier).
//!
//! - Sign-in: Authorization Code with PKCE in the default browser, redirected
//!   to a one-off loopback server (`http://127.0.0.1:<port>/callback`). No
//!   client secret exists anywhere.
//! - Per Echoes account (see `crate::account`): the Client ID choice is kept
//!   in `<app config dir>/accounts/<uid>/metadata.json`, the refresh token in
//!   the OS credential store under `refresh-token:<uid>`. Access tokens only
//!   live in memory and are dropped when the account changes.
//! - Only documented, Personal-tier endpoints are used. Things Spotify doesn't
//!   offer apps (monthly listeners, biographies, global play counts, artist
//!   top tracks, followers) are left empty, not scraped.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use futures_util::stream::{self, StreamExt};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

use super::model::*;

/// Notes starting with this mark a page that is missing data because a
/// request failed; such pages aren't cached, so the next visit retries.
pub const PARTIAL_PREFIX: &str = "Partly loaded: ";
const API: &str = "https://api.spotify.com/v1";
const AUTHORIZE: &str = "https://accounts.spotify.com/authorize";
const TOKEN: &str = "https://accounts.spotify.com/api/token";
/// `user-library-modify` lets the heart button save and remove Liked Songs;
/// `playlist-modify-*` lets "Add to playlist" change the user's own playlists.
/// `user-top-read`, `user-read-recently-played` and `user-follow-read` are for
/// Echoes Wrapped, Home and artist pages. Echoes works without them.
const SCOPES: &str = "playlist-read-private playlist-read-collaborative playlist-modify-private playlist-modify-public user-library-read user-library-modify user-top-read user-read-recently-played user-follow-read";
pub const SCOPE_TOP: &str = "user-top-read";
pub const SCOPE_RECENT: &str = "user-read-recently-played";
pub const SCOPE_FOLLOWS: &str = "user-follow-read";
/// The sign-in is from before Echoes asked for that permission.
pub const NEEDS_NEW_SIGN_IN: &str = "Reconnect Spotify in Settings to allow this.";
/// Spotify answers 403 to a library change when the sign-in predates that scope.
const NEEDS_RECONNECT: &str = "To sync likes with Spotify, reconnect Spotify in Settings (Echoes now asks to manage your Liked Songs).";
/// The same, for playlist changes.
const NEEDS_RECONNECT_PLAYLISTS: &str = "To change your Spotify playlists, reconnect Spotify in Settings (Echoes now asks to edit your playlists).";
pub const NOT_YOUR_PLAYLIST: &str = "Only a playlist's owner can change it.";
/// Songs per add request (Spotify's limit).
const ADD_PAGE: usize = 100;
/// Register exactly this in the Spotify dashboard. (For PKCE, Spotify accepts
/// any loopback port with this path, so a busy port falls back to a random one.)
pub const REDIRECT_PORT: u16 = 43821;

/// Echoes Music's own Spotify app, used unless the user enters their own Client ID.
/// Not a secret: PKCE sign-in has no client secret. While the app is in Spotify's
/// development mode it only works for accounts its owner has added in the Spotify
/// dashboard (at most 5); everyone else connects with their own Client ID.
pub const BUILTIN_CLIENT_ID: &str = "702e9615d030438c9e6010ed534d7536";
/// What `get` returns for a 403; on `/me` it means the account isn't allowed in.
pub const FORBIDDEN: &str = "Spotify doesn't let this app read that (Personal-tier limits or a private list).";
const BUILTIN_REFUSED: &str = "Spotify hasn't opened Echoes' built-in app to your account. Connect with your own Spotify app instead.";
const CALLBACK_PATH: &str = "/callback";
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);
const KEYRING_SERVICE: &str = "com.echoesmusic.app/spotify-web";
const KEYRING_USER: &str = "refresh-token";
/// Longer waits than this are left to the next visit.
const MAX_WAIT_SECS: u64 = 10;
const CONFIG_FILE: &str = "metadata.json";
/// Personal-tier page size for an artist's albums (max 10 since February 2026).
const ARTIST_ALBUMS_PAGE: &str = "10";
const MAX_ARTIST_ALBUMS: usize = 30;
const MAX_ARTIST_SINGLES: usize = 20;
/// Page caps, so a 10,000-song playlist doesn't mean 200 requests.
const MAX_PLAYLIST_TRACKS: usize = 3000;
/// Pages of one list fetched at once.
const PARALLEL_PAGES: usize = 6;
const MAX_PLAYLISTS: usize = 200;
const MAX_SAVED_ALBUMS: usize = 500;
/// Spotify pages through followed artists one after another (no offsets).
const MAX_FOLLOWED: usize = 500;
/// Personal-tier page size for search (max 10 per kind since February 2026).
const SEARCH_PAGE: usize = 10;
/// Pages asked for at once, so one search shows up to 20 of each kind.
const SEARCH_PAGES: usize = 2;
/// Spotify's limits: a query's length, and offset + limit.
const SEARCH_MAX_CHARS: usize = 250;
const SEARCH_MAX_OFFSET: usize = 1000;

pub fn redirect_uri(port: u16) -> String {
    format!("http://127.0.0.1:{port}{CALLBACK_PATH}")
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct WebConfig {
    /// The user's own Client ID; None = the built-in one.
    pub client_id: Option<String>,
    /// Spotify refused the built-in app for this user (not on its allowlist).
    pub builtin_refused: bool,
}

fn config_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    crate::account::config_dir(app).map(|d| d.join(CONFIG_FILE))
}

/// Where versions before 0.2.0 kept the one shared copy.
fn legacy_config_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(CONFIG_FILE))
}

pub fn load_config(app: &AppHandle) -> WebConfig {
    config_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_config(app: &AppHandle, c: &WebConfig) -> Result<(), String> {
    let path = config_path(app).ok_or("No config folder.")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, serde_json::to_string_pretty(c).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// Spotify Client IDs are 32 hex characters.
pub fn valid_client_id(id: &str) -> bool {
    id.len() == 32 && id.chars().all(|c| c.is_ascii_hexdigit())
}

fn keyring_entry() -> Result<keyring::Entry, String> {
    let user = crate::account::keyring_user(KEYRING_USER).ok_or("No Echoes account is signed in.")?;
    keyring::Entry::new(KEYRING_SERVICE, &user).map_err(|e| e.to_string())
}
fn legacy_keyring_entry() -> Option<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok()
}

/// A Spotify sign-in saved by a version before 0.2.0 (shared by everyone on this PC).
pub fn legacy_exists(app: &AppHandle) -> bool {
    legacy_keyring_entry().and_then(|e| e.get_password().ok()).is_some_and(|t| !t.is_empty())
        || legacy_config_path(app).is_some_and(|p| p.is_file())
}

/// Moves the shared sign-in and Client ID choice to the active account.
pub fn claim_legacy(app: &AppHandle) -> Result<(), String> {
    if let Some(legacy) = legacy_keyring_entry() {
        if let Ok(token) = legacy.get_password() {
            if !token.is_empty() {
                store_refresh_token(&token)?;
            }
            let _ = legacy.delete_credential();
        }
    }
    if let Some(old) = legacy_config_path(app).filter(|p| p.is_file()) {
        let config: WebConfig = std::fs::read_to_string(&old).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        save_config(app, &config)?;
        let _ = std::fs::remove_file(old);
    }
    Ok(())
}
fn stored_refresh_token() -> Option<String> {
    keyring_entry().ok()?.get_password().ok().filter(|t| !t.is_empty())
}
fn store_refresh_token(token: &str) -> Result<(), String> {
    keyring_entry()?.set_password(token).map_err(|e| format!("Couldn't save the Spotify sign-in: {e}"))
}
fn clear_refresh_token() {
    if let Ok(e) = keyring_entry() {
        let _ = e.delete_credential();
    }
}

fn random_b64(bytes: usize) -> Result<String, String> {
    let mut buf = vec![0u8; bytes];
    getrandom::fill(&mut buf).map_err(|e| format!("random generator failed: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

pub fn code_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

#[derive(Default)]
struct Session {
    /// The Echoes account the token below belongs to.
    account: Option<String>,
    access_token: Option<(String, Instant)>,
    user_name: Option<String>,
    user_id: Option<String>,
    /// What the user allowed, as Spotify lists it with each token.
    scopes: Option<String>,
}

impl Session {
    /// Keeps a token only while its account is still the active one.
    fn set_token(&mut self, account: Option<String>, token: String, expires_in: u64, scopes: Option<String>) {
        if account.is_none() || account != crate::account::active() {
            return;
        }
        if self.account != account {
            *self = Session { account: account.clone(), ..Default::default() };
        }
        self.access_token = Some((token, Instant::now() + Duration::from_secs(expires_in.saturating_sub(60))));
        self.scopes = scopes.or(self.scopes.take());
    }

    fn user(&self) -> Option<String> {
        self.user_name.clone().filter(|_| self.account.is_some() && self.account == crate::account::active())
    }

    fn id(&self) -> Option<String> {
        self.user_id.clone().filter(|_| self.account.is_some() && self.account == crate::account::active())
    }

    fn token(&self) -> Option<&(String, Instant)> {
        self.access_token.as_ref().filter(|_| self.account.is_some() && self.account == crate::account::active())
    }
}

pub struct SpotifyWeb {
    app: AppHandle,
    http: reqwest::Client,
    session: Mutex<Session>,
    /// One refresh at a time.
    refresh_lock: tokio::sync::Mutex<()>,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: u64,
    refresh_token: Option<String>,
    scope: Option<String>,
}

impl SpotifyWeb {
    pub fn new(app: AppHandle, http: reqwest::Client) -> Self {
        Self { app, http, session: Mutex::default(), refresh_lock: tokio::sync::Mutex::new(()) }
    }

    /// The user's own Client ID, if they entered one (the built-in one doesn't count).
    pub fn own_client_id(&self) -> Option<String> {
        load_config(&self.app).client_id.filter(|c| valid_client_id(c) && !c.eq_ignore_ascii_case(BUILTIN_CLIENT_ID))
    }

    /// The Client ID sign-in and token refresh use.
    pub fn client_id(&self) -> String {
        self.own_client_id().unwrap_or_else(|| BUILTIN_CLIENT_ID.to_string())
    }

    pub fn signed_in(&self) -> bool {
        stored_refresh_token().is_some()
    }

    pub fn status(&self) -> WebStatus {
        let own = self.own_client_id();
        // Taken before the struct: inside it, the lock would be held until the
        // whole struct is built, and `allows` needs the same one.
        let user_name = self.session.lock().unwrap().user();
        WebStatus {
            configured: true,
            signed_in: self.signed_in(),
            user_name,
            redirect_uri: redirect_uri(REDIRECT_PORT),
            built_in: own.is_none(),
            builtin_refused: load_config(&self.app).builtin_refused,
            more_to_allow: SCOPES.split(' ').any(|s| self.allows(s) == Some(false)),
            client_id: own,
        }
    }

    pub fn set_client_id(&self, id: &str) -> Result<(), String> {
        let id = id.trim();
        if !valid_client_id(id) {
            return Err("A Spotify Client ID is 32 letters and numbers (0–9, a–f). Copy it from your app's Settings.".into());
        }
        if id.eq_ignore_ascii_case(BUILTIN_CLIENT_ID) {
            return self.use_builtin();
        }
        let mut c = load_config(&self.app);
        if self.own_client_id().as_deref() != Some(id) {
            // A different app: the old sign-in belongs to the old one.
            self.sign_out();
        }
        c.client_id = Some(id.to_string());
        save_config(&self.app, &c)
    }

    /// Go back to the built-in app (and try it again, even if it was refused before).
    pub fn use_builtin(&self) -> Result<(), String> {
        if self.own_client_id().is_some() {
            self.sign_out();
        }
        save_config(&self.app, &WebConfig::default())
    }

    /// Spotify said no to the built-in app: forget the sign-in and remember it,
    /// so Echoes offers the user's own Client ID instead.
    fn refuse_builtin(&self) -> String {
        self.sign_out();
        let mut c = load_config(&self.app);
        c.builtin_refused = true;
        let _ = save_config(&self.app, &c);
        BUILTIN_REFUSED.into()
    }

    pub fn sign_out(&self) {
        clear_refresh_token();
        self.forget_session();
    }

    /// Drops what's in memory (the account changed); the saved sign-in stays.
    pub fn forget_session(&self) {
        *self.session.lock().unwrap() = Session::default();
    }

    // ---------- Sign-in ----------

    pub async fn sign_in(&self) -> Result<WebStatus, String> {
        let account = crate::account::active().ok_or("Sign in to Echoes Music first.")?;
        let client_id = self.client_id();
        let builtin = self.own_client_id().is_none();
        let listener = TcpListener::bind(("127.0.0.1", REDIRECT_PORT))
            .or_else(|_| TcpListener::bind(("127.0.0.1", 0)))
            .map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;

        let verifier = random_b64(64)?;
        let state = random_b64(24)?;
        let redirect = redirect_uri(port);
        let mut url = reqwest::Url::parse(AUTHORIZE).map_err(|e| e.to_string())?;
        url.query_pairs_mut()
            .append_pair("response_type", "code")
            .append_pair("client_id", &client_id)
            .append_pair("scope", SCOPES)
            .append_pair("redirect_uri", &redirect)
            .append_pair("state", &state)
            .append_pair("code_challenge_method", "S256")
            .append_pair("code_challenge", &code_challenge(&verifier));
        self.app.opener().open_url(url.as_str(), None::<&str>).map_err(|e| format!("Couldn't open your browser: {e}"))?;

        let expected_state = state.clone();
        let code = tauri::async_runtime::spawn_blocking(move || wait_for_code(listener, port, &expected_state))
            .await
            .map_err(|e| e.to_string())??;

        let resp = self
            .http
            .post(TOKEN)
            .form(&[
                ("grant_type", "authorization_code"),
                ("code", code.as_str()),
                ("redirect_uri", redirect.as_str()),
                ("client_id", client_id.as_str()),
                ("code_verifier", verifier.as_str()),
            ])
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if builtin && resp.status() == reqwest::StatusCode::FORBIDDEN {
            return Err(self.refuse_builtin());
        }
        let tokens: TokenResponse = resp
            .error_for_status()
            .map_err(|e| format!("Spotify refused the sign-in: {e}"))?
            .json()
            .await
            .map_err(|e| e.to_string())?;
        let refresh = tokens.refresh_token.clone().ok_or("Spotify didn't return a refresh token.")?;
        if crate::account::active().as_deref() != Some(account.as_str()) {
            return Err("You switched Echoes accounts while connecting. Connect Spotify again.".into());
        }
        store_refresh_token(&refresh)?;
        self.session.lock().unwrap().set_token(Some(account), tokens.access_token, tokens.expires_in, tokens.scope);

        if let Some(window) = self.app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        // An account that isn't on the built-in app's allowlist can sign in, but
        // every API call answers 403. Check now, so the user isn't left half-connected.
        match self.load_user_name().await {
            Err(e) if e == BUILTIN_REFUSED => return Err(e),
            _ => {}
        }
        if builtin {
            let mut c = load_config(&self.app);
            if c.builtin_refused {
                c.builtin_refused = false;
                let _ = save_config(&self.app, &c);
            }
        }
        Ok(self.status())
    }

    pub async fn load_user_name(&self) -> Result<(), String> {
        let me = match self.get("/me", &[]).await {
            Err(e) if e == FORBIDDEN && self.own_client_id().is_none() => return Err(self.refuse_builtin()),
            r => r?,
        };
        let mut session = self.session.lock().unwrap();
        if session.account.is_none() || session.account != crate::account::active() {
            return Ok(());
        }
        session.user_name = me["display_name"].as_str().or(me["id"].as_str()).map(String::from);
        session.user_id = me["id"].as_str().map(String::from);
        Ok(())
    }

    /// The Spotify user's id, to tell their own playlists from ones they follow.
    async fn user_id(&self) -> Option<String> {
        if let Some(id) = self.session.lock().unwrap().id() {
            return Some(id);
        }
        let _ = self.load_user_name().await;
        self.session.lock().unwrap().id()
    }

    /// Whether the user allowed `scope`; None while no token has been fetched yet.
    fn allows(&self, scope: &str) -> Option<bool> {
        let session = self.session.lock().unwrap();
        session.token()?;
        session.scopes.as_ref().map(|s| s.split(' ').any(|x| x == scope))
    }

    /// Asks before calling: Spotify counts refused calls too.
    pub async fn ensure_allowed(&self, scope: &str) -> Result<(), String> {
        self.access_token(false).await?;
        if self.allows(scope) == Some(false) { Err(NEEDS_NEW_SIGN_IN.into()) } else { Ok(()) }
    }

    async fn access_token(&self, force_refresh: bool) -> Result<String, String> {
        if !force_refresh {
            if let Some((t, exp)) = self.session.lock().unwrap().token() {
                if Instant::now() < *exp {
                    return Ok(t.clone());
                }
            }
        }
        let _guard = self.refresh_lock.lock().await;
        let account = crate::account::active();
        let client_id = self.client_id();
        let refresh = stored_refresh_token().ok_or("Spotify isn't connected.")?;
        let resp = self
            .http
            .post(TOKEN)
            .form(&[("grant_type", "refresh_token"), ("refresh_token", refresh.as_str()), ("client_id", client_id.as_str())])
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if resp.status() == reqwest::StatusCode::BAD_REQUEST {
            // Revoked or expired sign-in.
            self.sign_out();
            return Err("Your Spotify sign-in expired. Connect Spotify again.".into());
        }
        let tokens: TokenResponse = resp.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
        if account != crate::account::active() {
            return Err("The Echoes account changed.".into());
        }
        if let Some(new_refresh) = tokens.refresh_token.as_deref() {
            store_refresh_token(new_refresh)?; // PKCE refresh tokens rotate
        }
        let token = tokens.access_token.clone();
        self.session.lock().unwrap().set_token(account, tokens.access_token, tokens.expires_in, tokens.scope);
        Ok(token)
    }

    /// GET a Web API path, refreshing the token once on 401 and waiting once on 429.
    pub async fn get(&self, path: &str, query: &[(&str, String)]) -> Result<Value, String> {
        self.request(reqwest::Method::GET, path, query, None).await
    }

    /// Any Web API call. An empty answer (PUT/DELETE) is `Value::Null`.
    async fn request(&self, method: reqwest::Method, path: &str, query: &[(&str, String)], body: Option<&Value>) -> Result<Value, String> {
        let mut refreshed = false;
        let mut waited = false;
        loop {
            let token = self.access_token(false).await?;
            let req = self.http.request(method.clone(), format!("{API}{path}")).bearer_auth(&token).query(query);
            let resp = match body {
                Some(b) => req.json(b),
                None => req.header(reqwest::header::CONTENT_LENGTH, "0"),
            }
                .send()
                .await
                .map_err(|e| format!("Couldn't reach Spotify: {e}"))?;
            match resp.status().as_u16() {
                200..=299 => {
                    let body = resp.bytes().await.map_err(|e| e.to_string())?;
                    return if body.iter().all(|b| b.is_ascii_whitespace()) { Ok(Value::Null) } else { serde_json::from_slice(&body).map_err(|e| e.to_string()) };
                }
                401 if !refreshed => {
                    refreshed = true;
                    self.access_token(true).await?;
                }
                429 => {
                    let secs = resp.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok()).unwrap_or(2);
                    // A used-up quota doesn't come back in a few seconds; asking again only makes it worse.
                    let quota = resp.text().await.is_ok_and(|b| b.contains("QUOTA_EXCEEDED"));
                    if waited || quota || secs > MAX_WAIT_SECS {
                        return Err(if quota { "Echoes has used up what Spotify allows for now. Saved pages keep working." } else { "Spotify is rate-limiting requests. Try again in a moment." }.into());
                    }
                    waited = true;
                    tokio::time::sleep(Duration::from_secs(secs)).await;
                }
                403 => return Err(FORBIDDEN.into()),
                404 => return Err("Spotify couldn't find that.".into()),
                s => return Err(format!("Spotify answered with an error ({s}).")),
            }
        }
    }

    /// All items of a paged list, up to `cap`. After the first page the rest
    /// are fetched a few at a time in parallel (offsets are known from `total`),
    /// so a 1,000-song playlist takes about as long as a few pages.
    async fn paged(&self, path: &str, query: &[(&str, String)], items_key: Option<&str>, cap: usize) -> Result<(Vec<Value>, Option<u64>), String> {
        let mut first = self.get(path, query).await?;
        if let Some(k) = items_key {
            first = first[k].take();
        }
        let total = first["total"].as_u64();
        let mut items: Vec<Value> = first["items"].as_array().cloned().unwrap_or_default();
        let limit = first["limit"].as_u64().filter(|l| *l > 0).unwrap_or(items.len().max(1) as u64) as usize;
        let wanted = total.map(|t| (t as usize).min(cap)).unwrap_or(items.len());
        if first["next"].is_string() && items.len() < wanted {
            let offsets: Vec<usize> = (items.len()..wanted).step_by(limit).collect();
            let pages: Vec<Result<Value, String>> = stream::iter(offsets)
                .map(|offset| {
                    let mut q: Vec<(&str, String)> = query.iter().filter(|(k, _)| *k != "offset").cloned().collect();
                    q.push(("offset", offset.to_string()));
                    async move { self.get(path, &q).await }
                })
                .buffered(PARALLEL_PAGES)
                .collect()
                .await;
            for page in pages {
                let mut page = page?;
                if let Some(k) = items_key {
                    page = page[k].take();
                }
                items.extend(page["items"].as_array().cloned().unwrap_or_default());
            }
        }
        items.truncate(cap);
        Ok((items, total))
    }

    // ---------- Pages ----------

    /// Searches all of Spotify. `more` is an offset for more songs only
    /// ("Show more"); 0 asks for songs, artists and albums together.
    pub async fn search(&self, text: &str, more: usize) -> Result<SearchResults, String> {
        let q: String = text.trim().chars().take(SEARCH_MAX_CHARS).collect();
        let kinds = if more == 0 { "track,artist,album" } else { "track" };
        let page = |i: usize| {
            let offset = more + i * SEARCH_PAGE;
            let query = [("q", q.clone()), ("type", kinds.to_string()), ("limit", SEARCH_PAGE.to_string()), ("offset", offset.to_string())];
            async move {
                if offset + SEARCH_PAGE > SEARCH_MAX_OFFSET {
                    return Ok(Value::Null);
                }
                self.get("/search", &query).await
            }
        };
        let pages: [_; SEARCH_PAGES] = tokio::join!(page(0), page(1)).into();
        let mut notes = vec![];
        let mut found = vec![];
        for (i, p) in pages.into_iter().enumerate() {
            match p {
                Ok(v) => found.push(v),
                Err(e) if i == 0 => return Err(e),
                Err(e) => notes.push(format!("{PARTIAL_PREFIX}showing the first results. {e}")),
            }
        }
        Ok(search_results(&found, notes))
    }

    pub async fn playlists(&self) -> Result<Vec<PlaylistSummary>, String> {
        let me = self.user_id().await;
        let (items, _) = self.paged("/me/playlists", &[("limit", "50".into())], None, MAX_PLAYLISTS).await?;
        let liked_total = self.get("/me/tracks", &[("limit", "1".into())]).await.ok().and_then(|v| v["total"].as_u64());
        let mut out = vec![PlaylistSummary {
            uri: LIKED_SONGS_URI.into(),
            name: "Liked Songs".into(),
            description: Some("Songs you've liked on Spotify".into()),
            image: None,
            owner: self.session.lock().unwrap().user(),
            track_count: liked_total.map(|t| t as u32),
            is_public: None,
            mine: true,
        }];
        out.extend(items.iter().filter_map(|v| playlist_summary(v, me.as_deref())));
        Ok(out)
    }

    pub async fn playlist(&self, id: &str) -> Result<PlaylistPage, String> {
        let meta = self.get(&format!("/playlists/{id}"), &[]).await?;
        let me = self.user_id().await;
        let summary = playlist_summary(&meta, me.as_deref()).ok_or("Unexpected playlist data from Spotify.")?;
        let (items, total) = self
            .paged(&format!("/playlists/{id}/items"), &[("limit", "50".into())], None, MAX_PLAYLIST_TRACKS)
            .await?;
        let tracks: Vec<TrackRow> = items.iter().filter_map(|i| track_row(i.get("item").filter(|v| !v.is_null()).or(i.get("track"))?, None)).collect();
        let mut notes = vec![];
        if total.is_some_and(|t| t as usize > tracks.len()) {
            notes.push(format!("Showing the first {} of {} songs.", tracks.len(), total.unwrap_or(0)));
        }
        Ok(PlaylistPage { playlist: summary, tracks, playable_context: true, source: Source::Spotify, notes })
    }

    /// Which of these songs are in the user's Liked Songs (at most 40 at a time).
    pub async fn liked_contains(&self, uris: &[String]) -> Result<Vec<bool>, String> {
        let uris: Vec<&String> = uris.iter().filter(|u| u.starts_with("spotify:track:")).take(40).collect();
        if uris.is_empty() {
            return Ok(Vec::new());
        }
        let joined = uris.iter().map(|u| u.as_str()).collect::<Vec<_>>().join(",");
        let v = self.get("/me/library/contains", &[("uris", joined)]).await?;
        Ok(v.as_array().map(|a| a.iter().map(|b| b.as_bool().unwrap_or(false)).collect()).unwrap_or_default())
    }

    /// Adds the song to Liked Songs, or removes it.
    pub async fn set_liked(&self, uri: &str, liked: bool) -> Result<(), String> {
        if !uri.starts_with("spotify:track:") {
            return Err("Only Spotify songs can be liked on Spotify.".into());
        }
        let method = if liked { reqwest::Method::PUT } else { reqwest::Method::DELETE };
        match self.request(method, "/me/library", &[("uris", uri.to_string())], None).await {
            Ok(_) => Ok(()),
            Err(e) if e == FORBIDDEN => Err(NEEDS_RECONNECT.into()),
            Err(e) => Err(e),
        }
    }

    /// Asks Spotify who owns the playlist, right before changing it. Anything
    /// but a clear "it's yours" is a no (collaborative playlists too).
    async fn ensure_mine(&self, id: &str) -> Result<(), String> {
        let me = self.user_id().await.ok_or("Couldn't check whose playlist this is. Try again.")?;
        let meta = self.get(&format!("/playlists/{id}"), &[("fields", "uri,name,owner(id)".into())]).await?;
        if owned_by(&meta, &me) { Ok(()) } else { Err(NOT_YOUR_PLAYLIST.into()) }
    }

    /// Adds songs to the end of one of the user's own playlists.
    pub async fn playlist_add(&self, id: &str, uris: &[String]) -> Result<(), String> {
        self.ensure_mine(id).await?;
        for page in uris.chunks(ADD_PAGE) {
            self.change_playlist(reqwest::Method::POST, id, serde_json::json!({ "uris": page })).await?;
        }
        Ok(())
    }

    /// Removes a song from one of the user's own playlists.
    pub async fn playlist_remove(&self, id: &str, uri: &str) -> Result<(), String> {
        self.ensure_mine(id).await?;
        self.change_playlist(reqwest::Method::DELETE, id, serde_json::json!({ "items": [{ "uri": uri }] })).await
    }

    async fn change_playlist(&self, method: reqwest::Method, id: &str, body: Value) -> Result<(), String> {
        match self.request(method, &format!("/playlists/{id}/items"), &[], Some(&body)).await {
            Ok(_) => Ok(()),
            // The playlist is theirs (checked above), so it's the permission that's missing.
            Err(e) if e == FORBIDDEN => Err(NEEDS_RECONNECT_PLAYLISTS.into()),
            Err(e) => Err(e),
        }
    }

    /// The song on Spotify with this title and artist, for songs known from elsewhere.
    pub async fn find_tracks(&self, title: &str, artist: &str) -> Result<Vec<TrackRow>, String> {
        let clean = |s: &str| s.replace('"', "");
        let q: String = format!("track:\"{}\" artist:\"{}\"", clean(title), clean(artist)).chars().take(SEARCH_MAX_CHARS).collect();
        let found = self.get("/search", &[("q", q), ("type", "track".into()), ("limit", "5".into())]).await?;
        Ok(found["tracks"]["items"].as_array().map(|a| a.iter().filter_map(|t| track_row(t, None)).collect()).unwrap_or_default())
    }

    pub async fn liked_songs(&self) -> Result<PlaylistPage, String> {
        let (items, total) = self.paged("/me/tracks", &[("limit", "50".into())], None, MAX_PLAYLIST_TRACKS).await?;
        let tracks: Vec<TrackRow> = items.iter().filter_map(|i| track_row(&i["track"], None)).collect();
        let mut notes = vec![];
        if total.is_some_and(|t| t as usize > tracks.len()) {
            notes.push(format!("Showing your {} most recent likes of {}.", tracks.len(), total.unwrap_or(0)));
        }
        Ok(PlaylistPage {
            playlist: PlaylistSummary {
                uri: LIKED_SONGS_URI.into(),
                name: "Liked Songs".into(),
                description: Some("Songs you've liked on Spotify".into()),
                image: None,
                owner: self.session.lock().unwrap().user(),
                track_count: total.map(|t| t as u32),
                is_public: None,
                mine: true,
            },
            tracks,
            playable_context: false,
            source: Source::Spotify,
            notes,
        })
    }

    pub async fn album(&self, id: &str) -> Result<AlbumPage, String> {
        let v = self.get(&format!("/albums/{id}"), &[]).await?;
        let mut page = album_page(&v).ok_or("Unexpected album data from Spotify.")?;
        if v["tracks"]["next"].is_string() {
            // The first page came with the album; on failure keep it and say so.
            match self.paged(&format!("/albums/{id}/tracks"), &[("limit", "50".into())], None, MAX_PLAYLIST_TRACKS).await {
                Ok((items, _)) => {
                    let album_ref = EntityRef { uri: page.album.uri.clone(), name: page.album.name.clone() };
                    page.tracks = items.iter().filter_map(|t| track_row(t, Some((&album_ref, page.album.image.as_deref())))).collect();
                }
                Err(e) => page.notes.push(format!("{PARTIAL_PREFIX}showing the first {} songs. {e}", page.tracks.len())),
            }
        }
        Ok(page)
    }

    /// Artist basics + discography + popular tracks (via search, since the
    /// top-tracks endpoint isn't available on the Personal tier).
    pub async fn artist(&self, id: &str) -> Result<ArtistPage, String> {
        let v = self.get(&format!("/artists/{id}"), &[]).await?;
        let name = v["name"].as_str().unwrap_or("").to_string();
        let image = best_image(&v["images"]);
        let mut notes = vec![];
        let uri = format!("spotify:artist:{id}");
        // Albums and singles separately (so a run of recent singles can't crowd
        // out the albums), and popular songs, all at once.
        let group = |include: &'static str, cap: usize| {
            let query = [("include_groups", include.to_string()), ("limit", ARTIST_ALBUMS_PAGE.into())];
            async move { self.paged(&format!("/artists/{id}/albums"), &query, None, cap).await }
        };
        let search = async {
            if name.is_empty() {
                return Ok(Value::Null);
            }
            let q = format!("artist:\"{}\"", name.replace('"', ""));
            self.get("/search", &[("q", q), ("type", "track".into()), ("limit", "10".into())]).await
        };
        let (albums, singles, found) = tokio::join!(group("album,compilation", MAX_ARTIST_ALBUMS), group("single", MAX_ARTIST_SINGLES), search);
        let mut list = |r: Result<(Vec<Value>, Option<u64>), String>, label: &str| match r {
            Ok((items, _)) => items.iter().filter_map(album_summary).collect::<Vec<_>>(),
            Err(e) => {
                notes.push(format!("{PARTIAL_PREFIX}couldn't load the {label}. {e}"));
                vec![]
            }
        };
        let albums = list(albums, "albums");
        let singles = list(singles, "singles");
        let top_tracks = match found {
            Ok(found) => found["tracks"]["items"]
                .as_array()
                .map(|a| a.iter().filter_map(|t| track_row(t, None)).filter(|t| t.artists.iter().any(|x| x.uri == uri)).collect())
                .unwrap_or_default(),
            Err(e) => {
                notes.push(format!("{PARTIAL_PREFIX}couldn't load popular songs. {e}"));
                vec![]
            }
        };
        Ok(ArtistPage {
            uri,
            name,
            banner: image.clone(),
            image,
            monthly_listeners: None,
            followers: None,
            genres: v["genres"].as_array().map(|g| g.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default(),
            bio: None,
            top_tracks,
            albums,
            singles,
            source: Source::Spotify,
            notes,
        })
    }

    /// The user's most played artists and songs on every device, as Spotify
    /// works them out. `range`: "short" (4 weeks), "medium" (6 months), "long" (a year).
    pub async fn top(&self, range: &str) -> Result<TopLists, String> {
        self.ensure_allowed(SCOPE_TOP).await?;
        let query = [("time_range", format!("{range}_term")), ("limit", "50".to_string())];
        let (artists, tracks) = tokio::join!(self.get("/me/top/artists", &query), self.get("/me/top/tracks", &query));
        let list = |v: &Value| v["items"].as_array().cloned().unwrap_or_default();
        Ok(TopLists {
            artists: list(&artists?).iter().filter_map(artist_summary).collect(),
            tracks: list(&tracks?).iter().filter_map(|t| track_row(t, None)).collect(),
        })
    }

    /// Songs that played on any device after `after` (Unix seconds), with when.
    /// Spotify keeps the last 50.
    pub async fn recently_played(&self, after: i64) -> Result<Vec<(TrackRow, i64)>, String> {
        self.ensure_allowed(SCOPE_RECENT).await?;
        let v = self.get("/me/player/recently-played", &[("limit", "50".into()), ("after", (after * 1000).to_string())]).await?;
        Ok(recent_plays(&v))
    }

    pub async fn followed_artists(&self) -> Result<Vec<ArtistSummary>, String> {
        self.ensure_allowed(SCOPE_FOLLOWS).await?;
        let mut out = vec![];
        let mut after: Option<String> = None;
        loop {
            let mut query = vec![("type", "artist".to_string()), ("limit", "50".to_string())];
            query.extend(after.take().map(|a| ("after", a)));
            let v = self.get("/me/following", &query).await?;
            let page = &v["artists"];
            out.extend(page["items"].as_array().into_iter().flatten().filter_map(artist_summary));
            after = page["cursors"]["after"].as_str().map(String::from);
            if after.is_none() || out.len() >= MAX_FOLLOWED {
                return Ok(out);
            }
        }
    }

    /// Albums in the user's Spotify library, last saved first.
    pub async fn saved_albums(&self) -> Result<Vec<AlbumSummary>, String> {
        let (items, _) = self.paged("/me/albums", &[("limit", "50".into())], None, MAX_SAVED_ALBUMS).await?;
        let mut albums: Vec<AlbumSummary> = items.iter().filter_map(|i| album_summary(&i["album"])).collect();
        super::releases::mark_eps(&mut albums);
        Ok(albums)
    }

    /// Just an artist's name and picture.
    pub async fn artist_summary(&self, id: &str) -> Result<ArtistSummary, String> {
        artist_summary(&self.get(&format!("/artists/{id}"), &[]).await?).ok_or_else(|| "Unexpected artist data from Spotify.".into())
    }

    pub async fn track(&self, id: &str) -> Result<TrackRow, String> {
        let v = self.get(&format!("/tracks/{id}"), &[]).await?;
        track_row(&v, None).ok_or_else(|| "Unexpected track data from Spotify.".into())
    }
}

// ---------- Loopback callback ----------

fn read_request_line(stream: &TcpStream) -> Option<(String, HashMap<String, String>)> {
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let target = line.split_whitespace().nth(1)?.to_string();
    let mut host = String::new();
    loop {
        let mut h = String::new();
        if reader.read_line(&mut h).ok()? == 0 || h.trim().is_empty() {
            break;
        }
        if let Some(v) = h.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case("host")).map(|(_, v)| v.trim()) {
            host = v.to_string();
        }
    }
    let url = reqwest::Url::parse(&format!("http://127.0.0.1{target}")).ok()?;
    if url.path() != CALLBACK_PATH {
        return Some((format!("other:{host}"), HashMap::new()));
    }
    let q = url.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
    Some((host, q))
}

fn reply(stream: &mut TcpStream, status: &str, message: &str) {
    let body = format!(
        "<!doctype html><meta charset=utf-8><title>Echoes Music</title>\
         <body style=\"font-family:Segoe UI,system-ui,sans-serif;background:#08090c;color:#eceef3;display:grid;place-items:center;height:100vh;margin:0\">\
         <div style=\"text-align:center\"><h2>{message}</h2><p style=\"color:#a3a6b3\">You can close this tab and go back to Echoes Music.</p></div>"
    );
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.flush();
}

fn wait_for_code(listener: TcpListener, port: u16, state: &str) -> Result<String, String> {
    let deadline = Instant::now() + SIGN_IN_TIMEOUT;
    let allowed_host = format!("127.0.0.1:{port}");
    loop {
        if Instant::now() > deadline {
            return Err("Spotify sign-in timed out. Try again.".into());
        }
        let Ok((mut stream, _)) = listener.accept() else {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let Some((host, q)) = read_request_line(&stream) else { continue };
        if host != allowed_host {
            reply(&mut stream, "404 Not Found", "Not found");
            continue;
        }
        if q.get("state").map(String::as_str) != Some(state) {
            reply(&mut stream, "403 Forbidden", "This sign-in link has expired.");
            continue;
        }
        if let Some(err) = q.get("error") {
            reply(&mut stream, "200 OK", "Spotify sign-in was cancelled.");
            return Err(if err == "access_denied" { "You cancelled the Spotify sign-in.".into() } else { format!("Spotify sign-in failed: {err}") });
        }
        match q.get("code") {
            Some(code) if !code.is_empty() => {
                reply(&mut stream, "200 OK", "You're connected to Spotify.");
                return Ok(code.clone());
            }
            _ => reply(&mut stream, "400 Bad Request", "Missing sign-in code."),
        }
    }
}

// ---------- Web API JSON → model ----------

/// Largest image URL (Spotify lists them biggest first, but don't rely on it).
pub fn best_image(images: &Value) -> Option<String> {
    let arr = images.as_array()?;
    arr.iter()
        .max_by_key(|i| i["width"].as_u64().unwrap_or(0))
        .or_else(|| arr.first())
        .and_then(|i| i["url"].as_str())
        .map(String::from)
}

/// Smallest image at least 64 px wide (for table rows).
pub fn small_image(images: &Value) -> Option<String> {
    let arr = images.as_array()?;
    arr.iter()
        .filter(|i| i["width"].as_u64().unwrap_or(300) >= 64)
        .min_by_key(|i| i["width"].as_u64().unwrap_or(300))
        .or_else(|| arr.first())
        .and_then(|i| i["url"].as_str())
        .map(String::from)
}

fn entity(v: &Value) -> Option<EntityRef> {
    Some(EntityRef { uri: v["uri"].as_str()?.to_string(), name: v["name"].as_str().unwrap_or("").to_string() })
}

/// A track object; `album` fills in for album-track objects that have none.
pub fn track_row(v: &Value, album: Option<(&EntityRef, Option<&str>)>) -> Option<TrackRow> {
    let uri = v["uri"].as_str()?;
    if !uri.starts_with("spotify:track:") {
        return None; // episodes, local files
    }
    let own_album = entity(&v["album"]);
    Some(TrackRow {
        uri: uri.to_string(),
        title: v["name"].as_str().unwrap_or("").to_string(),
        artists: v["artists"].as_array().map(|a| a.iter().filter_map(entity).collect()).unwrap_or_default(),
        image: small_image(&v["album"]["images"]).or_else(|| album.and_then(|(_, img)| img.map(String::from))),
        album: own_album.or_else(|| album.map(|(a, _)| a.clone())),
        duration_ms: v["duration_ms"].as_u64().unwrap_or(0),
        explicit: v["explicit"].as_bool().unwrap_or(false),
        track_number: v["track_number"].as_u64().map(|n| n as u32),
        disc_number: v["disc_number"].as_u64().map(|n| n as u32),
        your_plays: 0,
        playable: v["is_playable"].as_bool().unwrap_or(true),
    })
}

/// `me` is the signed-in Spotify user's id.
pub fn playlist_summary(v: &Value, me: Option<&str>) -> Option<PlaylistSummary> {
    let total = v["items"]["total"].as_u64().or_else(|| v["tracks"]["total"].as_u64());
    Some(PlaylistSummary {
        uri: v["uri"].as_str()?.to_string(),
        name: v["name"].as_str().unwrap_or("").to_string(),
        description: v["description"].as_str().filter(|d| !d.is_empty()).map(strip_html),
        image: best_image(&v["images"]),
        owner: v["owner"]["display_name"].as_str().map(String::from),
        track_count: total.map(|t| t as u32),
        is_public: v["public"].as_bool(),
        mine: me.is_some() && v["owner"]["id"].as_str() == me,
    })
}

/// Whether `me` owns the playlist (an answer without an owner is a no).
fn owned_by(playlist: &Value, me: &str) -> bool {
    !me.is_empty() && playlist["owner"]["id"].as_str() == Some(me)
}

fn artist_summary(v: &Value) -> Option<ArtistSummary> {
    Some(ArtistSummary { uri: v["uri"].as_str()?.to_string(), name: v["name"].as_str().unwrap_or("").to_string(), image: best_image(&v["images"]) })
}

fn recent_plays(v: &Value) -> Vec<(TrackRow, i64)> {
    let items = v["items"].as_array().into_iter().flatten();
    items.filter_map(|i| Some((track_row(&i["track"], None)?, chrono::DateTime::parse_from_rfc3339(i["played_at"].as_str()?).ok()?.timestamp()))).collect()
}

/// Joins pages of `/search` answers, in Spotify's order, without repeats.
fn search_results(pages: &[Value], notes: Vec<String>) -> SearchResults {
    fn all<T>(pages: &[Value], key: &str, parse: impl Fn(&Value) -> Option<T>, uri: impl Fn(&T) -> &str) -> Vec<T> {
        let mut seen = std::collections::HashSet::new();
        pages
            .iter()
            .filter_map(|p| p[key]["items"].as_array())
            .flatten()
            .filter_map(parse)
            .filter(|t| seen.insert(uri(t).to_string()))
            .collect()
    }
    let mut releases = all(pages, "albums", album_summary, |a| &a.uri);
    super::releases::mark_eps(&mut releases);
    let (singles, albums) = releases.into_iter().partition(|a| a.album_type.as_deref() == Some("single"));
    SearchResults {
        tracks: all(pages, "tracks", |t| track_row(t, None), |t| &t.uri),
        artists: all(pages, "artists", artist_summary, |a| &a.uri),
        albums,
        singles,
        more_tracks: pages.last().is_some_and(|p| p["tracks"]["next"].is_string()),
        source: Source::Spotify,
        notes,
    }
}

pub fn album_summary(v: &Value) -> Option<AlbumSummary> {
    Some(AlbumSummary {
        uri: v["uri"].as_str()?.to_string(),
        name: v["name"].as_str().unwrap_or("").to_string(),
        album_type: v["album_type"].as_str().map(String::from),
        image: best_image(&v["images"]),
        release_date: v["release_date"].as_str().map(String::from),
        artists: v["artists"].as_array().map(|a| a.iter().filter_map(entity).collect()).unwrap_or_default(),
        total_tracks: v["total_tracks"].as_u64().map(|n| n as u32),
    })
}

pub fn album_page(v: &Value) -> Option<AlbumPage> {
    let album = album_summary(v)?;
    let album_ref = EntityRef { uri: album.uri.clone(), name: album.name.clone() };
    let small = small_image(&v["images"]);
    let tracks = v["tracks"]["items"]
        .as_array()
        .map(|a| a.iter().filter_map(|t| track_row(t, Some((&album_ref, small.as_deref())))).collect())
        .unwrap_or_default();
    Some(AlbumPage {
        label: v["label"].as_str().filter(|l| !l.is_empty()).map(String::from),
        total_tracks: v["total_tracks"].as_u64().map(|n| n as u32),
        copyrights: v["copyrights"].as_array().map(|c| c.iter().filter_map(|x| x["text"].as_str().map(String::from)).collect()).unwrap_or_default(),
        tracks,
        album,
        source: Source::Spotify,
        notes: vec![],
    })
}

/// Playlist descriptions can contain links and entities.
fn strip_html(s: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&amp;", "&").replace("&#x27;", "'").replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn pkce_challenge_matches_rfc7636_example() {
        // RFC 7636, appendix B.
        assert_eq!(code_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn reads_plays_from_other_devices() {
        let v = json!({"items":[
            {"played_at":"2026-12-22T18:00:05.123Z","track":{"uri":"spotify:track:t1","name":"One","duration_ms":200000,"artists":[],"album":{"uri":"spotify:album:a","name":"A","images":[]}}},
            {"played_at":"2026-12-22T17:00:00Z","track":{"uri":"spotify:episode:e1","name":"A podcast"}},
            {"played_at":"soon","track":{"uri":"spotify:track:t2","name":"Two"}}]});
        let plays = recent_plays(&v);
        assert_eq!(plays.len(), 1);
        assert_eq!((plays[0].0.title.as_str(), plays[0].1), ("One", 1_797_962_405));
    }

    #[test]
    fn client_id_shape() {
        assert!(valid_client_id("0123456789abcdef0123456789ABCDEF"));
        assert!(!valid_client_id("not-an-id"));
    }

    #[test]
    fn parses_album_with_tracks() {
        let v = json!({
            "uri":"spotify:album:al","name":"Fallen Embers","album_type":"album","release_date":"2021-07-16","label":"Astralwerks",
            "total_tracks":2,"images":[{"url":"big","width":640},{"url":"mid","width":300},{"url":"tiny","width":64}],
            "artists":[{"uri":"spotify:artist:ill","name":"ILLENIUM"}],
            "copyrights":[{"text":"(C) 2021"}],
            "tracks":{"items":[{"uri":"spotify:track:t1","name":"Heavenly Side","duration_ms":240000,"track_number":1,"disc_number":1,
                                "artists":[{"uri":"spotify:artist:ill","name":"ILLENIUM"}]}],"next":null}
        });
        let p = album_page(&v).unwrap();
        assert_eq!(p.album.image.as_deref(), Some("big"));
        assert_eq!(p.label.as_deref(), Some("Astralwerks"));
        assert_eq!(p.tracks[0].album.as_ref().unwrap().name, "Fallen Embers");
        assert_eq!(p.tracks[0].image.as_deref(), Some("tiny"));
        assert_eq!(p.tracks[0].track_number, Some(1));
    }

    #[test]
    fn playlist_summary_reads_new_and_old_shapes() {
        let new = json!({"uri":"spotify:playlist:p","name":"Mix","items":{"total":12},"description":"Chill &amp; <a href=\"x\">focus</a>"});
        let s = playlist_summary(&new, Some("me")).unwrap();
        assert_eq!(s.track_count, Some(12));
        assert_eq!(s.description.as_deref(), Some("Chill & focus"));
        let old = json!({"uri":"spotify:playlist:p","name":"Mix","tracks":{"total":3}});
        assert_eq!(playlist_summary(&old, None).unwrap().track_count, Some(3));
        assert!(track_row(&json!({"uri":"spotify:episode:e"}), None).is_none());
    }

    #[test]
    fn playlist_visibility_and_owner() {
        let v = json!({"uri":"spotify:playlist:p","name":"Mix","public":true,"owner":{"id":"me","display_name":"Me"}});
        let s = playlist_summary(&v, Some("me")).unwrap();
        assert!(s.mine && s.is_public == Some(true));
        assert!(!playlist_summary(&v, Some("someone")).unwrap().mine);
        // An unknown user or a missing `public` never counts as yours or public.
        let s = playlist_summary(&json!({"uri":"spotify:playlist:p","name":"Mix","public":null}), None).unwrap();
        assert!(!s.mine && s.is_public.is_none());
    }

    #[test]
    fn only_the_owner_may_change_a_playlist() {
        assert!(owned_by(&json!({"owner":{"id":"me"}}), "me"));
        assert!(!owned_by(&json!({"owner":{"id":"someone"},"collaborative":true}), "me"));
        assert!(!owned_by(&json!({}), "me"));
        assert!(!owned_by(&json!({"owner":{"id":""}}), ""));
    }

    #[test]
    fn search_groups_and_joins_pages() {
        let track = |id: &str| json!({"uri":format!("spotify:track:{id}"),"name":id,"duration_ms":1000});
        let album = |id: &str, kind: &str, n: u32| json!({"uri":format!("spotify:album:{id}"),"name":id,"album_type":kind,"total_tracks":n});
        let one = json!({"tracks":{"items":[track("a"),track("b")],"next":"more"},
            "artists":{"items":[{"uri":"spotify:artist:x","name":"X","images":[{"url":"small","width":160},{"url":"big","width":640}]}]},
            "albums":{"items":[album("lp","album",12),album("ep","single",5),album("s","single",1)]}});
        let two = json!({"tracks":{"items":[track("b"),track("c")],"next":null},"artists":{"items":[]},"albums":{"items":[null, album("lp2","album",9)]}});
        let r = search_results(&[one, two], vec![]);
        assert_eq!(r.tracks.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), ["a", "b", "c"]);
        assert_eq!(r.artists[0].image.as_deref(), Some("big"));
        assert_eq!(r.albums.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), ["lp", "ep", "lp2"]);
        assert_eq!(r.singles.len(), 1);
        assert!(!r.more_tracks);
    }
}
