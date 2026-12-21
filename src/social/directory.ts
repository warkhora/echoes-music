// People: find other Echoes accounts and open their profiles.
//
// A signed-in account whose profile is Public (the default) is listed in
// directory/{uid} with its name, picture and two counts, never its email.
// Making the profile Private deletes that entry, and the Firestore rules let
// other accounts read someone's favorites and playlists only while the entry
// exists, so Private takes effect for everyone at once. Each playlist also has
// its own Public/Private, which the rules check too: only Public ones can be
// read, or are counted here.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  collection, deleteDoc, doc, endAt, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, startAt, where,
} from "firebase/firestore";
import { db } from "../lib/firebase";
import { useIdentity } from "../library/identity";
import { useLibrary, visibilityOf, type EchoesPlaylist, type SavedTrack } from "../library/LibraryProvider";
import { useSharedPlaylists, type SharedPlaylist } from "./spotifyPlaylists";

export type Visibility = "public" | "private";

export interface PublicProfile {
  uid: string;
  displayName: string;
  photoURL: string | null;
  favoritesCount: number;
  playlistsCount: number;
}

const MAX_PHOTO_CHARS = 200_000;

// ---------- Your own visibility ----------

let mine: { uid: string | null; visibility: Visibility; loaded: boolean } = { uid: null, visibility: "public", loaded: false };
const subscribers = new Set<() => void>();
const publish = (next: typeof mine) => {
  mine = next;
  subscribers.forEach((f) => f());
};

export function useVisibility() {
  return useSyncExternalStore(
    (f) => {
      subscribers.add(f);
      return () => void subscribers.delete(f);
    },
    () => mine,
  );
}

/** Public or Private, for everyone at once: the directory entry goes or comes back immediately. */
export async function setVisibility(visibility: Visibility) {
  const uid = mine.uid;
  if (!uid) return;
  publish({ ...mine, visibility });
  if (visibility === "private") await deleteDoc(doc(db, "directory", uid));
  await setDoc(doc(db, "users", uid, "settings", "privacy"), { visibility, updatedAt: Date.now() });
}

/**
 * Keeps this account's directory entry in step with its name, picture,
 * counts and visibility. Mounted once while signed in.
 */
export function useDirectorySync(uid: string | null) {
  const me = useIdentity();
  const lib = useLibrary();
  const [visibility, setVis] = useState<Visibility | null>(null);
  const lastWritten = useRef<string | null>(null);

  useEffect(() => {
    lastWritten.current = null;
    if (!uid) {
      publish({ uid: null, visibility: "public", loaded: false });
      setVis(null);
      return;
    }
    publish({ uid, visibility: "public", loaded: false });
    return onSnapshot(
      doc(db, "users", uid, "settings", "privacy"),
      (snap) => {
        const v: Visibility = snap.data()?.visibility === "private" ? "private" : "public";
        publish({ uid, visibility: v, loaded: true });
        setVis(v);
      },
      // Rules not deployed yet, or offline: leave the directory alone.
      () => publish({ uid, visibility: mine.visibility, loaded: false }),
    );
  }, [uid]);

  const photo = me.avatar && me.avatar.length <= MAX_PHOTO_CHARS && /^(https:\/\/|data:image\/(jpeg|png|webp);base64,)/.test(me.avatar) ? me.avatar : null;
  const name = me.name.trim().slice(0, 100) || "Echoes listener";
  const favorites = lib.favorites.length;
  const shared = useSharedPlaylists();
  const playlists =
    lib.playlists.filter((p) => visibilityOf(p) === "public").length +
    (shared.uid === uid ? [...shared.docs.values()].filter((p) => p.visibility === "public").length : 0);

  useEffect(() => {
    if (!uid || !visibility) return;
    const ref = doc(db, "directory", uid);
    if (visibility === "private") {
      if (lastWritten.current !== "private") void deleteDoc(ref).catch(() => {});
      lastWritten.current = "private";
      return;
    }
    const entry = { displayName: name, nameLower: name.toLowerCase(), photoURL: photo, favoritesCount: favorites, playlistsCount: playlists };
    const key = JSON.stringify(entry);
    if (key === lastWritten.current) return;
    const timer = setTimeout(() => {
      lastWritten.current = key;
      void setDoc(ref, { ...entry, updatedAt: serverTimestamp() }).catch(() => (lastWritten.current = null));
    }, 1200);
    return () => clearTimeout(timer);
  }, [uid, visibility, name, photo, favorites, playlists]);
}

// ---------- Finding people ----------

function toProfile(id: string, d: Record<string, unknown>): PublicProfile {
  return {
    uid: id,
    displayName: typeof d.displayName === "string" ? d.displayName : "Echoes listener",
    photoURL: typeof d.photoURL === "string" ? d.photoURL : null,
    favoritesCount: typeof d.favoritesCount === "number" ? d.favoritesCount : 0,
    playlistsCount: typeof d.playlistsCount === "number" ? d.playlistsCount : 0,
  };
}

/** Public profiles whose name starts with `text` (case ignored). */
export async function searchPeople(text: string): Promise<PublicProfile[]> {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const snap = await getDocs(query(collection(db, "directory"), orderBy("nameLower"), startAt(q), endAt(q + "\uf8ff"), limit(20)));
  return snap.docs.map((d) => toProfile(d.id, d.data()));
}

export type PublicPage =
  | { state: "loading" }
  | { state: "private" }
  | { state: "error"; message: string }
  | { state: "ok"; profile: PublicProfile; favorites: SavedTrack[]; playlists: EchoesPlaylist[]; spotify: SharedPlaylist[] };

/**
 * Someone's public profile, live: if they make it Private while you're
 * looking, it closes at once.
 */
export function usePublicProfile(uid: string): PublicPage {
  const [profile, setProfile] = useState<PublicProfile | null | undefined>(undefined);
  const [favorites, setFavorites] = useState<SavedTrack[]>([]);
  const [playlists, setPlaylists] = useState<EchoesPlaylist[]>([]);
  const [spotify, setSpotify] = useState<SharedPlaylist[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setProfile(undefined);
    return onSnapshot(
      doc(db, "directory", uid),
      (snap) => setProfile(snap.exists() ? toProfile(snap.id, snap.data()) : null),
      (e) => setError(e.message),
    );
  }, [uid]);

  const listed = !!profile;
  useEffect(() => {
    setFavorites([]);
    setPlaylists([]);
    setSpotify([]);
    if (!listed) return;
    const stopFavs = onSnapshot(
      query(collection(db, "users", uid, "trackPrefs"), where("pref", "==", "favorite"), limit(100)),
      (snap) => {
        const rows = snap.docs.map((d) => d.data() as { track: SavedTrack; updatedAt: number });
        setFavorites(rows.sort((a, b) => b.updatedAt - a.updatedAt).map((r) => r.track));
      },
      () => setFavorites([]),
    );
    const stopLists = onSnapshot(
      query(collection(db, "users", uid, "echoesPlaylists"), where("deleted", "==", false), where("visibility", "==", "public"), limit(50)),
      (snap) => setPlaylists(snap.docs.map((d) => ({ ...(d.data() as Omit<EchoesPlaylist, "id">), id: d.id })).sort((a, b) => b.updatedAt - a.updatedAt)),
      () => setPlaylists([]),
    );
    const stopSpotify = onSnapshot(
      query(collection(db, "users", uid, "spotifyPlaylists"), where("visibility", "==", "public"), limit(200)),
      (snap) => setSpotify(snap.docs.map((d) => ({ ...(d.data() as Omit<SharedPlaylist, "id">), id: d.id })).sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""))),
      () => setSpotify([]),
    );
    return () => {
      stopFavs();
      stopLists();
      stopSpotify();
    };
  }, [uid, listed]);

  if (error) return { state: "error", message: error };
  if (profile === undefined) return { state: "loading" };
  if (profile === null) return { state: "private" };
  return { state: "ok", profile, favorites, playlists, spotify };
}
