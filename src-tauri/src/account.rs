//! Echoes accounts on this PC.
//!
//! Everything that connects Echoes to someone's Spotify is kept per Echoes
//! account (the Firebase `uid`, or `local` for the profile without an
//! account), so signing in with a new account never picks up the previous
//! person's connection:
//!
//! - files in `<app config dir>/accounts/<uid>/` (Soloist setup, Spotify Client ID choice),
//! - the listening history in `<app data dir>/accounts/<uid>/`,
//! - secrets in the OS credential store under `<name>:<uid>`,
//! - Soloist's own data folder (its Spotify pairing), one per account.
//!
//! Versions before 0.2.0 kept one shared copy. That copy ("legacy") isn't
//! handed to anyone automatically: the first account that opens asks the
//! person whether it's theirs.

use std::path::PathBuf;
use std::sync::RwLock;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const ACCOUNTS_DIR: &str = "accounts";
const LEGACY_FILE: &str = "legacy.json";

static ACTIVE: RwLock<Option<String>> = RwLock::new(None);

/// Firebase uids are 28 letters and digits; `local` is the profile without an account.
pub fn valid_uid(uid: &str) -> bool {
    !uid.is_empty() && uid.len() <= 128 && uid.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The account Echoes is working for, if one is signed in.
pub fn active() -> Option<String> {
    ACTIVE.read().unwrap().clone()
}

pub fn set_active(uid: Option<String>) {
    *ACTIVE.write().unwrap() = uid;
}

/// `<app config dir>/accounts/<uid>` for the active account.
pub fn config_dir(app: &AppHandle) -> Option<PathBuf> {
    let uid = active()?;
    app.path().app_config_dir().ok().map(|d| d.join(ACCOUNTS_DIR).join(uid))
}

/// `<app data dir>/accounts/<uid>` for the active account.
pub fn data_dir(app: &AppHandle) -> Option<PathBuf> {
    let uid = active()?;
    app.path().app_data_dir().ok().map(|d| d.join(ACCOUNTS_DIR).join(uid))
}

/// The credential-store user name for `base` and the active account.
pub fn keyring_user(base: &str) -> Option<String> {
    active().map(|uid| format!("{base}:{uid}"))
}

// ---------- The shared copy from before 0.2.0 ----------

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct LegacyState {
    /// The account that took it over.
    owner: Option<String>,
    /// Accounts that said it isn't theirs (not asked again).
    declined: Vec<String>,
}

fn legacy_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(ACCOUNTS_DIR).join(LEGACY_FILE))
}

fn legacy_state(app: &AppHandle) -> LegacyState {
    legacy_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_legacy_state(app: &AppHandle, s: &LegacyState) -> Result<(), String> {
    let path = legacy_path(app).ok_or("No config folder.")?;
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, serde_json::to_string_pretty(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// Whether a shared Spotify or Soloist connection from before 0.2.0 is still unclaimed.
fn legacy_connection_exists(app: &AppHandle) -> bool {
    crate::providers::metadata::spotify_web::legacy_exists(app) || crate::providers::soloist::config::legacy_exists(app)
}

/// Whether the active account should be asked about the shared connection.
pub fn legacy_offer(app: &AppHandle) -> bool {
    let Some(uid) = active() else { return false };
    let s = legacy_state(app);
    s.owner.is_none() && !s.declined.contains(&uid) && legacy_connection_exists(app)
}

/// The active account takes over the shared connection.
pub fn claim_legacy(app: &AppHandle) -> Result<(), String> {
    let uid = active().ok_or("Sign in first.")?;
    let mut s = legacy_state(app);
    if s.owner.is_some() {
        return Err("That connection already belongs to another account.".into());
    }
    crate::providers::metadata::spotify_web::claim_legacy(app)?;
    crate::providers::soloist::config::claim_legacy(app)?;
    crate::providers::metadata::claim_legacy_history(app);
    s.owner = Some(uid);
    save_legacy_state(app, &s)
}

/// The active account says the shared connection isn't theirs.
pub fn decline_legacy(app: &AppHandle) -> Result<(), String> {
    let uid = active().ok_or("Sign in first.")?;
    let mut s = legacy_state(app);
    if !s.declined.contains(&uid) {
        s.declined.push(uid);
    }
    save_legacy_state(app, &s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uid_shape() {
        assert!(valid_uid("aZ09xYk3LmQ2Rt5Uv7Wx9Yz1Ab2C"));
        assert!(valid_uid("local"));
        assert!(!valid_uid(""));
        assert!(!valid_uid("../x"));
        assert!(!valid_uid("a b"));
        assert!(!valid_uid(&"a".repeat(129)));
    }
}
