//! Tauri commands: the frontend's only way into the providers.

use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::account;
use crate::providers::metadata::MetadataService;
use crate::providers::playback::{PlaybackCommand, PlaybackSnapshot};
use crate::providers::soloist::config::{self, KeySource};
use crate::providers::soloist::{process, ConnectionInfo, SoloistService};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SoloistSetup {
    exe_path: Option<PathBuf>,
    exe_candidates: Vec<PathBuf>,
    device_name: String,
    auto_start: bool,
    onboarding_done: bool,
    /// Where the key comes from. The key itself is never returned.
    key_source: KeySource,
    data_dir: Option<PathBuf>,
    /// The volume a session should start at (never near 0).
    startup_volume: u8,
    min_startup_volume: u8,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExeCheck {
    ok: bool,
    version: Option<String>,
    expired: bool,
    message: Option<String>,
}

#[tauri::command]
pub fn soloist_get_setup(app: AppHandle) -> SoloistSetup {
    let c = config::load(&app);
    SoloistSetup {
        exe_candidates: config::find_exe_candidates(),
        data_dir: config::data_dir(&app, &c),
        startup_volume: config::startup_volume(&c),
        min_startup_volume: config::MIN_STARTUP_VOLUME,
        exe_path: c.exe_path,
        device_name: c.device_name,
        auto_start: c.auto_start,
        onboarding_done: c.onboarding_done,
        key_source: config::key_source(),
    }
}

#[tauri::command]
pub fn soloist_save_setup(
    app: AppHandle,
    exe_path: Option<PathBuf>,
    device_name: Option<String>,
    auto_start: Option<bool>,
    onboarding_done: Option<bool>,
) -> Result<(), String> {
    let mut c = config::load(&app);
    if let Some(p) = exe_path {
        config::validate_exe(&p)?;
        c.exe_path = Some(p);
    }
    if let Some(name) = device_name {
        let name = name.trim();
        if name.is_empty() || name.len() > 64 {
            return Err("Device name must be 1–64 characters.".into());
        }
        c.device_name = name.to_string();
    }
    if let Some(a) = auto_start {
        c.auto_start = a;
    }
    if let Some(d) = onboarding_done {
        c.onboarding_done = d;
    }
    config::save(&app, &c)
}

/// Remembers the user's chosen volume for the next start.
#[tauri::command]
pub fn soloist_remember_volume(app: AppHandle, volume: u8) -> Result<(), String> {
    let mut c = config::load(&app);
    let volume = volume.min(100);
    if c.volume == Some(volume) {
        return Ok(());
    }
    c.volume = Some(volume);
    config::save(&app, &c)
}

#[tauri::command]
pub fn soloist_set_api_key(key: String) -> Result<(), String> {
    config::set_api_key(&key)
}

#[tauri::command]
pub fn soloist_clear_api_key() -> Result<(), String> {
    config::clear_api_key()
}

#[tauri::command]
pub async fn soloist_check_exe(path: PathBuf) -> ExeCheck {
    if let Err(e) = config::validate_exe(&path) {
        return ExeCheck { ok: false, version: None, expired: false, message: Some(e) };
    }
    match process::check_version(&path).await {
        Ok(v) => ExeCheck { ok: true, version: Some(v), expired: false, message: None },
        Err((code, text)) => ExeCheck {
            ok: false,
            version: None,
            expired: code == Some(process::EXIT_BUILD_EXPIRED),
            message: Some(if text.is_empty() { format!("soloist.exe exited with code {code:?}") } else { text }),
        },
    }
}

#[tauri::command]
pub fn soloist_start(service: State<'_, SoloistService>) {
    service.start();
}

#[tauri::command]
pub fn soloist_stop(service: State<'_, SoloistService>) {
    service.stop();
}

#[tauri::command]
pub fn soloist_connection(service: State<'_, SoloistService>) -> ConnectionInfo {
    service.connection()
}

#[tauri::command]
pub fn playback_snapshot(service: State<'_, SoloistService>) -> Option<PlaybackSnapshot> {
    service.snapshot()
}

#[tauri::command]
pub fn playback_command(service: State<'_, SoloistService>, command: PlaybackCommand) -> Result<(), String> {
    service.command(command)
}

/// Where Echoes Music's installers are published (Settings → Check for updates).
pub const RELEASES_URL: &str = "https://github.com/warkhora/echoes-music/releases/latest";

/// Opens one of a fixed set of help destinations (no arbitrary URLs).
#[tauri::command]
pub fn soloist_open(app: AppHandle, target: String) -> Result<(), String> {
    let url = match target.as_str() {
        "dashboard" => "https://developer.spotify.com/dashboard/soloist",
        "docs" => "https://developer.spotify.com/documentation/soloist/tutorials/getting-started",
        // The direct download is the Windows build; elsewhere, Spotify's page lists the builds.
        "download" if cfg!(windows) => "https://soloist-builds.spotifycdn.com/soloist_release_windows_x86_64.zip",
        "download" => "https://developer.spotify.com/documentation/soloist/tutorials/getting-started",
        "premium" => "https://www.spotify.com/account/overview/",
        "webDashboard" => "https://developer.spotify.com/dashboard",
        "webApps" => "https://www.spotify.com/account/apps/",
        "releases" => RELEASES_URL,
        "firewall" if !cfg!(windows) => return Err("This shortcut is for Windows.".into()),
        "firewall" => {
            // Windows' "Allow an app through firewall" page.
            return std::process::Command::new("control.exe")
                .args(["/name", "Microsoft.WindowsFirewall", "/page", "pageConfigureApps"])
                .spawn()
                .map(|_| ())
                .map_err(|e| e.to_string());
        }
        "exeFolder" => {
            let c = config::load(&app);
            let exe = c.exe_path.ok_or("soloist.exe isn't set yet.")?;
            return app.opener().reveal_item_in_dir(exe).map_err(|e| e.to_string());
        }
        _ => return Err("Unknown link.".into()),
    };
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

// ---------- Echoes accounts ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountStatus {
    uid: Option<String>,
    /// A Spotify/Soloist connection saved before 0.2.0 (shared by everyone on
    /// this PC) isn't anyone's yet: ask this account whether it's theirs.
    legacy_offer: bool,
}

fn account_status(app: &AppHandle) -> AccountStatus {
    AccountStatus { uid: account::active(), legacy_offer: account::legacy_offer(app) }
}

/// Starts this account's own Soloist, if it has finished setting one up.
fn start_soloist_if_set_up(app: &AppHandle, soloist: &SoloistService) {
    let c = config::load(app);
    if c.onboarding_done && c.auto_start {
        soloist.start();
    }
}

/// The Echoes account in use (Firebase uid, or `local`). Everything from the
/// previous account (Soloist session, Spotify tokens, history) is let go first.
#[tauri::command]
pub fn account_activate(app: AppHandle, soloist: State<'_, SoloistService>, meta: State<'_, MetadataService>, uid: String) -> Result<AccountStatus, String> {
    if !account::valid_uid(&uid) {
        return Err("That account id isn't valid.".into());
    }
    if account::active().as_deref() != Some(uid.as_str()) {
        soloist.stop();
        account::set_active(Some(uid));
        meta.switch_account();
        start_soloist_if_set_up(&app, &soloist);
    }
    Ok(account_status(&app))
}

/// Signed out: no account's connections are used until the next sign-in.
#[tauri::command]
pub fn account_deactivate(soloist: State<'_, SoloistService>, meta: State<'_, MetadataService>) {
    if account::active().is_some() {
        soloist.stop();
        account::set_active(None);
        meta.switch_account();
    }
}

/// "Yes, that's mine": the active account takes over the shared connection.
#[tauri::command]
pub fn account_claim_legacy(app: AppHandle, soloist: State<'_, SoloistService>, meta: State<'_, MetadataService>) -> Result<AccountStatus, String> {
    account::claim_legacy(&app)?;
    soloist.stop();
    meta.switch_account();
    start_soloist_if_set_up(&app, &soloist);
    Ok(account_status(&app))
}

/// "Not mine": don't ask this account again.
#[tauri::command]
pub fn account_decline_legacy(app: AppHandle) -> Result<AccountStatus, String> {
    account::decline_legacy(&app)?;
    Ok(account_status(&app))
}
