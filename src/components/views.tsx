import { useMemo } from "react";
import { usePlayer } from "../player/PlayerProvider";
import type { Track } from "../providers/playback/types";
import { usePlaylists } from "../providers/metadata/usePlaylists";
import { AlbumCard, PlaylistCard } from "../pages/common";

export function LibraryView() {
  const { snapshot } = usePlayer();
  const { data } = usePlaylists();
  // Albums from what's playing, queued or recently played.
  const albums = useMemo(() => {
    const seen = new Map<string, { uri: string; name: string; image: string | null; artists: Track["artists"] }>();
    for (const t of [snapshot.track, ...snapshot.history.map((x) => x.track), ...snapshot.queue.map((x) => x.track)]) {
      if (t?.album?.uri && !seen.has(t.album.uri)) seen.set(t.album.uri, { uri: t.album.uri, name: t.album.name, image: t.coverLarge, artists: t.artists });
    }
    return [...seen.values()];
  }, [snapshot]);
  return (
    <div className="view">
      <header className="view-head">
        <h1>Your Library</h1>
      </header>
      <section>
        <h2 className="section-title">Playlists</h2>
        <div className="card-grid">{data?.playlists.map((p) => <PlaylistCard key={p.uri} p={p} />)}</div>
      </section>
      {albums.length > 0 && (
        <section>
          <h2 className="section-title">Albums in rotation</h2>
          <div className="card-grid">
            {albums.map((a) => <AlbumCard key={a.uri} a={{ ...a, albumType: null, releaseDate: null }} sub={a.artists.map((x) => x.name).join(", ")} />)}
          </div>
        </section>
      )}
    </div>
  );
}
