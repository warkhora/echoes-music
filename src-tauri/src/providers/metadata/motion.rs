//! Animated album covers ("motion artwork") from Apple Music.
//!
//! 1. The iTunes Search API (no key) finds the album's Apple Music page.
//! 2. That page's `<script id="serialized-server-data">` JSON names an HLS
//!    stream (`.m3u8`) for the square motion cover, when the album has one.
//!
//! Done here rather than in the webview, which can't read apple.com pages
//! (CORS). Hits and misses are both cached, so each album is looked up once.

use std::time::Duration;

use serde_json::Value;

use super::cache::{Cache, Hit};
use super::releases::normalize_title;

const SEARCH: &str = "https://itunes.apple.com/search";
const TTL_HIT: Duration = Duration::from_secs(30 * 24 * 3600);
/// Albums get motion covers later sometimes, so a miss is asked about again.
const TTL_MISS: Duration = Duration::from_secs(3 * 24 * 3600);
/// Bumped when lookups get better, so albums cached as misses are asked again.
const KEY_VERSION: &str = "motion2";
/// Editions of the album to try (standard, deluxe, …): one may have motion art.
const MAX_EDITIONS: usize = 3;
/// Keys under which Apple's page data has held the square video, newest first.
const SQUARE_KEYS: [&str; 2] = ["motionDetailSquare", "motionSquareVideo1x1"];

pub async fn lookup(http: &reqwest::Client, cache: &Cache, artist: &str, album: &str) -> Result<Option<String>, String> {
    let (artist_n, album_n) = (normalize_title(artist), normalize_title(album));
    if artist_n.is_empty() || album_n.is_empty() {
        return Ok(None);
    }
    let key = format!("{KEY_VERSION}:{artist_n}|{album_n}");
    let stale = match cache.get::<Option<String>>(&key, TTL_HIT) {
        Hit::Fresh(Some(url)) => return Ok(Some(url)),
        Hit::Fresh(None) => match cache.get::<Option<String>>(&key, TTL_MISS) {
            Hit::Fresh(v) => return Ok(v),
            _ => None,
        },
        Hit::Stale(v) => v,
        Hit::Miss => None,
    };
    match fetch(http, artist, album).await {
        Ok(found) => {
            cache.put(&key, &found);
            Ok(found)
        }
        // Offline: keep showing what was found before.
        Err(e) => stale.map(Some).ok_or(e),
    }
}

async fn fetch(http: &reqwest::Client, artist: &str, album: &str) -> Result<Option<String>, String> {
    let term = format!("{artist} {album}");
    let found: Value = http
        .get(SEARCH)
        .query(&[("term", term.as_str()), ("entity", "album"), ("limit", "5")])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    for page_url in matching_albums(&found, artist, album).into_iter().take(MAX_EDITIONS) {
        if !page_url.starts_with("https://music.apple.com/") {
            continue;
        }
        let html = http.get(&page_url).send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.text().await.map_err(|e| e.to_string())?;
        if let Some(url) = motion_url(&html) {
            return Ok(Some(url));
        }
    }
    Ok(None)
}

/// The search result that is really this album by this artist (not a namesake).
pub fn matching_album(found: &Value, artist: &str, album: &str) -> Option<String> {
    matching_albums(found, artist, album).into_iter().next()
}

/// Every search result that is this album by this artist (its editions), exact title first.
pub fn matching_albums(found: &Value, artist: &str, album: &str) -> Vec<String> {
    let (artist_n, album_n) = (normalize_title(artist), normalize_title(album));
    // "Midnights (3am Edition)" or "Midnights - Deluxe" has the same cover as "Midnights".
    let base = |s: &str| {
        let mut out = String::new();
        let mut depth = 0;
        for c in s.chars() {
            match c {
                '(' | '[' => depth += 1,
                ')' | ']' => depth = (depth - 1).max(0),
                _ if depth == 0 => out.push(c),
                _ => {}
            }
        }
        let out = out.split(" - ").next().unwrap_or("").to_string();
        normalize_title(&out)
    };
    let mut out: Vec<(bool, String)> = found["results"]
        .as_array()
        .map(|a| a.as_slice())
        .unwrap_or_default()
        .iter()
        .filter_map(|r| {
            let a = normalize_title(r["artistName"].as_str()?);
            let c = r["collectionName"].as_str()?;
            let same_artist = a == artist_n || a.contains(&artist_n) || artist_n.contains(&a);
            let exact = normalize_title(c) == album_n;
            let same_album = exact || (!base(c).is_empty() && base(c) == base(album));
            (same_artist && same_album).then(|| r["collectionViewUrl"].as_str().map(|u| (exact, u.to_string()))).flatten()
        })
        .collect();
    out.sort_by_key(|(exact, _)| !exact);
    out.into_iter().map(|(_, u)| u).collect()
}

/// The square motion cover's `.m3u8` from an Apple Music album page.
pub fn motion_url(html: &str) -> Option<String> {
    let start = html.find("id=\"serialized-server-data\"")?;
    let body_start = start + html[start..].find('>')? + 1;
    let body_end = body_start + html[body_start..].find("</script>")?;
    let data: Value = serde_json::from_str(html[body_start..body_end].trim()).ok()?;
    SQUARE_KEYS.iter().find_map(|k| find_key(&data, k).and_then(first_m3u8))
}

fn find_key<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    match v {
        Value::Object(map) => map.get(key).or_else(|| map.values().find_map(|x| find_key(x, key))),
        Value::Array(items) => items.iter().find_map(|x| find_key(x, key)),
        _ => None,
    }
}

fn first_m3u8(v: &Value) -> Option<String> {
    match v {
        Value::String(s) if s.starts_with("https://") && s.contains(".m3u8") => Some(s.clone()),
        Value::Object(map) => map.get("video").and_then(first_m3u8).or_else(|| map.values().find_map(first_m3u8)),
        Value::Array(items) => items.iter().find_map(first_m3u8),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_square_video() {
        let html = r#"<html><script type="application/json" id="serialized-server-data">{"data":[{"data":{"sections":[{"items":[{"videoArtwork":{"dictionary":{"motionDetailSquare":{"previewFrame":{"url":"https://img/x.png"},"video":"https://mvod.itunes.apple.com/a/P1_default.m3u8"}}},"tallVideoArtwork":{"dictionary":{"motionDetailTall":{"video":"https://mvod.itunes.apple.com/a/tall.m3u8"}}}}]}]}}]}</script></html>"#;
        assert_eq!(motion_url(html).as_deref(), Some("https://mvod.itunes.apple.com/a/P1_default.m3u8"));
        // Older pages kept it under editorialVideo.
        let old = r#"<script id="serialized-server-data" type="application/json">[{"editorialVideo":{"motionSquareVideo1x1":{"video":"https://mvod.itunes.apple.com/b.m3u8"}}}]</script>"#;
        assert_eq!(motion_url(old).as_deref(), Some("https://mvod.itunes.apple.com/b.m3u8"));
        assert_eq!(motion_url(r#"<script id="serialized-server-data">{"data":[]}</script>"#), None);
        assert_eq!(motion_url("<html></html>"), None);
    }

    #[test]
    fn only_the_same_album() {
        let found = serde_json::json!({"results":[
            {"artistName":"Someone Else","collectionName":"Midnights","collectionViewUrl":"https://music.apple.com/us/album/x/1"},
            {"artistName":"Taylor Swift","collectionName":"Midnights (3am Edition)","collectionViewUrl":"https://music.apple.com/us/album/y/2"}]});
        assert_eq!(matching_album(&found, "Taylor Swift", "Midnights").as_deref(), Some("https://music.apple.com/us/album/y/2"));
        assert_eq!(matching_album(&found, "Taylor Swift", "Folklore"), None);
    }

    /// Talks to Apple: `cargo test motion -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn live_lookup() {
        let http = reqwest::Client::builder().user_agent("EchoesMusic-test").build().unwrap();
        let url = fetch(&http, "Taylor Swift", "Midnights").await.unwrap();
        println!("{url:?}");
        assert!(url.is_some_and(|u| u.contains(".m3u8")));
    }

    /// A spread of big albums: `cargo test popular_albums -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn popular_albums() {
        let http = reqwest::Client::builder().user_agent("EchoesMusic-test").build().unwrap();
        let albums = [
            ("Taylor Swift", "THE TORTURED POETS DEPARTMENT"),
            ("Billie Eilish", "HIT ME HARD AND SOFT"),
            ("Sabrina Carpenter", "Short n' Sweet"),
            ("The Weeknd", "After Hours"),
            ("SZA", "SOS"),
            ("Kendrick Lamar", "GNX"),
            ("Olivia Rodrigo", "GUTS"),
            ("Dua Lipa", "Radical Optimism"),
            ("Chappell Roan", "The Rise and Fall of a Midwest Princess"),
            ("Bad Bunny", "DeBÍ TiRAR MáS FOToS"),
            ("Harry Styles", "Harry's House"),
            ("Ariana Grande", "eternal sunshine"),
        ];
        let mut hits = 0;
        for (artist, album) in albums {
            let url = fetch(&http, artist, album).await;
            if matches!(url, Ok(Some(_))) {
                hits += 1;
            }
            println!("{artist} – {album}: {url:?}");
        }
        println!("{hits}/{} have motion covers", albums.len());
    }
}
