// Run with: npm run test:rules   (starts the Firestore emulator, needs Java)
// If Java says "Unable to establish loopback connection" on Windows, give it a
// short folder for its sockets first, for example:
//   $env:JAVA_TOOL_OPTIONS = "-Djdk.net.unixdomain.tmpdir=C:\\Users\\Public"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, before, after, beforeEach } from "node:test";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  addDoc, collection, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, deleteDoc, where, Timestamp,
} from "firebase/firestore";

let env;
const ALICE = "alice";
const BOB = "bob";

const profile = (email) => ({
  schemaVersion: 1,
  displayName: "Alice",
  email,
  photoURL: "",
  preferences: { theme: "dark", volume: 0.8, crossfadeSeconds: 0 },
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
});
const track = { source: "local", sourceId: "abc", title: "Song", artist: "Artist", album: "Album", durationMs: 180000 };

const as = (uid) => env.authenticatedContext(uid, { email: `${uid}@example.com` }).firestore();

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-echoes-music",
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
after(() => env.cleanup());
beforeEach(() => env.clearFirestore());

test("owner can create and read own profile", async () => {
  const db = as(ALICE);
  await assertSucceeds(setDoc(doc(db, "users", ALICE), profile("alice@example.com")));
  await assertSucceeds(getDoc(doc(db, "users", ALICE)));
});

test("other users and signed-out users cannot read a profile", async () => {
  await assertSucceeds(setDoc(doc(as(ALICE), "users", ALICE), profile("alice@example.com")));
  await assertFails(getDoc(doc(as(BOB), "users", ALICE)));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "users", ALICE)));
});

test("cannot write someone else's profile", async () => {
  await assertFails(setDoc(doc(as(BOB), "users", ALICE), profile("bob@example.com")));
});

test("profile rejects extra fields and a fake email", async () => {
  const db = as(ALICE);
  await assertFails(setDoc(doc(db, "users", ALICE), { ...profile("alice@example.com"), isAdmin: true }));
  await assertFails(setDoc(doc(db, "users", ALICE), profile("someone-else@example.com")));
});

test("old-app document can be replaced once with a clean profile", async () => {
  await env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), "users", ALICE), { name: "old", tickets: 3 }),
  );
  await assertSucceeds(setDoc(doc(as(ALICE), "users", ALICE), profile("alice@example.com")));
});

test("createdAt cannot be changed after creation", async () => {
  const db = as(ALICE);
  await assertSucceeds(setDoc(doc(db, "users", ALICE), profile("alice@example.com")));
  await assertFails(updateDoc(doc(db, "users", ALICE), { createdAt: Timestamp.fromMillis(0), updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(db, "users", ALICE), {
    preferences: { theme: "light", volume: 0.5, crossfadeSeconds: 3 }, updatedAt: serverTimestamp(),
  }));
});

test("playlists and tracks: owner only, validated", async () => {
  const db = as(ALICE);
  const pl = await assertSucceeds(addDoc(collection(db, "users", ALICE, "playlists"), {
    name: "Chill", description: "", trackCount: 0, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }));
  await assertFails(addDoc(collection(db, "users", ALICE, "playlists"), {
    name: "", description: "", trackCount: 0, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(addDoc(collection(db, "users", ALICE, "playlists", pl.id, "tracks"), {
    ...track, position: 0, addedAt: serverTimestamp(),
  }));
  await assertFails(getDoc(doc(as(BOB), "users", ALICE, "playlists", pl.id)));
});

test("liked track id must match source:sourceId", async () => {
  const db = as(ALICE);
  await assertSucceeds(setDoc(doc(db, "users", ALICE, "likedTracks", "local:abc"), { ...track, likedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(db, "users", ALICE, "likedTracks", "spotify:xyz"), { ...track, likedAt: serverTimestamp() }));
});

test("history is append-only", async () => {
  const db = as(ALICE);
  const entry = await assertSucceeds(addDoc(collection(db, "users", ALICE, "history"), {
    ...track, msPlayed: 1000, playedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(db, "users", ALICE, "history", entry.id), { msPlayed: 5 }));
  await assertSucceeds(deleteDoc(doc(db, "users", ALICE, "history", entry.id)));
});

test("old-app collections are locked", async () => {
  const db = as(ALICE);
  await assertFails(getDoc(doc(db, "feedback", "x")));
  await assertFails(setDoc(doc(db, "articles", "x"), { title: "hi" }));
  await assertFails(getDoc(doc(db, "users", ALICE, "tickets", "x")));
});

// ---------- Echoes library sync ----------

const saved = { uri: "spotify:track:abc123", title: "Song", artists: [{ uri: "spotify:artist:x", name: "Artist" }], album: null, image: null, durationMs: 180000 };
const pref = (p = "favorite") => ({ pref: p, track: saved, updatedAt: Date.now() });
const pl = () => ({ name: "Road trip", description: "", cover: null, tracks: [saved], createdAt: Date.now(), updatedAt: Date.now(), deleted: false, visibility: "public" });

test("track prefs: owner only, id must be the song's uri", async () => {
  const db = as(ALICE);
  await assertSucceeds(setDoc(doc(db, "users", ALICE, "trackPrefs", saved.uri), pref()));
  await assertSucceeds(setDoc(doc(db, "users", ALICE, "trackPrefs", saved.uri), pref("none")));
  await assertSucceeds(getDoc(doc(db, "users", ALICE, "trackPrefs", saved.uri)));
  await assertFails(getDoc(doc(as(BOB), "users", ALICE, "trackPrefs", saved.uri)));
  await assertFails(setDoc(doc(as(BOB), "users", ALICE, "trackPrefs", saved.uri), pref()));
  await assertFails(setDoc(doc(db, "users", ALICE, "trackPrefs", "spotify:track:other"), pref()));
  await assertFails(setDoc(doc(db, "users", ALICE, "trackPrefs", saved.uri), { ...pref(), pref: "love" }));
  await assertFails(setDoc(doc(db, "users", ALICE, "trackPrefs", saved.uri), { ...pref(), extra: 1 }));
  await assertFails(setDoc(doc(db, "users", ALICE, "trackPrefs", saved.uri), { ...pref(), updatedAt: Date.now() + 10 * 86400000 }));
});

test("echoes playlists: owner only, validated, cover must be a jpeg data url", async () => {
  const db = as(ALICE);
  const ref = doc(db, "users", ALICE, "echoesPlaylists", "a1b2c3d4e5f6");
  await assertSucceeds(setDoc(ref, pl()));
  await assertSucceeds(setDoc(ref, { ...pl(), cover: "data:image/jpeg;base64,AAAA" }));
  await assertSucceeds(setDoc(ref, { ...pl(), tracks: [], deleted: true }));
  await assertFails(getDoc(doc(as(BOB), "users", ALICE, "echoesPlaylists", "a1b2c3d4e5f6")));
  await assertFails(setDoc(ref, { ...pl(), cover: "https://example.com/x.png" }));
  await assertFails(setDoc(ref, { ...pl(), owner: "bob" }));
  await assertFails(setDoc(ref, { ...pl(), visibility: "friends" }));
  await assertFails(setDoc(ref, { ...pl(), tracks: Array.from({ length: 1001 }, () => saved) }));
  await assertFails(setDoc(doc(db, "users", ALICE, "echoesPlaylists", "short"), pl()));
});

test("ui settings: owner only, one small validated doc", async () => {
  const db = as(ALICE);
  const ui = (change = {}, appearance = {}) => ({
    appearance: { preset: "custom", colors: ["#3a2a7a", "#0f3b4a"], angle: 135, blur: true, adaptive: false, ...appearance },
    lyricsStyle: "line",
    updatedAt: Date.now(),
    ...change,
  });
  await assertSucceeds(setDoc(doc(db, "users", ALICE, "settings", "ui"), ui()));
  await assertSucceeds(setDoc(doc(db, "users", ALICE, "settings", "ui"), ui({ lyricsStyle: "words" }, { colors: ["#ffffff", "#000000", "#123456", "#abcdef"] })));
  await assertSucceeds(getDoc(doc(db, "users", ALICE, "settings", "ui")));
  await assertFails(getDoc(doc(as(BOB), "users", ALICE, "settings", "ui")));
  await assertFails(setDoc(doc(as(BOB), "users", ALICE, "settings", "ui"), ui()));
  await assertFails(setDoc(doc(db, "users", ALICE, "settings", "other"), ui()));
  await assertFails(setDoc(doc(db, "users", ALICE, "settings", "ui"), ui({ extra: 1 })));
  await assertFails(setDoc(doc(db, "users", ALICE, "settings", "ui"), ui({ lyricsStyle: "karaoke" })));
  await assertFails(setDoc(doc(db, "users", ALICE, "settings", "ui"), ui({}, { colors: [] })));
  await assertFails(setDoc(doc(db, "users", ALICE, "settings", "ui"), ui({}, { colors: ["#1", "#2", "#3", "#4", "#5"] })));
  await assertFails(setDoc(doc(db, "users", ALICE, "settings", "ui"), ui({}, { colors: ["#ffffff", "red"] })));
  await assertFails(setDoc(doc(db, "users", ALICE, "settings", "ui"), ui({}, { angle: 360 })));
  await assertFails(setDoc(doc(db, "users", ALICE, "settings", "ui"), ui({}, { preset: "neon" })));
  await assertFails(setDoc(doc(db, "users", ALICE, "settings", "ui"), ui({}, { wallpaper: "x" })));
});

const listing = (name = "Alice") => ({
  displayName: name, nameLower: name.toLowerCase(), photoURL: null, favoritesCount: 1, playlistsCount: 1, updatedAt: serverTimestamp(),
});

test("people directory: signed-in search, owner-only writes, no email", async () => {
  await assertSucceeds(setDoc(doc(as(ALICE), "directory", ALICE), listing()));
  await assertSucceeds(getDocs(query(collection(as(BOB), "directory"), where("nameLower", ">=", "al"), limit(20))));
  await assertFails(getDocs(query(collection(as(BOB), "directory"), limit(500))));
  await assertFails(getDocs(query(collection(env.unauthenticatedContext().firestore(), "directory"), limit(20))));
  await assertFails(setDoc(doc(as(BOB), "directory", ALICE), listing()));
  await assertFails(setDoc(doc(as(ALICE), "directory", ALICE), { ...listing(), email: "alice@example.com" }));
  await assertFails(setDoc(doc(as(ALICE), "directory", ALICE), { ...listing(), nameLower: "someone else" }));
  await assertFails(setDoc(doc(as(ALICE), "directory", ALICE), { ...listing(), photoURL: "javascript:alert(1)" }));
  await assertFails(deleteDoc(doc(as(BOB), "directory", ALICE)));
  await assertSucceeds(deleteDoc(doc(as(ALICE), "directory", ALICE)));
});

test("public profile: others see favorites and playlists only while listed", async () => {
  const alice = as(ALICE);
  const bob = as(BOB);
  await setDoc(doc(alice, "users", ALICE, "trackPrefs", saved.uri), pref());
  await setDoc(doc(alice, "users", ALICE, "echoesPlaylists", "a1b2c3d4e5f6"), pl());
  const favs = (db) => getDocs(query(collection(db, "users", ALICE, "trackPrefs"), where("pref", "==", "favorite"), limit(100)));
  const lists = (db) => getDocs(query(collection(db, "users", ALICE, "echoesPlaylists"), where("deleted", "==", false), where("visibility", "==", "public"), limit(50)));

  // Not listed (Private, or never published): closed.
  await assertFails(favs(bob));
  await assertFails(lists(bob));

  await setDoc(doc(alice, "directory", ALICE), listing());
  await assertSucceeds(favs(bob));
  await assertSucceeds(lists(bob));
  // Only favorites and live playlists, and never writes.
  await assertFails(getDocs(query(collection(bob, "users", ALICE, "trackPrefs"), limit(100))));
  await assertFails(getDocs(query(collection(bob, "users", ALICE, "echoesPlaylists"), limit(50))));
  await assertFails(setDoc(doc(bob, "users", ALICE, "trackPrefs", saved.uri), pref()));
  await assertFails(getDoc(doc(bob, "users", ALICE)));

  // Made Private: closed again at once.
  await deleteDoc(doc(alice, "directory", ALICE));
  await assertFails(favs(bob));
  await assertFails(lists(bob));
});

test("a private Echoes playlist is closed to others, even on a public profile", async () => {
  const alice = as(ALICE);
  const bob = as(BOB);
  const id = "a1b2c3d4e5f6";
  const ref = (db, i = id) => doc(db, "users", ALICE, "echoesPlaylists", i);
  const seen = async () => (await getDocs(query(collection(bob, "users", ALICE, "echoesPlaylists"), where("deleted", "==", false), where("visibility", "==", "public"), limit(50)))).docs.map((d) => d.id);
  await setDoc(doc(alice, "directory", ALICE), listing());
  await assertSucceeds(setDoc(ref(alice), pl()));
  await assertSucceeds(setDoc(ref(alice, "privateone1"), { ...pl(), visibility: "private" }));
  assert.deepEqual(await seen(), [id]);
  await assertSucceeds(getDoc(ref(bob)));
  await assertFails(getDoc(ref(bob, "privateone1")));
  // Asking for everything, or for the private ones, is refused.
  await assertFails(getDocs(query(collection(bob, "users", ALICE, "echoesPlaylists"), where("deleted", "==", false), limit(50))));
  await assertFails(getDocs(query(collection(bob, "users", ALICE, "echoesPlaylists"), where("visibility", "==", "private"), limit(50))));

  // Set to Private: gone at once.
  await assertSucceeds(setDoc(ref(alice), { ...pl(), visibility: "private" }));
  await assertFails(getDoc(ref(bob)));
  assert.deepEqual(await seen(), []);
  await assertSucceeds(getDoc(ref(alice)));

  // An older app version (no visibility) can create a playlist, which stays
  // closed, but can't wipe a choice that was made.
  const { visibility: _v, ...old } = pl();
  await assertFails(setDoc(ref(alice), old));
  await assertSucceeds(setDoc(ref(alice, "fromoldapp1"), old));
  await assertFails(getDoc(ref(bob, "fromoldapp1")));
});

test("Spotify playlists: mirrored when public, and Private in Echoes always wins", async () => {
  const alice = as(ALICE);
  const bob = as(BOB);
  const id = "37i9dQZF1DX0XUsuxWHRQd";
  const ref = (db) => doc(db, "users", ALICE, "spotifyPlaylists", id);
  const info = { name: "Road trip", description: "", image: "https://i.scdn.co/image/x", trackCount: 12, updatedAt: Date.now() };
  const list = (db) => getDocs(query(collection(db, "users", ALICE, "spotifyPlaylists"), where("visibility", "==", "public"), limit(100)));

  await assertSucceeds(setDoc(ref(alice), { ...info, visibility: "public" }, { merge: true }));
  await assertFails(getDoc(ref(bob))); // profile not public
  await setDoc(doc(alice, "directory", ALICE), listing());
  await assertSucceeds(getDoc(ref(bob)));
  assert.equal((await list(bob)).size, 1);

  // The user picks Private in Echoes, while it's still public on Spotify.
  await assertSucceeds(setDoc(ref(alice), { choice: "private", visibility: "private", updatedAt: Date.now() }, { merge: true }));
  await assertFails(getDoc(ref(bob)));
  assert.equal((await list(bob)).size, 0);
  await assertFails(getDocs(query(collection(bob, "users", ALICE, "spotifyPlaylists"), limit(100))));
  // Mirroring from Spotify (say, from another PC that hasn't heard) can't reopen it.
  await assertFails(setDoc(ref(alice), { ...info, visibility: "public" }, { merge: true }));
  await assertFails(getDoc(ref(bob)));

  // Public here, private on Spotify, and back to following Spotify.
  await assertSucceeds(setDoc(ref(alice), { choice: "public", visibility: "public", updatedAt: Date.now() }, { merge: true }));
  await assertFails(setDoc(ref(alice), { visibility: "private", updatedAt: Date.now() }, { merge: true }));
  await assertSucceeds(setDoc(ref(alice), { choice: "spotify", visibility: "private", updatedAt: Date.now() }, { merge: true }));
  await assertFails(getDoc(ref(bob)));

  // Only the owner writes, and only this shape.
  await assertFails(setDoc(ref(bob), { ...info, visibility: "public" }));
  await assertFails(setDoc(ref(alice), { ...info, visibility: "public", email: "a@example.com" }));
  await assertFails(setDoc(ref(alice), { ...info, visibility: "public", image: "javascript:alert(1)" }));
  await assertFails(setDoc(ref(alice), { visibility: "public", updatedAt: Date.now() }));
});

test("privacy setting: owner only, public or private", async () => {
  const ref = (db) => doc(db, "users", ALICE, "settings", "privacy");
  await assertSucceeds(setDoc(ref(as(ALICE)), { visibility: "private", updatedAt: Date.now() }));
  await assertSucceeds(setDoc(ref(as(ALICE)), { visibility: "public", updatedAt: Date.now() }));
  await assertFails(setDoc(ref(as(ALICE)), { visibility: "friends", updatedAt: Date.now() }));
  await assertFails(setDoc(ref(as(BOB)), { visibility: "public", updatedAt: Date.now() }));
  await assertFails(getDoc(ref(as(BOB))));
});

test("only the owner can change a playlist, Public or Private", async () => {
  const alice = as(ALICE);
  const bob = as(BOB);
  const nobody = env.unauthenticatedContext().firestore();
  const ref = (db, i) => doc(db, "users", ALICE, "echoesPlaylists", i);
  await setDoc(doc(alice, "directory", ALICE), listing()); // her profile is Public
  for (const [id, visibility] of [["publicone1", "public"], ["privateone1", "private"]]) {
    const p = { ...pl(), visibility };
    await assertSucceeds(setDoc(ref(alice, id), p));
    // Alice adds and removes songs, whichever it is.
    await assertSucceeds(setDoc(ref(alice, id), { ...p, tracks: [...p.tracks, { ...saved, uri: "spotify:track:added1" }] }));
    await assertSucceeds(setDoc(ref(alice, id), { ...p, tracks: [] }));
    await assertSucceeds(setDoc(ref(alice, id), p));
    // Nobody else can add, remove, rename, show, hide or delete.
    for (const db of [bob, nobody]) {
      await assertFails(setDoc(ref(db, id), { ...p, tracks: [...p.tracks, { ...saved, uri: "spotify:track:added2" }] }));
      await assertFails(updateDoc(ref(db, id), { tracks: [] }));
      await assertFails(updateDoc(ref(db, id), { name: "Mine now" }));
      await assertFails(updateDoc(ref(db, id), { visibility: "public" }));
      await assertFails(deleteDoc(ref(db, id)));
    }
  }
  await assertFails(setDoc(ref(bob, "plantedone1"), pl()));
});
