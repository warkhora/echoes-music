// Live playback for the demo: one AudioContext, songs rendered on first use,
// 0.4 s fades on play and pause (like the real app), seeking and track changes.
import { renderSong } from "./synth";
import type { Song } from "./songs";

export const FADE_S = 0.4;
const QUICK_FADE_S = 0.04;

export interface EngineState {
  songId: string | null;
  playing: boolean;
  loading: boolean;
  volume: number;
}

type Listener = () => void;

export class DemoEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private fade: GainNode | null = null;
  private buffers = new Map<string, Promise<AudioBuffer>>();
  private startedAt = 0; // ctx time when the current source started
  private startOffset = 0; // seconds into the song at startedAt
  private pausedAt = 0; // seconds into the song while paused
  private song: Song | null = null;
  private listeners = new Set<Listener>();
  private level = new Uint8Array(256);
  private request = 0;

  state: EngineState = { songId: null, playing: false, loading: false, volume: 0.8 };
  private onEnded: (() => void) | null = null;
  /** What to do when a song plays to its end. */
  setOnEnded(fn: (() => void) | null) {
    this.onEnded = fn;
  }

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getState = () => this.state;
  private set(patch: Partial<EngineState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** Must run inside a click or key press the first time (browser autoplay rules). */
  private ensure() {
    if (!this.ctx) {
      const ctx = new AudioContext();
      this.master = ctx.createGain();
      this.master.gain.value = this.state.volume;
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.master.connect(this.analyser).connect(ctx.destination);
      this.ctx = ctx;
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  private load(song: Song) {
    let p = this.buffers.get(song.id);
    if (!p) {
      p = renderSong(song);
      this.buffers.set(song.id, p);
      p.catch(() => this.buffers.delete(song.id));
    }
    return p;
  }

  /** Render the next songs in the background so switching is instant. */
  prefetch(song: Song) {
    void this.load(song);
  }

  /** Seconds into the current song. */
  position() {
    if (!this.ctx || !this.state.playing) return this.pausedAt;
    const dur = this.source?.buffer?.duration ?? Infinity;
    return Math.min(dur, this.startOffset + (this.ctx.currentTime - this.startedAt));
  }

  /** Rough loudness, 0..1, for visuals. */
  loudness() {
    if (!this.analyser || !this.state.playing) return 0;
    this.analyser.getByteTimeDomainData(this.level);
    let sum = 0;
    for (const v of this.level) sum += (v - 128) * (v - 128);
    return Math.min(1, Math.sqrt(sum / this.level.length) / 40);
  }

  private stopSource(fadeS: number) {
    const ctx = this.ctx;
    const src = this.source;
    const fade = this.fade;
    this.source = null;
    this.fade = null;
    if (!ctx || !src || !fade) return;
    const now = ctx.currentTime;
    fade.gain.cancelScheduledValues(now);
    fade.gain.setValueAtTime(fade.gain.value, now);
    fade.gain.linearRampToValueAtTime(0, now + fadeS);
    src.onended = null;
    src.stop(now + fadeS + 0.02);
  }

  private start(buffer: AudioBuffer, offset: number, fadeS: number) {
    const ctx = this.ensure();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const fade = ctx.createGain();
    const now = ctx.currentTime;
    fade.gain.setValueAtTime(0, now);
    fade.gain.linearRampToValueAtTime(1, now + fadeS);
    src.connect(fade).connect(this.master!);
    src.onended = () => {
      if (this.source !== src) return;
      this.source = null;
      this.pausedAt = 0;
      this.set({ playing: false });
      this.onEnded?.();
    };
    src.start(now, offset);
    this.source = src;
    this.fade = fade;
    this.startedAt = now;
    this.startOffset = offset;
  }

  /** Play `song` from `from` seconds (default: where it was paused). */
  async play(song: Song, from?: number) {
    this.ensure();
    const switching = this.song?.id !== song.id;
    const id = ++this.request;
    if (switching) {
      this.stopSource(QUICK_FADE_S * 3);
      this.song = song;
      this.pausedAt = from ?? 0;
      this.set({ songId: song.id, playing: false });
    }
    this.set({ loading: true });
    try {
      const buffer = await this.load(song);
      if (id !== this.request) return; // a newer request won
      this.stopSource(QUICK_FADE_S);
      const offset = Math.min(from ?? this.pausedAt, Math.max(0, buffer.duration - 0.05));
      this.start(buffer, offset, FADE_S);
      this.set({ playing: true, loading: false });
    } catch {
      if (id === this.request) this.set({ loading: false, playing: false });
    }
  }

  pause() {
    if (!this.state.playing) return;
    this.request++;
    this.pausedAt = this.position();
    this.stopSource(FADE_S);
    this.set({ playing: false });
  }

  toggle(song: Song) {
    if (this.state.playing && this.song?.id === song.id) this.pause();
    else void this.play(song);
  }

  async seek(seconds: number) {
    if (!this.song) return;
    if (!this.state.playing) {
      this.pausedAt = seconds;
      this.set({});
      return;
    }
    const buffer = await this.load(this.song);
    this.stopSource(QUICK_FADE_S);
    this.start(buffer, Math.max(0, Math.min(seconds, buffer.duration - 0.05)), QUICK_FADE_S);
  }

  setVolume(v: number) {
    const volume = Math.max(0, Math.min(1, v));
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.03);
    this.set({ volume });
  }

  dispose() {
    this.request++;
    this.stopSource(QUICK_FADE_S);
    void this.ctx?.close();
    this.ctx = null;
    this.listeners.clear();
  }
}
