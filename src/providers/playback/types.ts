// Normalized playback model. Mirrors src-tauri/src/providers/playback.rs.

export type PlaybackStatus = "idle" | "playing" | "paused" | "buffering";
export type RepeatMode = "off" | "context" | "track";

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
  source: string;
  track: Track;
}

export interface PlaybackSnapshot {
  status: PlaybackStatus;
  track: Track | null;
  context: PlaybackContext | null;
  position: PositionAnchor;
  /** 0..100 */
  volume: number;
  isActive: boolean;
  shuffle: boolean;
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
  | { type: "setShuffle"; enabled: boolean }
  | { type: "setRepeat"; mode: RepeatMode }
  | { type: "activate" }
  /** Start a list at `index` (see the Rust side for how Soloist does this). */
  | { type: "playList"; contextUri: string | null; trackUris: string[]; index: number }
  /** Add songs to the end of the queue (Spotify tracks only). */
  | { type: "addToQueue"; uris: string[] };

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
