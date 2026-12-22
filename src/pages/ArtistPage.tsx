// Artist page: full-width banner with the name, Top 10 next to the latest
// release, then albums & singles and the biography.
import { useState } from "react";
import { openExternal } from "../components/Links";
import { usePlayer } from "../player/PlayerProvider";
import { useNav } from "../nav/Navigation";
import { metadata, useMetadata } from "../providers/metadata";
import type { AlbumSummary, ArtistPage as ArtistData, MonthlyListeners } from "../providers/metadata/types";
import { PlayIcon } from "../components/icons";
import { listened } from "../wrapped/format";
import { AlbumCard, Notes, PageState, PlayButton, SmartShuffleButton, SourceBadge, TrackTable, formatCount, formatDate } from "./common";

export function useArtist(uri: string | null | undefined, name?: string) {
  return useMetadata<ArtistData>(uri ? `artist:${uri}` : null, () => metadata.artist(uri!, name));
}

/** Monthly listeners from kworb.net (updated daily, cached for 24 hours). */
export function useMonthlyListeners(uri: string | null | undefined) {
  return useMetadata<MonthlyListeners | null>(uri?.startsWith("spotify:artist:") ? `listeners:${uri}` : null, () => metadata.monthlyListeners(uri!)).data;
}

/** "12,345,678 monthly listeners", or null to show nothing (artist not on Kworb's chart). */
export function listenersText(a: ArtistData | null, ml: MonthlyListeners | null | undefined) {
  if (ml) return `${formatCount(ml.listeners)} monthly listeners`;
  if (a?.monthlyListeners != null) return `${formatCount(a.monthlyListeners)} monthly listeners`;
  if (a?.followers != null) return `${formatCount(a.followers)} followers`;
  return null;
}

export const listenersTitle = (ml: MonthlyListeners | null | undefined) =>
  ml ? `#${ml.rank.toLocaleString()} on Spotify by monthly listeners · source: kworb.net, updated daily` : undefined;

const RANGE_TEXT = { short: "over the last four weeks", medium: "over the last six months", long: "over the last year" };

/** Your side of it: how much you play them, and what you've saved. */
function YouAndArtist({ uri, name }: { uri: string; name: string }) {
  const { data } = useMetadata(`artist-you:${uri}`, () => metadata.artistAndYou(uri));
  const { playList } = usePlayer();
  const [all, setAll] = useState(false);
  if (!data || (!data.plays && !data.songs.length && !data.albums.length && !data.follows)) return null;
  const facts = [
    data.plays > 0 && `You've played ${name} ${data.plays === 1 ? "once" : `${formatCount(data.plays)} times`}, ${listened(data.ms)} in all.`,
    data.rank && `Number ${data.rank.rank} among your top artists on Spotify ${RANGE_TEXT[data.rank.range]}.`,
    data.follows && "You follow them on Spotify.",
  ].filter(Boolean);
  const songs = all ? data.songs : data.songs.slice(0, 5);
  return (
    <section className="you-and">
      <div className="section-head">
        <h2 className="section-title">You and {name}</h2>
        {data.songs.length > 5 && <button className="link-btn" onClick={() => setAll((a) => !a)}>{all ? "Show fewer" : `All ${data.songs.length} songs`}</button>}
      </div>
      {facts.length > 0 && <p className="muted">{facts.join(" ")}</p>}
      {songs.length > 0 && <TrackTable rows={songs} onPlay={(i) => playList(data.songs, i, null)} />}
      {data.albums.length > 0 && <div className="card-grid">{data.albums.map((a) => <AlbumCard key={a.uri} a={a} />)}</div>}
    </section>
  );
}

const TOP = 10;
type ReleaseFilter = "all" | "album" | "ep" | "single";

const typeLabel = (a: AlbumSummary) =>
  a.albumType === "single" ? "Single" : a.albumType === "ep" ? "EP" : a.albumType === "compilation" ? "Compilation" : "Album";

/** Newest first; releases without a date last. */
export function byDate(list: AlbumSummary[]) {
  return [...list].sort((a, b) => (b.releaseDate ?? "").localeCompare(a.releaseDate ?? ""));
}

/** An artist's releases by kind. Songs that are already on an album or EP were
 *  dropped from the singles on the Rust side; EPs are told apart there too. */
export function releaseGroups(a: ArtistData) {
  return {
    albums: byDate(a.albums),
    eps: byDate(a.singles.filter((x) => x.albumType === "ep")),
    singles: byDate(a.singles.filter((x) => x.albumType !== "ep")),
  };
}

function LatestRelease({ a }: { a: AlbumSummary }) {
  const { navigate } = useNav();
  const { mode, playUri } = usePlayer();
  const playable = mode === "live" && a.uri.startsWith("spotify:album:");
  return (
    <div className="latest sq">
      <span className="latest-label">Latest release</span>
      <div className="latest-frame sq" role="button" tabIndex={0} onClick={() => navigate({ name: "album", uri: a.uri })}
        onKeyDown={(e) => e.key === "Enter" && navigate({ name: "album", uri: a.uri })} title={`Open ${a.name}`}>
        {a.image ? <img src={a.image} alt="" draggable={false} /> : <span className="art-empty">{a.name.slice(0, 1)}</span>}
        {playable && (
          <button
            className="latest-play sq"
            aria-label={`Play ${a.name}`}
            title={`Play ${a.name}`}
            onClick={(e) => {
              e.stopPropagation();
              playUri(a.uri);
            }}
          >
            <PlayIcon size={22} />
          </button>
        )}
      </div>
      <button className="latest-name ent-link" onClick={() => navigate({ name: "album", uri: a.uri })}>{a.name}</button>
      <small className="muted">{[formatDate(a.releaseDate), typeLabel(a)].filter(Boolean).join(" · ")}</small>
    </div>
  );
}

export function ArtistPage({ uri, title }: { uri: string; title?: string }) {
  const { data, error, loading, reload } = useArtist(uri, title);
  const monthly = useMonthlyListeners(uri);
  const { playList } = usePlayer();
  const [filter, setFilter] = useState<ReleaseFilter>("all");
  const [bioOpen, setBioOpen] = useState(false);
  if (!data) return <PageState loading={loading} error={error} onRetry={reload} />;

  const listeners = listenersText(data, monthly);
  const top = data.topTracks.slice(0, TOP);
  const play = (i: number) => playList(top, i, null);
  const banner = data.banner ?? data.image;
  const groups = releaseGroups(data);
  const releases = byDate([...data.albums, ...data.singles]);
  const latest = releases[0] ?? null;
  const shown = filter === "all" ? releases : filter === "album" ? groups.albums : filter === "ep" ? groups.eps : groups.singles;

  return (
    <div className="view artist-view">
      <header className={`artist-banner-wrap ${banner ? "" : "no-banner"}`}>
        {banner && <div className="artist-banner" style={{ backgroundImage: `url("${banner}")` }} />}
        <div className="artist-banner-text">
          <span className="page-kind">Artist</span>
          <h1 title={data.name} className={data.name.length > 22 ? "long" : ""}>{data.name}</h1>
          {listeners && <p className="hero-meta listeners" title={listenersTitle(monthly)}>{listeners}</p>}
        </div>
      </header>

      <div className="page-actions">
        <PlayButton onClick={() => playList(top, null, null)} disabled={!top.length} label={`Play ${data.name}`} />
        <SmartShuffleButton onClick={() => playList(top, null, null, "smart")} disabled={top.length < 2} />
        <SourceBadge source={data.source} />
        {data.genres.slice(0, 4).map((g) => <span key={g} className="chip sq genre">{g}</span>)}
      </div>

      <div className={`artist-columns ${latest ? "" : "single"}`}>
        <section>
          <h2 className="section-title">Top 10</h2>
          <TrackTable rows={top} onPlay={play} showAlbum={false} emptyText="No songs by this artist have played in Echoes Music yet." />
          {data.source !== "demo" && top.length > 0 && (
            <p className="muted small table-note">"Plays" counts your own listens. Spotify doesn't share global play counts with apps.</p>
          )}
        </section>
        {latest && (
          <aside>
            <LatestRelease a={latest} />
          </aside>
        )}
      </div>

      <YouAndArtist uri={uri} name={data.name} />

      {releases.length > 0 && (
        <section>
          <div className="section-head">
            <h2 className="section-title">Albums, EPs &amp; Singles</h2>
            <div className="filter-chips" role="tablist" aria-label="Show">
              {([["all", "All"], ["album", "Albums"], ["ep", "EPs"], ["single", "Singles"]] as const).map(([id, label]) => (
                <button key={id} role="tab" aria-selected={filter === id} className={`chip-btn sq ${filter === id ? "on" : ""}`} onClick={() => setFilter(id)}
                  disabled={id === "album" ? !groups.albums.length : id === "ep" ? !groups.eps.length : id === "single" ? !groups.singles.length : false}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="card-grid">{shown.map((a) => <AlbumCard key={a.uri} a={a} />)}</div>
        </section>
      )}

      <section>
        <h2 className="section-title">About</h2>
        <div className="about-card sq">
          {data.image && <div className="about-img" style={{ backgroundImage: `url("${data.image}")` }} />}
          <div className="about-body">
            {listeners && <strong className="about-listeners">{listeners}</strong>}
            {data.bio ? (
              <>
                <p className={`about-text ${bioOpen ? "open" : ""}`}>{data.bio.text}</p>
                {data.bio.text.length > 420 && (
                  <button className="link-btn" onClick={() => setBioOpen((o) => !o)}>{bioOpen ? "Show less" : "Show more"}</button>
                )}
                <p className="muted small">
                  Biography: {data.bio.url ? <a href={data.bio.url} onClick={(e) => (e.preventDefault(), openExternal(data.bio!.url!))}>{data.bio.source}</a> : data.bio.source}
                  {data.bio.source === "Wikipedia" && " (CC BY-SA)"}
                </p>
              </>
            ) : (
              <p className="muted">No biography available for this artist yet.</p>
            )}
          </div>
        </div>
      </section>
      <Notes notes={data.notes} />
    </div>
  );
}
