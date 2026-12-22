// Playlists overview, playlist, album and song pages.
import { usePlayer } from "../player/PlayerProvider";
import { metadata, useMetadata } from "../providers/metadata";
import { usePlaylists } from "../providers/metadata/usePlaylists";
import type { AlbumPage as AlbumData, TrackRow } from "../providers/metadata/types";
import { LIKED_SONGS_URI } from "../providers/metadata/types";
import { ArtistLinks, EntityLink } from "../components/Links";
import { useNav } from "../nav/Navigation";
import { AlbumCard, Notes, PageHero, PageState, PlayButton, PlaylistArt, PlaylistCard, SmartShuffleButton, SourceBadge, TrackTable, formatCount, formatDate, formatDuration, year } from "./common";
import { useState } from "react";
import { playlistUri, useLibrary, visibilityOf } from "../library/LibraryProvider";
import { PlaylistEditor } from "./LibraryPages";
import { RecommendedForPlaylist } from "../components/Recommended";
import { HeartIcon, LockIcon, PlusIcon } from "../components/icons";
import { SpotifyPlaylistVisibility } from "../components/VisibilityToggle";
import { canShare } from "../social/spotifyPlaylists";

const totalMs = (rows: TrackRow[]) => rows.reduce((s, r) => s + r.durationMs, 0);

/** Echoes' own playlists: Favorites, yours, and a "new playlist" card. */
function EchoesPlaylistCards() {
  const lib = useLibrary();
  const { navigate } = useNav();
  const [creating, setCreating] = useState(false);
  return (
    <div className="card-grid">
      <button className="card sq" onClick={() => navigate({ name: "favorites" })} title="Favorites">
        <div className="card-art"><div className="art art-card sq liked-art"><HeartIcon size={44} filled /></div></div>
        <strong>Favorites</strong>
        <small>{lib.favorites.length} {lib.favorites.length === 1 ? "song" : "songs"}</small>
      </button>
      {lib.playlists.map((p) => (
        <button key={p.id} className="card sq" onClick={() => navigate({ name: "playlist", uri: playlistUri(p.id) })} title={p.name}>
          <div className="card-art"><PlaylistArt p={p} /></div>
          <strong>{p.name}</strong>
          <small>{visibilityOf(p) === "private" && <span title="Private in Echoes"><LockIcon size={12} className="inline-icon" /> </span>}{p.description || `${p.tracks.length} ${p.tracks.length === 1 ? "song" : "songs"}`}</small>
        </button>
      ))}
      <button className="card sq new-card" onClick={() => setCreating(true)} title="New playlist">
        <div className="card-art"><div className="art art-card sq new-art"><PlusIcon size={40} /></div></div>
        <strong>New playlist</strong>
        <small>Title, description and cover</small>
      </button>
      {creating && <PlaylistEditor onClose={() => setCreating(false)} onCreated={(id) => navigate({ name: "playlist", uri: playlistUri(id) })} />}
    </div>
  );
}

export function PlaylistsPage() {
  const { data, error, loading, reload } = usePlaylists();
  const { navigate } = useNav();
  return (
    <div className="view">
      <header className="view-head"><h1>Playlists</h1></header>
      <section>
        <h2 className="section-title">Made in Echoes</h2>
        <EchoesPlaylistCards />
      </section>
      <section>
        <div className="section-head">
          <h2 className="section-title">From Spotify</h2>
          {data && (
            <div className="head-row">
              <SourceBadge source={data.source} />
              {data.source === "observed" && <button className="btn btn-ghost btn-small sq" onClick={() => navigate({ name: "settings" })}>Connect Spotify</button>}
            </div>
          )}
        </div>
        {data ? <SpotifyPlaylistGrid data={data} /> : <PageState loading={loading} error={error} onRetry={reload} />}
      </section>
    </div>
  );
}

function SpotifyPlaylistGrid({ data }: { data: NonNullable<ReturnType<typeof usePlaylists>["data"]> }) {
  return (
    <>
      <Notes notes={data.notes} />
      {data.playlists.length ? (
        <div className="card-grid">{data.playlists.map((p) => <PlaylistCard key={p.uri} p={p} />)}</div>
      ) : (
        <p className="muted">No playlists yet. Start a playlist in Spotify on the Echoes Music device and it shows up here, or connect Spotify to see all of them.</p>
      )}
    </>
  );
}

export function PlaylistPage({ uri }: { uri: string }) {
  const { data, error, loading, reload } = useMetadata(`playlist:${uri}`, () => metadata.playlist(uri));
  const { playList, playUri, notify } = usePlayer();
  // The list of your playlists says which are yours, also when this page was cached before that was known.
  const listed = usePlaylists().data?.playlists.find((x) => x.uri === uri);
  if (!data) return <PageState loading={loading} error={error} onRetry={reload} />;
  const p = data.playlist;
  const own = listed ?? p;
  const ctx = { uri: p.uri, name: p.name };
  const play = (i: number) => playList(data.tracks, i, ctx);
  // Only some of its songs are known without Spotify connected: let Spotify play all of it.
  const playAll = () => (data.source === "observed" ? playUri(ctx.uri) : playList(data.tracks, null, ctx));
  const count = p.trackCount ?? data.tracks.length;
  // Only the owner can change a playlist (Echoes asks Spotify again before every change).
  const mine = data.source === "spotify" && canShare(own);
  const remove = (i: number) => {
    const t = data.tracks[i];
    metadata.removeFromSpotifyPlaylist(uri, t.uri).then(
      () => notify(`Removed ${t.title} from ${p.name}.`),
      (e) => notify(typeof e === "string" ? e : "Couldn't change that playlist."),
    );
  };
  return (
    <div className="view">
      <PageHero image={uri === LIKED_SONGS_URI ? null : p.image} kind={uri === LIKED_SONGS_URI ? "Collection" : "Playlist"} title={p.name}>
        {p.description && <p className="hero-desc">{p.description}</p>}
        <p className="hero-meta">
          {[p.owner, `${formatCount(count)} songs`, data.tracks.length ? formatDuration(totalMs(data.tracks)) : null].filter(Boolean).join(" · ")}
        </p>
      </PageHero>
      <div className="page-actions">
        <PlayButton onClick={playAll} disabled={!data.tracks.length} label={`Play ${p.name}`} />
        <SmartShuffleButton onClick={() => playList(data.tracks, null, ctx, "smart")} disabled={data.tracks.length < 2} />
        <SourceBadge source={data.source} />
      </div>
      {canShare(own) && <SpotifyPlaylistVisibility p={own} />}
      <Notes notes={data.notes} />
      <TrackTable rows={data.tracks} onPlay={play} onRemove={mine ? remove : undefined} emptyText="Nothing from this playlist has played in Echoes Music yet." />
      {uri !== LIKED_SONGS_URI && data.tracks.length > 0 && <RecommendedForPlaylist uri={uri} name={p.name} rows={data.tracks} mine={mine} />}
    </div>
  );
}

function AlbumBody({ data }: { data: AlbumData }) {
  const { playList, playUri } = usePlayer();
  const a = data.album;
  const ctx = { uri: a.uri, name: a.name };
  const play = (i: number) => playList(data.tracks, i, ctx);
  // Only some of its songs are known without Spotify connected: let Spotify play all of it.
  const playAll = () => (data.source === "observed" ? playUri(ctx.uri) : playList(data.tracks, null, ctx));
  const type = a.albumType ? a.albumType[0].toUpperCase() + a.albumType.slice(1) : "Album";
  const discs = new Set(data.tracks.map((t) => t.discNumber ?? 1));
  return (
    <>
      <PageHero image={a.image} kind={type} title={a.name}>
        <p className="hero-meta">
          <ArtistLinks artists={a.artists} fallback="Unknown artist" />
          {[year(a.releaseDate), data.totalTracks != null ? `${data.totalTracks} songs` : null, data.tracks.length ? formatDuration(totalMs(data.tracks)) : null]
            .filter(Boolean)
            .map((x) => <span key={x}> · {x}</span>)}
        </p>
      </PageHero>
      <div className="page-actions">
        <PlayButton onClick={playAll} disabled={!data.tracks.length} label={`Play ${a.name}`} />
        <SmartShuffleButton onClick={() => playList(data.tracks, null, ctx, "smart")} disabled={data.tracks.length < 2} />
        <SourceBadge source={data.source} />
      </div>
      <Notes notes={data.notes} />
      {discs.size > 1 ? (
        [...discs].sort().map((d) => {
          const offset = data.tracks.findIndex((t) => (t.discNumber ?? 1) === d);
          const rows = data.tracks.filter((t) => (t.discNumber ?? 1) === d);
          return (
            <section key={d}>
              <h2 className="section-title">Disc {d}</h2>
              <TrackTable rows={rows} onPlay={(i) => play(offset + i)} showAlbum={false} showCover={false} numbering="track" />
            </section>
          );
        })
      ) : (
        <TrackTable rows={data.tracks} onPlay={play} showAlbum={false} showCover={false} numbering="track" emptyText="Nothing from this album has played in Echoes Music yet." />
      )}
      <footer className="release-info">
        <dl>
          <dt>Released</dt>
          <dd>{formatDate(a.releaseDate) ?? <span className="muted">Not available</span>}</dd>
          <dt>Label</dt>
          <dd>{data.label ?? <span className="muted">Not available</span>}</dd>
        </dl>
        {data.copyrights.map((c) => <p key={c} className="muted small">{c}</p>)}
      </footer>
    </>
  );
}

export function AlbumPage({ uri }: { uri: string }) {
  const { data, error, loading, reload } = useMetadata(`album:${uri}`, () => metadata.album(uri));
  if (!data) return <PageState loading={loading} error={error} onRetry={reload} />;
  return <div className="view"><AlbumBody data={data} /></div>;
}

export function TrackPage({ uri }: { uri: string }) {
  const { data, error, loading, reload } = useMetadata(`track:${uri}`, () => metadata.track(uri));
  const { playList } = usePlayer();
  if (!data) return <PageState loading={loading} error={error} onRetry={reload} />;
  const t = data.track;
  const album = data.album;
  const albumIndex = album ? album.tracks.findIndex((r) => r.uri === t.uri) : -1;
  // Play inside the album when we know it, so the album continues afterwards.
  const play = () =>
    album && albumIndex >= 0 ? playList(album.tracks, albumIndex, { uri: album.album.uri, name: album.album.name }) : playList([t], 0, null);
  return (
    <div className="view">
      <PageHero image={album?.album.image ?? t.image} kind="Song" title={t.title}>
        <p className="hero-meta">
          <ArtistLinks artists={t.artists} fallback="Unknown artist" />
          {t.album && <> · <EntityLink uri={t.album.uri} title={t.album.name}>{t.album.name}</EntityLink></>}
          {album?.album.releaseDate && <> · {year(album.album.releaseDate)}</>}
          {" · "}
          {Math.floor(t.durationMs / 60000)}:{String(Math.floor((t.durationMs % 60000) / 1000)).padStart(2, "0")}
        </p>
        <p className="hero-meta">{t.yourPlays > 0 ? `You've played this ${formatCount(t.yourPlays)} ${t.yourPlays === 1 ? "time" : "times"} in Echoes Music` : "Not played in Echoes Music yet"}</p>
      </PageHero>
      <div className="page-actions">
        <PlayButton onClick={play} disabled={!t.playable} label={`Play ${t.title}`} />
        <SourceBadge source={data.source} />
      </div>
      <Notes notes={data.notes} />
      {album ? (
        <section>
          <h2 className="section-title">From the {album.album.albumType === "single" ? "single" : "album"}</h2>
          <div className="track-album-row">
            <AlbumCard a={album.album} />
            <div className="grow">
              <TrackTable rows={album.tracks} onPlay={(i) => playList(album.tracks, i, { uri: album.album.uri, name: album.album.name })} showAlbum={false} showCover={false} numbering="track" />
            </div>
          </div>
        </section>
      ) : (
        <p className="muted">Album details aren't available for this song yet.</p>
      )}
    </div>
  );
}
