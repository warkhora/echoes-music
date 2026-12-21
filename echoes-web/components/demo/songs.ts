// The demo songs. Everything here is original: the chords, melodies and lyrics
// are written for this site and synthesized in the visitor's browser
// (see synth.ts), so there are no audio files and nothing to license.

export type DrumStyle = "four" | "backbeat" | "lofi";

export interface LyricLine {
  timeMs: number;
  text: string;
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  album: string;
  bpm: number;
  /** MIDI note the song is built around. */
  root: number;
  /** One chord per bar, as semitones from the root (looped). */
  progression: number[][];
  drums: DrumStyle;
  /** 0 = straight eighths, 0.2 ≈ lazy swing. */
  swing: number;
  /** Lowpass ceiling for pads and plucks, in Hz. */
  brightness: number;
  colors: [string, string, string];
  cover: "waves" | "orbits" | "petals";
  /** Lyric lines by bar (2 bars each); see `layout`. */
  verse: string[];
  chorus: string[];
  lyrics: LyricLine[];
  bars: number;
  durationMs: number;
}

/** Song form, in bars: intro, verse (4 lines), chorus (3 lines), outro. */
export const FORM = { intro: 4, verse: 8, chorus: 6, outro: 2 } as const;
export const TOTAL_BARS = FORM.intro + FORM.verse + FORM.chorus + FORM.outro;

const barMs = (bpm: number) => (60_000 / bpm) * 4;

function makeSong(s: Omit<Song, "lyrics" | "bars" | "durationMs">): Song {
  const bar = barMs(s.bpm);
  const lyrics: LyricLine[] = [{ timeMs: 0, text: "" }];
  s.verse.forEach((text, i) => lyrics.push({ timeMs: (FORM.intro + i * 2) * bar, text }));
  s.chorus.forEach((text, i) => lyrics.push({ timeMs: (FORM.intro + FORM.verse + i * 2) * bar, text }));
  lyrics.push({ timeMs: (TOTAL_BARS - FORM.outro) * bar, text: "" });
  return { ...s, lyrics, bars: TOTAL_BARS, durationMs: Math.round(TOTAL_BARS * bar + 2200) };
}

export const SONGS: Song[] = [
  makeSong({
    id: "glass-harbor",
    title: "Glass Harbor",
    artist: "Echoes Studio",
    album: "Harbor Lights",
    bpm: 100,
    root: 57, // A
    progression: [[0, 3, 7], [-4, 0, 3], [3, 7, 10], [-2, 2, 5]], // Am F C G
    drums: "four",
    swing: 0,
    brightness: 2600,
    colors: ["#2b1b6b", "#7a55ff", "#4fd1ff"],
    cover: "waves",
    verse: ["Lights across the water", "Little boats of neon", "Every wave remembers", "Every song we leave on"],
    chorus: ["Turn it up, the harbor's glowing", "Glass and gold and never slowing", "Hold the echo, let it ring"],
  }),
  makeSong({
    id: "paper-satellites",
    title: "Paper Satellites",
    artist: "Echoes Studio",
    album: "Orbit EP",
    bpm: 116,
    root: 62, // D
    progression: [[0, 4, 7], [-5, -1, 2], [-3, 0, 4], [-7, -3, 0]], // D A Bm G
    drums: "backbeat",
    swing: 0,
    brightness: 3400,
    colors: ["#3a1340", "#ff6f91", "#ffc75f"],
    cover: "orbits",
    verse: ["Folded up a rocket", "Out of yesterday's news", "Gave it all my wishes", "And a pair of borrowed shoes"],
    chorus: ["Paper satellites are flying", "Higher than we planned", "Every orbit brings you closer"],
  }),
  makeSong({
    id: "slow-bloom",
    title: "Slow Bloom",
    artist: "Echoes Studio",
    album: "Sunday Tapes",
    bpm: 80,
    root: 53, // F
    progression: [[0, 4, 7, 11], [-3, 0, 4, 7], [-7, -3, 0, 4], [-5, -1, 2, 5]], // Fmaj7 Dm7 Bbmaj7 C7
    drums: "lofi",
    swing: 0.18,
    brightness: 1500,
    colors: ["#10302a", "#5fdc9b", "#f5e6a8"],
    cover: "petals",
    verse: ["Coffee on the windowsill", "Sunday moving slow", "Every record crackles", "Like it's got somewhere to go"],
    chorus: ["Let it bloom, let it bloom", "Take your time inside this room", "Slow and soft and almost June"],
  }),
];

export const ARTIST_BIO =
  "Echoes Studio isn't a real band. Every note you hear in this demo is synthesized live in your browser with the Web Audio API: pads, bass, drums and the little lead line that follows the lyrics. Nothing is downloaded, and nothing is sampled. In the real Echoes Music app this card shows the artist's banner, monthly listeners and biography, and the Lyrics tab pulls time-synced lyrics for the song that's playing. Press Space to pause with a soft fade, switch songs from the queue, or click any lyric line to jump to it.";

/** The page colors that go with a song's cover. */
export const tintOf = (s: Song) => [s.colors[1], s.colors[2], s.colors[1]] as const;
