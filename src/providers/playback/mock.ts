// Mock playback provider: a fake queue that "plays" locally, so the whole UI
// (controls, fades, seek, Now Playing) can be used without Soloist.
import type { PlaybackBackend, PlaybackCommand, PlaybackContext, PlaybackSnapshot, QueueItem, Track } from "./types";
import { positionAt } from "./types";

/** Abstract gradient cover as an SVG data URI (no network, no real artwork). */
export function mockCover(seed: string, label: string): string {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const a = h % 360;
  const b = (a + 40 + (h % 90)) % 360;
  const c = (a + 180) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">
<defs>
<radialGradient id="g1" cx="25%" cy="20%" r="80%"><stop offset="0" stop-color="hsl(${a} 85% 62%)"/><stop offset="1" stop-color="hsl(${a} 70% 22%)" stop-opacity="0"/></radialGradient>
<radialGradient id="g2" cx="85%" cy="85%" r="75%"><stop offset="0" stop-color="hsl(${b} 80% 55%)"/><stop offset="1" stop-color="hsl(${b} 70% 20%)" stop-opacity="0"/></radialGradient>
</defs>
<rect width="400" height="400" fill="hsl(${c} 35% 12%)"/>
<rect width="400" height="400" fill="url(#g1)"/><rect width="400" height="400" fill="url(#g2)"/>
<text x="28" y="372" font-family="Segoe UI, sans-serif" font-size="44" font-weight="700" fill="white" fill-opacity="0.9">${label}</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function track(id: string, title: string, artist: string, album: string, seconds: number): Track {
  const cover = mockCover(album, album.split(" ").map((w) => w[0]).join("").slice(0, 3));
  return {
    uri: `mock:track:${id}`,
    kind: "track",
    title,
    artists: [{ name: artist, uri: `mock:artist:${artist}` }],
    album: { name: album, uri: `mock:album:${album}` },
    durationMs: seconds * 1000,
    coverSmall: cover,
    coverLarge: cover,
    explicit: false,
  };
}

export const MOCK_TRACKS: Track[] = [
  track("1", "Glass Horizon", "Nordlys", "Afterglow Tapes", 214),
  track("2", "Midnight Ferry", "Saltwater Choir", "Harbour Lights", 187),
  track("3", "Low Tide Radio", "Velvet Static", "Signals", 242),
  track("4", "Paper Satellites", "Nordlys", "Afterglow Tapes", 199),
  track("5", "Copper Rain", "Ida Holm", "Weather Studies", 228),
  track("6", "Slow Orbit", "Echo Park Youth", "Gravity Songs", 263),
  track("7", "Northbound", "Saltwater Choir", "Harbour Lights", 205),
  track("8", "Soft Machines", "Velvet Static", "Signals", 176),
];

export interface MockPlaylist {
  id: string;
  name: string;
  description: string;
  cover: string;
  trackIds: number[];
}

export const MOCK_PLAYLISTS: MockPlaylist[] = [
  { id: "p1", name: "Late Night Drive", description: "Neon, rain and empty roads", trackIds: [1, 2, 5, 6] },
  { id: "p2", name: "Focus Flow", description: "Quiet music to think to", trackIds: [0, 3, 4, 7] },
  { id: "p3", name: "Sunday Morning", description: "Coffee and slow light", trackIds: [4, 0, 6, 1] },
  { id: "p4", name: "Northern Lights", description: "Nordic indie & dream pop", trackIds: [0, 3, 6, 2] },
  { id: "p5", name: "Coastline", description: "Salt air, wide skies", trackIds: [1, 6, 5, 7] },
  { id: "p6", name: "Deep Static", description: "Lo-fi textures and tape hiss", trackIds: [2, 7, 3, 5] },
].map((p) => ({ ...p, cover: mockCover(p.id + p.name, p.name.split(" ").map((w) => w[0]).join("")) }));

const toItem = (t: Track, i: number): QueueItem => ({ uid: `${t.uri}#${i}`, source: "context", track: t });

export class MockPlayer implements PlaybackBackend {
  private order: Track[] = [...MOCK_TRACKS];
  private index = 0;
  /** Songs added with addToQueue that haven't played yet. */
  private queued = 0;
  private listeners = new Set<(s: PlaybackSnapshot) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private state: PlaybackSnapshot;

  constructor() {
    this.state = {
      status: "paused",
      track: this.order[0],
      context: { uri: "", kind: "playlist", name: "Echoes Demo Mix" },
      position: { positionMs: 42_000, timestampMs: Date.now(), speed: 0 },
      volume: 80,
      isActive: true,
      trackSource: "context",
      shuffle: false,
      shuffleMode: "off",
      repeat: "off",
      capabilities: { play: true, pause: true, seek: true, skipNext: true, skipPrev: true, shuffle: true, repeat: true },
      queue: [],
      history: [],
    };
    this.refreshQueue();
    // Auto-advance when a track ends.
    this.timer = setInterval(() => this.tick(), 500);
  }

  dispose() {
    if (this.timer) clearInterval(this.timer);
    this.listeners.clear();
  }

  subscribe(cb: (s: PlaybackSnapshot) => void): () => void {
    this.listeners.add(cb);
    cb(this.state);
    return () => this.listeners.delete(cb);
  }

  get snapshot() {
    return this.state;
  }

  /** Start one of the mock playlists. */
  playPlaylist(p: MockPlaylist, startAt = 0) {
    this.order = p.trackIds.map((i) => MOCK_TRACKS[i]);
    this.queued = 0;
    this.index = startAt;
    this.state = { ...this.state, context: { uri: `mock:playlist:${p.id}`, kind: "playlist", name: p.name } };
    this.load(true);
  }

  /** Play any list of demo tracks from `startAt`. */
  playTracks(tracks: Track[], startAt: number, context: PlaybackContext | null) {
    if (!tracks.length) return;
    this.order = tracks;
    this.queued = 0;
    this.index = Math.max(0, Math.min(startAt, tracks.length - 1));
    this.state = { ...this.state, context, shuffle: false, shuffleMode: "off" };
    this.load(true);
  }

  private now() {
    return Date.now();
  }

  private currentPos() {
    return positionAt(this.state.position, this.state.track?.durationMs ?? 0, this.now());
  }

  private set(patch: Partial<PlaybackSnapshot>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  private anchor(positionMs: number, playing: boolean) {
    return { positionMs, timestampMs: this.now(), speed: playing ? 1 : 0 };
  }

  private refreshQueue() {
    const upcoming = this.order
      .slice(this.index + 1)
      .map((t, i) => ({ ...toItem(t, this.index + 1 + i), source: i < this.queued ? "queue" : "context" }));
    const previous = this.order.slice(0, this.index).reverse().map((t, i) => toItem(t, this.index - 1 - i));
    this.state = { ...this.state, queue: upcoming, history: previous };
  }

  private load(play: boolean) {
    this.queued = Math.max(0, Math.min(this.queued, this.order.length - this.index - 1));
    this.refreshQueue();
    this.set({
      track: this.order[this.index],
      status: play ? "playing" : "paused",
      position: this.anchor(0, play),
    });
  }

  private tick() {
    const t = this.state.track;
    if (!t || this.state.status !== "playing") return;
    if (this.currentPos() >= t.durationMs - 50) {
      if (this.state.repeat === "track") return this.set({ position: this.anchor(0, true) });
      if (this.index < this.order.length - 1) {
        this.index++;
        this.queued = Math.max(0, this.queued - 1);
        this.load(true);
      } else if (this.state.repeat === "context") {
        this.index = 0;
        this.load(true);
      } else {
        this.set({ status: "paused", position: this.anchor(t.durationMs, false) });
      }
    }
  }

  async send(cmd: PlaybackCommand): Promise<void> {
    const playing = this.state.status === "playing";
    switch (cmd.type) {
      case "play": {
        const at = this.currentPos();
        const restart = this.state.track && at >= this.state.track.durationMs - 50;
        this.set({ status: "playing", position: this.anchor(restart ? 0 : at, true) });
        break;
      }
      case "pause":
        this.set({ status: "paused", position: this.anchor(this.currentPos(), false) });
        break;
      case "next":
        this.index = this.index < this.order.length - 1 ? this.index + 1 : 0;
        this.queued = Math.max(0, this.queued - 1);
        this.load(playing);
        break;
      case "previous":
        if (this.currentPos() > 3000 || this.index === 0) {
          this.set({ position: this.anchor(0, playing) });
        } else {
          this.index--;
          this.load(playing);
        }
        break;
      case "seek":
        this.set({ position: this.anchor(Math.max(0, cmd.positionMs), playing) });
        break;
      case "setVolume":
        this.set({ volume: Math.max(0, Math.min(100, Math.round(cmd.volume))) });
        break;
      case "setShuffle": {
        const on = cmd.mode !== "off";
        const current = this.order[this.index];
        const rest = this.order.filter((_, i) => i !== this.index);
        if (on) rest.sort(() => Math.random() - 0.5);
        else rest.sort((a, b) => MOCK_TRACKS.indexOf(a) - MOCK_TRACKS.indexOf(b));
        this.order = [current, ...rest];
        this.queued = 0;
        this.index = 0;
        this.refreshQueue();
        this.set({ shuffle: on, shuffleMode: cmd.mode });
        break;
      }
      case "setRepeat":
        this.set({ repeat: cmd.mode });
        break;
      case "activate":
        break;
      case "addToQueue": {
        // Demo: queued songs play after the current one, in the order added.
        const tracks = cmd.rows.map((r) => MOCK_TRACKS.find((t) => t.uri === r.uri)).filter((t): t is Track => !!t);
        const at = this.index + 1 + this.queued;
        this.order = [...this.order.slice(0, at), ...tracks, ...this.order.slice(at)];
        this.queued += tracks.length;
        this.refreshQueue();
        this.set({});
        break;
      }
      case "skipTo": {
        const i = this.state.queue.findIndex((q) => q.uid === cmd.uid);
        if (i < 0) break;
        this.index += i + 1;
        this.queued -= i + 1;
        this.load(playing);
        break;
      }
      case "removeFromQueue": {
        const i = this.state.queue.findIndex((q) => q.uid === cmd.uid);
        if (i < 0) break;
        this.order = this.order.filter((_, n) => n !== this.index + 1 + i);
        if (i < this.queued) this.queued--;
        this.refreshQueue();
        this.set({});
        break;
      }
      case "clearQueue":
        this.order = [...this.order.slice(0, this.index + 1), ...this.order.slice(this.index + 1 + this.queued)];
        this.queued = 0;
        this.refreshQueue();
        this.set({});
        break;
      case "setPrefs":
      case "playList": // (see playTracks)
        break;
    }
  }
}
