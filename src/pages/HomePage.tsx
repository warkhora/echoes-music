// Home: a featured collection, your numbers, picks from your listening, your
// playlists, and what's next and was last played.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { usePlayer } from "../player/PlayerProvider";
import { formatTime } from "../player/hooks";
import { metadata, useMetadata, useSpotifySaved } from "../providers/metadata";
import { LIKED_SONGS_URI, type Listening, type PlaylistSummary, type TrackRow } from "../providers/metadata/types";
import { rowFromTrack } from "../providers/metadata/demo";
import { inTauri } from "../providers/playback/soloist";
import { useNav } from "../nav/Navigation";
import { playlistUri, rowFromSaved, useLibrary, type EchoesPlaylist } from "../library/LibraryProvider";
import { Carousel } from "../components/Carousel";
import { ArtistLinks, EntityLink } from "../components/Links";
import { ClockIcon, DiscIcon, FlameIcon, HeartIcon, PlayIcon, ShuffleIcon } from "../components/icons";
import { usePlaylists } from "../providers/metadata/usePlaylists";
import { RecommendedForYou } from "../components/Recommended";
import { useSpotifyTop } from "../wrapped/SpotifyTop";
import { AlbumCard, Art, ArtistCard, PlaylistArt, PlaylistCard, SongCard, formatCount, formatDuration } from "./common";

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

// ---------- Your numbers ----------

let lastListening: { profileId: string; value: Listening } | null = null;

/** Your numbers and recent songs, counted again when the song changes. */
function useListening(): Listening | null {
  const { profileId } = useLibrary();
  const { snapshot } = usePlayer();
  const [value, setValue] = useState<Listening | null>(lastListening?.profileId === profileId ? lastListening.value : null);
  useEffect(() => {
    let alive = true;
    metadata.listening().then(
      (v) => {
        if (!alive) return;
        lastListening = { profileId, value: v };
        setValue(v);
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [profileId, snapshot.track?.uri]);
  return value;
}

function StatCard({ icon, label, value, note, to = "wrapped" }: { icon: ReactNode; label: string; value: string; note: string; to?: "wrapped" | "favorites" }) {
  const { navigate } = useNav();
  return (
    <button className="home-stat sq" onClick={() => navigate({ name: to })} title={to === "wrapped" ? "Open Echoes Wrapped" : "Open Favorites"}>
      <span className="micro">{icon}{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </button>
  );
}

function StatsRow({ listening, saved, savedIn }: { listening: Listening | null; saved: number; savedIn: string }) {
  const s = listening?.stats;
  const minutes = Math.round((s?.listeningMs ?? 0) / 60_000);
  const days = s?.streakDays ?? 0;
  return (
    <div className="home-stats">
      <StatCard icon={<ClockIcon size={14} />} label="Minutes listened" value={formatCount(minutes)} note={minutes >= 60 ? `About ${formatCount(Math.round(minutes / 60))} hr in Echoes` : "In Echoes on this PC"} />
      <StatCard icon={<DiscIcon size={14} />} label="Plays recorded" value={formatCount(s?.totalPlays ?? 0)} note={s?.playsToday ? `${formatCount(s.playsToday)} today` : `${formatCount(s?.tracksPlayed ?? 0)} different songs`} />
      <StatCard icon={<FlameIcon size={14} />} label="Listening streak" value={`${formatCount(days)} ${days === 1 ? "day" : "days"}`} note={days === 0 ? "Play a song to start one" : s?.playsToday ? "Kept going today" : "Play a song to keep it"} />
      <StatCard icon={<HeartIcon size={14} />} label="Saved tracks" value={formatCount(saved)} note={savedIn} to="favorites" />
    </div>
  );
}

// ---------- Your artists and albums ----------

/** From Spotify (all your devices) when it shares them, else counted by Echoes. */
function TopArtists() {
  const { navigate } = useNav();
  const { mode } = usePlayer();
  const { profileId } = useLibrary();
  const spotify = useSpotifyTop("short");
  const own = useMetadata(`home:top-artists:${profileId}:${mode}`, () => metadata.wrapped("all", 0, mode === "mock")).data?.topArtists;
  const artists = spotify?.artists.length ? spotify.artists.slice(0, 18) : (own ?? []);
  if (artists.length < 3) return null;
  return (
    <Carousel title="Artists you play most" action={<button className="link-btn" onClick={() => navigate({ name: "wrapped" })}>Echoes Wrapped</button>}>
      {artists.map((a) => <ArtistCard key={a.uri} a={a} />)}
    </Carousel>
  );
}

function SavedAlbums() {
  const { navigate } = useNav();
  const albums = useSpotifySaved()?.albums ?? [];
  if (albums.length < 3) return null;
  return (
    <Carousel title="Your saved albums" action={<button className="link-btn" onClick={() => navigate({ name: "library" })}>Show all</button>}>
      {albums.slice(0, 18).map((a) => <AlbumCard key={a.uri} a={a} sub={a.artists.map((x) => x.name).join(", ")} />)}
    </Carousel>
  );
}

// ---------- Featured collection ----------

type Featured = { kind: "echoes"; p: EchoesPlaylist } | { kind: "spotify"; p: PlaylistSummary };

/** One of your collections, a different one each day. */
function pickFeatured(echoes: EchoesPlaylist[], spotify: PlaylistSummary[]): Featured | null {
  const all: Featured[] = [
    ...echoes.filter((p) => p.tracks.length >= 3).map((p) => ({ kind: "echoes" as const, p })),
    ...spotify.filter((p) => p.trackCount !== 0).map((p) => ({ kind: "spotify" as const, p })),
  ];
  const now = new Date();
  const day = Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000);
  return all.length ? all[day % all.length] : null;
}

function FeaturedHero({ featured }: { featured: Featured }) {
  const { playList, playUri } = usePlayer();
  const { navigate } = useNav();
  const spotifyUri = featured.kind === "spotify" ? featured.p.uri : null;
  const { data: page, loading } = useMetadata(spotifyUri ? `playlist:${spotifyUri}` : null, () => metadata.playlist(spotifyUri!));

  const rows: TrackRow[] = featured.kind === "echoes" ? featured.p.tracks.map(rowFromSaved) : (page?.tracks ?? []);
  const uri = featured.kind === "echoes" ? playlistUri(featured.p.id) : featured.p.uri;
  const { name } = featured.p;
  const ctx = { uri, name };
  const liked = uri === LIKED_SONGS_URI;
  const count = featured.kind === "echoes" ? rows.length : (featured.p.trackCount ?? rows.length);
  // The length is only right when every song is here.
  const complete = rows.length > 0 && rows.length >= count;
  const owner = featured.kind === "echoes" ? "Made in Echoes" : featured.p.owner;
  const main = featured.kind === "echoes" ? featured.p.cover : featured.p.image;
  const behind = [...new Set(rows.map((r) => r.image).filter((x): x is string => !!x && x !== main))].slice(0, 2);

  // Songs that couldn't be listed can still play from Spotify's own playlist.
  const canPlay = rows.length > 0 || (!liked && !!spotifyUri && !loading);
  const play = () => (rows.length && page?.source !== "observed" ? playList(rows, null, ctx) : playUri(uri));
  const shuffle = () => playList(rows, null, ctx, "shuffle");

  return (
    <section className="home-hero sq">
      {(main ?? behind[0]) && <div className="home-hero-bg" style={{ backgroundImage: `url("${main ?? behind[0]}")` }} />}
      <div className="home-hero-text">
        <span className="micro">{greeting()} — Featured collection</span>
        <h1 className={name.length > 24 ? "long" : ""} title={name}>{name}</h1>
        <p>{[owner, `${formatCount(count)} ${count === 1 ? "song" : "songs"}`, complete ? formatDuration(rows.reduce((n, r) => n + r.durationMs, 0)) : null].filter(Boolean).join(" • ")}</p>
        <div className="home-hero-actions">
          <button className="btn hero-main sq" onClick={play} disabled={!canPlay}><PlayIcon size={17} /> Play collection</button>
          <button className="btn btn-ghost sq" onClick={shuffle} disabled={rows.length < 2}><ShuffleIcon size={16} /> Shuffle</button>
          <button className="btn hero-open sq" onClick={() => navigate({ name: "playlist", uri })}>Open playlist</button>
        </div>
      </div>
      <button className="home-hero-art" onClick={() => navigate({ name: "playlist", uri })} aria-label={`Open ${name}`} title={name}>
        {behind[1] && <span className="stack stack-3"><Art src={behind[1]} size="hero" /></span>}
        {behind[0] && <span className="stack stack-2"><Art src={behind[0]} size="hero" /></span>}
        <span className="stack stack-1">
          {liked ? <div className="art art-hero sq liked-art"><HeartIcon size={72} filled /></div> : featured.kind === "echoes" ? <PlaylistArt p={featured.p} size="hero" /> : <Art src={main} size="hero" label={name} />}
        </span>
      </button>
    </section>
  );
}

// ---------- Cards and short lists ----------

function ShortList({ title, rows, onPlay, emptyText }: { title: string; rows: { key: string; row: TrackRow }[]; onPlay: (i: number) => void; emptyText: string }) {
  return (
    <section className="home-list sq">
      <h2 className="micro">{title}</h2>
      {rows.length === 0 && <p className="muted small">{emptyText}</p>}
      {rows.map(({ key, row }, i) => (
        <div key={key} className="home-list-row sq">
          <button className="home-list-play" onClick={() => onPlay(i)} aria-label={`Play ${row.title}`} title={`Play ${row.title}`}>
            <Art src={row.image} size="row" />
            <span aria-hidden="true"><PlayIcon size={14} /></span>
          </button>
          <span className="q-meta">
            <strong><EntityLink uri={row.uri} title={row.title}>{row.title}</EntityLink></strong>
            <small><ArtistLinks artists={row.artists} fallback="—" /></small>
          </span>
          <span className="q-time">{formatTime(row.durationMs)}</span>
        </div>
      ))}
    </section>
  );
}

const LIST_LENGTH = 5;
/** An album after every few songs in the picks. */
const SONGS_PER_ALBUM = 3;

export function HomePage() {
  const { snapshot, mode, playList, skipTo } = usePlayer();
  const { data } = usePlaylists();
  const { navigate } = useNav();
  const lib = useLibrary();
  const listening = useListening();
  // The "playlists" key prefix refreshes the picks whenever the playlists change.
  const { data: picks } = useMetadata(`playlists-picks:${mode}`, () => metadata.picks(mode === "mock"));

  const spotify = data?.playlists;
  const featured = useMemo(() => pickFeatured(lib.playlists, spotify ?? []), [lib.playlists, spotify]);
  const liked = spotify?.find((p) => p.uri === LIKED_SONGS_URI)?.trackCount;

  const upNext = snapshot.queue.slice(0, LIST_LENGTH).map((q) => ({ key: q.uid, row: rowFromTrack(q.track, 0) }));
  const history = snapshot.history.map((h) => rowFromTrack(h.track, 0));
  const recentRows = (history.length ? history : (listening?.recent ?? []).filter((r) => r.uri !== snapshot.track?.uri)).slice(0, LIST_LENGTH);

  const cards: ReactNode[] = [];
  if (picks) {
    let album = 0;
    picks.tracks.forEach((row, i) => {
      cards.push(<SongCard key={row.uri} row={row} onPlay={() => playList(picks.tracks, i, null)} />);
      if ((i + 1) % SONGS_PER_ALBUM === 0 && album < picks.albums.length) {
        const a = picks.albums[album++];
        cards.push(<AlbumCard key={a.uri} a={a} sub={["Album", a.artists[0]?.name].filter(Boolean).join(" • ")} />);
      }
    });
  }

  return (
    <div className="view home-view">
      {featured ? (
        <FeaturedHero key={featured.p.name + (featured.kind === "spotify" ? featured.p.uri : featured.p.id)} featured={featured} />
      ) : data ? (
        <section className="home-hero sq">
          <div className="home-hero-text">
            <span className="micro">{greeting()}</span>
            <h1>Your music goes here</h1>
            <p>Connect Spotify to see your playlists, or make one in Echoes.</p>
            <div className="home-hero-actions">
              <button className="btn hero-main sq" onClick={() => navigate({ name: "settings" })}>Connect Spotify</button>
              <button className="btn btn-ghost sq" onClick={() => navigate({ name: "search" })}>Search music</button>
            </div>
          </div>
        </section>
      ) : (
        <div className="home-hero sk sq" />
      )}

      {mode === "mock" && (
        <p className="muted small home-note">
          {inTauri ? "You're looking at demo music. Connect Spotify Soloist to play your own." : "Demo music and sample numbers. Open the desktop app to play your own."}
        </p>
      )}

      <StatsRow listening={listening} saved={liked ?? lib.favorites.length} savedIn={liked != null ? "In Liked Songs" : "In Favorites"} />

      <RecommendedForYou />

      {cards.length > 0 && <Carousel label="For you" title="Picked from your listening">{cards}</Carousel>}

      {!!spotify?.length && (
        <Carousel label="Collections" title={mode === "mock" ? "Sample playlists" : "Your playlists"} action={<button className="link-btn" onClick={() => navigate({ name: "playlists" })}>Show all</button>}>
          {spotify.slice(0, 16).map((p) => <PlaylistCard key={p.uri} p={p} />)}
        </Carousel>
      )}

      <TopArtists />
      <SavedAlbums />

      <div className="home-lists">
        <ShortList title="Up next" rows={upNext} onPlay={(i) => skipTo(upNext[i].key)} emptyText="Nothing queued. Play something and it lines up here." />
        <ShortList title="Recently played" rows={recentRows.map((row, i) => ({ key: row.uri + i, row }))} onPlay={(i) => playList(recentRows, i, null)} emptyText="Songs you play show up here." />
      </div>
    </div>
  );
}
