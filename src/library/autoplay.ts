// When Echoes' own recommendations join the queue, and which ones may.
// No React here, so it can be tested on its own.

interface Song {
  uri: string;
  title: string;
  artists: { name: string }[];
}

/**
 * What to do with recommendations for this queue:
 * - "add": only the last song is left, so add some (before Spotify's own autoplay takes over)
 * - "prepare": nearly there, so fetch them now
 * Songs from the playlist always finish first: queued songs would jump ahead of them.
 */
export function autoplayPlan(queue: { source: string }[]): "none" | "prepare" | "add" {
  const ours = queue.filter((q) => q.source !== "autoplay");
  if (!ours.some((q) => q.source === "context") && ours.length <= 1) return "add";
  return ours.length <= 4 ? "prepare" : "none";
}

const keyOf = (s: Song) => `${s.title.toLowerCase().replace(/\s*[([].*|\s+-\s.*/g, "").trim() || s.title.toLowerCase()}|${s.artists[0]?.name.toLowerCase() ?? ""}`;

/** `songs` without any that are in `never` (same link, or same title and artist) and without repeats. */
export function without<T extends Song>(songs: T[], never: Iterable<Song>, neverUris: Iterable<string> = []): T[] {
  const uris = new Set(neverUris);
  const keys = new Set<string>();
  for (const s of never) {
    uris.add(s.uri);
    keys.add(keyOf(s));
  }
  return songs.filter((s) => {
    if (uris.has(s.uri) || keys.has(keyOf(s))) return false;
    uris.add(s.uri);
    keys.add(keyOf(s));
    return true;
  });
}
