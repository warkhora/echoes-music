//! Keeps Echoes up to date from GitHub Releases.
//!
//! Looks at start and then every 30 seconds at one static file of the newest
//! release (`latest.json`, served by GitHub's download CDN, not its rate-limited
//! API). Runs here rather than in the page, whose timers slow down while the
//! window is hidden.
//!
//! A new version is shown with its release notes. "Later" keeps the current
//! version for up to 48 hours, counted from the first "Later" (a still newer
//! version doesn't start it over). After that it is downloaded and installed by
//! itself: at the first pause in the music, or an hour later at the latest.
//!
//! Every update must be signed with the key whose public half is in
//! tauri.conf.json. Without one there (or in a development build) this is off.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::providers::metadata::MetadataService;
use crate::providers::playback::PlaybackStatus;
use crate::providers::soloist::SoloistService;

const EVENT: &str = "updater://state";
const FILE: &str = "updates.json";
const CHECK_EVERY: Duration = Duration::from_secs(30);
/// After failed checks (offline, no release yet) it asks less and less often.
const CHECK_SLOWEST: Duration = Duration::from_secs(600);
const CHECK_TIMEOUT: Duration = Duration::from_secs(15);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// A failed automatic install is tried again after this.
const RETRY_INSTALL: Duration = Duration::from_secs(30 * 60);
const LATER_MS: u64 = 48 * 3600 * 1000;
/// How long an automatic install waits for the music to pause.
const WAIT_FOR_PAUSE: Duration = Duration::from_secs(3600);

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// This build can't update itself.
    #[default]
    Off,
    /// The newest version, as far as known.
    Current,
    Available,
    Downloading,
    /// Downloaded; installs when the music pauses.
    Waiting,
    Installing,
}

/// What the page shows.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateState {
    phase: Phase,
    current: String,
    version: Option<String>,
    notes: String,
    /// 0..1 while downloading, when the size is known.
    progress: Option<f64>,
    /// After "Later": when it installs by itself (Unix ms).
    install_at: Option<u64>,
    /// It is installing by itself, so nothing needs to be shown.
    quiet: bool,
    error: Option<String>,
}

/// Remembered between starts: when "Later" was first chosen.
#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
    later_at: Option<u64>,
    version: Option<String>,
}

#[derive(Debug, PartialEq)]
enum Decision {
    Show,
    /// "Later" still counts, until this time.
    Wait(u64),
    InstallNow,
}

fn decide(saved: &Saved, now: u64) -> Decision {
    match saved.later_at {
        None => Decision::Show,
        // The clock was set back: count from now, or it might wait for years.
        Some(at) if at > now => Decision::Wait(now + LATER_MS),
        Some(at) if now - at >= LATER_MS => Decision::InstallNow,
        Some(at) => Decision::Wait(at + LATER_MS),
    }
}

fn later(saved: &Saved, version: &str, now: u64) -> Saved {
    let first = saved.later_at.filter(|at| *at <= now).unwrap_or(now);
    Saved { later_at: Some(first), version: Some(version.to_string()) }
}

fn next_wait(failures: u32) -> Duration {
    (CHECK_EVERY * 2u32.saturating_pow(failures.min(8))).min(CHECK_SLOWEST)
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[derive(Default)]
pub struct UpdateService {
    state: Mutex<UpdateState>,
    /// One download at a time.
    busy: AtomicBool,
}

/// For trying it out in a development build: the address of a latest.json.
fn test_endpoint() -> Option<tauri::Url> {
    if cfg!(debug_assertions) { std::env::var("ECHOES_UPDATE_TEST_URL").ok()?.parse().ok() } else { None }
}

fn enabled(app: &AppHandle) -> bool {
    let key = app.config().plugins.0.get("updater").and_then(|u| u["pubkey"].as_str()).unwrap_or("").trim();
    test_endpoint().is_some() || (!key.is_empty() && !cfg!(debug_assertions))
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(FILE))
}

fn load(app: &AppHandle) -> Saved {
    file(app).and_then(|p| std::fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save(app: &AppHandle, saved: &Saved) -> Result<(), String> {
    let path = file(app).ok_or("No settings folder.")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, serde_json::to_string_pretty(saved).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn change(app: &AppHandle, f: impl FnOnce(&mut UpdateState)) -> UpdateState {
    let svc = app.state::<UpdateService>();
    let state = {
        let mut s = svc.state.lock().unwrap();
        f(&mut s);
        s.clone()
    };
    let _ = app.emit(EVENT, &state);
    state
}

/// Stops Soloist and saves listening history: on Windows the installer ends the
/// app without the usual goodbye.
fn before_exit(app: &AppHandle) {
    if let Some(s) = app.try_state::<SoloistService>() {
        s.shutdown();
    }
    if let Some(m) = app.try_state::<MetadataService>() {
        m.flush();
    }
}

async fn find(app: &AppHandle) -> Result<Option<Update>, String> {
    let handle = app.clone();
    let mut builder = app.updater_builder().timeout(CHECK_TIMEOUT).on_before_exit(move || {
        before_exit(&handle);
        handle.cleanup_before_exit();
    });
    if let Some(url) = test_endpoint() {
        builder = builder.endpoints(vec![url]).map_err(|e| e.to_string())?;
    }
    builder.build().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())
}

/// One look at the newest release. Ok(true) when it should be installed now.
async fn check(app: &AppHandle) -> Result<bool, String> {
    let found = find(app).await?;
    if app.state::<UpdateService>().busy.load(Ordering::SeqCst) {
        return Ok(false);
    }
    let Some(update) = found else {
        // Up to date: an old "Later" is over.
        if load(app) != Saved::default() {
            let _ = save(app, &Saved::default());
        }
        change(app, |s| {
            s.phase = Phase::Current;
            (s.version, s.install_at, s.error) = (None, None, None);
        });
        return Ok(false);
    };
    let saved = load(app);
    let decision = decide(&saved, now_ms());
    if saved.later_at.is_some_and(|at| at > now_ms()) {
        let _ = save(app, &Saved { later_at: Some(now_ms()), ..saved });
    }
    let install_at = if let Decision::Wait(until) = decision { Some(until) } else { None };
    let (version, notes) = (update.version.clone(), update.body.clone().unwrap_or_default());
    let known = {
        let s = app.state::<UpdateService>();
        let s = s.state.lock().unwrap();
        s.phase == Phase::Available && s.version.as_ref() == Some(&version) && s.install_at == install_at
    };
    if !known {
        change(app, |s| {
            s.phase = Phase::Available;
            (s.version, s.notes, s.install_at) = (Some(version), notes, install_at);
            (s.progress, s.error) = (None, None);
        });
    }
    Ok(decision == Decision::InstallNow)
}

fn playing(app: &AppHandle) -> bool {
    app.try_state::<SoloistService>().and_then(|s| s.snapshot()).is_some_and(|s| matches!(s.status, PlaybackStatus::Playing | PlaybackStatus::Buffering))
}

/// Waits until nothing plays (for more than the moment between two songs).
async fn wait_for_pause(app: &AppHandle) {
    let start = std::time::Instant::now();
    let mut silent = 0;
    while silent < 3 && start.elapsed() < WAIT_FOR_PAUSE {
        silent = if playing(app) { 0 } else { silent + 1 };
        tokio::time::sleep(Duration::from_secs(5)).await;
    }
}

async fn download_and_install(app: &AppHandle, quiet: bool) -> Result<(), String> {
    let update = find(app).await?.ok_or("Echoes is already up to date.")?;
    change(app, |s| {
        s.phase = Phase::Downloading;
        s.quiet = quiet;
        s.version = Some(update.version.clone());
        (s.progress, s.error) = (Some(0.0), None);
    });
    let (mut got, mut shown) = (0u64, 0.0);
    let download = update.download(
        |chunk, total| {
            got += chunk as u64;
            let progress = total.filter(|t| *t > 0).map(|t| (got as f64 / t as f64).min(1.0));
            // A few updates a second are plenty.
            if progress.is_some_and(|p| p - shown >= 0.01) {
                shown = progress.unwrap_or(0.0);
                change(app, |s| s.progress = progress);
            }
        },
        || {},
    );
    // The signature is checked here; anything not signed with our key is refused.
    let bytes = tokio::time::timeout(DOWNLOAD_TIMEOUT, download).await.map_err(|_| "The download took too long.")?.map_err(|e| e.to_string())?;
    if quiet {
        change(app, |s| s.phase = Phase::Waiting);
        wait_for_pause(app).await;
    }
    change(app, |s| s.phase = Phase::Installing);
    tokio::time::sleep(Duration::from_millis(400)).await; // let the page show it
    // Windows: the installer starts, the app ends here and is opened again by it.
    update.install(bytes).map_err(|e| e.to_string())?;
    before_exit(app);
    app.restart()
}

async fn install(app: &AppHandle, quiet: bool) -> Result<(), String> {
    let svc = app.state::<UpdateService>();
    if svc.busy.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let result = download_and_install(app, quiet).await;
    svc.busy.store(false, Ordering::SeqCst);
    if let Err(e) = &result {
        eprintln!("update failed: {e}");
        change(app, |s| {
            s.phase = Phase::Available;
            s.progress = None;
            s.quiet = false;
            s.error = (!quiet).then(|| "The update couldn't be installed. Check your internet connection and try again.".to_string());
        });
    }
    result
}

/// Runs for as long as the app does.
pub async fn run(app: AppHandle) {
    let on = enabled(&app);
    change(&app, |s| {
        s.current = app.package_info().version.to_string();
        s.phase = if on { Phase::Current } else { Phase::Off };
    });
    if !on {
        return;
    }
    let mut failures = 0;
    loop {
        let wait = match check(&app).await {
            Ok(true) => {
                failures = 0;
                // Comes back only when it failed.
                if install(&app, true).await.is_err() { RETRY_INSTALL } else { CHECK_EVERY }
            }
            Ok(false) => {
                failures = 0;
                CHECK_EVERY
            }
            Err(e) => {
                failures += 1;
                if failures == 1 {
                    eprintln!("update check failed: {e}");
                }
                next_wait(failures)
            }
        };
        tokio::time::sleep(wait).await;
    }
}

#[tauri::command]
pub fn updater_state(svc: State<'_, UpdateService>) -> UpdateState {
    svc.state.lock().unwrap().clone()
}

/// "Check for updates" in Settings.
#[tauri::command]
pub async fn updater_check(app: AppHandle) -> Result<UpdateState, String> {
    if enabled(&app) {
        check(&app).await.map_err(|_| "Couldn't look for updates. Check your internet connection.")?;
    }
    Ok(app.state::<UpdateService>().state.lock().unwrap().clone())
}

#[tauri::command]
pub async fn updater_install(app: AppHandle) -> Result<(), String> {
    if !enabled(&app) {
        return Err("This build can't update itself.".into());
    }
    install(&app, false).await
}

/// "Later": up to 48 hours from the first time.
#[tauri::command]
pub fn updater_later(app: AppHandle) -> Result<(), String> {
    let version = app.state::<UpdateService>().state.lock().unwrap().version.clone().ok_or("There's no update to put off.")?;
    let saved = later(&load(&app), &version, now_ms());
    save(&app, &saved)?;
    change(&app, |s| {
        s.install_at = saved.later_at.map(|at| at + LATER_MS);
        s.error = None;
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: u64 = 3600 * 1000;
    const T: u64 = 1_800_000_000_000;

    fn at(ms: u64) -> Saved {
        Saved { later_at: Some(ms), version: Some("2.2.0".into()) }
    }

    #[test]
    fn a_new_version_is_shown_until_later_is_chosen() {
        assert_eq!(decide(&Saved::default(), T), Decision::Show);
        let s = later(&Saved::default(), "2.2.0", T);
        assert_eq!(decide(&s, T), Decision::Wait(T + 48 * HOUR));
    }

    #[test]
    fn installs_by_itself_after_48_hours_and_not_before() {
        assert_eq!(decide(&at(T), T + 48 * HOUR - 1), Decision::Wait(T + 48 * HOUR));
        assert_eq!(decide(&at(T), T + 48 * HOUR), Decision::InstallNow);
        assert_eq!(decide(&at(T), T + 1000 * HOUR), Decision::InstallNow, "the PC was off meanwhile");
    }

    #[test]
    fn later_again_or_a_newer_version_does_not_start_over() {
        let s = later(&at(T), "2.3.0", T + 40 * HOUR);
        assert_eq!((s.later_at, s.version.as_deref()), (Some(T), Some("2.3.0")));
    }

    #[test]
    fn a_clock_set_back_cannot_wait_forever() {
        assert_eq!(decide(&at(T + 9000 * HOUR), T), Decision::Wait(T + 48 * HOUR));
        assert_eq!(later(&at(T + 9000 * HOUR), "2.2.0", T).later_at, Some(T));
    }

    #[test]
    fn asks_less_often_after_failures() {
        assert_eq!(next_wait(1), Duration::from_secs(60));
        assert_eq!(next_wait(4), Duration::from_secs(480));
        assert_eq!(next_wait(500), CHECK_SLOWEST);
    }

    #[test]
    fn the_file_may_be_missing_things() {
        assert_eq!(serde_json::from_str::<Saved>("{}").unwrap(), Saved::default());
        assert_eq!(serde_json::from_str::<Saved>(r#"{"laterAt":5}"#).unwrap().later_at, Some(5));
    }
}
