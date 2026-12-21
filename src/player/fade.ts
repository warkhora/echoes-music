// Smooth pause/resume: ramp the volume over ~400 ms instead of cutting the sound.
//
// - Pause:  ramp from the current volume down to 0, then send `pause`, then
//           put the device volume back to the user's volume (no sound plays
//           while paused), so the volume can never be left stuck at 0.
// - Resume: set volume 0, send `play`, ramp up to the user's volume.
// - Toggling mid-fade cancels the running fade and ramps from wherever the
//   volume is right now, in the new direction.
//
// No imports on purpose, so tests can run it with plain Node.

export interface FadeTarget {
  setVolume(volume: number): Promise<void> | void;
  play(): Promise<void> | void;
  pause(): Promise<void> | void;
  /**
   * Resolves once the device has really paused. Without it the controller
   * waits `restoreDelayMs` instead.
   */
  waitPaused?(): Promise<void>;
}

export interface FadeOptions {
  durationMs?: number;
  stepMs?: number;
  /** Wait after `pause` before restoring the device volume. */
  restoreDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export class FadeController {
  private token = 0;
  /** Volume last sent to the device (0..100). */
  private current: number;
  /** The user's chosen volume (0..100). */
  private target: number;
  /** What the user asked for (flips immediately on toggle). */
  private playing: boolean;
  /** Whether `pause` has been (or is being) sent to the device. */
  private devicePaused: boolean;
  private busy = false;
  private readonly durationMs: number;
  private readonly stepMs: number;
  private readonly restoreDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  /** Called when the fade starts or ends, so the UI can follow. */
  onChange: (() => void) | null = null;

  private readonly out: FadeTarget;

  constructor(out: FadeTarget, init: { volume: number; playing: boolean }, opts: FadeOptions = {}) {
    this.out = out;
    this.current = init.volume;
    this.target = init.volume;
    this.playing = init.playing;
    this.devicePaused = !init.playing;
    this.durationMs = opts.durationMs ?? 400;
    this.stepMs = opts.stepMs ?? 20;
    this.restoreDelayMs = opts.restoreDelayMs ?? 250;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  get isFading() {
    return this.busy;
  }
  get isPlaying() {
    return this.playing;
  }
  get volume() {
    return this.target;
  }

  /** Follow play state / volume changes made elsewhere (e.g. the Spotify app). */
  sync(state: { playing: boolean; volume: number }) {
    if (this.busy) return;
    this.playing = state.playing;
    this.devicePaused = !state.playing;
    this.current = state.volume;
    this.target = state.volume;
  }

  /** The user moved the volume slider. */
  async setVolume(volume: number) {
    this.target = Math.max(0, Math.min(100, volume));
    if (this.busy) return; // a running fade-in picks up the new target; a pause restores it
    this.current = this.target;
    await this.out.setVolume(Math.round(this.target));
  }

  toggle() {
    return this.playing ? this.pause() : this.resume();
  }

  async pause() {
    const my = ++this.token;
    this.playing = false;
    this.setBusy(true);
    if (!(await this.ramp(0, my))) return; // superseded by a resume
    this.devicePaused = true;
    // Start waiting before sending, so a fast `paused` report isn't missed.
    const paused = this.out.waitPaused ? this.out.waitPaused() : null;
    await this.out.pause();
    await (paused ?? this.sleep(this.restoreDelayMs));
    if (my !== this.token) return;
    // Silent while paused; keeps the device volume from staying at 0.
    this.current = this.target;
    await this.out.setVolume(Math.round(this.target));
    if (my === this.token) this.setBusy(false);
  }

  async resume() {
    const my = ++this.token;
    this.playing = true;
    this.setBusy(true);
    if (this.devicePaused) {
      // Start from silence. (If a fade-out was interrupted before `pause` was
      // sent, the track is still playing: just ramp back up from where it is.)
      this.current = 0;
      await this.out.setVolume(0);
      if (my !== this.token) return;
      this.devicePaused = false;
      await this.out.play();
      if (my !== this.token) return;
    }
    if ((await this.ramp(null, my)) && my === this.token) this.setBusy(false);
  }

  /**
   * Stops any running fade and puts the device back at the user's volume, so
   * closing or reloading mid-fade can't leave the volume low or at 0.
   */
  dispose() {
    if (!this.busy) return;
    this.token++;
    this.busy = false;
    this.current = this.target;
    void this.out.setVolume(Math.round(this.target));
  }

  private setBusy(busy: boolean) {
    this.busy = busy;
    this.onChange?.();
  }

  /**
   * Ramps the device volume from `current` to `to` (null = the user's volume,
   * read live so slider moves during a fade-in are honoured). False if superseded.
   */
  private async ramp(to: number | null, my: number): Promise<boolean> {
    const from = this.current;
    const end = () => (to === null ? this.target : to);
    const steps = Math.max(1, Math.round(this.durationMs / this.stepMs));
    let lastSent = Math.round(from);
    for (let i = 1; i <= steps; i++) {
      await this.sleep(this.stepMs);
      if (my !== this.token) return false;
      const v = from + (end() - from) * easeInOut(i / steps);
      this.current = v;
      const rounded = Math.round(v);
      if (rounded !== lastSent) {
        lastSent = rounded;
        await this.out.setVolume(rounded);
      }
    }
    this.current = end();
    if (Math.round(this.current) !== lastSent) await this.out.setVolume(Math.round(this.current));
    return true;
  }
}
