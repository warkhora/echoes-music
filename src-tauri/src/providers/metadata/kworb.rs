//! Monthly listeners from kworb.net's daily chart of Spotify artists
//! (`listeners.html`, then `listeners2.html`, … about 27,500 artists in all).
//! Spotify doesn't give apps this number; Kworb publishes it once a day.
//!
//! - Pages are read in order and only until the artist is found.
//! - Each page is fetched at most once every 24 hours and kept on disk as
//!   artist ID → (listeners, rank), so most lookups need no request at all.
//! - Artists Kworb doesn't list get `None`, and the app shows nothing.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

const BASE: &str = "https://kworb.net/spotify/";
/// How long a fetched page counts as fresh.
const TTL_SECS: u64 = 24 * 3600;
/// Kworb has 11 pages today; stop at the first missing one, or here.
const MAX_PAGES: usize = 20;
/// After a failed request, don't ask Kworb again for a while.
const RETRY_AFTER: Duration = Duration::from_secs(10 * 60);
const FILE: &str = "kworb.json";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MonthlyListeners {
    pub listeners: u64,
    /// Position on Kworb's chart (1 = most monthly listeners on Spotify).
    pub rank: u32,
}

#[derive(Serialize, Deserialize, Default)]
struct Page {
    /// Unix seconds.
    fetched: u64,
    /// The page doesn't exist (past the end of the chart).
    missing: bool,
    /// Spotify artist ID → (listeners, rank).
    artists: HashMap<String, (u64, u32)>,
}

#[derive(Serialize, Deserialize, Default)]
struct Store {
    pages: BTreeMap<usize, Page>,
}

#[derive(Default)]
struct State {
    store: Option<Store>,
    failed_at: Option<Instant>,
}

pub struct Kworb {
    http: reqwest::Client,
    path: Option<PathBuf>,
    /// One lookup at a time, so a page is never fetched twice in parallel.
    state: tokio::sync::Mutex<State>,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn page_url(n: usize) -> String {
    if n == 1 { format!("{BASE}listeners.html") } else { format!("{BASE}listeners{n}.html") }
}

/// Spotify artist IDs are 22 base-62 characters.
pub fn valid_artist_id(id: &str) -> bool {
    id.len() == 22 && id.chars().all(|c| c.is_ascii_alphanumeric())
}

/// Reads the chart rows: `<tr><td>RANK</td>…href="artist/ID_songs.html">NAME</a>…<td>LISTENERS</td>`.
pub fn parse_page(html: &str) -> HashMap<String, (u64, u32)> {
    let mut out = HashMap::new();
    for row in html.split("<tr><td>").skip(1) {
        let Some((rank, rest)) = row.split_once("</td>") else { continue };
        let Ok(rank) = rank.trim().parse::<u32>() else { continue };
        let Some(i) = rest.find("href=\"artist/") else { continue };
        let rest = &rest[i + "href=\"artist/".len()..];
        let Some(id) = rest.get(..22).filter(|id| valid_artist_id(id)) else { continue };
        // The listeners cell comes right after the artist cell.
        let Some(j) = rest.find("</a></div></td><td>") else { continue };
        let rest = &rest[j + "</a></div></td><td>".len()..];
        let Some((count, _)) = rest.split_once("</td>") else { continue };
        let digits: String = count.chars().filter(|c| c.is_ascii_digit()).collect();
        if let Ok(listeners) = digits.parse::<u64>() {
            out.entry(id.to_string()).or_insert((listeners, rank));
        }
    }
    out
}

impl Kworb {
    pub fn new(http: reqwest::Client, cache_dir: Option<PathBuf>) -> Self {
        Self { http, path: cache_dir.map(|d| d.join(FILE)), state: tokio::sync::Mutex::new(State::default()) }
    }

    fn load(&self) -> Store {
        self.path
            .as_ref()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    fn save(&self, store: &Store) {
        let Some(path) = &self.path else { return };
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(json) = serde_json::to_string(store) {
            let _ = std::fs::write(path, json);
        }
    }

    async fn fetch_page(&self, n: usize) -> Result<Page, String> {
        let resp = self.http.get(page_url(n)).send().await.map_err(|e| format!("Couldn't reach kworb.net: {e}"))?;
        if resp.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(Page { fetched: now(), missing: true, artists: HashMap::new() });
        }
        let html = resp.error_for_status().map_err(|e| e.to_string())?.text().await.map_err(|e| e.to_string())?;
        let artists = parse_page(&html);
        if artists.is_empty() {
            // A page that exists but has no rows means Kworb changed its layout.
            return Err("kworb.net's chart couldn't be read.".into());
        }
        Ok(Page { fetched: now(), missing: false, artists })
    }

    /// The artist's monthly listeners, or None if Kworb doesn't list them.
    pub async fn lookup(&self, artist_id: &str) -> Result<Option<MonthlyListeners>, String> {
        if !valid_artist_id(artist_id) {
            return Ok(None);
        }
        let mut state = self.state.lock().await;
        if state.store.is_none() {
            state.store = Some(self.load());
        }
        let may_fetch = state.failed_at.is_none_or(|t| t.elapsed() >= RETRY_AFTER);
        let mut changed = false;
        let mut result = Ok(None);
        for n in 1..=MAX_PAGES {
            let store = state.store.as_mut().expect("loaded above");
            let fresh = store.pages.get(&n).is_some_and(|p| now().saturating_sub(p.fetched) < TTL_SECS);
            if !fresh && may_fetch {
                match self.fetch_page(n).await {
                    Ok(page) => {
                        store.pages.insert(n, page);
                        changed = true;
                    }
                    Err(e) => {
                        state.failed_at = Some(Instant::now());
                        // Keep going with an older copy if there is one.
                        if !state.store.as_ref().is_some_and(|s| s.pages.contains_key(&n)) {
                            result = Err(e);
                            break;
                        }
                    }
                }
            }
            let Some(page) = state.store.as_ref().and_then(|s| s.pages.get(&n)) else { break };
            if let Some(&(listeners, rank)) = page.artists.get(artist_id) {
                result = Ok(Some(MonthlyListeners { listeners, rank }));
                break;
            }
            if page.missing {
                break;
            }
        }
        if changed {
            if let Some(store) = &state.store {
                self.save(store);
            }
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"<table><thead><tr>
<th>#</th><th class="text">Artist</th><th>Listeners</th><th>Daily +/-</th><th>Peak</th><th>PkListeners</th></tr></thead><tbody>
<tr><td>1</td><td class="text"><div><a href="artist/1uNFoZAHBGtllmzznpCI3s_songs.html">Justin Bieber</a></div></td><td>127,366,152</td><td>535,600</td><td>1</td><td class="smaller">146,972,758</td></tr>
<tr><td>2</td><td class="text"><div><a href="artist/0du5cEVh5yTK9QJze8zA0C_songs.html">Bruno Mars</a></div></td><td>121,997,230</td><td>-119,371</td><td>1</td><td class="smaller">151,079,821</td></tr>
<tr><td>2500</td><td class="text"><div><a href="artist/0YWxKQj2Go9CGHCp77UOyy_songs.html">Fab &amp; Co</a></div></td><td>6,089,016</td><td>29,382</td><td>1784</td><td class="smaller">6,100,925</td></tr>
<tr><td>x</td><td class="text"><div><a href="artist/short_songs.html">Broken</a></div></td><td>1</td></tr>
</tbody></table>"#;

    #[test]
    fn parses_rows() {
        let m = parse_page(SAMPLE);
        assert_eq!(m.len(), 3);
        assert_eq!(m["1uNFoZAHBGtllmzznpCI3s"], (127_366_152, 1));
        assert_eq!(m["0du5cEVh5yTK9QJze8zA0C"], (121_997_230, 2));
        assert_eq!(m["0YWxKQj2Go9CGHCp77UOyy"], (6_089_016, 2500));
    }

    /// Against a saved copy of a real page: `KWORB_PAGE=path cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn parses_a_real_page() {
        let html = std::fs::read_to_string(std::env::var("KWORB_PAGE").unwrap()).unwrap();
        assert_eq!(parse_page(&html).len(), 2500);
    }

    /// Talks to kworb.net: `cargo test kworb -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn live_lookup() {
        let dir = std::env::temp_dir().join(format!("echoes-kworb-test-{}", std::process::id()));
        let k = Kworb::new(reqwest::Client::builder().user_agent("EchoesMusic-test").build().unwrap(), Some(dir.clone()));
        let started = Instant::now();
        let bruno = k.lookup("0du5cEVh5yTK9QJze8zA0C").await.unwrap().expect("listed");
        assert!(bruno.listeners > 10_000_000 && bruno.rank < 100, "{bruno:?}");
        let first = started.elapsed();
        // Not on the chart: walks every page once, then answers from the saved copy.
        assert_eq!(k.lookup("0000000000000000000000").await.unwrap(), None);
        let walked = started.elapsed();
        let again = Instant::now();
        assert_eq!(k.lookup("0000000000000000000000").await.unwrap(), None);
        // A fresh instance reads the file instead of the network.
        let k2 = Kworb::new(reqwest::Client::new(), Some(dir.clone()));
        assert_eq!(k2.lookup("0du5cEVh5yTK9QJze8zA0C").await.unwrap(), Some(bruno));
        println!("first {first:?}, full walk {walked:?}, cached {:?}, file {} KB", again.elapsed(), std::fs::metadata(dir.join(FILE)).unwrap().len() / 1024);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn page_urls() {
        assert_eq!(page_url(1), "https://kworb.net/spotify/listeners.html");
        assert_eq!(page_url(3), "https://kworb.net/spotify/listeners3.html");
    }

    #[test]
    fn artist_ids() {
        assert!(valid_artist_id("1uNFoZAHBGtllmzznpCI3s"));
        assert!(!valid_artist_id("1uNFoZAHBGtllmzznpCI3"));
        assert!(!valid_artist_id("../../etc/passwd/xxxxx"));
    }
}
