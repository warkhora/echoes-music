// Demo metadata built from the mock tracks, so every page can be tried
// without Spotify. The artists are fictional; all numbers here are made up
// and only ever shown for `mock:` items, labelled as demo.
import { MOCK_PLAYLISTS, MOCK_TRACKS, mockCover } from "../playback/mock";
import type { Track } from "../playback/types";
import type { AlbumPage, AlbumSummary, ArtistPage, Listening, Picks, PlaylistPage, PlaylistSummary, PlaylistsResult, SearchResults, TrackPage, TrackRow, Recommendations, RecommendRequest } from "./types";

function hash(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h;
}

const ARTISTS: Record<string, { listeners: number; genres: string[]; bio: string }> = {
  Nordlys: {
    listeners: 1_284_310,
    genres: ["dream pop", "nordic indie"],
    bio: "Nordlys is a fictional dream-pop duo used as demo data in Echoes Music. Their songs are built from tape loops, glassy synths and quiet vocals recorded on long winter nights. Afterglow Tapes, their debut, was made in a cabin with one microphone.",
  },
  "Saltwater Choir": {
    listeners: 642_918,
    genres: ["folk", "chamber pop"],
    bio: "Saltwater Choir is a fictional seven-piece from a harbour town, used as demo data. They write songs about ferries, fog and the people who wait on the pier, and they record live in a disused boathouse.",
  },
  "Velvet Static": {
    listeners: 2_051_774,
    genres: ["lo-fi", "electronic"],
    bio: "Velvet Static is a fictional producer used as demo data. Signals collects late-night experiments with radio hiss, detuned keys and slow drum machines.",
  },
  "Ida Holm": {
    listeners: 318_402,
    genres: ["singer-songwriter"],
    bio: "Ida Holm is a fictional singer-songwriter used as demo data. Weather Studies is a record of small songs, each named after the weather on the day it was written.",
  },
  "Echo Park Youth": {
    listeners: 904_116,
    genres: ["indie rock", "shoegaze"],
    bio: "Echo Park Youth is a fictional four-piece used as demo data, known for loud guitars, soft voices and very long outros.",
  },
};

const RELEASE: Record<string, string> = {
  "Afterglow Tapes": "2023-02-17",
  "Harbour Lights": "2022-09-30",
  Signals: "2024-05-03",
  "Weather Studies": "2021-11-12",
  "Gravity Songs": "2024-10-25",
};

export const demoPlays = (uri: string) => hash(uri) % 48;

export function rowFromTrack(t: Track, plays = demoPlays(t.uri)): TrackRow {
  return {
    uri: t.uri,
    title: t.title,
    artists: t.artists,
    album: t.album,
    image: t.coverSmall,
    durationMs: t.durationMs,
    explicit: t.explicit,
    trackNumber: null,
    discNumber: null,
    yourPlays: plays,
    playable: true,
  };
}

const albumNames = [...new Set(MOCK_TRACKS.map((t) => t.album!.name))];

function albumSummary(name: string): AlbumSummary {
  const first = MOCK_TRACKS.find((t) => t.album?.name === name)!;
  return {
    uri: `mock:album:${name}`,
    name,
    albumType: "album",
    image: first.coverLarge,
    releaseDate: RELEASE[name] ?? null,
    artists: first.artists,
  };
}

function playlistSummary(p: (typeof MOCK_PLAYLISTS)[number]): PlaylistSummary {
  return { uri: `mock:playlist:${p.id}`, name: p.name, description: p.description, image: p.cover, owner: "Echoes demo", trackCount: p.trackIds.length };
}

const nameOf = (uri: string) => uri.split(":").slice(2).join(":");

export const demo = {
  playlists(): PlaylistsResult {
    return { playlists: MOCK_PLAYLISTS.map(playlistSummary), source: "demo", notes: [] };
  },

  playlist(uri: string): PlaylistPage {
    const p = MOCK_PLAYLISTS.find((x) => `mock:playlist:${x.id}` === uri);
    if (!p) throw "That demo playlist doesn't exist.";
    return { playlist: playlistSummary(p), tracks: p.trackIds.map((i) => rowFromTrack(MOCK_TRACKS[i])), playableContext: true, source: "demo", notes: [] };
  },

  album(uri: string): AlbumPage {
    const name = nameOf(uri);
    const tracks = MOCK_TRACKS.filter((t) => t.album?.name === name);
    if (!tracks.length) throw "That demo album doesn't exist.";
    return {
      album: albumSummary(name),
      label: "Echoes Demo Records",
      totalTracks: tracks.length,
      copyrights: [`℗ ${RELEASE[name]?.slice(0, 4) ?? "2024"} Echoes Demo Records (fictional)`],
      tracks: tracks.map((t, i) => ({ ...rowFromTrack(t), trackNumber: i + 1, discNumber: 1 })),
      source: "demo",
      notes: [],
    };
  },

  artist(uri: string): ArtistPage {
    const name = nameOf(uri);
    const info = ARTISTS[name];
    const tracks = MOCK_TRACKS.filter((t) => t.artists.some((a) => a.name === name));
    if (!info || !tracks.length) throw "That demo artist doesn't exist.";
    const albums = albumNames.filter((a) => tracks.some((t) => t.album?.name === a)).map(albumSummary);
    return {
      uri,
      name,
      image: mockCover(`artist-${name}`, name.split(" ").map((w) => w[0]).join("")),
      banner: mockCover(`banner-${name}`, ""),
      monthlyListeners: info.listeners,
      followers: Math.round(info.listeners * 0.31),
      genres: info.genres,
      bio: { text: info.bio, source: "Echoes demo", url: null },
      topTracks: tracks.map((t) => rowFromTrack(t)).sort((a, b) => b.yourPlays - a.yourPlays),
      albums,
      singles: [],
      source: "demo",
      notes: [],
    };
  },

  track(uri: string): TrackPage {
    const t = MOCK_TRACKS.find((x) => x.uri === uri);
    if (!t) throw "That demo song doesn't exist.";
    return { track: rowFromTrack(t), album: t.album ? demo.album(t.album.uri) : null, source: "demo", notes: [] };
  },

  /** Sample recommendations: the demo songs the request doesn't rule out. */
  recommend(r: RecommendRequest): Recommendations {
    const never = new Set([...r.seeds, ...r.avoid].map((t) => t.uri).concat(r.disliked));
    const songs = MOCK_TRACKS.filter((t) => !never.has(t.uri)).slice(0, r.limit).map((t) => ({ track: rowFromTrack(t), reason: `Similar to ${t.artists[0]?.name ?? "your music"}`, isNew: true }));
    return { songs, notes: [] };
  },

  search(text: string): SearchResults {
    const needle = text.trim().toLowerCase();
    const hit = (s: string | undefined) => !!needle && !!s?.toLowerCase().includes(needle);
    return {
      tracks: MOCK_TRACKS.filter((t) => hit(t.title) || hit(t.album?.name) || t.artists.some((a) => hit(a.name))).map((t) => rowFromTrack(t)),
      artists: Object.keys(ARTISTS).filter(hit).map((name) => ({ uri: `mock:artist:${name}`, name, image: demo.artist(`mock:artist:${name}`).image })),
      albums: albumNames.map(albumSummary).filter((a) => hit(a.name) || a.artists.some((x) => hit(x.name))),
      singles: [],
      moreTracks: false,
      source: "demo",
      notes: [],
    };
  },

  picks(): Picks {
    return { tracks: MOCK_TRACKS.map((t) => rowFromTrack(t)), albums: albumNames.map(albumSummary) };
  },

  /** Sample numbers for the browser preview; the app counts real ones. */
  listening(): Listening {
    const rows = MOCK_TRACKS.map((t) => rowFromTrack(t));
    const totalPlays = rows.reduce((n, r) => n + r.yourPlays, 0);
    const listeningMs = rows.reduce((n, r) => n + r.yourPlays * r.durationMs, 0);
    return { stats: { totalPlays, tracksPlayed: rows.length, listeningMs, streakDays: 4, playsToday: 6, topTracks: [], topArtists: [] }, recent: rows.slice(3, 8) };
  },
};
