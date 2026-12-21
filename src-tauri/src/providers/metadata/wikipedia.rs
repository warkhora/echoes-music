//! Artist biographies from Wikipedia's public REST API (no account or key).
//!
//! Spotify's public API has no artist biography, so this is the bio source.
//! A page is only used when its title matches the artist's name and its short
//! description says it's about a musician, so a same-named city or film
//! doesn't end up as an artist's bio. Only the artist name is sent.

use serde_json::Value;

use super::model::Bio;

const MUSIC_WORDS: &[&str] = &[
    "musician", "singer", "band", "rapper", "dj", "disc jockey", "producer", "songwriter", "composer",
    "duo", "trio", "group", "vocalist", "guitarist", "pianist", "drummer", "orchestra", "ensemble", "rock",
    "pop", "rapper", "hip", "electronic",
];

fn normalize(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// "Name", "Name (band)" or "Name (American musician)" for artist "Name".
pub fn title_matches(title: &str, artist: &str) -> bool {
    let base = title.split(" (").next().unwrap_or(title);
    let (a, b) = (normalize(base), normalize(artist));
    !b.is_empty() && a == b
}

pub fn is_about_music(description: &str) -> bool {
    let d = description.to_lowercase();
    MUSIC_WORDS.iter().any(|w| d.split(|c: char| !c.is_alphanumeric()).any(|word| word == *w) || (w.contains(' ') && d.contains(w)))
}

/// Picks the summary to use from a REST `page/summary` response.
pub fn bio_from_summary(v: &Value, artist: &str) -> Option<(Bio, Option<String>)> {
    if v["type"] != "standard" {
        return None; // disambiguation pages, missing pages
    }
    let title = v["title"].as_str()?;
    let description = v["description"].as_str().unwrap_or("");
    if !title_matches(title, artist) || !is_about_music(description) {
        return None;
    }
    let text = v["extract"].as_str()?.trim().to_string();
    if text.len() < 40 {
        return None;
    }
    let url = v["content_urls"]["desktop"]["page"].as_str().map(String::from);
    let image = v["originalimage"]["source"].as_str().or_else(|| v["thumbnail"]["source"].as_str()).map(String::from);
    Some((Bio { text, source: "Wikipedia".into(), url }, image))
}

/// Looks up a biography for `artist`. Ok(None) when nothing trustworthy was found.
pub async fn lookup(http: &reqwest::Client, artist: &str) -> Result<Option<(Bio, Option<String>)>, String> {
    let search: Value = http
        .get("https://en.wikipedia.org/w/api.php")
        .query(&[
            ("action", "query"),
            ("list", "search"),
            ("format", "json"),
            ("srlimit", "5"),
            ("srsearch", &format!("{artist} music")),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let titles: Vec<String> = search["query"]["search"]
        .as_array()
        .map(|a| a.iter().filter_map(|r| r["title"].as_str().map(String::from)).collect())
        .unwrap_or_default();

    for title in titles.iter().filter(|t| title_matches(t, artist)).take(3) {
        let mut url = reqwest::Url::parse("https://en.wikipedia.org/api/rest_v1/page/summary/").map_err(|e| e.to_string())?;
        url.path_segments_mut().map_err(|_| "bad url")?.pop_if_empty().push(&title.replace(' ', "_"));
        let Ok(resp) = http.get(url).send().await else { continue };
        let Ok(v) = resp.json::<Value>().await else { continue };
        if let Some(found) = bio_from_summary(&v, artist) {
            return Ok(Some(found));
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_accepts_music_pages_with_the_right_title() {
        assert!(title_matches("Illenium", "ILLENIUM"));
        assert!(title_matches("Baby Blue (band)", "baby blue"));
        assert!(!title_matches("Monster (film)", "Monsters"));
        assert!(is_about_music("American DJ and record producer"));
        assert!(!is_about_music("City in Norway"));

        let page = |title: &str, desc: &str| {
            json!({"type":"standard","title":title,"description":desc,
                   "extract":"A long enough extract about this artist and their music career so far.",
                   "content_urls":{"desktop":{"page":"https://en.wikipedia.org/wiki/X"}}})
        };
        assert!(bio_from_summary(&page("William Black (musician)", "American DJ"), "William Black").is_some());
        assert!(bio_from_summary(&page("William Black", "English poet"), "William Black").is_none());
        let disamb = json!({"type":"disambiguation","title":"Monster","description":"","extract":"x"});
        assert!(bio_from_summary(&disamb, "Monster").is_none());
    }
}
