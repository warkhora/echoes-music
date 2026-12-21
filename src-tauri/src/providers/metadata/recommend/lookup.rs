//! Public facts about music for the recommendation engine, without an account
//! or key: similar artists, popular songs, tempo and broad genres from Deezer,
//! and sub-genre tags from MusicBrainz. Only artist names and song titles are
//! sent. Everything is kept in the cache for months, misses included.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::engine::{artist_key, song_key, Genres};

const DEEZER: &str = "https://api.deezer.com";
const MUSICBRAINZ: &str = "https://musicbrainz.org/ws/2/artist";
/// Deezer allows 50 requests per 5 seconds; stay below that.
const DEEZER_GAP: Duration = Duration::from_millis(120);
/// MusicBrainz allows one request per second.
pub const MUSICBRAINZ_GAP: Duration = Duration::from_millis(1200);
const TIMEOUT: Duration = Duration::from_secs(8);
const RELATED: usize = 8;
const TOP_SONGS: usize = 6;
const MAX_TAGS: usize = 6;

/// MusicBrainz tags are free text ("seen live", "american"); only ones with a
/// word like these are genres.
const GENRE_WORDS: &[&str] = &[
    "rock", "pop", "metal", "punk", "house", "techno", "trance", "dubstep", "bass", "hip hop", "hip-hop", "rap", "trap", "r&b", "rnb", "soul", "funk", "jazz",
    "blues", "folk", "country", "indie", "electro", "electronic", "electronica", "edm", "ambient", "classical", "reggae", "reggaeton", "ska", "latin", "salsa", "disco", "dance", "wave", "core",
    "step", "garage", "grunge", "emo", "gospel", "singer-songwriter", "lo-fi", "chill", "chillout", "downtempo", "shoegaze", "synth", "phonk", "drill", "grime", "afrobeat", "afrobeats", "amapiano", "breakbeat", "americana",
    "bluegrass", "psychedelic", "progressive", "industrial", "idm", "hardstyle", "soundtrack", "schlager", "bossa nova", "flamenco", "swing", "opera",
];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Artist {
    pub id: u64,
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Song {
    pub id: u64,
    pub title: String,
    pub artist: String,
    pub album_id: Option<u64>,
    pub duration_ms: u64,
}

pub struct Lookup {
    http: reqwest::Client,
    /// When the next Deezer request may start.
    next: Mutex<Instant>,
}

impl Lookup {
    pub fn new(http: reqwest::Client) -> Self {
        Self { http, next: Mutex::new(Instant::now()) }
    }

    async fn deezer(&self, path: &str, query: &[(&str, &str)]) -> Result<Value, String> {
        let wait = {
            let mut next = self.next.lock().unwrap();
            let at = (*next).max(Instant::now());
            *next = at + DEEZER_GAP;
            at.saturating_duration_since(Instant::now())
        };
        tokio::time::sleep(wait).await;
        let v: Value = self
            .http
            .get(format!("{DEEZER}{path}"))
            .query(query)
            .timeout(TIMEOUT)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| e.to_string())?
            .json()
            .await
            .map_err(|e| e.to_string())?;
        // Deezer reports errors with status 200. 800 = "no data", which is an answer.
        match v["error"]["code"].as_i64() {
            Some(800) => Ok(Value::Null),
            Some(_) => Err(v["error"]["message"].as_str().unwrap_or("Deezer error").to_string()),
            None => Ok(v),
        }
    }

    pub async fn artist(&self, name: &str) -> Result<Option<Artist>, String> {
        let v = self.deezer("/search/artist", &[("q", name), ("limit", "5")]).await?;
        let wanted = artist_key(name);
        Ok(artists(&v).into_iter().find(|a| artist_key(&a.name) == wanted))
    }

    pub async fn related(&self, id: u64) -> Result<Vec<Artist>, String> {
        let mut list = artists(&self.deezer(&format!("/artist/{id}/related"), &[("limit", "20")]).await?);
        list.truncate(RELATED);
        Ok(list)
    }

    pub async fn top_songs(&self, id: u64) -> Result<Vec<Song>, String> {
        let mut list = songs(&self.deezer(&format!("/artist/{id}/top"), &[("limit", "10")]).await?);
        // "Top songs" include ones where the artist is only a guest.
        list.truncate(TOP_SONGS);
        Ok(list)
    }

    pub async fn find(&self, title: &str, artist: &str) -> Result<Option<Song>, String> {
        let q = format!("artist:\"{}\" track:\"{}\"", artist.replace('"', ""), title.replace('"', ""));
        let v = self.deezer("/search", &[("q", &q), ("limit", "5")]).await?;
        let wanted = song_key(title, artist);
        Ok(songs(&v).into_iter().find(|s| song_key(&s.title, &s.artist) == wanted))
    }

    /// None when Deezer doesn't know the tempo (it says 0 then).
    pub async fn bpm(&self, song_id: u64) -> Result<Option<f64>, String> {
        Ok(tempo(&self.deezer(&format!("/track/{song_id}"), &[]).await?))
    }

    /// Broad genres of an album ("Electro", "Dance").
    pub async fn album_genres(&self, album_id: u64) -> Result<Genres, String> {
        Ok(album_genres(&self.deezer(&format!("/album/{album_id}"), &[]).await?))
    }

    /// Genres and sub-genres people tagged the artist with, strongest first.
    pub async fn tags(&self, artist: &str) -> Result<Genres, String> {
        let q = format!("artist:\"{}\"", artist.replace(['"', '\\'], ""));
        let v: Value = self
            .http
            .get(MUSICBRAINZ)
            .query(&[("query", q.as_str()), ("fmt", "json"), ("limit", "3")])
            .timeout(TIMEOUT)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| e.to_string())?
            .json()
            .await
            .map_err(|e| e.to_string())?;
        if v["artists"].is_null() {
            return Err("MusicBrainz is busy.".into());
        }
        Ok(tags(&v, artist))
    }
}

fn artists(v: &Value) -> Vec<Artist> {
    let list = v["data"].as_array().cloned().unwrap_or_default();
    list.iter().filter_map(|a| Some(Artist { id: a["id"].as_u64()?, name: a["name"].as_str()?.to_string() })).collect()
}

fn songs(v: &Value) -> Vec<Song> {
    let list = v["data"].as_array().cloned().unwrap_or_default();
    list.iter()
        .filter_map(|s| {
            Some(Song {
                id: s["id"].as_u64()?,
                title: s["title"].as_str()?.to_string(),
                artist: s["artist"]["name"].as_str()?.to_string(),
                album_id: s["album"]["id"].as_u64(),
                duration_ms: s["duration"].as_u64().unwrap_or(0) * 1000,
            })
        })
        .collect()
}

fn tempo(v: &Value) -> Option<f64> {
    v["bpm"].as_f64().filter(|b| (40.0..=250.0).contains(b))
}

fn album_genres(v: &Value) -> Genres {
    let list = v["genres"]["data"].as_array().cloned().unwrap_or_default();
    // Half weight: broad words say less than MusicBrainz's sub-genres.
    list.iter().filter_map(|g| g["name"].as_str()).flat_map(|n| n.split('/')).map(|n| (n.trim().to_lowercase(), 0.5)).filter(|(n, _)| !n.is_empty()).collect()
}

/// Whether a free-text tag names a genre.
pub fn is_genre(tag: &str) -> bool {
    let tag = tag.to_lowercase();
    GENRE_WORDS.iter().any(|w| tag == *w || tag.split([' ', '-']).any(|part| part == *w || ((w.len() >= 4 || *w == "pop") && part.ends_with(w))) || (w.contains([' ', '-', '&']) && tag.contains(w)))
}

fn tags(v: &Value, artist: &str) -> Genres {
    let wanted = artist_key(artist);
    let found = v["artists"].as_array().into_iter().flatten().find(|a| a["name"].as_str().is_some_and(|n| artist_key(n) == wanted));
    let mut list: Genres = found
        .and_then(|a| a["tags"].as_array())
        .into_iter()
        .flatten()
        .filter_map(|t| Some((t["name"].as_str()?.to_lowercase(), t["count"].as_f64()?)))
        .filter(|(n, c)| *c > 0.0 && is_genre(n))
        .collect();
    list.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    list.truncate(MAX_TAGS);
    let top = list.first().map(|(_, c)| *c).unwrap_or(1.0);
    list.iter_mut().for_each(|(_, c)| *c /= top);
    list
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn tags_keep_genres_of_the_right_artist() {
        let v = json!({"artists":[
            {"name":"Illenium Tribute","tags":[{"name":"karaoke pop","count":9}]},
            {"name":"ILLENIUM","tags":[{"name":"american","count":4},{"name":"Melodic Dubstep","count":4},{"name":"future bass","count":2},{"name":"seen live","count":3},{"name":"rock","count":0}]}]});
        assert_eq!(tags(&v, "Illenium"), vec![("melodic dubstep".to_string(), 1.0), ("future bass".to_string(), 0.5)]);
        assert!(tags(&v, "Someone").is_empty());
    }

    #[test]
    fn genre_words() {
        for g in ["metalcore", "synthpop", "hip hop", "k-pop", "r&b", "deep house", "singer-songwriter", "vaporwave"] {
            assert!(is_genre(g), "{g}");
        }
        for g in ["american", "seen live", "2010s", "female vocalists", "escape", "norwegian"] {
            assert!(!is_genre(g), "{g}");
        }
    }

    /// cargo test live_facts -- --ignored --nocapture
    #[tokio::test]
    #[ignore = "asks deezer.com and musicbrainz.org"]
    async fn live_facts() {
        let l = Lookup::new(reqwest::Client::builder().user_agent(concat!("EchoesMusic/", env!("CARGO_PKG_VERSION"), " (desktop music player)")).build().unwrap());
        let a = l.artist("illenium").await.unwrap().expect("artist");
        let related = l.related(a.id).await.unwrap();
        println!("{a:?} is like {:?}", related.iter().map(|r| &r.name).collect::<Vec<_>>());
        let top = l.top_songs(related[0].id).await.unwrap();
        println!("top: {:?}", top.iter().map(|s| &s.title).collect::<Vec<_>>());
        println!("album genres: {:?}", l.album_genres(top[0].album_id.unwrap()).await);
        let s = l.find("Blinding Lights", "The Weeknd").await.unwrap().expect("song");
        println!("bpm: {:?}", l.bpm(s.id).await);
        println!("tags: {:?}", l.tags("ILLENIUM").await);
        assert!(!related.is_empty() && !top.is_empty());
    }

    #[test]
    fn reads_deezer_answers() {
        let v = json!({"data":[{"id":1,"title":"One More Time","duration":320,"artist":{"name":"Daft Punk"},"album":{"id":302127}},{"id":2}]});
        assert_eq!(songs(&v), vec![Song { id: 1, title: "One More Time".into(), artist: "Daft Punk".into(), album_id: Some(302127), duration_ms: 320_000 }]);
        assert_eq!(tempo(&json!({"bpm":0})), None, "0 means unknown");
        assert_eq!(tempo(&json!({"bpm":117.1})), Some(117.1));
        assert_eq!(album_genres(&json!({"genres":{"data":[{"name":"Rap/Hip Hop"}]}})).iter().map(|g| g.0.as_str()).collect::<Vec<_>>(), ["rap", "hip hop"]);
        assert!(artists(&Value::Null).is_empty());
    }
}
