// Metadata client. `mock:` links come from the demo catalog; everything else
// from the Rust MetadataProvider (which has its own memory + disk cache).
// Pages are also kept here briefly, so Back/Forward show them instantly.
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { inTauri } from "../playback/soloist";
import { demo } from "./demo";
import type { AlbumPage, ArtistPage, Lyrics, MonthlyListeners, LyricsQuery, MetadataSettings, PlaylistPage, PlaylistsResult, ProfileStats, TrackPage, WebStatus } from "./types";

const isDemo = (uri: string) => uri.startsWith("mock:");
const FRESH_MS = 2 * 60_000;

const NOT_IN_APP = "Open Echoes Music (the desktop app) to load Spotify pages.";
function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return inTauri ? invoke<T>(cmd, args) : Promise.reject(NOT_IN_APP);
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
    inTauri ? invoke<ProfileStats>("metadata_profile_stats") : Promise.resolve({ totalPlays: 0, tracksPlayed: 0, listeningMs: 0, topTracks: [], topArtists: [] }),

  settings: () => call<MetadataSettings>("metadata_settings"),
  saveSettings: (settings: MetadataSettings) => call<void>("metadata_save_settings", { settings }),
  /** Only real Spotify artists can be on Kworb's chart. */
  monthlyListeners: (uri: string): Promise<MonthlyListeners | null> =>
    uri.startsWith("spotify:artist:") ? call("metadata_monthly_listeners", { uri }) : Promise.resolve(null),
  webStatus: () => call<WebStatus>("spotify_web_status"),
  webRefreshStatus: () => call<WebStatus>("spotify_web_refresh_status"),
  webSetClientId: (clientId: string) => call<WebStatus>("spotify_web_set_client_id", { clientId }),
  webUseBuiltIn: () => call<WebStatus>("spotify_web_use_builtin"),
  webSignIn: () => call<WebStatus>("spotify_web_sign_in"),
  webSignOut: () => call<WebStatus>("spotify_web_sign_out"),
};

// ---------- Small page cache + hook ----------

const pageCache = new Map<string, { at: number; value: unknown }>();
const listeners = new Set<() => void>();

/** Forget cached pages (after connecting or disconnecting Spotify). */
export function invalidateMetadata() {
  pageCache.clear();
  listeners.forEach((l) => l());
}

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
