//! Song lyrics from LRCLIB (https://lrclib.net), a free, open lyrics database
//! with time-synced (LRC) lyrics. No account or key. Only the song's title,
//! artist, album and length are sent.
//!
//! `/api/get` needs an exact match (title, artist, album, duration ±2 s); when
//! that misses, `/api/search` is tried and the closest-length result is used.

use serde::{Deserialize, Serialize};
use serde_json::Value;

const BASE: &str = "https://lrclib.net/api";
/// LRCLIB asks clients to identify themselves.
pub const USER_AGENT: &str = concat!("EchoesMusic/", env!("CARGO_PKG_VERSION"));
/// How far a search result's length may be from the song's (seconds).
const SEARCH_DURATION_SLACK: f64 = 3.0;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    pub time_ms: u64,
    /// Empty for an instrumental break.
    pub text: String,
    /// Word timestamps, when the LRC has them (`<mm:ss.xx>word`, "enhanced LRC").
    /// Empty otherwise: the app then spreads the words across the line.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub words: Vec<LyricWord>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LyricWord {
    pub time_ms: u64,
    pub text: String,
}

/// Splits `<00:12.30>Hello <00:12.80>world` into timed words and the plain text.
/// Text before the first tag belongs to the line's own time (`None` here).
fn split_word_tags(text: &str) -> (String, Vec<(Option<u64>, String)>) {
    let mut words: Vec<(Option<u64>, String)> = vec![(None, String::new())];
    let mut rest = text;
    while let Some(open) = rest.find('<') {
        let (before, after) = rest.split_at(open);
        words.last_mut().unwrap().1.push_str(before);
        match after[1..].find('>').and_then(|end| parse_stamp(&after[1..1 + end]).map(|ms| (end, ms))) {
            Some((end, ms)) => {
                words.push((Some(ms), String::new()));
                rest = &after[end + 2..];
            }
            None => {
                // Not a timestamp (for example a literal "<3"): keep it as text.
                words.last_mut().unwrap().1.push('<');
                rest = &after[1..];
            }
        }
    }
    words.last_mut().unwrap().1.push_str(rest);
    let plain = words.iter().map(|(_, w)| w.as_str()).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
    let timed = words
        .into_iter()
        .map(|(t, w)| (t, w.split_whitespace().collect::<Vec<_>>().join(" ")))
        .filter(|(_, w)| !w.is_empty()) // a trailing tag only marks where the last word ends
        .collect();
    (plain, timed)
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Lyrics {
    pub found: bool,
    pub instrumental: bool,
    /// Time-synced lines, in order. Empty when only plain lyrics exist.
    pub synced: Vec<LyricLine>,
    pub plain: Option<String>,
    pub source: String,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LyricsQuery {
    pub uri: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: f64,
}

impl Lyrics {
    pub fn none() -> Self {
        Self { source: "LRCLIB".into(), ..Default::default() }
    }
}

/// Ok(None) when LRCLIB has nothing for the song.
pub async fn fetch(http: &reqwest::Client, q: &LyricsQuery) -> Result<Option<Lyrics>, String> {
    let secs = (q.duration_ms / 1000.0).round();
    let mut params = vec![("track_name", q.title.clone()), ("artist_name", q.artist.clone())];
    if let Some(album) = q.album.as_deref().filter(|a| !a.trim().is_empty()) {
        params.push(("album_name", album.to_string()));
    }
    if (1.0..=3600.0).contains(&secs) {
        params.push(("duration", (secs as u64).to_string()));
    }
    if let Some(v) = get_json(http, "/get", &params).await? {
        if let Some(l) = from_record(&v) {
            return Ok(Some(l));
        }
    }
    let search = [("track_name", q.title.clone()), ("artist_name", q.artist.clone())];
    let results = get_json(http, "/search", &search).await?.unwrap_or(Value::Null);
    Ok(pick_best(results.as_array().map(|a| a.as_slice()).unwrap_or(&[]), secs).and_then(from_record))
}

async fn get_json(http: &reqwest::Client, path: &str, params: &[(&str, String)]) -> Result<Option<Value>, String> {
    let res = http
        .get(format!("{BASE}{path}"))
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .query(params)
        .send()
        .await
        .map_err(|_| "Couldn't reach LRCLIB. Check your internet connection.".to_string())?;
    match res.status().as_u16() {
        404 => Ok(None),
        429 => Err("LRCLIB is busy right now. Try again in a minute.".into()),
        s if !(200..300).contains(&s) => Err(format!("LRCLIB answered with an error ({s}).")),
        _ => res.json().await.map(Some).map_err(|e| format!("LRCLIB sent something unexpected: {e}")),
    }
}

/// The closest-length result, preferring ones with synced lyrics.
pub fn pick_best(results: &[Value], secs: f64) -> Option<&Value> {
    results
        .iter()
        .filter(|r| from_record(r).is_some())
        .filter_map(|r| {
            let diff = if secs > 0.0 { (r["duration"].as_f64().unwrap_or(-1000.0) - secs).abs() } else { 0.0 };
            (diff <= SEARCH_DURATION_SLACK).then_some((r, diff))
        })
        .min_by(|(a, da), (b, db)| {
            let synced = |r: &Value| r["syncedLyrics"].as_str().is_some_and(|s| !s.trim().is_empty());
            synced(b).cmp(&synced(a)).then(da.total_cmp(db))
        })
        .map(|(r, _)| r)
}

pub fn from_record(v: &Value) -> Option<Lyrics> {
    let instrumental = v["instrumental"].as_bool().unwrap_or(false);
    let synced = v["syncedLyrics"].as_str().map(parse_lrc).unwrap_or_default();
    let plain = v["plainLyrics"].as_str().map(str::trim).filter(|s| !s.is_empty()).map(String::from);
    if !instrumental && synced.is_empty() && plain.is_none() {
        return None;
    }
    Some(Lyrics { found: true, instrumental, synced, plain, source: "LRCLIB".into() })
}

/// "mm:ss", "mm:ss.xx", "mm:ss.xxx" or "mm:ss:xx" → milliseconds.
fn parse_stamp(s: &str) -> Option<u64> {
    let (min, rest) = s.split_once(':')?;
    let min: u64 = min.trim().parse().ok()?;
    let (sec, frac) = match rest.split_once(['.', ':']) {
        Some((sec, frac)) => (sec, frac),
        None => (rest, ""),
    };
    let sec: u64 = sec.trim().parse().ok()?;
    if sec >= 60 {
        return None;
    }
    let frac_ms = match frac.len() {
        0 => 0,
        1 => frac.parse::<u64>().ok()? * 100,
        2 => frac.parse::<u64>().ok()? * 10,
        _ => frac[..3].parse::<u64>().ok()?,
    };
    Some(min * 60_000 + sec * 1000 + frac_ms)
}

/// Parses LRC text. Lines may carry several timestamps; `[offset:±ms]` shifts
/// all of them; other tags (`[ar:…]`, `[ti:…]`) are skipped.
pub fn parse_lrc(text: &str) -> Vec<LyricLine> {
    let mut offset: i64 = 0;
    let mut lines = vec![];
    for raw in text.lines() {
        let mut rest = raw.trim();
        let mut stamps = vec![];
        while let Some(after) = rest.strip_prefix('[') {
            let Some(end) = after.find(']') else { break };
            let tag = &after[..end];
            if let Some(v) = tag.strip_prefix("offset:") {
                offset = v.trim().parse().unwrap_or(0);
            } else if let Some(ms) = parse_stamp(tag) {
                stamps.push(ms);
            }
            rest = after[end + 1..].trim_start();
        }
        // A positive offset means the lyrics come earlier.
        let shift = |ms: u64| (ms as i64 - offset).max(0) as u64;
        let (text, timed) = split_word_tags(rest.trim());
        let has_word_times = timed.iter().any(|(t, _)| t.is_some());
        for &ms in &stamps {
            // Word times are absolute, so they only fit a line that appears once.
            let words = if has_word_times && stamps.len() == 1 {
                timed.iter().map(|(t, w)| LyricWord { time_ms: shift(t.unwrap_or(ms)), text: w.clone() }).collect()
            } else {
                vec![]
            };
            lines.push(LyricLine { time_ms: shift(ms), text: text.clone(), words });
        }
    }
    lines.sort_by_key(|l| l.time_ms);
    lines
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_lrc_with_tags_offsets_and_repeats() {
        let lrc = "[ar:Someone]\n[offset:+500]\n[00:12.34]First line\n[00:05.00][01:02.5]Chorus\n[00:20.123]\n[bad]text";
        let l = parse_lrc(lrc);
        assert_eq!(
            l,
            vec![
                LyricLine { time_ms: 4500, text: "Chorus".into(), words: vec![] },
                LyricLine { time_ms: 11840, text: "First line".into(), words: vec![] },
                LyricLine { time_ms: 19623, text: "".into(), words: vec![] },
                LyricLine { time_ms: 62_000, text: "Chorus".into(), words: vec![] },
            ]
        );
        assert_eq!(parse_stamp("03:07:25"), Some(187_250));
        assert_eq!(parse_stamp("1:75"), None);
    }

    #[test]
    fn records_and_search_choice() {
        assert!(from_record(&json!({"instrumental": false, "plainLyrics": " ", "syncedLyrics": null})).is_none());
        let inst = from_record(&json!({"instrumental": true})).unwrap();
        assert!(inst.instrumental && inst.found);

        let results = vec![
            json!({"id": 1, "duration": 200.0, "plainLyrics": "a", "syncedLyrics": null}),
            json!({"id": 2, "duration": 202.0, "plainLyrics": "a", "syncedLyrics": "[00:01.00]a"}),
            json!({"id": 3, "duration": 260.0, "plainLyrics": "a", "syncedLyrics": "[00:01.00]a"}),
        ];
        assert_eq!(pick_best(&results, 200.0).unwrap()["id"], 2); // synced beats closer plain
        assert_eq!(pick_best(&results, 260.0).unwrap()["id"], 3);
        assert!(pick_best(&results, 100.0).is_none());
    }

    #[test]
    fn keeps_word_timestamps() {
        let lines = parse_lrc("[offset:+100]\n[00:12.00]<00:12.00>Hello  <00:12.50>big <00:13.20>world<00:14.00>\n[00:15.00]I <3 you\n[00:16.00][00:20.00]<00:16.00>Twice");
        assert_eq!(lines[0].text, "Hello big world");
        assert_eq!(
            lines[0].words,
            vec![
                LyricWord { time_ms: 11_900, text: "Hello".into() },
                LyricWord { time_ms: 12_400, text: "big".into() },
                LyricWord { time_ms: 13_100, text: "world".into() },
            ]
        );
        // "<3" isn't a timestamp, and plain lines carry no words.
        assert_eq!(lines[1].text, "I <3 you");
        assert!(lines[1].words.is_empty());
        // A repeated line can't reuse absolute word times.
        assert_eq!(lines[2].text, "Twice");
        assert!(lines[2].words.is_empty() && lines[3].words.is_empty());
    }
}
