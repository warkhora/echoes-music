/**
 * Echoes Music: Firestore data model.
 *
 * Everything a user owns lives under their own document, so security rules
 * can stay simple ("only you can touch users/{yourUid}/**").
 *
 * users/{uid}                                   UserProfile
 * users/{uid}/playlists/{playlistId}            Playlist
 * users/{uid}/playlists/{playlistId}/tracks/{id} PlaylistTrack
 * users/{uid}/likedTracks/{trackKey}            LikedTrack
 * users/{uid}/history/{entryId}                 PlayHistoryEntry (append-only)
 *
 * A "track key" is `${source}:${sourceId}` (e.g. "local:abc123", "spotify:4uLU6h..."),
 * so liking the same track twice is idempotent.
 */
import type { User } from "firebase/auth";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Timestamp,
} from "firebase/firestore";
import { db } from "./firebase";

export const SCHEMA_VERSION = 1;

export type TrackSource = "local" | "spotify";

export interface TrackRef {
  source: TrackSource;
  sourceId: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
}

export interface Preferences {
  theme: "dark" | "light" | "system";
  volume: number; // 0..1
  crossfadeSeconds: number; // 0..12
}

export interface UserProfile {
  schemaVersion: number;
  displayName: string;
  email: string;
  photoURL: string;
  preferences: Preferences;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Playlist {
  name: string;
  description: string;
  trackCount: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface PlaylistTrack extends TrackRef {
  position: number;
  addedAt: Timestamp;
}

export interface LikedTrack extends TrackRef {
  likedAt: Timestamp;
}

export interface PlayHistoryEntry extends TrackRef {
  playedAt: Timestamp;
  msPlayed: number;
}

export const DEFAULT_PREFERENCES: Preferences = {
  theme: "dark",
  volume: 0.8,
  crossfadeSeconds: 0,
};

export const trackKey = (t: Pick<TrackRef, "source" | "sourceId">) => `${t.source}:${t.sourceId}`;

// ---- References -----------------------------------------------------------

export const userDoc = (uid: string) => doc(db, "users", uid);
export const playlistsCol = (uid: string) => collection(db, "users", uid, "playlists");
export const playlistDoc = (uid: string, id: string) => doc(db, "users", uid, "playlists", id);
export const playlistTracksCol = (uid: string, playlistId: string) =>
  collection(db, "users", uid, "playlists", playlistId, "tracks");
export const likedTracksCol = (uid: string) => collection(db, "users", uid, "likedTracks");
export const historyCol = (uid: string) => collection(db, "users", uid, "history");

// ---- Profile --------------------------------------------------------------

/**
 * Create the Echoes Music profile on first sign-in. If an old document from the
 * previous app sits at users/{uid}, it is replaced with a clean Echoes profile.
 */
export async function ensureUserProfile(user: User): Promise<void> {
  const ref = userDoc(user.uid);
  const snap = await getDoc(ref);
  const existing = snap.data();

  if (snap.exists() && existing?.schemaVersion === SCHEMA_VERSION) return;

  await setDoc(ref, {
    schemaVersion: SCHEMA_VERSION,
    displayName: (user.displayName ?? "").slice(0, 100),
    email: user.email ?? "",
    photoURL: user.photoURL ?? "",
    preferences: DEFAULT_PREFERENCES,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export function updatePreferences(uid: string, preferences: Preferences) {
  return updateDoc(userDoc(uid), { preferences, updatedAt: serverTimestamp() });
}

// ---- Playlists ------------------------------------------------------------

export function createPlaylist(uid: string, name: string, description = "") {
  return addDoc(playlistsCol(uid), {
    name,
    description,
    trackCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export function deletePlaylist(uid: string, playlistId: string) {
  // Note: tracks subcollection must be deleted separately (client loop or a Cloud Function).
  return deleteDoc(playlistDoc(uid, playlistId));
}

// ---- Likes ----------------------------------------------------------------

export function likeTrack(uid: string, track: TrackRef) {
  return setDoc(doc(likedTracksCol(uid), trackKey(track)), {
    ...track,
    likedAt: serverTimestamp(),
  });
}

export function unlikeTrack(uid: string, track: Pick<TrackRef, "source" | "sourceId">) {
  return deleteDoc(doc(likedTracksCol(uid), trackKey(track)));
}

// ---- History --------------------------------------------------------------

export function recordPlay(uid: string, track: TrackRef, msPlayed: number) {
  return addDoc(historyCol(uid), { ...track, msPlayed, playedAt: serverTimestamp() });
}

export const recentHistoryQuery = (uid: string, n = 50) =>
  query(historyCol(uid), orderBy("playedAt", "desc"), limit(n));

/** Rename: updates the Echoes profile document (the rules keep its shape). */
export function updateDisplayName(uid: string, displayName: string) {
  return updateDoc(userDoc(uid), { displayName: displayName.slice(0, 100), updatedAt: serverTimestamp() });
}
