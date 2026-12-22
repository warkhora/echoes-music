// Metadata client. `mock:` links come from the demo catalog; everything else
// from the Rust MetadataProvider (which has its own memory + disk cache).
// Pages are also kept here briefly, so Back/Forward show them instantly.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { inTauri } from "../playback/soloist";
import { demo } from "./demo";
import type { AlbumPage, ArtistAndYou, ArtistPage, GenreShare, SpotifyRange, SpotifySaved, SpotifyTopLists, Wrapped, WrappedPeriod, Listening, Lyrics, MonthlyListeners, LyricsQuery, MetadataSettings, Picks, PlaylistPage, PlaylistsResult, ProfileStats, Recommendations, RecommendRequest, SearchResults, TrackPage, WebStatus } from "./types";

const isDemo = (uri: string) => uri.startsWith("mock:");
const FRESH_MS = 2 * 60_000;

const NOT_IN_APP = "Open Echoes Music (the desktop app) to load Spotify pages.";
function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return inTauri ? invoke<T>(cmd, args) : Promise.reject(NOT_IN_APP);
}

/** Tells the heart button to ask again whether Spotify is connected. */
let forgetConnection = () => {};
export function onSpotifyConnectionChange(f: () => void) {
  forgetConnection = f;
}

export const metadata = {
  playlists: (demoMode: boolean): Promise<PlaylistsResult> =>
    demoMode ? Promise.resolve(demo.playlists()) : call("metadata_playlists"),
  playlist: (uri: string): Promise<PlaylistPage> =>
    isDemo(uri) ? Promise.resolve().then(() => demo.playlist(uri)) : call("metadata_playlist", { uri }),
  album: (uri: string): Promise<AlbumPage> =>
    isDemo(uri) ? Promise.resolve().then(() => demo.album(uri)) : call("metadata_album", { uri }),
  artist: (uri: string, name?: string): Promise<ArtistPage> =>
    isDemo(uri) ? Promise.resolve().then(() => demo.artist(uri)) : call("metadata_artist", { uri, name: name ?? null }),
  track: (uri: string): Promise<TrackPage> =>
    isDemo(uri) ? Promise.resolve().then(() => demo.track(uri)) : call("metadata_track", { uri }),

  lyrics: (query: LyricsQuery): Promise<Lyrics> =>
    isDemo(query.uri) ? Promise.resolve({ found: false, instrumental: false, synced: [], plain: null, source: "demo" }) : call("metadata_lyrics", { query }),
  profileStats: (): Promise<ProfileStats> =>
    inTauri ? invoke<ProfileStats>("metadata_profile_stats") : Promise.resolve({ totalPlays: 0, tracksPlayed: 0, listeningMs: 0, streakDays: 0, playsToday: 0, topTracks: [], topArtists: [] }),
  listening: (): Promise<Listening> => (inTauri ? invoke<Listening>("metadata_listening") : Promise.resolve(demo.listening())),
  /** Echoes Wrapped; `back` = 1 is the week, month or year before this one. */
  wrapped: (period: WrappedPeriod, back: number, demoMode: boolean): Promise<Wrapped> => (demoMode ? Promise.resolve(demo.wrapped(period, back)) : call("metadata_wrapped", { period, back })),
  wrappedGenres: (period: WrappedPeriod, back: number, demoMode: boolean): Promise<GenreShare[]> => (demoMode ? Promise.resolve(demo.genres()) : call("metadata_wrapped_genres", { period, back })),
  /** Pictures by artist link; artists without one are left out. */
  artistImages: (uris: string[]): Promise<Record<string, string>> => (inTauri ? invoke<Record<string, string>>("metadata_artist_images", { uris }) : Promise.resolve({})),
  artistAndYou: (uri: string): Promise<ArtistAndYou> => (isDemo(uri) ? Promise.resolve(demo.artistAndYou(uri)) : call("metadata_artist_and_you", { uri })),
  spotifyTop: (range: SpotifyRange, demoMode: boolean): Promise<SpotifyTopLists> => (demoMode ? Promise.resolve(demo.spotifyTop()) : call("spotify_web_top", { range })),
  spotifySaved: (): Promise<SpotifySaved> => (inTauri ? invoke<SpotifySaved>("spotify_web_saved") : Promise.resolve({ albums: [], artists: [] })),
  picks: (demoMode: boolean): Promise<Picks> => (demoMode ? Promise.resolve(demo.picks()) : call("metadata_picks")),
  /** Echoes' own recommendations, never with a song from the active playlist or queue. */
  recommend: (request: RecommendRequest, demoMode: boolean): Promise<Recommendations> => (demoMode ? Promise.resolve(demo.recommend(request)) : call("recommend_songs", { request })),
  /** Songs, artists, albums and EPs from all of Spotify; `offset` > 0 asks for more songs only. */
  search: (text: string, offset = 0): Promise<SearchResults> =>
    inTauri ? invoke<SearchResults>("metadata_search", { text, offset }) : Promise.resolve(demo.search(text)),

  settings: () => call<MetadataSettings>("metadata_settings"),
  saveSettings: (settings: MetadataSettings) => call<void>("metadata_save_settings", { settings }),
  /** Only real Spotify artists can be on Kworb's chart. */
  monthlyListeners: (uri: string): Promise<MonthlyListeners | null> =>
    uri.startsWith("spotify:artist:") ? call("metadata_monthly_listeners", { uri }) : Promise.resolve(null),
  /** An animated album cover (HLS .m3u8) from Apple Music, or null. */
  motionCover: (artist: string, album: string): Promise<string | null> =>
    inTauri && artist && album ? invoke<string | null>("metadata_motion_cover", { artist, album }) : Promise.resolve(null),
  webStatus: () => call<WebStatus>("spotify_web_status"),
  /** Which songs are in Spotify Liked Songs ([] when Spotify isn't connected). */
  likedContains: (uris: string[]): Promise<boolean[]> => (inTauri ? invoke<boolean[]>("spotify_web_liked_contains", { uris }) : Promise.resolve([])),
  /** Likes or unlikes a song on Spotify. */
  setLiked: (uri: string, liked: boolean): Promise<void> => invoke<void>("spotify_web_set_liked", { uri, liked }),
  /** Adds songs to one of your own Spotify playlists; resolves to how many were new. */
  addToSpotifyPlaylist: (uri: string, uris: string[]): Promise<number> => call<number>("spotify_web_playlist_add", { uri, uris }),
  removeFromSpotifyPlaylist: (uri: string, track: string): Promise<void> => call<void>("spotify_web_playlist_remove", { uri, track }),
  webRefreshStatus: () => call<WebStatus>("spotify_web_refresh_status"),
  webSetClientId: (clientId: string) => call<WebStatus>("spotify_web_set_client_id", { clientId }),
  webUseBuiltIn: () => call<WebStatus>("spotify_web_use_builtin"),
  webSignIn: () => call<WebStatus>("spotify_web_sign_in").finally(forgetConnection),
  webSignOut: () => call<WebStatus>("spotify_web_sign_out").finally(forgetConnection),
};

/** Saved albums and followed artists; empty until Spotify is connected. */
export const useSpotifySaved = () => useMetadata("spotify:library", () => metadata.spotifySaved()).data;

// ---------- Small page cache + hook ----------

const pageCache = new Map<string, { at: number; value: unknown }>();
const listeners = new Set<() => void>();

/** Forget cached pages (after connecting or disconnecting Spotify, or switching accounts). */
export function invalidateMetadata() {
  pageCache.clear();
  forgetConnection();
  listeners.forEach((l) => l());
}

/** Pages about `scope` (a URI, or "playlists") are out of date: keep showing
 *  them, and load them again in the background. */
function markStale(scope: string) {
  let any = false;
  for (const [key, entry] of pageCache) {
    if (scope === "playlists" ? key.startsWith("playlists") : key.includes(scope)) {
      entry.at = 0;
      any = true;
    }
  }
  if (any) listeners.forEach((l) => l());
}

// Rust refreshes cached Spotify pages in the background and says when one changed.
if (inTauri) void listen<{ scope: string }>("metadata://updated", (e) => markStale(e.payload.scope));

export interface Resource<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

const message = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : "Something went wrong.");

/** Loads `key` with `load`, showing a cached copy at once when there is one. */
export function useMetadata<T>(key: string | null, load: () => Promise<T>): Resource<T> {
  const cached = key ? (pageCache.get(key)?.value as T | undefined) : undefined;
  const [state, setState] = useState<{ key: string | null; data: T | null; error: string | null; loading: boolean }>({
    key,
    data: cached ?? null,
    error: null,
    loading: !cached,
  });
  const [nonce, setNonce] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    const l = () => setNonce((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);

  useEffect(() => {
    if (!key) return;
    const hit = pageCache.get(key);
    setState({ key, data: (hit?.value as T) ?? null, error: null, loading: !hit });
    if (hit && Date.now() - hit.at < FRESH_MS) return;
    let alive = true;
    loadRef
      .current()
      .then((value) => {
        pageCache.set(key, { at: Date.now(), value });
        if (alive) setState({ key, data: value, error: null, loading: false });
      })
      .catch((e) => alive && setState((s) => ({ key, data: s.key === key ? s.data : null, error: message(e), loading: false })));
    return () => {
      alive = false;
    };
  }, [key, nonce]);

  const reload = useCallback(() => {
    if (key) pageCache.delete(key);
    setNonce((n) => n + 1);
  }, [key]);

  // A key change renders the old data for one frame at most; hide it.
  const current = state.key === key;
  return { data: current ? state.data : (cached ?? null), error: current ? state.error : null, loading: current ? state.loading : !cached, reload };
}
