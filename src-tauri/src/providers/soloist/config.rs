//! Soloist setup: where soloist.exe is, the device name, and the API key.
//!
//! Per Echoes account (see `crate::account`), so a new account never uses
//! someone else's Soloist pairing:
//! - Settings live in `<app config dir>/accounts/<uid>/soloist.json`.
//! - Soloist's own data folder (its Spotify pairing) is
//!   `<app data dir>/accounts/<uid>/soloist`, unless the account took over
//!   the shared one from before 0.2.0.
//! - The API key lives in the OS credential store under `api-key:<uid>`,
//!   never in a file, and is never sent back to the frontend.
//!   `SOLOIST_API_KEY` in the environment overrides it (for development).
//!
//! Only where soloist.exe is (`soloist-exe.json`) is shared: it's the same
//! program for everyone on this PC.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const CONFIG_FILE: &str = "soloist.json";
const EXE_FILE: &str = "soloist-exe.json";
const DATA_FOLDER: &str = "soloist";
const KEYRING_SERVICE: &str = "com.echoesmusic.app/soloist";
const KEYRING_USER: &str = "api-key";
pub const ENV_API_KEY: &str = "SOLOIST_API_KEY";
pub const DEFAULT_DEVICE_NAME: &str = "Echoes Music";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct SoloistConfig {
    pub exe_path: Option<PathBuf>,
    pub device_name: String,
    /// None = Soloist's default (%LOCALAPPDATA%\soloist\data).
    pub data_dir: Option<PathBuf>,
    pub auto_start: bool,
    pub onboarding_done: bool,
    /// The last volume the user chose (0..100). See [`startup_volume`].
    pub volume: Option<u8>,
}

impl Default for SoloistConfig {
    fn default() -> Self {
        Self {
            exe_path: None,
            device_name: DEFAULT_DEVICE_NAME.into(),
            data_dir: None,
            auto_start: true,
            onboarding_done: false,
            volume: None,
        }
    }
}

/// Volume for a fresh start when nothing usable is remembered.
pub const DEFAULT_VOLUME: u8 = 80;
/// Below this a start would sound silent, so it starts at [`DEFAULT_VOLUME`] instead.
pub const MIN_STARTUP_VOLUME: u8 = 15;

/// What Soloist starts at: the user's last volume, unless that was (nearly) muted.
pub fn startup_volume(config: &SoloistConfig) -> u8 {
    match config.volume {
        Some(v) if v >= MIN_STARTUP_VOLUME => v.min(100),
        _ => DEFAULT_VOLUME,
    }
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    crate::account::config_dir(app).map(|d| d.join(CONFIG_FILE)).ok_or_else(|| "No Echoes account is signed in.".into())
}

fn legacy_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(CONFIG_FILE))
}

fn exe_path_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(EXE_FILE))
}

fn read_json<T: serde::de::DeserializeOwned>(path: Option<PathBuf>) -> Option<T> {
    path.and_then(|p| std::fs::read_to_string(p).ok()).and_then(|s| serde_json::from_str(&s).ok())
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, serde_json::to_string_pretty(value).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct ExeFile {
    exe_path: Option<PathBuf>,
}

/// Where soloist.exe was last chosen on this PC (by any account).
fn shared_exe(app: &AppHandle) -> Option<PathBuf> {
    read_json::<ExeFile>(exe_path_file(app))
        .and_then(|f| f.exe_path)
        .or_else(|| read_json::<SoloistConfig>(legacy_path(app)).and_then(|c| c.exe_path))
}

/// The active account's Soloist setup (defaults when none is signed in).
pub fn load(app: &AppHandle) -> SoloistConfig {
    let mut c: SoloistConfig = read_json(config_path(app).ok()).unwrap_or_default();
    if c.exe_path.is_none() {
        c.exe_path = shared_exe(app);
    }
    c
}

pub fn save(app: &AppHandle, config: &SoloistConfig) -> Result<(), String> {
    write_json(&config_path(app)?, config)?;
    if let (Some(exe), Some(file)) = (config.exe_path.clone(), exe_path_file(app)) {
        let _ = write_json(&file, &ExeFile { exe_path: Some(exe) });
    }
    Ok(())
}

/// Soloist's data directory (device identity, stored session, ws.addr/ws.port)
/// for the active account.
pub fn data_dir(app: &AppHandle, config: &SoloistConfig) -> Option<PathBuf> {
    config.data_dir.clone().or_else(|| crate::account::data_dir(app).map(|d| d.join(DATA_FOLDER)))
}

/// The folder Soloist used by default before 0.2.0 (shared by everyone).
fn legacy_data_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("soloist").join("data"))
}

/// A Soloist setup from before 0.2.0 that was finished or has a key.
pub fn legacy_exists(app: &AppHandle) -> bool {
    legacy_entry().and_then(|e| e.get_password().ok()).is_some_and(|k| !k.is_empty())
        || read_json::<SoloistConfig>(legacy_path(app)).is_some_and(|c| c.onboarding_done)
}

/// Moves the shared Soloist setup, key and pairing to the active account.
pub fn claim_legacy(app: &AppHandle) -> Result<(), String> {
    if let Some(legacy) = legacy_entry() {
        if let Ok(key) = legacy.get_password() {
            if !key.is_empty() {
                entry()?.set_password(&key).map_err(|e| format!("Couldn't save the key: {e}"))?;
            }
            let _ = legacy.delete_credential();
        }
    }
    if let Some(mut c) = read_json::<SoloistConfig>(legacy_path(app)) {
        // Keep using the folder that holds the existing pairing.
        if c.data_dir.is_none() {
            c.data_dir = legacy_data_dir();
        }
        save(app, &c)?;
        if let Some(p) = legacy_path(app) {
            let _ = std::fs::remove_file(p);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_volume_is_never_near_zero() {
        let with = |volume| SoloistConfig { volume, ..Default::default() };
        assert_eq!(startup_volume(&with(None)), DEFAULT_VOLUME);
        assert_eq!(startup_volume(&with(Some(0))), DEFAULT_VOLUME);
        assert_eq!(startup_volume(&with(Some(MIN_STARTUP_VOLUME - 1))), DEFAULT_VOLUME);
        assert_eq!(startup_volume(&with(Some(MIN_STARTUP_VOLUME))), MIN_STARTUP_VOLUME);
        assert_eq!(startup_volume(&with(Some(90))), 90);
    }
}

// ---------- soloist.exe ----------

/// The Soloist program's file name on this platform.
#[cfg(windows)]
pub const EXE_NAME: &str = "soloist.exe";
#[cfg(not(windows))]
pub const EXE_NAME: &str = "soloist";

/// Only run a file actually called soloist.exe (or `soloist` on macOS and Linux).
pub fn validate_exe(path: &Path) -> Result<(), String> {
    let name_ok = path
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.eq_ignore_ascii_case(EXE_NAME));
    if !name_ok {
        return Err(format!("Choose the file named {EXE_NAME}."));
    }
    if !path.is_file() {
        return Err(format!("{} doesn't exist.", path.display()));
    }
    Ok(())
}

/// Likely places for soloist.exe after downloading and extracting the ZIP.
pub fn find_exe_candidates() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        dirs.push(local.join("soloist"));
        dirs.push(local.join("Programs").join("soloist"));
    }
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    if let Some(home) = home {
        for base in [home.join("Downloads"), home.join("Desktop"), home.join("Documents")] {
            dirs.push(base.clone());
            // One level deep: the extracted ZIP folder, whatever it was called.
            if let Ok(entries) = std::fs::read_dir(&base) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    let looks_right = p.is_dir()
                        && p.file_name()
                            .and_then(|n| n.to_str())
                            .is_some_and(|n| n.to_ascii_lowercase().contains("soloist"));
                    if looks_right {
                        dirs.push(p.clone());
                        // ZIPs often extract into a nested folder of the same name.
                        if let Ok(inner) = std::fs::read_dir(&p) {
                            dirs.extend(inner.flatten().map(|e| e.path()).filter(|p| p.is_dir()));
                        }
                    }
                }
            }
        }
    }
    let mut found: Vec<PathBuf> = dirs.into_iter().map(|d| d.join(EXE_NAME)).filter(|p| p.is_file()).collect();
    found.dedup();
    found
}

// ---------- API key ----------

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum KeySource {
    Environment,
    CredentialManager,
    None,
}

fn entry() -> Result<keyring::Entry, String> {
    let user = crate::account::keyring_user(KEYRING_USER).ok_or("No Echoes account is signed in.")?;
    keyring::Entry::new(KEYRING_SERVICE, &user).map_err(|e| e.to_string())
}

fn legacy_entry() -> Option<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok()
}

fn env_key() -> Option<String> {
    std::env::var(ENV_API_KEY).ok().map(|k| k.trim().to_string()).filter(|k| !k.is_empty())
}

pub fn api_key() -> Option<String> {
    env_key().or_else(|| entry().ok()?.get_password().ok()).filter(|k| !k.is_empty())
}

pub fn key_source() -> KeySource {
    if env_key().is_some() {
        KeySource::Environment
    } else if entry().ok().and_then(|e| e.get_password().ok()).is_some_and(|k| !k.is_empty()) {
        KeySource::CredentialManager
    } else {
        KeySource::None
    }
}

pub fn set_api_key(key: &str) -> Result<(), String> {
    let key = key.trim();
    if key.is_empty() {
        return Err("Paste your Soloist API key.".into());
    }
    if key.len() > 512 || key.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("That doesn't look like a Soloist API key (it has spaces or is too long).".into());
    }
    entry()?.set_password(key).map_err(|e| format!("Couldn't save the key in Credential Manager: {e}"))
}

pub fn clear_api_key() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
