// Search: songs, artists, albums and EPs from all of Spotify, plus other
// Echoes listeners.
import { useEffect, useRef, useState } from "react";
import { usePlayer } from "../player/PlayerProvider";
import { metadata, useMetadata } from "../providers/metadata";
import type { ArtistSummary, SearchResults, TrackRow } from "../providers/metadata/types";
import { useNav } from "../nav/Navigation";
import { useLibrary } from "../library/LibraryProvider";
import { CloseIcon, SearchIcon } from "../components/icons";
import { AlbumCard, Art, Notes, TrackTable, year } from "./common";
import { PeopleResults } from "./PeoplePages";

/** Wait this long after the last key press before asking Spotify. */
const DEBOUNCE_MS = 300;
const SONGS_SHOWN = 5;

const FILTERS = [["all", "All"], ["songs", "Songs"], ["artists", "Artists"], ["albums", "Albums & EPs"], ["people", "People"]] as const;
type Filter = (typeof FILTERS)[number][0];

// What was typed, so Back returns to the same results (per account).
let last = { profileId: "", text: "", filter: "all" as Filter };

function useDebounced(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), value ? DEBOUNCE_MS : 0);
    return () => clearTimeout(t);
  }, [value]);
  return settled;
}

function Songs({ query, results, all, onShowAll }: { query: string; results: SearchResults; all: boolean; onShowAll: () => void }) {
  const { playList } = usePlayer();
  const [extra, setExtra] = useState<{ rows: TrackRow[]; more: boolean; offset: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const known = new Set(results.tracks.map((t) => t.uri));
  const rows = all ? [...results.tracks, ...(extra?.rows ?? []).filter((r) => !known.has(r.uri))] : results.tracks.slice(0, SONGS_SHOWN);
  const more = extra ? extra.more : results.moreTracks;

  const loadMore = async () => {
    setBusy(true);
    setError(null);
    // The first answer covers offsets 0 to 19, each next one 20 more.
    const offset = (extra?.offset ?? 0) + 20;
    try {
      const next = await metadata.search(query, offset);
      setExtra((e) => ({ rows: [...(e?.rows ?? []), ...next.tracks], more: next.moreTracks, offset }));
    } catch (e) {
      setError(typeof e === "string" ? e : "Couldn't load more songs.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <div className="section-head">
        <h2 className="section-title">Songs</h2>
        {!all && results.tracks.length > SONGS_SHOWN && <button className="link-btn" onClick={onShowAll}>Show all</button>}
      </div>
      <TrackTable rows={rows} onPlay={(i) => playList(rows, i, null)} emptyText={`No songs for "${query}".`} />
      {all && more && <button className="btn btn-ghost sq show-more" onClick={() => void loadMore()} disabled={busy}>{busy ? "Loading…" : "More songs"}</button>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

function ArtistCard({ a }: { a: ArtistSummary }) {
  const { navigate } = useNav();
  return (
    <button className="card person-card sq" onClick={() => navigate({ name: "artist", uri: a.uri, title: a.name })} title={a.name}>
      <div className="person-avatar">{a.image ? <img src={a.image} alt="" draggable={false} /> : <span>{a.name.slice(0, 1).toUpperCase()}</span>}</div>
      <strong>{a.name}</strong>
      <small>Artist</small>
    </button>
  );
}

function Results({ query, results, filter, onFilter }: { query: string; results: SearchResults; filter: Filter; onFilter: (f: Filter) => void }) {
  const { navigate } = useNav();
  const few = filter === "all";
  const artists = few ? results.artists.slice(0, 6) : results.artists;
  const albums = few ? results.albums.slice(0, 6) : results.albums;
  const singles = few ? results.singles.slice(0, 6) : results.singles;
  const top = few ? results.artists.find((a) => a.name.toLowerCase() === query.toLowerCase()) : undefined;
  const nothing = !results.tracks.length && !results.artists.length && !results.albums.length && !results.singles.length;
  const releases = (list: SearchResults["albums"]) => (
    <div className="card-grid">
      {list.map((a) => <AlbumCard key={a.uri} a={a} sub={[a.albumType === "ep" ? "EP" : a.albumType === "single" ? "Single" : "Album", a.artists[0]?.name, year(a.releaseDate)].filter(Boolean).join(" • ")} />)}
    </div>
  );
  return (
    <>
      {results.source === "observed" && (
        <div className="callout sq">
          <strong>Only showing music that has played here</strong>
          <p>Connect Spotify in Settings to search every song, artist and album.</p>
          <div><button className="btn btn-small sq" onClick={() => navigate({ name: "settings" })}>Open Settings</button></div>
        </div>
      )}
      <Notes notes={results.notes} />
      {nothing && filter !== "people" && <p className="muted">Nothing found for "{query}". Check the spelling, or try fewer words.</p>}
      {top && (
        <button className="top-result sq" onClick={() => navigate({ name: "artist", uri: top.uri, title: top.name })}>
          <Art src={top.image} round size="card" label={top.name} />
          <span><span className="micro">Top result</span><strong>{top.name}</strong><small>Artist</small></span>
        </button>
      )}
      {!nothing && (few || filter === "songs") && <Songs key={query} query={query} results={results} all={filter === "songs"} onShowAll={() => onFilter("songs")} />}
      {(few || filter === "artists") && artists.length > 0 && (
        <section>
          <div className="section-head">
            <h2 className="section-title">Artists</h2>
            {results.artists.length > artists.length && <button className="link-btn" onClick={() => onFilter("artists")}>Show all</button>}
          </div>
          <div className="card-grid">{artists.map((a) => <ArtistCard key={a.uri} a={a} />)}</div>
        </section>
      )}
      {(few || filter === "albums") && albums.length > 0 && (
        <section>
          <div className="section-head">
            <h2 className="section-title">Albums and EPs</h2>
            {results.albums.length > albums.length && <button className="link-btn" onClick={() => onFilter("albums")}>Show all</button>}
          </div>
          {releases(albums)}
        </section>
      )}
      {(few || filter === "albums") && singles.length > 0 && (
        <section>
          <h2 className="section-title">Singles</h2>
          {releases(singles)}
        </section>
      )}
    </>
  );
}

function SearchSkeleton() {
  return (
    <div className="search-loading" role="status" aria-label="Searching">
      {[0, 1, 2, 3, 4].map((i) => <div key={i} className="sk sk-row sq" />)}
      <div className="card-grid">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="sk sk-card sq" />)}</div>
    </div>
  );
}

export function SearchPage() {
  const { profileId } = useLibrary();
  const [text, setText] = useState(last.profileId === profileId ? last.text : "");
  const [filter, setFilter] = useState<Filter>(last.profileId === profileId ? last.filter : "all");
  last = { profileId, text, filter };

  const query = useDebounced(text.trim().replace(/\s+/g, " "));
  const { data, error, loading, reload } = useMetadata(query ? `search:${query.toLowerCase()}` : null, () => metadata.search(query));
  // Keep the last results on screen (dimmed) while the next ones load.
  const shown = useRef<{ query: string; results: SearchResults } | null>(null);
  if (!query) shown.current = null;
  else if (data) shown.current = { query, results: data };
  const busy = !!query && loading && !data;

  return (
    <div className="view">
      <header className="view-head">
        <h1>Search</h1>
        <label className={`search-box sq ${busy ? "busy" : ""}`}>
          <SearchIcon size={18} />
          <input autoFocus value={text} maxLength={200} onChange={(e) => setText(e.currentTarget.value)} placeholder="Songs, artists, albums or people" aria-label="Search" />
          {busy && <span className="spinner" aria-hidden="true" />}
          {text && <button type="button" className="icon-btn sq small-icon" onClick={() => setText("")} aria-label="Clear search"><CloseIcon size={15} /></button>}
        </label>
        {query && (
          <div className="filter-chips" role="group" aria-label="Show">
            {FILTERS.map(([id, label]) => <button key={id} className={`chip-btn sq ${filter === id ? "on" : ""}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
          </div>
        )}
      </header>

      {!query && <p className="muted">Find any song, artist or album on Spotify, and other Echoes listeners with a public profile.</p>}
      {query && filter !== "people" && (
        error ? (
          <div className="callout warn sq page-error">
            <strong>Search didn't work</strong>
            <p>{error}</p>
            <div><button className="btn btn-ghost btn-small sq" onClick={reload}>Try again</button></div>
          </div>
        ) : shown.current ? (
          <div className={`search-results ${busy ? "stale" : ""}`} aria-busy={busy}>
            <Results query={shown.current.query} results={shown.current.results} filter={filter} onFilter={setFilter} />
          </div>
        ) : <SearchSkeleton />
      )}
      {query && (filter === "all" || filter === "people") && <PeopleResults text={query} />}
    </div>
  );
}
