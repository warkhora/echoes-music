import { useMemo, useState } from "react";
import { PeopleResults } from "../pages/PeoplePages";
import { usePlayer } from "../player/PlayerProvider";
import { formatTime } from "../player/hooks";
import { MOCK_TRACKS } from "../providers/playback/mock";
import type { QueueItem, Track } from "../providers/playback/types";
import { rowFromTrack } from "../providers/metadata/demo";
import { useNav } from "../nav/Navigation";
import { usePlaylists } from "../pages/CollectionPages";
import { AlbumCard, PlaylistCard, TrackTable } from "../pages/common";
import { artistNames, Cover } from "./Cover";
import { ArtistLinks, EntityLink } from "./Links";
import { SearchIcon } from "./icons";

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

/** Queue / history rows: names are links (Soloist can't jump inside the queue). */
function TrackRows({ items, emptyText }: { items: { key: string; track: Track; note?: string }[]; emptyText: string }) {
  const { snapshot } = usePlayer();
  if (items.length === 0) return <p className="muted empty-row">{emptyText}</p>;
  return (
    <ol className="track-list">
      {items.map(({ key, track, note }, i) => {
        const current = track.uri === snapshot.track?.uri;
        return (
          <li key={key} className={`track-row sq ${current ? "current" : ""}`}>
            <span className="tr-index">{current ? <span className="eq" aria-label="Now playing"><i /><i /><i /></span> : i + 1}</span>
            <Cover track={track} size="xs" />
            <span className="tr-meta">
              <EntityLink uri={track.uri} title={track.title}><strong>{track.title}</strong></EntityLink>
              <small><ArtistLinks artists={track.artists} /></small>
            </span>
            <span className="tr-album">{track.album ? <EntityLink uri={track.album.uri} title={track.album.name}>{track.album.name}</EntityLink> : ""}</span>
            {note && <span className="tr-note">{note}</span>}
            <span className="tr-time">{formatTime(track.durationMs)}</span>
          </li>
        );
      })}
    </ol>
  );
}

const SOURCE_LABEL: Record<string, string> = { queue: "Queued", autoplay: "Autoplay" };
const rows = (q: QueueItem[]) => q.map((i) => ({ key: i.uid, track: i.track, note: SOURCE_LABEL[i.source] }));

export function HomeView() {
  const { snapshot, mode } = usePlayer();
  const { data } = usePlaylists();
  const { navigate } = useNav();
  return (
    <div className="view">
      <header className="view-head">
        <h1>{greeting()}</h1>
        {mode === "mock" && <p className="muted">You're looking at demo music. Connect Spotify Soloist to play your own.</p>}
      </header>

      <section>
        <div className="section-head">
          <h2 className="section-title">{mode === "mock" ? "Sample playlists" : "Your playlists"}</h2>
          <button className="link-btn" onClick={() => navigate({ name: "playlists" })}>Show all</button>
        </div>
        {data?.playlists.length ? (
          <div className="card-grid">{data.playlists.slice(0, 6).map((p) => <PlaylistCard key={p.uri} p={p} />)}</div>
        ) : (
          <p className="muted">Playlists you play show up here. Connect Spotify in Settings to see all of them.</p>
        )}
      </section>

      <section>
        <h2 className="section-title">Up next</h2>
        <TrackRows items={rows(snapshot.queue)} emptyText="Nothing queued." />
      </section>

      <section>
        <h2 className="section-title">Recently played</h2>
        <TrackRows items={rows(snapshot.history)} emptyText="Nothing played yet." />
      </section>
    </div>
  );
}

export function SearchView() {
  const { snapshot, playList } = usePlayer();
  const [q, setQ] = useState("");
  const pool = useMemo(() => {
    const seen = new Map<string, Track>();
    for (const t of [snapshot.track, ...snapshot.queue.map((x) => x.track), ...snapshot.history.map((x) => x.track), ...MOCK_TRACKS])
      if (t && !seen.has(t.uri)) seen.set(t.uri, t);
    return [...seen.values()];
  }, [snapshot]);
  const needle = q.trim().toLowerCase();
  const hits = needle
    ? pool.filter((t) => [t.title, artistNames(t), t.album?.name ?? ""].some((s) => s.toLowerCase().includes(needle))).map((t) => rowFromTrack(t, 0))
    : [];

  return (
    <div className="view">
      <header className="view-head">
        <h1>Search</h1>
        <label className="search-box sq">
          <SearchIcon size={18} />
          <input autoFocus value={q} onChange={(e) => setQ(e.currentTarget.value)} placeholder="Songs, artists, albums or people" />
        </label>
        <p className="muted small">Finds songs in your queue, history and the demo tracks, and other Echoes listeners with a public profile.</p>
      </header>
      {needle && (
        <section>
          <h2 className="section-title">Songs</h2>
          <TrackTable rows={hits} onPlay={(i) => playList(hits, i, null)} emptyText={`No songs for "${q.trim()}".`} />
        </section>
      )}
      <PeopleResults text={q} />
    </div>
  );
}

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
