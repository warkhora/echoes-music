// Normalized playback model. Mirrors src-tauri/src/providers/playback.rs.

import type { TrackRow } from "../metadata/types";

export type PlaybackStatus = "idle" | "playing" | "paused" | "buffering";
export type RepeatMode = "off" | "context" | "track";
/** off → any order → Echoes Smart Shuffle → off. */
export type ShuffleMode = "off" | "shuffle" | "smart";

export interface NamedRef {
  name: string;
  uri: string;
}

export interface Track {
  uri: string;
  kind: string;
  title: string;
  artists: NamedRef[];
  album: NamedRef | null;
  durationMs: number;
  coverSmall: string | null;
  coverLarge: string | null;
  explicit: boolean;
}

export interface PlaybackContext {
  uri: string;
  kind: string;
  name: string;
}

/** position = positionMs + (now - timestampMs) * speed */
export interface PositionAnchor {
  positionMs: number;
  timestampMs: number;
  speed: number;
}

export interface Capabilities {
  play: boolean;
  pause: boolean;
  seek: boolean;
  skipNext: boolean;
  skipPrev: boolean;
  shuffle: boolean;
  repeat: boolean;
}

export interface QueueItem {
  uid: string;
  /** context (the list) · queue (added by you) · recommended (picked by Echoes) · history */
  source: string;
  track: Track;
}

export interface PlaybackSnapshot {
  status: PlaybackStatus;
  track: Track | null;
  /** Where the current song came from; the same words as QueueItem.source. */
  trackSource: string;
  context: PlaybackContext | null;
  position: PositionAnchor;
  /** 0..100 */
  volume: number;
  isActive: boolean;
  shuffle: boolean;
  shuffleMode: ShuffleMode;
  repeat: RepeatMode;
  capabilities: Capabilities;
  queue: QueueItem[];
  history: QueueItem[];
}

export type PlaybackCommand =
  | { type: "play"; uri?: string | null }
  | { type: "pause" }
  | { type: "next" }
  | { type: "previous" }
  | { type: "seek"; positionMs: number }
  | { type: "setVolume"; volume: number }
  | { type: "setShuffle"; mode: ShuffleMode }
  | { type: "setRepeat"; mode: RepeatMode }
  | { type: "activate" }
  /** Play these songs from `index` (null: from the start, or wherever the shuffle starts). */
  | { type: "playList"; context: PlaybackContext | null; rows: TrackRow[]; index: number | null; shuffle: ShuffleMode | null }
  /** Add songs to the end of your queue (Spotify songs only). */
  | { type: "addToQueue"; rows: TrackRow[] }
  /** Jump to a song in the snapshot's queue. */
  | { type: "skipTo"; uid: string }
  | { type: "removeFromQueue"; uid: string }
  | { type: "clearQueue" }
  | { type: "setPrefs"; prefs: QueuePrefs };

/** What Echoes' queue control (Rust, soloist/conductor.rs) needs to choose the next song. */
export interface QueuePrefs {
  autoplay: boolean;
  skipDisliked: boolean;
  favorites: TrackRow[];
  /** Songs in your Echoes playlists: never recommended. */
  library: TrackRow[];
  disliked: string[];
  recent: string[];
}

/** Anything that can carry out playback commands (Soloist, mock, ...). */
export interface PlaybackBackend {
  send(command: PlaybackCommand): Promise<void>;
}

// ---- Soloist connection ----

export type SoloistPhase =
  | "stopped"
  | "notConfigured"
  | "starting"
  | "connecting"
  | "connected"
  | "expired"
  | "error";

export interface ConnectionInfo {
  phase: SoloistPhase;
  loggedIn: boolean;
  isActive: boolean;
  deviceName: string;
  message: string | null;
  external: boolean;
  port: number | null;
  exitCode: number | null;
  logTail: string[];
}

export interface SoloistSetup {
  exePath: string | null;
  exeCandidates: string[];
  deviceName: string;
  autoStart: boolean;
  onboardingDone: boolean;
  keySource: "environment" | "credentialManager" | "none";
  dataDir: string | null;
  /** What a fresh Soloist starts at: the last chosen volume, or 80 if that was near 0. */
  startupVolume: number;
  /** Below this, a session is treated as "too quiet to start with". */
  minStartupVolume: number;
}

export interface ExeCheck {
  ok: boolean;
  version: string | null;
  expired: boolean;
  message: string | null;
}

export function positionAt(anchor: PositionAnchor, durationMs: number, now = Date.now()): number {
  const p = anchor.positionMs + Math.max(0, now - anchor.timestampMs) * anchor.speed;
  return Math.max(0, durationMs > 0 ? Math.min(p, durationMs) : p);
}
