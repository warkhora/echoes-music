// What the recommendation engine is told: your Echoes library, the active
// playlist, and everything it must not pick.
import { rowFromTrack } from "../providers/metadata/demo";
import type { RecommendRequest, TrackRow } from "../providers/metadata/types";
import type { PlaybackSnapshot } from "../providers/playback/types";
import { rowFromSaved, type useLibrary } from "./LibraryProvider";

type Library = Pick<ReturnType<typeof useLibrary>, "playlists" | "favorites" | "disliked" | "recent">;
const MAX_LIBRARY = 3000;

/** Playing, queued (not Spotify's own suggestions) and played songs, plus dislikes. */
export function neverNow(lib: Library, s: PlaybackSnapshot): { songs: TrackRow[]; uris: string[] } {
  const queued = s.queue.filter((q) => q.source !== "autoplay");
  const songs = [...(s.track ? [s.track] : []), ...queued.map((q) => q.track), ...s.history.map((h) => h.track)].map((t) => rowFromTrack(t, 0));
  return { songs, uris: [...lib.recent, ...lib.disliked] };
}

export function buildRequest(lib: Library, s: PlaybackSnapshot, o: { contextUri: string | null; rows: TrackRow[]; limit: number; avoid?: TrackRow[] }): RecommendRequest {
  return {
    contextUri: o.contextUri,
    playingUri: o.contextUri ? null : (s.context?.uri ?? null),
    seeds: o.rows,
    avoid: [...neverNow(lib, s).songs, ...(o.avoid ?? [])],
    recent: lib.recent,
    library: lib.playlists.flatMap((p) => p.tracks).slice(0, MAX_LIBRARY).map(rowFromSaved),
    favorites: lib.favorites.slice(0, MAX_LIBRARY).map(rowFromSaved),
    disliked: lib.disliked,
    limit: o.limit,
  };
}
