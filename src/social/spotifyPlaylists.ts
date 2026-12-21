// Which of your Spotify playlists other Echoes listeners see on your profile.
//
// By default a playlist follows Spotify: public there, shown here; private
// there, hidden here. Picking Public or Private in Echoes overrides that for
// Echoes only (Spotify isn't changed). Everything is in
// users/{uid}/spotifyPlaylists/{id}: the picture, name and song count others
// see, and your choice. The Firestore rules enforce it: others can read only
// playlists marked Public, and one you set to Private can't be marked Public by
// the mirroring below, not even from another PC that hasn't heard about it yet.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { collection, doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "../lib/firebase";
import { usePlaylists } from "../providers/metadata/usePlaylists";
import { LIKED_SONGS_URI, type PlaylistSummary } from "../providers/metadata/types";
import type { PlaylistVisibility } from "../library/LibraryProvider";

export interface SharedPlaylist {
  id: string;
  visibility: PlaylistVisibility;
  choice?: PlaylistVisibility | "spotify";
  name?: string;
  description?: string;
  image?: string | null;
  trackCount?: number | null;
}

const idOf = (uri: string) => uri.match(/^spotify:playlist:([A-Za-z0-9]{8,64})$/)?.[1] ?? null;

/** Only your own playlists can be shown or hidden (not Liked Songs, nor ones you follow). */
export const canShare = (p: PlaylistSummary) => !!p.mine && p.uri !== LIKED_SONGS_URI && !!idOf(p.uri);

const onSpotify = (p: PlaylistSummary): PlaylistVisibility => (p.isPublic === true ? "public" : "private");
const chosen = (s: SharedPlaylist | undefined) => (s?.choice === "public" || s?.choice === "private" ? s.choice : null);

/** What others see of a playlist. */
const info = (p: PlaylistSummary) => ({
  name: p.name.slice(0, 300),
  description: (p.description ?? "").slice(0, 1000),
  image: p.image?.startsWith("https://") && p.image.length <= 2048 ? p.image : null,
  trackCount: p.trackCount ?? null,
});

// ---------- Your own list (kept live by useSpotifyPlaylistSync) ----------

interface State {
  uid: string | null;
  /** False until the server has answered (then the choices are known). */
  loaded: boolean;
  docs: Map<string, SharedPlaylist>;
}
let state: State = { uid: null, loaded: false, docs: new Map() };
const subscribers = new Set<() => void>();
const publish = (next: State) => {
  state = next;
  subscribers.forEach((f) => f());
};

export function useSharedPlaylists(): State {
  return useSyncExternalStore(
    (f) => {
      subscribers.add(f);
      return () => void subscribers.delete(f);
    },
    () => state,
  );
}

/** Keeps the shared list in step with Spotify and your choices. Mounted once while signed in. */
export function useSpotifyPlaylistSync(uid: string | null) {
  const { data } = usePlaylists();
  const { uid: loadedFor, loaded, docs } = useSharedPlaylists();
  // The last thing written per playlist, so a refused write isn't repeated forever.
  const written = useRef(new Map<string, string>());

  useEffect(() => {
    written.current.clear();
    publish({ uid, loaded: false, docs: new Map() });
    if (!uid) return;
    return onSnapshot(
      collection(db, "users", uid, "spotifyPlaylists"),
      (snap) => {
        const next = new Map(snap.docs.map((d) => [d.id, { ...(d.data() as Omit<SharedPlaylist, "id">), id: d.id }]));
        publish({ uid, loaded: state.loaded || !snap.metadata.fromCache, docs: next });
      },
      // Rules not deployed yet: nothing is shared.
      () => publish({ uid, loaded: false, docs: new Map() }),
    );
  }, [uid]);

  useEffect(() => {
    if (!uid || loadedFor !== uid || !loaded || data?.source !== "spotify") return;
    const mine = data.playlists.filter(canShare);
    // An older cached list doesn't say which are yours; a fresh one follows shortly.
    if (!mine.length) return;
    const write = (id: string, value: Record<string, unknown>) => {
      const key = JSON.stringify(value);
      if (written.current.get(id) === key) return;
      written.current.set(id, key);
      // Never touches `choice`: only setPlaylistVisibility does.
      void setDoc(doc(db, "users", uid, "spotifyPlaylists", id), { ...value, updatedAt: Date.now() }, { merge: true }).catch(() => {});
    };
    const listed = new Set<string>();
    for (const p of mine) {
      const id = idOf(p.uri)!;
      listed.add(id);
      const now = docs.get(id);
      const visibility = chosen(now) ?? onSpotify(p);
      if (visibility === "public") {
        const next = info(p);
        const same = now?.visibility === "public" && now.name === next.name && now.description === next.description && now.image === next.image && now.trackCount === next.trackCount;
        if (!same) write(id, { ...next, visibility });
      } else if (now && now.visibility !== "private") {
        write(id, { visibility });
      }
    }
    // Deleted on Spotify, or not yours anymore. (Not when Spotify's list is incomplete.)
    if (data.notes.length) return;
    for (const [id, now] of docs) if (!listed.has(id) && now.visibility === "public" && now.choice !== "public") write(id, { visibility: "private" });
  }, [uid, loadedFor, loaded, docs, data]);
}

/** Public or Private in Echoes, or "spotify" to follow Spotify again. Resolves once the server has it. */
export async function setPlaylistVisibility(p: PlaylistSummary, choice: PlaylistVisibility | "spotify") {
  const id = idOf(p.uri);
  if (!state.uid || !id) return;
  const visibility = choice === "spotify" ? onSpotify(p) : choice;
  const shown = visibility === "public" ? info(p) : {};
  await setDoc(doc(db, "users", state.uid, "spotifyPlaylists", id), { ...shown, visibility, choice, updatedAt: Date.now() }, { merge: true });
}

/** How a playlist of yours is shown right now, and whether that's your own choice. */
export function useSpotifyPlaylistVisibility(p: PlaylistSummary) {
  const { uid, loaded, docs } = useSharedPlaylists();
  const id = idOf(p.uri);
  const choice = chosen(id ? docs.get(id) : undefined);
  return { signedIn: !!uid, loaded, choice, spotify: onSpotify(p), visibility: choice ?? onSpotify(p) };
}
