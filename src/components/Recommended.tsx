// Echoes' own recommendations: "Recommended for you" on Home, and songs that
// fit a playlist under its tracklist. Chosen in Rust (metadata/recommend);
// what's in the playlist, queued or just played is left out there, and again
// here, because those change while the list is on screen.
import { useState } from "react";
import { usePlayer } from "../player/PlayerProvider";
import { savedFromRow, useLibrary } from "../library/LibraryProvider";
import { without } from "../library/autoplay";
import { buildRequest, neverNow } from "../library/recommend";
import { metadata, useMetadata } from "../providers/metadata";
import type { TrackRow } from "../providers/metadata/types";
import { Art, SongCard } from "../pages/common";
import { Carousel } from "./Carousel";
import { ArtistLinks, EntityLink } from "./Links";
import { useAddToPlaylist } from "./TrackActions";
import { PlayIcon, PlusIcon } from "./icons";

/** Recommendations for a playlist (`rows` and its link), or for everything you like. */
function useRecommended(uri: string | null, rows: TrackRow[], limit: number) {
  const lib = useLibrary();
  const { snapshot, mode } = usePlayer();
  const res = useMetadata(`rec:${mode}:${lib.profileId}:${uri ?? `home:${snapshot.context?.uri ?? ""}`}`, () => metadata.recommend(buildRequest(lib, snapshot, { contextUri: uri, rows, limit }), mode === "mock"));
  const never = neverNow(lib, snapshot);
  const tracks = without((res.data?.songs ?? []).map((s) => s.track), [...rows, ...never.songs], never.uris);
  const reasons = new Map(res.data?.songs.map((s) => [s.track.uri, s.reason]));
  return { tracks, reason: (u: string) => reasons.get(u) ?? "", notes: res.data?.notes ?? [], loading: res.loading, error: res.error, reload: res.reload };
}

export function RecommendedForYou() {
  const { playList } = usePlayer();
  const { tracks, reason, loading } = useRecommended(null, [], 20);
  if (!tracks.length) {
    return loading ? <section className="carousel" aria-busy="true"><h2 className="section-title">Recommended for you</h2><div className="rec-loading sk sq" /></section> : null;
  }
  return (
    <Carousel title="Recommended for you">
      {tracks.map((row, i) => <SongCard key={row.uri} row={row} note={reason(row.uri)} onPlay={() => playList(tracks, i, null)} />)}
    </Carousel>
  );
}

const SHOWN = 6;

export function RecommendedForPlaylist({ uri, name, rows, mine }: { uri: string; name: string; rows: TrackRow[]; mine: boolean }) {
  const { playList } = usePlayer();
  const add = useAddToPlaylist();
  const { tracks, reason, notes, loading, error, reload } = useRecommended(uri, rows, 24);
  const [from, setFrom] = useState(0);
  const [adding, setAdding] = useState<string | null>(null);
  // Added here a moment ago; a Spotify playlist takes a little to load again.
  const [added, setAdded] = useState<string[]>([]);
  const left = tracks.filter((t) => !added.includes(t.uri));
  const start = from < left.length ? from : 0;
  const shown = left.slice(start, start + SHOWN);
  const addSong = async (t: TrackRow) => {
    setAdding(t.uri);
    if (await add(uri, name, [savedFromRow(t)])) setAdded((a) => [...a, t.uri]);
    setAdding(null);
  };
  return (
    <section className="rec-list">
      <div className="section-head">
        <h2 className="section-title">Songs that fit this playlist</h2>
        {left.length > SHOWN && <button className="link-btn" onClick={() => setFrom(start + SHOWN)}>Show others</button>}
      </div>
      {!shown.length && (loading ? <div className="sk sk-row sq" /> : error ? <p className="muted small">These couldn't be loaded. <button className="link-btn" onClick={reload}>Try again</button></p> : <p className="muted small">{notes[0] ?? "No suggestions for this playlist yet."}</p>)}
      {shown.map((t) => (
        <div key={t.uri} className="home-list-row rec-row sq">
          <button className="home-list-play" onClick={() => playList(left, left.indexOf(t), null)} aria-label={`Play ${t.title}`} title={`Play ${t.title}`}>
            <Art src={t.image} size="row" />
            <span aria-hidden="true"><PlayIcon size={14} /></span>
          </button>
          <span className="q-meta">
            <strong><EntityLink uri={t.uri} title={t.title}>{t.title}</EntityLink></strong>
            <small><ArtistLinks artists={t.artists} fallback="—" /></small>
          </span>
          <small className="rec-reason">{reason(t.uri)}</small>
          {mine && <button className="btn btn-ghost btn-small sq" disabled={adding !== null} onClick={() => void addSong(t)} aria-label={`Add ${t.title} to ${name}`}><PlusIcon size={14} /> Add</button>}
        </div>
      ))}
      {shown.length > 0 && notes.map((n) => <p key={n} className="muted small">{n}</p>)}
    </section>
  );
}
