//! Two-level cache for metadata pages: memory, then one JSON file per entry in
//! the app's cache folder. Entries carry the time they were stored; callers
//! pick how old is still fresh. Stale entries are kept as an offline fallback.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Serialize, Deserialize, Clone)]
struct Entry {
    stored_at: u64,
    value: Value,
}

pub struct Cache {
    dir: Option<PathBuf>,
    mem: Mutex<HashMap<String, Entry>>,
    /// Keys known not to be on disk (recommendations ask about thousands).
    missing: Mutex<HashSet<String>>,
}

pub enum Hit<T> {
    Fresh(T),
    Stale(T),
    Miss,
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Keys become file names, so only keep safe characters.
fn file_name(key: &str) -> String {
    let safe: String = key.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).collect();
    format!("{safe}.json")
}

impl Cache {
    pub fn new(dir: Option<PathBuf>) -> Self {
        if let Some(d) = &dir {
            let _ = std::fs::create_dir_all(d);
        }
        Self { dir, mem: Mutex::default(), missing: Mutex::default() }
    }

    fn path(&self, key: &str) -> Option<PathBuf> {
        self.dir.as_deref().map(|d: &Path| d.join(file_name(key)))
    }

    fn load(&self, key: &str) -> Option<Entry> {
        if let Some(e) = self.mem.lock().unwrap().get(key) {
            return Some(e.clone());
        }
        if self.missing.lock().unwrap().contains(key) {
            return None;
        }
        let Ok(text) = std::fs::read_to_string(self.path(key)?) else {
            self.missing.lock().unwrap().insert(key.to_string());
            return None;
        };
        let entry: Entry = serde_json::from_str(&text).ok()?;
        self.mem.lock().unwrap().insert(key.to_string(), entry.clone());
        Some(entry)
    }

    pub fn get<T: DeserializeOwned>(&self, key: &str, max_age: Duration) -> Hit<T> {
        let Some(entry) = self.load(key) else { return Hit::Miss };
        let Ok(value) = serde_json::from_value::<T>(entry.value) else { return Hit::Miss };
        if now_secs().saturating_sub(entry.stored_at) <= max_age.as_secs() {
            Hit::Fresh(value)
        } else {
            Hit::Stale(value)
        }
    }

    pub fn put<T: Serialize>(&self, key: &str, value: &T) {
        let Ok(value) = serde_json::to_value(value) else { return };
        let entry = Entry { stored_at: now_secs(), value };
        if let (Some(path), Ok(text)) = (self.path(key), serde_json::to_string(&entry)) {
            let _ = std::fs::write(path, text);
        }
        self.mem.lock().unwrap().insert(key.to_string(), entry);
        self.missing.lock().unwrap().remove(key);
    }

    /// Drops every entry whose key starts with `prefix` (e.g. one account's
    /// Spotify pages after it signs out of Spotify).
    pub fn clear_prefix(&self, prefix: &str) {
        self.mem.lock().unwrap().retain(|k, _| !k.starts_with(prefix));
        let file_prefix = file_name(prefix);
        let file_prefix = file_prefix.trim_end_matches(".json");
        if let Some(dir) = &self.dir {
            if let Ok(entries) = std::fs::read_dir(dir) {
                for e in entries.flatten() {
                    let name = e.file_name().to_string_lossy().into_owned();
                    if name.starts_with(file_prefix) && name.ends_with(".json") {
                        let _ = std::fs::remove_file(e.path());
                    }
                }
            }
        }
    }

    /// Forgets the memory copy (the disk copy stays).
    pub fn forget_memory(&self) {
        self.mem.lock().unwrap().clear();
        self.missing.lock().unwrap().clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_stale_and_disk_roundtrip() {
        let dir = std::env::temp_dir().join(format!("echoes-cache-test-{}", std::process::id()));
        let cache = Cache::new(Some(dir.clone()));
        cache.put("album:abc", &vec![1, 2, 3]);
        assert!(matches!(cache.get::<Vec<i32>>("album:abc", Duration::from_secs(60)), Hit::Fresh(v) if v == vec![1, 2, 3]));
        // A new instance reads it back from disk.
        let again = Cache::new(Some(dir.clone()));
        assert!(matches!(again.get::<Vec<i32>>("album:abc", Duration::from_secs(60)), Hit::Fresh(_)));
        assert!(matches!(again.get::<Vec<i32>>("album:missing", Duration::from_secs(60)), Hit::Miss));
        assert_eq!(file_name("artist:../../x"), "artist_______x.json");
        cache.put("u:alice:web:liked", &1);
        cache.put("u:bob:web:liked", &2);
        cache.clear_prefix("u:alice:");
        cache.forget_memory();
        assert!(matches!(cache.get::<i32>("u:alice:web:liked", Duration::from_secs(60)), Hit::Miss));
        assert!(matches!(cache.get::<i32>("u:bob:web:liked", Duration::from_secs(60)), Hit::Fresh(2)));
        let _ = std::fs::remove_dir_all(dir);
    }
}
