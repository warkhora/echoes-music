// What the update log says about each release.
//
// Notes written on GitHub win. GitHub's automatic notes are only a "Full
// Changelog" link, so for those the summaries below are used. A new tag needs
// nothing here: it shows up with its GitHub notes, or with a link to them.

export interface NoteGroup {
  title: string;
  items: string[];
}

export interface Notes {
  summary: string;
  groups: NoteGroup[];
}

/** The version that brings what's marked "In the next version" on the site. */
export const NEXT_VERSION = "2.3.0";

export const WRITTEN: Record<string, Notes> = {
  "v2.3.0": {
    summary: "Echoes Wrapped, and songs that always play in order.",
    groups: [
      {
        title: "New",
        items: [
          "Echoes Wrapped: your listening time, top artists and songs, genres, streaks and busiest hours, with pictures to save and share",
          "Your top artists on Home, saved albums and followed artists in Library, and your own numbers on artist pages",
        ],
      },
      {
        title: "Better",
        items: ["A clear Visualizer button at the top right of Extended View", "What you play on other devices can count too, when Spotify is connected"],
      },
      {
        title: "Fixed",
        items: ["Songs play in the order of your playlist, album or queue", "Keep playing only picks a song after your last one, and never one you already have or just heard"],
      },
    ],
  },
  "v2.2.0": {
    summary: "Updates inside the app, a visualizer and Echoes' own recommendations.",
    groups: [
      {
        title: "New",
        items: [
          "Signed updates inside the app, with Later to wait up to 48 hours",
          "A 3D visualizer in Extended View, in the colors of the cover",
          "Recommendations by artist, genre and tempo, and Keep playing when the music runs out",
        ],
      },
      { title: "Better", items: ["Add songs to your own Spotify playlists from any song's menu, and remove them again"] },
    ],
  },
  "v2.1.0": {
    summary: "All of Spotify in one search, a new Home, and playlists only you can see.",
    groups: [
      {
        title: "New",
        items: [
          "Search across all of Spotify: songs, artists, albums and EPs",
          "A new Home with a featured playlist, your listening stats and picks from your listening",
          "A Public or Private switch on each playlist, separate from Spotify's own setting",
          "Soft orbs of light behind frosted glass panels, in the colors of the cover that's playing",
        ],
      },
      {
        title: "Better",
        items: [
          "Adaptive color uses up to three colors from the cover, not just one",
          "Quieter text is easier to read in Soft Dark and Soft Light",
        ],
      },
    ],
  },
  "v0.2.0": {
    summary: "Extended View, animated covers and people you can find.",
    groups: [
      {
        title: "New",
        items: [
          "Extended View: Now Playing across the whole window, with lyrics and the artist beside the cover",
          "Animated album covers for albums that have motion artwork on Apple Music",
          "Search for other listeners and play from their public profiles, with a Public or Private switch for your own",
          "Soft Dark, Soft Light and your own gradients, plus Adaptive color from the cover",
        ],
      },
      {
        title: "Better",
        items: [
          "Pages, lyrics and covers are kept on your computer and refreshed in the background",
          "Lyrics follow syllables and pauses, and there's a calmer Line focus style",
          "Hearts like and unlike the song on Spotify too",
          "Artist pages keep albums, EPs and singles apart",
          "Each Echoes account keeps its own Spotify sign-in and Soloist pairing",
        ],
      },
    ],
  },
  "v0.1.1": {
    summary: "A much shorter setup, and lyrics word by word.",
    groups: [
      {
        title: "New",
        items: [
          "Sign in to Spotify with one click",
          "Lyrics light up word by word",
          "Monthly listeners on artist pages",
          "Your version and a link to check for updates in Settings",
        ],
      },
      { title: "Better", items: ["Setup asks fewer questions and finds Soloist on its own when there's only one"] },
    ],
  },
  "v0.1.0": {
    summary: "The first release, for Windows, macOS and Linux.",
    groups: [
      {
        title: "New",
        items: [
          "Playback through Spotify Soloist on your own computer",
          "Time-synced lyrics from LRCLIB",
          "Smart Shuffle",
          "Favorites and playlists that sync between your computers",
        ],
      },
    ],
  },
};

/** Shown at the top of the log until NEXT_VERSION is out. */
export const UPCOMING: Notes = {
  summary: "Being finished now. It appears in the downloads the moment it's released.",
  groups: WRITTEN[`v${NEXT_VERSION}`].groups,
};

const plain = (s: string) => s.replace(/\*\*|__/g, "").trim();

/** Reads GitHub's Markdown into a summary and groups. Null when it holds nothing but the changelog link. */
export function parseNotes(body: string): Notes | null {
  const notes: Notes = { summary: "", groups: [] };
  const group = () => {
    if (!notes.groups.length) notes.groups.push({ title: "", items: [] });
    return notes.groups[notes.groups.length - 1];
  };
  for (const raw of body.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^[-*_]{3,}$/.test(line) || /^\**full changelog\**\s*:/i.test(line)) continue;
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    const bullet = line.match(/^(?:[-*+]|\d+\.)\s+(.*)$/);
    if (heading) notes.groups.push({ title: plain(heading[1]), items: [] });
    else if (bullet) group().items.push(bullet[1]);
    else if (!notes.groups.length) notes.summary += (notes.summary ? " " : "") + line;
    else group().items.push(line);
  }
  notes.groups = notes.groups.filter((g) => g.items.length);
  return notes.summary || notes.groups.length ? notes : null;
}

export const notesFor = (tag: string, body: string): Notes | null => parseNotes(body) ?? WRITTEN[tag] ?? null;

export interface Piece {
  kind: "text" | "bold" | "code" | "link";
  text: string;
  href?: string;
}

/** Splits a line of Markdown into pieces to render. Only web links become links. */
export function pieces(line: string): Piece[] {
  const out: Piece[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s)]+)/g;
  let at = 0;
  for (const m of line.matchAll(re)) {
    if (m.index > at) out.push({ kind: "text", text: line.slice(at, m.index) });
    if (m[1]) out.push({ kind: "bold", text: m[1] });
    else if (m[2]) out.push({ kind: "code", text: m[2] });
    else if (m[3]) out.push({ kind: "link", text: m[3], href: m[4] });
    else out.push({ kind: "link", text: m[5].replace(/^https?:\/\/(www\.)?github\.com\//, ""), href: m[5] });
    at = m.index + m[0].length;
  }
  if (at < line.length) out.push({ kind: "text", text: line.slice(at) });
  return out;
}
