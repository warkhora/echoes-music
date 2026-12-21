// Your Echoes library: Favorites, Dislikes and Echoes playlists.
//
// This PC is the source of truth (localStorage, one copy per profile: your
// Firebase account or the local profile), so everything works offline and
// without an account. When you're signed in, it's mirrored to Firestore
// (users/{uid}/trackPrefs and users/{uid}/echoesPlaylists) and merged with
// your other devices: per item, the newest change wins. Removals are kept as
// small "tombstones" so they sync too.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { collection, doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "../lib/firebase";
import type { EntityRef, TrackRow } from "../providers/metadata/types";
import type { Track } from "../providers/playback/types";

export interface SavedTrack {
  uri: string;
  title: string;
  artists: EntityRef[];
  album: EntityRef | null;
  image: string | null;
  durationMs: number;
}

export type Pref = "favorite" | "dislike";

interface PrefEntry {
  pref: Pref | "none";
  track: SavedTrack;
  updatedAt: number;
}

export interface EchoesPlaylist {
  id: string;
  name: string;
  description: string;
  /** A small JPEG data URL, or null for a collage of the first covers. */
  cover: string | null;
  tracks: SavedTrack[];
  createdAt: number;
  updatedAt: number;
  deleted: boolean;
  /** Who sees it on your profile, when the profile is Public. Missing in playlists from before 0.3: Public, as they were. */
  visibility?: PlaylistVisibility;
}

export type PlaylistVisibility = "public" | "private";
export const visibilityOf = (p: Pick<EchoesPlaylist, "visibility">): PlaylistVisibility => p.visibility ?? "public";

export interface LocalProfile {
  name: string;
  avatar: string | null;
}

interface LibraryData {
  prefs: Record<string, PrefEntry>;
  playlists: Record<string, EchoesPlaylist>;
  /** Most recent first; for Smart Shuffle. Not synced. */
  recent: string[];
  profile: LocalProfile;
}

export type SyncState = "local" | "syncing" | "synced" | "error";

export const ECHOES_PLAYLIST_PREFIX = "echoes:playlist:";
export const MAX_PLAYLIST_TRACKS = 1000;
export const MAX_COVER_CHARS = 300_000;
const MAX_RECENT = 60;
const STORAGE_PREFIX = "echoes.library.v1:";
const IMPORTED_PREFIX = "echoes.library.importedLocal:";
export const LOCAL_PROFILE_ID = "local";

const EMPTY: LibraryData = { prefs: {}, playlists: {}, recent: [], profile: { name: "", avatar: null } };

// ---------- Conversions ----------

export function savedFromRow(r: TrackRow): SavedTrack {
  return { uri: r.uri, title: r.title, artists: r.artists.slice(0, 20), album: r.album, image: r.image, durationMs: Math.round(r.durationMs) };
}

export function savedFromTrack(t: Track): SavedTrack {
  return {
    uri: t.uri,
    title: t.title,
    artists: t.artists.slice(0, 20).map((a) => ({ uri: a.uri, name: a.name })),
    album: t.album ? { uri: t.album.uri, name: t.album.name } : null,
    image: t.coverSmall ?? t.coverLarge ?? null,
    durationMs: Math.round(t.durationMs),
  };
}

export function rowFromSaved(t: SavedTrack): TrackRow {
  return {
    ...t,
    explicit: false,
    trackNumber: null,
    discNumber: null,
    yourPlays: 0,
    playable: t.uri.startsWith("spotify:track:") || t.uri.startsWith("mock:track:"),
  };
}

export const playlistUri = (id: string) => ECHOES_PLAYLIST_PREFIX + id;
export const playlistIdOf = (uri: string) => (uri.startsWith(ECHOES_PLAYLIST_PREFIX) ? uri.slice(ECHOES_PLAYLIST_PREFIX.length) : null);

/** Only real Spotify songs are synced; demo songs stay on this PC. */
const syncable = (uri: string) => /^spotify:track:[A-Za-z0-9]+$/.test(uri);

function load(profileId: string): LibraryData {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + profileId);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<LibraryData>;
    return { ...EMPTY, ...parsed, profile: { ...EMPTY.profile, ...parsed.profile } };
  } catch {
    return EMPTY;
  }
}

function hasContent(d: LibraryData) {
  return Object.values(d.prefs).some((p) => p.pref !== "none") || Object.values(d.playlists).some((p) => !p.deleted);
}

/** A copy from the cloud without a visibility never undoes the choice this PC knows. */
function withVisibility(remote: EchoesPlaylist, local: EchoesPlaylist | undefined): EchoesPlaylist {
  return remote.visibility || !local?.visibility ? remote : { ...remote, visibility: local.visibility };
}

/** Firestore rejects `undefined`; JSON keeps only what's meant to be saved. */
const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

function syncMessage(e: unknown): string {
  const code = (e as { code?: string })?.code ?? "";
  if (code === "permission-denied") return "Cloud sync is waiting for the updated Firestore security rules. Everything is saved on this PC.";
  if (code === "unavailable") return "Offline. Changes are saved on this PC and sync when you're back online.";
  return "Couldn't sync with your Echoes account. Everything is saved on this PC.";
}

// ---------- Context ----------

interface LibraryValue {
  profileId: string;
  signedIn: boolean;
  sync: SyncState;
  syncError: string | null;
  prefOf: (uri: string | null | undefined) => Pref | null;
  setPref: (track: SavedTrack, pref: Pref | null) => void;
  toggleFavorite: (track: SavedTrack) => void;
  toggleDislike: (track: SavedTrack) => void;
  favorites: SavedTrack[];
  dislikedCount: number;
  /** Links of the songs you disliked. */
  disliked: string[];
  playlists: EchoesPlaylist[];
  playlist: (id: string) => EchoesPlaylist | null;
  createPlaylist: (init: { name: string; description?: string; cover?: string | null; tracks?: SavedTrack[]; visibility?: PlaylistVisibility }) => string;
  updatePlaylist: (id: string, patch: Partial<Pick<EchoesPlaylist, "name" | "description" | "cover" | "visibility">>) => void;
  deletePlaylist: (id: string) => void;
  /**
   * Adds songs not already in one of your own playlists, Public or Private.
   * Returns how many were added, "full", or "not-yours" when this library has no such playlist.
   */
  addToPlaylist: (id: string, tracks: SavedTrack[]) => number | "full" | "not-yours";
  removeFromPlaylist: (id: string, index: number) => void;
  recent: string[];
  noteRecent: (uri: string) => void;
  localProfile: LocalProfile;
  setLocalProfile: (p: Partial<LocalProfile>) => void;
}

const LibraryContext = createContext<LibraryValue | null>(null);

const SYNC_RETRY_MS = 30_000;

export function LibraryProvider({ uid, children }: { uid: string | null; children: ReactNode }) {
  const profileId = uid ?? LOCAL_PROFILE_ID;
  const [data, setData] = useState<LibraryData>(() => load(profileId));
  const dataRef = useRef(data);
  const [sync, setSync] = useState<SyncState>(uid ? "syncing" : "local");
  const [syncError, setSyncError] = useState<string | null>(null);
  // Bumped to restart the cloud listeners after an error (Firestore ends a refused listener for good).
  const [attempt, setAttempt] = useState(0);

  // Switch profiles (sign in / out).
  const loadedFor = useRef(profileId);
  if (loadedFor.current !== profileId) {
    loadedFor.current = profileId;
    const next = load(profileId);
    dataRef.current = next;
    setData(next);
  }

  // Save on this PC (debounced).
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_PREFIX + profileId, JSON.stringify(data));
      } catch {
        // Full storage: the in-memory copy (and Firestore) still have it.
      }
    }, 250);
    return () => clearTimeout(t);
  }, [data, profileId]);

  const update = useCallback((fn: (d: LibraryData) => LibraryData) => {
    const next = fn(dataRef.current);
    dataRef.current = next;
    setData(next);
    return next;
  }, []);

  // ---- Cloud writes ----
  const uidRef = useRef(uid);
  uidRef.current = uid;
  const push = useCallback((kind: "trackPrefs" | "echoesPlaylists", id: string, value: unknown) => {
    const u = uidRef.current;
    if (!u) return;
    if (kind === "trackPrefs" && !syncable(id)) return;
    setSync("syncing");
    setDoc(doc(db, "users", u, kind, id), clean(value)).then(
      () => {
        setSyncError(null);
        setSync("synced");
      },
      (e) => {
        setSyncError(syncMessage(e));
        setSync("error");
      },
    );
  }, []);

  // ---- Cloud reads + merge ----
  useEffect(() => {
    if (!uid) {
      setSync("local");
      setSyncError(null);
      return;
    }
    setSync("syncing");

    // First sign-in on this PC: bring along what the local profile has.
    const importKey = IMPORTED_PREFIX + uid;
    if (!localStorage.getItem(importKey)) {
      const local = load(LOCAL_PROFILE_ID);
      if (hasContent(local)) {
        update((d) => ({
          ...d,
          prefs: { ...local.prefs, ...d.prefs },
          playlists: { ...local.playlists, ...d.playlists },
        }));
      }
      localStorage.setItem(importKey, "1");
    }

    const backfilled = new Set<string>();
    const firstLoad = { trackPrefs: true, echoesPlaylists: true };
    const listen = (kind: "trackPrefs" | "echoesPlaylists", onFail: () => void) =>
      onSnapshot(
        collection(db, "users", uid, kind),
        (snap) => {
          const remote = new Map<string, { updatedAt: number }>();
          snap.docs.forEach((d) => remote.set(d.id, d.data() as { updatedAt: number }));
          const field = kind === "trackPrefs" ? "prefs" : "playlists";
          const next = update((cur) => {
            const merged = { ...cur[field] } as Record<string, { updatedAt: number }>;
            for (const [id, r] of remote) {
              const l = merged[id];
              if (!l || (r.updatedAt ?? 0) > (l.updatedAt ?? 0)) merged[id] = kind === "echoesPlaylists" ? withVisibility({ ...(r as object), id } as EchoesPlaylist, l as EchoesPlaylist | undefined) : r;
            }
            return { ...cur, [field]: merged };
          });
          // Once: upload what's newer here (made offline, or before signing in).
          if (firstLoad[kind]) {
            firstLoad[kind] = false;
            for (const [id, l] of Object.entries(next[field] as Record<string, { updatedAt: number }>)) {
              const r = remote.get(id);
              if (!r || (l.updatedAt ?? 0) > (r.updatedAt ?? 0)) {
                if (kind === "echoesPlaylists") {
                  const { id: _id, ...rest } = l as EchoesPlaylist;
                  void _id;
                  push(kind, id, rest);
                } else push(kind, id, l);
              }
            }
          }
          // Playlists from before 0.3 say nothing about who sees them, and the
          // rules treat that as Private. Write down that they're Public, as they were.
          if (kind === "echoesPlaylists" && !snap.metadata.fromCache) {
            for (const [id, r] of remote as Map<string, unknown> as Map<string, EchoesPlaylist>) {
              if (r.visibility || r.deleted || backfilled.has(id)) continue;
              backfilled.add(id);
              const { id: _id, ...rest } = next.playlists[id];
              void _id;
              push(kind, id, { ...rest, visibility: visibilityOf(rest) });
            }
          }
          // (A change of ours that's still on its way isn't synced yet; push() says when it is.)
          if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites) {
            setSyncError(null);
            setSync("synced");
          }
        },
        (e) => {
          setSyncError(syncMessage(e));
          setSync("error");
          onFail();
        },
      );
    let failed = false;
    let retryTimer = 0;
    const retry = () => {
      if (!failed) return;
      failed = false;
      clearTimeout(retryTimer);
      setAttempt((a) => a + 1);
    };
    const listenSafe = (kind: "trackPrefs" | "echoesPlaylists") =>
      listen(kind, () => {
        if (failed) return;
        failed = true;
        retryTimer = window.setTimeout(retry, SYNC_RETRY_MS);
      });
    const offs = [listenSafe("trackPrefs"), listenSafe("echoesPlaylists")];
    window.addEventListener("focus", retry);
    return () => {
      offs.forEach((off) => off());
      clearTimeout(retryTimer);
      window.removeEventListener("focus", retry);
    };
  }, [uid, update, push, attempt]);

  // ---- Actions ----
  const savePlaylist = useCallback(
    (p: EchoesPlaylist) => {
      update((d) => ({ ...d, playlists: { ...d.playlists, [p.id]: p } }));
      const { id, ...rest } = p;
      push("echoesPlaylists", id, rest);
    },
    [update, push],
  );

  const value = useMemo<LibraryValue>(() => {
    const prefOf = (uri: string | null | undefined): Pref | null => {
      const p = uri ? data.prefs[uri]?.pref : undefined;
      return p && p !== "none" ? p : null;
    };
    const setPref = (track: SavedTrack, pref: Pref | null) => {
      const entry: PrefEntry = { pref: pref ?? "none", track, updatedAt: Date.now() };
      update((d) => ({ ...d, prefs: { ...d.prefs, [track.uri]: entry } }));
      push("trackPrefs", track.uri, entry);
    };
    const disliked = Object.entries(data.prefs).filter(([, p]) => p.pref === "dislike").map(([uri]) => uri);
    const playlists = Object.values(data.playlists)
      .filter((p) => !p.deleted)
      .sort((a, b) => a.createdAt - b.createdAt);
    const get = (id: string) => {
      const p = dataRef.current.playlists[id];
      return p && !p.deleted ? p : null;
    };
    return {
      profileId,
      signedIn: !!uid,
      sync,
      syncError,
      prefOf,
      setPref,
      toggleFavorite: (t) => setPref(t, prefOf(t.uri) === "favorite" ? null : "favorite"),
      toggleDislike: (t) => setPref(t, prefOf(t.uri) === "dislike" ? null : "dislike"),
      favorites: Object.values(data.prefs)
        .filter((p) => p.pref === "favorite")
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((p) => p.track),
      dislikedCount: disliked.length,
      disliked,
      playlists,
      playlist: (id) => {
        const p = data.playlists[id];
        return p && !p.deleted ? p : null;
      },
      createPlaylist: ({ name, description = "", cover = null, tracks = [], visibility = "public" }) => {
        const id = crypto.randomUUID().replace(/-/g, "");
        const now = Date.now();
        savePlaylist({ id, name: name.trim().slice(0, 200) || "New playlist", description: description.slice(0, 1000), cover, tracks: tracks.slice(0, MAX_PLAYLIST_TRACKS), createdAt: now, updatedAt: now, deleted: false, visibility });
        return id;
      },
      updatePlaylist: (id, patch) => {
        const p = get(id);
        if (!p) return;
        savePlaylist({
          ...p,
          ...patch,
          name: (patch.name ?? p.name).trim().slice(0, 200) || p.name,
          description: (patch.description ?? p.description).slice(0, 1000),
          updatedAt: Date.now(),
        });
      },
      deletePlaylist: (id) => {
        const p = get(id);
        if (!p) return;
        // Keep a tombstone (without the songs or cover) so the removal syncs.
        savePlaylist({ ...p, cover: null, tracks: [], deleted: true, updatedAt: Date.now() });
      },
      addToPlaylist: (id, tracks) => {
        const p = get(id);
        if (!p) return "not-yours";
        const have = new Set(p.tracks.map((t) => t.uri));
        const fresh = tracks.filter((t) => !have.has(t.uri) && (have.add(t.uri), true));
        const room = MAX_PLAYLIST_TRACKS - p.tracks.length;
        const added = fresh.slice(0, Math.max(0, room));
        if (fresh.length && !added.length) return "full";
        if (added.length) savePlaylist({ ...p, tracks: [...p.tracks, ...added], updatedAt: Date.now() });
        return added.length;
      },
      removeFromPlaylist: (id, index) => {
        const p = get(id);
        if (!p || index < 0 || index >= p.tracks.length) return;
        savePlaylist({ ...p, tracks: p.tracks.filter((_, i) => i !== index), updatedAt: Date.now() });
      },
      recent: data.recent,
      noteRecent: (uri) => {
        if (dataRef.current.recent[0] === uri) return;
        update((d) => ({ ...d, recent: [uri, ...d.recent.filter((u) => u !== uri)].slice(0, MAX_RECENT) }));
      },
      localProfile: data.profile,
      setLocalProfile: (patch) => update((d) => ({ ...d, profile: { ...d.profile, ...patch } })),
    };
  }, [data, profileId, uid, sync, syncError, update, push, savePlaylist]);

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): LibraryValue {
  const ctx = useContext(LibraryContext);
  if (!ctx) throw new Error("useLibrary must be used inside <LibraryProvider>");
  return ctx;
}

export { smartOrder, smartWeight } from "./smart";
