// The mood of the page: three colors and how loud the demo is right now.
// The glow, the glass and the stars all read from here, so playing a song (or
// picking a cover) recolors the whole site, like Adaptive color does in the app.

export type Tint = readonly [string, string, string];

export const BRAND: Tint = ["#7a55ff", "#4fd1ff", "#ff6f91"];

const state = { tint: BRAND, level: 0 };
const listeners = new Set<() => void>();

export const getTint = () => state.tint;
export const getLevel = () => state.level;

export function setLevel(level: number) {
  state.level = level;
}

export function setTint(tint: Tint) {
  if (tint === state.tint || tint.join() === state.tint.join()) return;
  state.tint = tint;
  const root = document.documentElement.style;
  tint.forEach((c, i) => root.setProperty(`--c${i + 1}`, c));
  listeners.forEach((f) => f());
}

export function onTint(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}
