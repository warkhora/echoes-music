// Extended View: the Now Playing panel opened up over the whole center.
// Top: the cover (animated when available) with the song, a compact live
// lyrics frame, and the artist (biography, monthly listeners, genres).
// Below: the artist's albums, EPs and singles.
import { useState } from "react";
import { Visualizer } from "../visualizer/Visualizer";
import { usePlayer } from "../player/PlayerProvider";
import { useNav } from "../nav/Navigation";
import { listenersText, listenersTitle, releaseGroups, useArtist, useMonthlyListeners } from "../pages/ArtistPage";
import { AlbumCard } from "../pages/common";
import { savedFromTrack } from "../library/LibraryProvider";
import { ArtistLinks, EntityLink } from "./Links";
import { LyricsView } from "./Lyrics";
import { MotionCover } from "./MotionCover";
import { FavoriteButton, TrackMenu } from "./TrackActions";
import { ChevronRightIcon, CollapseIcon } from "./icons";
import type { AlbumSummary } from "../providers/metadata/types";

const BIO_CHARS = 520;
const VISUALIZER_KEY = "echoes.visualizer";

function ReleaseRow({ title, list }: { title: string; list: AlbumSummary[] }) {
  if (!list.length) return null;
  return (
    <section className="ext-releases">
      <h2 className="section-title">{title}</h2>
      <div className="ext-release-row">{list.map((a) => <AlbumCard key={a.uri} a={a} />)}</div>
    </section>
  );
}

export function ExtendedView({ onClose }: { onClose: () => void }) {
  const { snapshot, mode, isPlaying } = usePlayer();
  const [visualizer, setVisualizer] = useState(() => localStorage.getItem(VISUALIZER_KEY) === "true");
  const toggleVisualizer = () => {
    setVisualizer(!visualizer);
    localStorage.setItem(VISUALIZER_KEY, String(!visualizer));
  };
  const nav = useNav();
  const t = snapshot.track;
  const artist = t?.artists[0] ?? null;
  const { data, loading } = useArtist(artist?.uri || null, artist?.name);
  const monthly = useMonthlyListeners(artist?.uri);
  const [bioOpen, setBioOpen] = useState(false);
  const saved = t ? savedFromTrack(t) : null;
  const art = t?.coverLarge ?? t?.coverSmall ?? null;
  const listeners = listenersText(data, monthly);
  const groups = data ? releaseGroups(data) : null;
  const bio = data?.bio?.text ?? "";
  const portrait = data?.image ?? data?.banner ?? null;

  return (
    <section className="extended panel sq" aria-label="Extended view">
      {art && <div className="ext-backdrop" style={{ backgroundImage: `url("${art}")` }} />}
      <header className="ext-head">
        <span className="np-context" title={snapshot.context?.name}>
          {snapshot.context?.name ? <>Playing from <EntityLink uri={snapshot.context.uri} title={snapshot.context.name}>{snapshot.context.name}</EntityLink></> : "Now Playing"}
        </span>
        <span className="ext-head-actions">
          <button className={`viz-pill ${visualizer ? "on" : ""}`} onClick={toggleVisualizer} title={visualizer ? "Back to the song, lyrics and artist" : "See the music move"}>
            <span className={`viz-bars ${isPlaying ? "moving" : ""}`} aria-hidden="true"><i /><i /><i /><i /></span>
            {visualizer ? "Exit visualizer" : "Visualizer"}
          </button>
          <button className="icon-btn sq" onClick={onClose} aria-label="Close extended view" title="Close extended view">
            <CollapseIcon size={18} />
          </button>
        </span>
      </header>

      {visualizer ? (
        <>
          <Visualizer playing={isPlaying} live={mode === "live"} />
          <div className="viz-song">
            <h1>{t ? <EntityLink uri={t.uri} title={t.title}>{t.title}</EntityLink> : "Nothing playing"}</h1>
            <p><ArtistLinks artists={t?.artists} fallback={mode === "live" ? "Press play to resume." : "—"} /></p>
          </div>
        </>
      ) : (
      <div className="ext-scroll">
        <div className="ext-top">
          <div className="ext-now">
            <button className="np-cover-btn" onClick={() => nav.open(t?.album?.uri)} disabled={!t?.album} title={t?.album ? `Open ${t.album.name}` : undefined}>
              <MotionCover track={t} />
            </button>
            <div className="ext-title-row">
              <h1 title={t?.title}>{t ? <EntityLink uri={t.uri} title={t.title}>{t.title}</EntityLink> : "Nothing playing"}</h1>
              {saved && (
                <div className="np-actions">
                  <FavoriteButton track={saved} size={20} />
                  <TrackMenu tracks={[saved]} />
                </div>
              )}
            </div>
            <p className="ext-artists"><ArtistLinks artists={t?.artists} fallback={mode === "live" ? "Press play to resume." : "—"} /></p>
            {t?.album && <p className="ext-album"><EntityLink uri={t.album.uri} title={t.album.name}>{t.album.name}</EntityLink></p>}
          </div>

          <div className="ext-lyrics sq">
            <LyricsView key={t?.uri ?? "none"} track={t} compact />
          </div>

          <aside className="ext-artist sq">
            {portrait ? <div className="ext-artist-img" style={{ backgroundImage: `url("${portrait}")` }} /> : <div className="ext-artist-img empty">{artist?.name.slice(0, 1) ?? "♪"}</div>}
            <div className="ext-artist-body">
              {artist ? <EntityLink uri={artist.uri} title={artist.name} className="ext-artist-name">{artist.name}</EntityLink> : <span className="ext-artist-name">No artist</span>}
              {listeners ? <p className="ext-listeners" title={listenersTitle(monthly)}>{listeners}</p> : loading && <p className="muted">Loading…</p>}
              {!!data?.genres.length && <div className="ext-genres">{data.genres.slice(0, 3).map((g) => <span key={g} className="chip sq genre">{g}</span>)}</div>}
              {bio ? (
                <>
                  <p className={`ext-bio ${bioOpen ? "open" : ""}`}>{bio}</p>
                  {bio.length > BIO_CHARS && <button className="link-btn" onClick={() => setBioOpen((o) => !o)}>{bioOpen ? "Show less" : "Show more"}</button>}
                </>
              ) : (
                !loading && <p className="muted small">No biography available yet.</p>
              )}
              {artist?.uri && (
                <button className="np-more sq" onClick={() => nav.open(artist.uri, artist.name)}>
                  Open artist page <ChevronRightIcon size={15} />
                </button>
              )}
            </div>
          </aside>
        </div>

        {groups && (
          <>
            <ReleaseRow title="Albums" list={groups.albums} />
            <ReleaseRow title="EPs" list={groups.eps} />
            <ReleaseRow title="Singles" list={groups.singles} />
          </>
        )}
        {!t && <p className="muted ext-empty">Play something to fill this view.</p>}
      </div>
      )}
    </section>
  );
}
