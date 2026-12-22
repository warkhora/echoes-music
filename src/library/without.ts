// Keeps songs you already have or just heard out of the recommendation lists.
// No React here, so it can be tested on its own.

interface Song {
  uri: string;
  title: string;
  artists: { name: string }[];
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
