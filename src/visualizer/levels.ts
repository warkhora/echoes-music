// The numbers behind the visualizer's picture: easing, the history that the
// rings show, and the gentle motion used when there's no live sound.
// No Three.js or React here, so it can be tested on its own.

export const BANDS = 32;
/** Past moments shown, from the center (now) outwards. */
export const RINGS = 60;
/** How many of those moments pass per second. */
export const RINGS_PER_SECOND = 17;

const ATTACK = 18; // per second
const RELEASE = 4.2;

/** Eases `now` towards `target`: up quickly, down slowly. */
export function follow(now: Float32Array, target: ArrayLike<number>, seconds: number) {
  for (let i = 0; i < now.length; i++) {
    const to = target[i] ?? 0;
    now[i] += (to - now[i]) * (1 - Math.exp(-seconds * (to > now[i] ? ATTACK : RELEASE)));
  }
}

/** Slow swells for when the real sound can't be heard (macOS, Linux, demo). */
export function gentle(out: Float32Array, seconds: number) {
  const breath = 0.5 + 0.5 * Math.sin(seconds * 1.9);
  for (let i = 0; i < out.length; i++) {
    const x = i / out.length;
    const wave = 0.5 + 0.5 * Math.sin(seconds * (0.7 + x * 0.9) + x * 9);
    out[i] = (0.16 + 0.34 * breath * (1 - x)) * (0.45 + 0.55 * wave);
  }
}

export const bassOf = (bands: Float32Array) => (bands[0] + bands[1] + bands[2] + bands[3] + bands[4]) / 5;

/** The last RINGS moments as a texture: one row each, newest at `head`. */
export class History {
  readonly data = new Uint8Array(BANDS * RINGS);
  head = 0;
  private since = 0;

  /** Adds the rows that are due; returns how far the newest one has traveled (0..1). */
  advance(bands: Float32Array, seconds: number): number {
    this.since += Math.min(seconds, 0.25) * RINGS_PER_SECOND;
    while (this.since >= 1) {
      this.since -= 1;
      this.head = (this.head + RINGS - 1) % RINGS;
      this.write(bands);
    }
    return this.since;
  }

  private write(bands: Float32Array) {
    for (let i = 0; i < BANDS; i++) this.data[this.head * BANDS + i] = Math.round(Math.min(1, Math.max(0, bands[i])) * 255);
  }

  /** Every ring the same shape, softer outwards: the still picture. */
  fill(bands: Float32Array) {
    this.head = 0;
    for (let r = 0; r < RINGS; r++) for (let i = 0; i < BANDS; i++) this.data[r * BANDS + i] = Math.round(bands[(i + (r >> 2)) % BANDS] * (1 - r / RINGS) * 255);
  }

  get still(): boolean {
    return this.data.every((v) => v < 3);
  }
}

/** "#rrggbb" to 0..1 numbers. */
export function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
