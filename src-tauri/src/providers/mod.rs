//! Echoes Music providers.
//!
//! Each provider owns one external source of data or playback and exposes
//! *normalized* types to the rest of the app, so UI code never sees a
//! provider's wire format.
//!
//! - `playback`: normalized playback model shared by every playback provider.
//! - `soloist`:  Spotify Soloist (local `soloist.exe` + WebSocket control).
//!   Playback, queue, volume and live events only.
//! - `metadata`: playlists, albums, artists, bios and play counts, cached.
//!
//! Library, playlist, search and lyrics providers go next to these, as
//! sibling modules, without touching the playback code.

pub mod metadata;
pub mod playback;
pub mod soloist;
