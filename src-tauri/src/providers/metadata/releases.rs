//! Tidying an artist's releases for the artist page.
//!
//! Spotify lists EPs as "single", and lists every song released ahead of an
//! album as its own single. The artist page shows albums, EPs and true
//! singles only.

use std::collections::HashSet;

use super::model::AlbumSummary;

pub const EP: &str = "ep";
/// Spotify's own rule of thumb: 4 or more songs on a "single" make it an EP.
const EP_MIN_TRACKS: u32 = 4;

/// Song or release title, for comparing: lower case, letters and digits only,
/// without "(feat. …)" / "[with …]" credits. Other notes, like "(Remix)" or
/// "(Live)", are kept: those are different recordings.
pub fn normalize_title(title: &str) -> String {
    let mut kept = String::new();
    let mut rest = title;
    while let Some(open) = rest.find(['(', '[']) {
        let close_char = if rest[open..].starts_with('(') { ')' } else { ']' };
        let Some(close) = rest[open..].find(close_char).map(|c| open + c) else { break };
        let inner = rest[open + 1..close].trim().to_lowercase();
        let credit = ["feat", "ft.", "ft ", "with ", "featuring"].iter().any(|p| inner.starts_with(p));
        kept.push_str(&rest[..open]);
        if !credit {
            kept.push_str(&rest[open..=close]);
        }
        rest = &rest[close + 1..];
    }
    kept.push_str(rest);
    // " - feat. X" style credits too.
    let lower = kept.to_lowercase();
    let lower = match lower.find(" - feat").or_else(|| lower.find(" - with ")) {
        Some(i) => lower[..i].to_string(),
        None => lower,
    };
    lower.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

/// Marks "singles" with 4 or more songs (or "EP" in the name) as EPs.
pub fn mark_eps(singles: &mut [AlbumSummary]) {
    for a in singles.iter_mut() {
        let named_ep = {
            let n = a.name.to_lowercase();
            n.ends_with(" ep") || n.contains(" ep ") || n.contains("(ep)") || n.ends_with("- ep")
        };
        if a.album_type.as_deref() == Some("single") && (a.total_tracks.is_some_and(|t| t >= EP_MIN_TRACKS) || named_ep) {
            a.album_type = Some(EP.into());
        }
    }
}

/// Drops true singles (not EPs) named like a song on one of the artist's albums or EPs.
pub fn drop_album_singles(singles: &mut Vec<AlbumSummary>, album_song_titles: &[String]) {
    let songs: HashSet<String> = album_song_titles.iter().map(|t| normalize_title(t)).filter(|t| !t.is_empty()).collect();
    singles.retain(|a| a.album_type.as_deref() == Some(EP) || !songs.contains(&normalize_title(&a.name)));
}

/// Keeps one of each release that Spotify lists twice (clean and explicit,
/// or different markets): same title and type, newest first.
pub fn dedupe(list: &mut Vec<AlbumSummary>) {
    let mut seen = HashSet::new();
    list.retain(|a| seen.insert((normalize_title(&a.name), a.album_type.clone())));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rel(name: &str, kind: &str, tracks: u32) -> AlbumSummary {
        AlbumSummary { uri: format!("spotify:album:{name}"), name: name.into(), album_type: Some(kind.into()), total_tracks: Some(tracks), ..Default::default() }
    }

    #[test]
    fn titles() {
        assert_eq!(normalize_title("Flowers (feat. Someone)"), "flowers");
        assert_eq!(normalize_title("Flowers [with Someone]"), "flowers");
        assert_eq!(normalize_title("Flowers - feat. Someone"), "flowers");
        assert_eq!(normalize_title("Flowers (Remix)"), "flowers remix");
        assert_eq!(normalize_title("Don't Stop"), "don t stop");
        assert_eq!(normalize_title("Ægir (Live)"), "ægir live");
        assert_eq!(normalize_title("Unclosed (paren"), "unclosed paren");
    }

    #[test]
    fn eps_and_album_singles() {
        let mut singles = vec![rel("Flowers", "single", 1), rel("Flowers (Remix)", "single", 1), rel("Four Songs", "single", 4), rel("Night EP", "single", 3), rel("New One", "single", 2)];
        mark_eps(&mut singles);
        assert_eq!(singles[2].album_type.as_deref(), Some(EP));
        assert_eq!(singles[3].album_type.as_deref(), Some(EP));
        let album_songs = vec!["Flowers (feat. Someone)".to_string(), "Four Songs".to_string(), "Other".to_string()];
        drop_album_singles(&mut singles, &album_songs);
        let names: Vec<&str> = singles.iter().map(|a| a.name.as_str()).collect();
        // "Flowers" is on the album; the remix and the EPs stay even though an EP shares a song title.
        assert_eq!(names, ["Flowers (Remix)", "Four Songs", "Night EP", "New One"]);
    }

    #[test]
    fn duplicates() {
        let mut list = vec![rel("Same", "album", 10), rel("Same", "album", 10), rel("Same", "compilation", 10)];
        dedupe(&mut list);
        assert_eq!(list.len(), 2);
    }
}
