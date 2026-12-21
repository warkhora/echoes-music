// Smart Shuffle: a weighted random order. No React or Firebase here, so it can be tested on its own.

// ---------- Smart Shuffle ----------

/** How likely Smart Shuffle is to pick a song early: favorites more, recently played less, dislikes last. */
export function smartWeight(uri: string, prefOf: (u: string) => "favorite" | "dislike" | null, recent: string[]): number {
  const pref = prefOf(uri);
  if (pref === "dislike") return 0;
  let w = pref === "favorite" ? 3 : 1;
  const r = recent.indexOf(uri);
  if (r >= 0 && r < 25) w *= 0.15 + (r / 25) * 0.5; // the more recent, the later
  return w;
}

/** Weighted random order (Efraimidis–Spirakis); weight 0 goes to the end. */
export function smartOrder<T extends { uri: string }>(items: T[], weightOf: (uri: string) => number, random: () => number = Math.random): T[] {
  return items
    .map((it) => {
      const w = weightOf(it.uri);
      return { it, key: w > 0 ? Math.pow(random(), 1 / w) : -1 - random() };
    })
    .sort((a, b) => b.key - a.key)
    .map((x) => x.it);
}
