// Normalized metadata model (mirrors src-tauri/src/providers/metadata/model.rs).
// A field no source can provide is null / empty, never made up: the UI shows a
// fallback for it.

/** spotify = Spotify Web API, observed = seen while playing, demo = sample data. */
export type MetaSource = "spotify" | "observed" | "demo";

export interface EntityRef {
  uri: string;
  name: string;
}

export interface TrackRow {
  uri: string;
  title: string;
  artists: EntityRef[];
  album: EntityRef | null;
  image: string | null;
  durationMs: number;
  explicit: boolean;
  trackNumber: number | null;
  discNumber: number | null;
  /** Times you've played it, as far as Echoes knows. */
  yourPlays: number;
  playable: boolean;
}

export interface PlaylistSummary {
  uri: string;
  name: string;
  description: string | null;
  image: string | null;
  owner: string | null;
  trackCount: number | null;
  /** Public on Spotify (null: unknown, or not relevant). */
  isPublic?: boolean | null;
  /** The connected Spotify user owns it. */
  mine?: boolean;
}

export interface ArtistSummary {
  uri: string;
  name: string;
  image: string | null;
}

/** From all of Spotify when it's connected, else from what has played here. */
export interface SearchResults {
  tracks: TrackRow[];
  artists: ArtistSummary[];
  /** Albums, EPs and compilations. */
  albums: AlbumSummary[];
  singles: AlbumSummary[];
  /** Spotify has more songs than these. */
  moreTracks: boolean;
  source: MetaSource;
  notes: string[];
}

export interface AlbumSummary {
  uri: string;
  name: string;
  albumType: string | null;
  image: string | null;
  releaseDate: string | null;
  artists: EntityRef[];
  /** How many songs (EPs have 4 or more). */
  totalTracks?: number | null;
}

export interface PlaylistPage {
  playlist: PlaylistSummary;
  tracks: TrackRow[];
  playableContext: boolean;
  source: MetaSource;
  notes: string[];
}

export interface AlbumPage {
  album: AlbumSummary;
  label: string | null;
  totalTracks: number | null;
  copyrights: string[];
  tracks: TrackRow[];
  source: MetaSource;
  notes: string[];
}

export interface Bio {
  text: string;
  source: string;
  url: string | null;
}

export interface ArtistPage {
  uri: string;
  name: string;
  image: string | null;
  banner: string | null;
  monthlyListeners: number | null;
  followers: number | null;
  genres: string[];
  bio: Bio | null;
  topTracks: TrackRow[];
  albums: AlbumSummary[];
  singles: AlbumSummary[];
  source: MetaSource;
  notes: string[];
}

export interface TrackPage {
  track: TrackRow;
  album: AlbumPage | null;
  source: MetaSource;
  notes: string[];
}

export interface PlaylistsResult {
  playlists: PlaylistSummary[];
  source: MetaSource;
  notes: string[];
}

export interface WebStatus {
  configured: boolean;
  signedIn: boolean;
  userName: string | null;
  redirectUri: string;
  /** The user's own Client ID; null while Echoes' built-in one is used. */
  clientId: string | null;
  builtIn: boolean;
  /** Spotify refused the built-in app for this account. */
  builtinRefused: boolean;
  /** Echoes asks for more now than this sign-in allows: reconnecting adds it. */
  moreToAllow: boolean;
}

/** Spotify's periods: about 4 weeks, 6 months, a year. */
export type SpotifyRange = "short" | "medium" | "long";

/** Your favorites according to Spotify, from all your devices. */
export interface SpotifyTopLists {
  connected: boolean;
  /** Spotify has to be connected again before it shares this. */
  moreToAllow: boolean;
  error: string | null;
  artists: ArtistSummary[];
  tracks: TrackRow[];
}

/** Saved albums and followed artists on Spotify. */
export interface SpotifySaved {
  albums: AlbumSummary[];
  artists: ArtistSummary[];
}

/** What an artist is to you, from your listening log and your Spotify library. */
export interface ArtistAndYou {
  plays: number;
  ms: number;
  follows: boolean;
  /** Your place for them among your top artists on Spotify. */
  rank: { rank: number; range: SpotifyRange } | null;
  albums: AlbumSummary[];
  /** Songs by them that you like or have in your playlists. */
  songs: TrackRow[];
}

// ---------- Echoes Wrapped (src-tauri/…/metadata/listens.rs) ----------

export type WrappedPeriod = "week" | "month" | "year" | "all";

export interface ArtistListening {
  uri: string;
  name: string;
  image: string | null;
  plays: number;
  ms: number;
}

/** Days in a row; dates like "2026-12-22". */
export interface StreakRun {
  days: number;
  from: string | null;
  to: string | null;
}

export interface Wrapped {
  /** First and last day (null for all time). */
  from: string | null;
  to: string | null;
  /** The day Echoes began keeping times; earlier plays only count in all time. */
  timesSince: string | null;
  /** This period also had listening from before that, which isn't in it. */
  earlierLeftOut: boolean;
  listeningMs: number;
  plays: number;
  songs: number;
  artists: number;
  /** Plays on your other devices, as told by Spotify. */
  elsewhere: number;
  beforeMs: number | null;
  topSongs: { track: TrackRow; plays: number; ms: number }[];
  topArtists: ArtistListening[];
  barUnit: "day" | "month" | "year";
  timeline: { date: string; ms: number }[];
  /** Listening time by hour of the day, and by weekday from Monday. */
  hours: number[];
  weekdays: number[];
  currentStreak: StreakRun;
  longestStreak: StreakRun;
  songStreak: { track: TrackRow; run: StreakRun } | null;
  artistStreak: { artist: ArtistListening; run: StreakRun } | null;
}

export interface GenreShare {
  name: string;
  /** Part of your listening time, 0 to 1. */
  share: number;
}

/** From kworb.net's daily chart; null when Kworb doesn't list the artist. */
export interface MonthlyListeners {
  listeners: number;
  /** 1 = most monthly listeners on Spotify. */
  rank: number;
}

export interface MetadataSettings {
  wikipediaBios: boolean;
  /** Look up animated covers on Apple Music. */
  animatedCovers: boolean;
  /** Look up similar artists, tempo and genres on Deezer and MusicBrainz. */
  recommendationLookups: boolean;
}

export interface LyricLine {
  timeMs: number;
  /** Empty for an instrumental break. */
  text: string;
  /** Word timestamps, when the LRC has them; otherwise the app spreads the words. */
  words?: { timeMs: number; text: string }[];
}

/** From LRCLIB. `synced` is empty when only plain lyrics exist. */
export interface Lyrics {
  found: boolean;
  instrumental: boolean;
  synced: LyricLine[];
  plain: string | null;
  source: string;
}

export interface LyricsQuery {
  uri: string;
  title: string;
  artist: string;
  album: string | null;
  durationMs: number;
}

/** Listening numbers, the same as "All time" in Echoes Wrapped. */
export interface ProfileStats {
  totalPlays: number;
  tracksPlayed: number;
  listeningMs: number;
  /** Days in a row with music. */
  streakDays: number;
  playsToday: number;
  topTracks: TrackRow[];
  topArtists: ArtistListening[];
}

/** Home: your numbers, and what played last (most recent first). */
export interface Listening {
  stats: ProfileStats;
  recent: TrackRow[];
}

/** "Picked from your listening" on Home. */
export interface Picks {
  tracks: TrackRow[];
  albums: AlbumSummary[];
}

/** What the recommendation engine works from (src-tauri/…/metadata/recommend). */
export interface RecommendRequest {
  /** The active playlist: none of its songs are recommended. */
  contextUri: string | null;
  /** For Home: what plays now, left out without deciding the taste. */
  playingUri: string | null;
  seeds: TrackRow[];
  avoid: TrackRow[];
  recent: string[];
  library: TrackRow[];
  favorites: TrackRow[];
  disliked: string[];
  limit: number;
}

export interface Recommendations {
  songs: { track: TrackRow; reason: string; isNew: boolean }[];
  notes: string[];
}

export const LIKED_SONGS_URI = "spotify:collection:tracks";

/** "spotify:album:ID" → "album" (also for "mock:album:x"). */
export function uriKind(uri: string | null | undefined): string | null {
  if (!uri) return null;
  const parts = uri.split(":");
  if (uri === LIKED_SONGS_URI) return "playlist";
  return parts.length >= 3 ? parts[1] : null;
}
