//! Normalized metadata model (mirrored in `src/providers/metadata/types.ts`).
//!
//! Every field a source can't provide is `None` / empty rather than made up,
//! so the UI can show an honest fallback ("not available") for it.

use serde::{Deserialize, Serialize};

/// Where a page's data came from.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    /// The official Spotify Web API (signed in).
    Spotify,
    /// Only what Echoes Music has seen through Soloist while playing.
    Observed,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EntityRef {
    pub uri: String,
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrackRow {
    pub uri: String,
    pub title: String,
    pub artists: Vec<EntityRef>,
    pub album: Option<EntityRef>,
    pub image: Option<String>,
    pub duration_ms: u64,
    pub explicit: bool,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    /// How often you've played it in Echoes Music (Spotify's global play
    /// counts aren't available to apps).
    pub your_plays: u32,
    pub playable: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistSummary {
    pub uri: String,
    pub name: String,
    pub description: Option<String>,
    pub image: Option<String>,
    pub owner: Option<String>,
    pub track_count: Option<u32>,
    /// Whether it's public on Spotify (None: unknown, or not relevant).
    #[serde(default)]
    pub is_public: Option<bool>,
    /// The signed-in Spotify user owns it.
    #[serde(default)]
    pub mine: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AlbumSummary {
    pub uri: String,
    pub name: String,
    /// "album", "single", "ep" (a "single" with 4+ songs), "compilation"
    pub album_type: Option<String>,
    pub image: Option<String>,
    pub release_date: Option<String>,
    pub artists: Vec<EntityRef>,
    /// How many songs it has (tells EPs from singles).
    #[serde(default)]
    pub total_tracks: Option<u32>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistPage {
    pub playlist: PlaylistSummary,
    pub tracks: Vec<TrackRow>,
    /// Can Soloist start this list as a context (play the playlist URI)?
    pub playable_context: bool,
    pub source: Source,
    pub notes: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AlbumPage {
    pub album: AlbumSummary,
    pub label: Option<String>,
    pub total_tracks: Option<u32>,
    pub copyrights: Vec<String>,
    pub tracks: Vec<TrackRow>,
    pub source: Source,
    pub notes: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Bio {
    pub text: String,
    /// e.g. "Wikipedia"
    pub source: String,
    pub url: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ArtistPage {
    pub uri: String,
    pub name: String,
    pub image: Option<String>,
    pub banner: Option<String>,
    /// Not available from any public Spotify API: always None for real artists.
    pub monthly_listeners: Option<u64>,
    pub followers: Option<u64>,
    pub genres: Vec<String>,
    pub bio: Option<Bio>,
    pub top_tracks: Vec<TrackRow>,
    pub albums: Vec<AlbumSummary>,
    pub singles: Vec<AlbumSummary>,
    pub source: Source,
    pub notes: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrackPage {
    pub track: TrackRow,
    pub album: Option<AlbumPage>,
    pub source: Source,
    pub notes: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ArtistSummary {
    pub uri: String,
    pub name: String,
    pub image: Option<String>,
}

/// The user's favorites according to Spotify, from all their devices.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TopLists {
    pub artists: Vec<ArtistSummary>,
    pub tracks: Vec<TrackRow>,
}

/// Search results, grouped. From all of Spotify when it's connected, else
/// from what has played in Echoes Music.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchResults {
    pub tracks: Vec<TrackRow>,
    pub artists: Vec<ArtistSummary>,
    /// Albums, EPs and compilations.
    pub albums: Vec<AlbumSummary>,
    pub singles: Vec<AlbumSummary>,
    /// Spotify has more songs than these.
    pub more_tracks: bool,
    pub source: Source,
    pub notes: Vec<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WebStatus {
    /// Always true now: the built-in Client ID is used until the user enters their own.
    pub configured: bool,
    pub signed_in: bool,
    pub user_name: Option<String>,
    /// The redirect URI to register in the Spotify dashboard.
    pub redirect_uri: String,
    /// The user's own Client ID (None while the built-in one is used).
    pub client_id: Option<String>,
    /// Signing in with the built-in Client ID.
    pub built_in: bool,
    /// Spotify refused the built-in app for this account: offer the user's own Client ID.
    pub builtin_refused: bool,
    /// Echoes asks for more now than this sign-in allows: reconnecting adds it.
    pub more_to_allow: bool,
}

/// `spotify:album:ID` → ("album", "ID").
pub fn split_uri(uri: &str) -> Option<(&str, &str)> {
    let mut parts = uri.split(':');
    if parts.next()? != "spotify" {
        return None;
    }
    let kind = parts.next()?;
    let id = parts.next()?;
    let id_ok = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric());
    (parts.next().is_none() && id_ok).then_some((kind, id))
}

pub const LIKED_SONGS_URI: &str = "spotify:collection:tracks";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_only_well_formed_uris() {
        assert_eq!(split_uri("spotify:album:6APpd11qDPfXsVAWoEL2Or"), Some(("album", "6APpd11qDPfXsVAWoEL2Or")));
        assert_eq!(split_uri("spotify:artist:abc/../x"), None);
        assert_eq!(split_uri("mock:album:x"), None);
        assert_eq!(split_uri("spotify:user:me:collection"), None);
    }
}
