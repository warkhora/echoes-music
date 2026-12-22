// Building blocks shared by the playlist, album, track and artist pages.
import type { KeyboardEvent, ReactNode } from "react";
import { usePlayer } from "../player/PlayerProvider";
import { formatTime } from "../player/hooks";
import type { AlbumSummary, ArtistSummary, MetaSource, PlaylistSummary, TrackRow } from "../providers/metadata/types";
import { ArtistLinks, EntityLink } from "../components/Links";
import { useNav } from "../nav/Navigation";
import { PlayIcon, SmartShuffleIcon } from "../components/icons";
import { FavoriteButton, TrackMenu } from "../components/TrackActions";
import { savedFromRow, useLibrary, type EchoesPlaylist } from "../library/LibraryProvider";

export const formatCount = (n: number) => new Intl.NumberFormat(undefined).format(n);

export function formatDuration(ms: number) {
  const min = Math.round(ms / 60_000);
  return min >= 60 ? `${Math.floor(min / 60)} hr ${min % 60} min` : `${min} min`;
}

export const year = (date: string | null | undefined) => date?.slice(0, 4) ?? null;

export function formatDate(date: string | null | undefined) {
  if (!date) return null;
  if (date.length === 4) return date;
  const d = new Date(date.length === 7 ? `${date}-01` : date);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString(undefined, date.length === 7 ? { year: "numeric", month: "long" } : { year: "numeric", month: "long", day: "numeric" });
}

const SOURCE_TEXT: Record<MetaSource, string> = {
  spotify: "From Spotify",
  observed: "From your listening",
  demo: "Demo data",
};

export function SourceBadge({ source }: { source: MetaSource }) {
  return <span className={`chip sq src-${source}`} title={source === "observed" ? "Only what has played in Echoes Music so far" : undefined}>{SOURCE_TEXT[source]}</span>;
}

export function Notes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <div className="page-notes">
      {notes.map((n) => <p key={n}>{n}</p>)}
    </div>
  );
}

export function PageState({ loading, error, onRetry }: { loading: boolean; error: string | null; onRetry?: () => void }) {
  if (loading) {
    return (
      <div className="view">
        <div className="skeleton-hero">
          <div className="sk sk-art sq" />
          <div className="sk-lines"><div className="sk sk-line sq" /><div className="sk sk-line short sq" /></div>
        </div>
        {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="sk sk-row sq" />)}
      </div>
    );
  }
  return (
    <div className="view">
      <div className="callout warn sq page-error">
        <strong>This page couldn't be loaded</strong>
        <p>{error}</p>
        {onRetry && <div><button className="btn btn-ghost btn-small sq" onClick={onRetry}>Try again</button></div>}
      </div>
    </div>
  );
}

export function Art({ src, round = false, size = "hero", label }: { src: string | null; round?: boolean; size?: "hero" | "card" | "row"; label?: string }) {
  return (
    <div className={`art art-${size} sq ${round ? "round" : ""}`}>
      {src ? <img src={src} alt="" draggable={false} /> : <span className="art-empty">{label?.slice(0, 1).toUpperCase() ?? "♪"}</span>}
    </div>
  );
}

export function PageHero({ image, kind, title, round = false, children, backdrop }: { image: string | null; kind: string; title: string; round?: boolean; children?: ReactNode; backdrop?: string | null }) {
  const bg = backdrop ?? image;
  return (
    <header className="page-hero sq">
      {bg && <div className="page-hero-bg" style={{ backgroundImage: `url("${bg}")` }} />}
      <Art src={image} round={round} label={title} />
      <div className="page-hero-text">
        <span className="page-kind">{kind}</span>
        <h1 className={title.length > 28 ? "long" : ""} title={title}>{title}</h1>
        {children}
      </div>
    </header>
  );
}

export function PlayButton({ onClick, disabled, label = "Play" }: { onClick: () => void; disabled?: boolean; label?: string }) {
  return (
    <button className="hero-play sq" onClick={onClick} disabled={disabled} aria-label={label} title={label}>
      <PlayIcon size={24} />
    </button>
  );
}

/** Tracklist table: click a row (or press Enter) to play from it. */
export function TrackTable({
  rows,
  onPlay,
  showAlbum = true,
  showCover = true,
  numbering = "index",
  emptyText = "No songs here yet.",
  onRemove,
  showPlays = true,
}: {
  rows: TrackRow[];
  onPlay: (index: number) => void;
  showAlbum?: boolean;
  showCover?: boolean;
  numbering?: "index" | "track";
  emptyText?: string;
  /** Adds "Remove from this playlist" to each row's menu. */
  onRemove?: (index: number) => void;
  showPlays?: boolean;
}) {
  const { snapshot, isPlaying } = usePlayer();
  const lib = useLibrary();
  if (!rows.length) return <p className="muted empty-row">{emptyText}</p>;
  const cls = `tt ${showAlbum ? "" : "no-album"} ${showCover ? "" : "no-cover"} ${showPlays ? "" : "no-plays"}`;
  return (
    <div className={cls} role="table" aria-label="Songs">
      <div className="tt-head" role="row">
        <span role="columnheader">#</span>
        <span role="columnheader">Title</span>
        {showAlbum && <span role="columnheader">Album</span>}
        {showPlays && <span role="columnheader" className="num" title="Times you've played it">Plays</span>}
        <span role="columnheader" aria-label="Favorite" />
        <span role="columnheader" className="num">Time</span>
        <span role="columnheader" aria-label="More" />
      </div>
      {rows.map((r, i) => {
        const current = r.uri === snapshot.track?.uri;
        const pref = lib.prefOf(r.uri);
        const saved = savedFromRow(r);
        const onKey = (e: KeyboardEvent) => {
          if (e.key === "Enter" && e.target === e.currentTarget) onPlay(i);
        };
        return (
          <div
            key={r.uri + i}
            role="row"
            tabIndex={0}
            className={`tt-row sq ${current ? "current" : ""} ${r.playable ? "" : "unplayable"} ${pref === "dislike" ? "disliked" : ""}`}
            onClick={() => onPlay(i)}
            onKeyDown={onKey}
            title={r.playable ? `Play ${r.title}` : "Not available on Spotify"}
          >
            <span className="tt-index">
              {current && isPlaying ? <span className="eq" aria-label="Now playing"><i /><i /><i /></span> : <span className="tt-num">{numbering === "track" ? (r.trackNumber ?? i + 1) : i + 1}</span>}
              <span className="tt-play" aria-hidden="true"><PlayIcon size={14} /></span>
            </span>
            <span className="tt-title">
              {showCover && <Art src={r.image} size="row" />}
              <span className="tt-meta">
                <EntityLink uri={r.uri} title={r.title} className="tt-name">{r.title}</EntityLink>
                <small>
                  {r.explicit && <span className="explicit sq" title="Explicit">E</span>}
                  <ArtistLinks artists={r.artists} fallback="—" />
                </small>
              </span>
            </span>
            {showAlbum && (
              <span className="tt-album">
                {r.album ? <EntityLink uri={r.album.uri} title={r.album.name}>{r.album.name}</EntityLink> : "—"}
              </span>
            )}
            {showPlays && <span className="num tt-plays">{r.yourPlays > 0 ? formatCount(r.yourPlays) : "–"}</span>}
            <span className="tt-fav"><FavoriteButton track={saved} size={16} /></span>
            <span className="num tt-time">{formatTime(r.durationMs)}</span>
            <span className="tt-more"><TrackMenu tracks={[saved]} onRemove={onRemove ? () => onRemove(i) : undefined} size={17} /></span>
          </div>
        );
      })}
    </div>
  );
}

/** A song as a card; `note` says why it's here. */
export function SongCard({ row, onPlay, note }: { row: TrackRow; onPlay: () => void; note?: string }) {
  return (
    <div className="card song-card sq">
      <button className="card-art" onClick={onPlay} aria-label={`Play ${row.title}`} title={`Play ${row.title}`}>
        <Art src={row.image} size="card" label={row.title} />
        <span className="card-play sq" aria-hidden="true"><PlayIcon size={20} /></span>
      </button>
      <strong><EntityLink uri={row.uri} title={row.title}>{row.title}</EntityLink></strong>
      <small><ArtistLinks artists={row.artists} fallback="Song" /></small>
      {note && <small className="card-note" title={note}>{note}</small>}
    </div>
  );
}

export function ArtistCard({ a, sub = "Artist" }: { a: ArtistSummary; sub?: string }) {
  const { navigate } = useNav();
  return (
    <button className="card person-card sq" onClick={() => navigate({ name: "artist", uri: a.uri, title: a.name })} title={a.name}>
      <div className="person-avatar">{a.image ? <img src={a.image} alt="" draggable={false} /> : <span>{a.name.slice(0, 1).toUpperCase()}</span>}</div>
      <strong>{a.name}</strong>
      <small>{sub}</small>
    </button>
  );
}

export function AlbumCard({ a, sub }: { a: AlbumSummary; sub?: ReactNode }) {
  const { navigate } = useNav();
  return (
    <button className="card sq" onClick={() => navigate({ name: "album", uri: a.uri })} title={a.name}>
      <div className="card-art"><Art src={a.image} size="card" label={a.name} /></div>
      <strong>{a.name}</strong>
      <small>{sub ?? ([year(a.releaseDate), a.albumType === "ep" ? "EP" : a.albumType ? a.albumType[0].toUpperCase() + a.albumType.slice(1) : null].filter(Boolean).join(" · ") || "Album")}</small>
    </button>
  );
}

export function PlaylistCard({ p }: { p: PlaylistSummary }) {
  const { navigate } = useNav();
  const sub = p.description || [p.owner, p.trackCount != null ? `${p.trackCount} songs` : null].filter(Boolean).join(" · ");
  return (
    <button className="card sq" onClick={() => navigate({ name: "playlist", uri: p.uri })} title={p.name}>
      <div className="card-art">
        {p.uri === "spotify:collection:tracks" ? <div className="art art-card sq liked-art">♥</div> : <Art src={p.image} size="card" label={p.name} />}
      </div>
      <strong>{p.name}</strong>
      <small>{sub || "Playlist"}</small>
    </button>
  );
}

/** Cover for an Echoes playlist: its own picture, or a collage of song covers. */
export function PlaylistArt({ p, size = "card" }: { p: Pick<EchoesPlaylist, "cover" | "tracks" | "name">; size?: "hero" | "card" | "row" | "side" }) {
  if (p.cover) return <div className={`art art-${size} sq`}><img src={p.cover} alt="" draggable={false} /></div>;
  const covers = [...new Set(p.tracks.map((t) => t.image).filter((x): x is string => !!x))].slice(0, 4);
  if (covers.length < 4) return <Art src={covers[0] ?? null} size={size === "side" ? "row" : size} label={p.name} />;
  return (
    <div className={`art art-${size} sq collage`}>
      {covers.map((c) => <img key={c} src={c} alt="" draggable={false} />)}
    </div>
  );
}

export function SmartShuffleButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button className="btn btn-ghost sq smart-btn" onClick={onClick} disabled={disabled} title="Play in Smart Shuffle order: favorites more often, recently played and disliked songs later">
      <SmartShuffleIcon size={17} /> Smart Shuffle
    </button>
  );
}
