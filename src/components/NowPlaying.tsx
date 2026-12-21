import { useEffect, useState } from "react";
import { usePlayer } from "../player/PlayerProvider";
import { formatTime } from "../player/hooks";
import { useNav } from "../nav/Navigation";
import { listenersText, listenersTitle, useArtist, useMonthlyListeners } from "../pages/ArtistPage";
import { savedFromTrack } from "../library/LibraryProvider";
import { artistNames, Cover } from "./Cover";
import { ArtistLinks, EntityLink } from "./Links";
import { LyricsView } from "./Lyrics";
import { FavoriteButton, TrackMenu } from "./TrackActions";
import { ChevronRightIcon, CloseIcon, ExpandIcon } from "./icons";
import { MotionCover } from "./MotionCover";
import type { NamedRef, QueueItem } from "../providers/playback/types";

const BIO_COLLAPSED_CHARS = 320;
const TAB_KEY = "echoes.nowPlayingTab";
type Tab = "track" | "lyrics" | "queue";

/** The main artist: banner, listeners, bio (with Show more), link to the full page. */
function ArtistCard({ artist }: { artist: NamedRef }) {
  const { data, loading } = useArtist(artist.uri || null, artist.name);
  const { navigate } = useNav();
  const [open, setOpen] = useState(false);
  const openArtist = () => artist.uri && navigate({ name: "artist", uri: artist.uri, title: artist.name });
  const banner = data?.banner ?? data?.image ?? null;
  const monthly = useMonthlyListeners(artist.uri);
  const listeners = listenersText(data, monthly);
  const long = (data?.bio?.text.length ?? 0) > BIO_COLLAPSED_CHARS;

  return (
    <section className="np-card np-artist sq">
      <button className="np-artist-banner" onClick={openArtist} disabled={!artist.uri} aria-label={`Open ${artist.name}`}>
        {banner ? <div className="np-artist-img" style={{ backgroundImage: `url("${banner}")` }} /> : <div className="np-artist-img empty">{artist.name.slice(0, 1)}</div>}
        <span className="np-artist-label">About the artist</span>
      </button>
      <div className="np-artist-body">
        <div className="np-artist-head">
          {data?.image && <img className="np-artist-avatar" src={data.image} alt="" />}
          <div>
            <EntityLink uri={artist.uri} title={artist.name} className="np-artist-name">{artist.name}</EntityLink>
            {listeners ? <small className="np-listeners" title={listenersTitle(monthly)}>{listeners}</small> : loading && <small className="muted">Loading…</small>}
          </div>
        </div>
        {data?.bio ? (
          <>
            <p className={`np-bio ${long && !open ? "clamped" : ""}`}>{data.bio.text}</p>
            {long && <button className="link-btn np-bio-toggle" onClick={() => setOpen((o) => !o)}>{open ? "Show less" : "Show more"}</button>}
          </>
        ) : (
          <p className="np-placeholder">{loading ? "" : "No biography available yet."}</p>
        )}
        {artist.uri && (
          <button className="np-more sq" onClick={openArtist}>
            Open artist page <ChevronRightIcon size={15} />
          </button>
        )}
      </div>
    </section>
  );
}

function QueueRow({ item, onClick }: { item: QueueItem; onClick: () => void }) {
  return (
    <li className="np-q-row sq" role="button" tabIndex={0} onClick={onClick} onKeyDown={(e) => e.key === "Enter" && onClick()} title={`Skip to ${item.track.title}`}>
      <Cover track={item.track} size="xs" />
      <span className="q-meta">
        <EntityLink uri={item.track.uri} title={item.track.title}><strong>{item.track.title}</strong></EntityLink>
        <small title={artistNames(item.track)}><ArtistLinks artists={item.track.artists} /></small>
      </span>
      <span className="q-time">{formatTime(item.track.durationMs)}</span>
    </li>
  );
}

function QueueTab() {
  const { snapshot, skipTo, shuffleMode, isRecommended, autoplay, setAutoplay, mode } = usePlayer();
  const t = snapshot.track;
  const indexed = snapshot.queue.map((q, i) => ({ q, i }));
  const queued = indexed.filter(({ q }) => q.source === "queue" && !isRecommended(q.track.uri));
  const picked = indexed.filter(({ q }) => q.source === "queue" && isRecommended(q.track.uri));
  const rest = indexed.filter(({ q }) => q.source !== "queue");
  const onlyAutoplay = rest.length > 0 && rest.every((r) => r.q.source === "autoplay");
  return (
    <div className="np-queue-tab">
      <section className="np-card sq">
        <h3>Now playing</h3>
        {t ? (
          <div className="np-q-now">
            <Cover track={t} size="xs" />
            <span className="q-meta"><strong>{t.title}</strong><small><ArtistLinks artists={t.artists} /></small></span>
            <span className="q-time">{formatTime(t.durationMs)}</span>
          </div>
        ) : <p className="muted">Nothing playing.</p>}
      </section>
      {queued.length > 0 && (
        <section className="np-card sq">
          <h3>Next in queue{shuffleMode === "smart" ? " · Smart Shuffle" : ""}</h3>
          <ol className="np-queue">{queued.map(({ q, i }) => <QueueRow key={q.uid} item={q} onClick={() => skipTo(i)} />)}</ol>
        </section>
      )}
      {picked.length > 0 && (
        <section className="np-card sq">
          <h3>Recommended for you</h3>
          <ol className="np-queue">{picked.map(({ q, i }) => <QueueRow key={q.uid} item={q} onClick={() => skipTo(i)} />)}</ol>
        </section>
      )}
      {mode === "live" && (
        <label className="toggle-row np-autoplay sq">
          <input type="checkbox" checked={autoplay} onChange={(e) => setAutoplay(e.currentTarget.checked)} />
          <span><strong>Keep playing</strong><small className="muted">Echoes adds songs like these when the music runs out.</small></span>
        </label>
      )}
      <section className="np-card sq">
        <h3>{onlyAutoplay ? "Spotify's autoplay" : `Next from ${snapshot.context?.name || "this list"}`}</h3>
        {rest.length === 0 ? <p className="muted">Nothing else queued.</p> : <ol className="np-queue">{rest.slice(0, 30).map(({ q, i }) => <QueueRow key={q.uid} item={q} onClick={() => skipTo(i)} />)}</ol>}
      </section>
      <p className="np-demo-note">Click a song to skip ahead to it. Add songs with ••• → Add to queue. Spotify Soloist can't remove or reorder queued songs.</p>
    </div>
  );
}

export function NowPlaying({ open, onClose, onExtend }: { open: boolean; onClose: () => void; onExtend: () => void }) {
  const { snapshot, mode, skipTo } = usePlayer();
  const nav = useNav();
  const [tab, setTab] = useState<Tab>(() => {
    const saved = localStorage.getItem(TAB_KEY);
    return saved === "lyrics" || saved === "queue" ? saved : "track";
  });
  useEffect(() => localStorage.setItem(TAB_KEY, tab), [tab]);
  const t = snapshot.track;
  const saved = t ? savedFromTrack(t) : null;
  const art = t?.coverLarge ?? t?.coverSmall ?? null;
  const ctx = snapshot.context;

  return (
    <aside className={`nowplaying panel sq ${open ? "" : "closed"}`} aria-hidden={!open} inert={!open}>
      {art && <div className="np-backdrop" style={{ backgroundImage: `url("${art}")` }} />}
      <div className={`np-inner ${tab === "lyrics" ? "lyrics-mode" : ""}`}>
        <header className="np-head">
          <span className="np-context" title={ctx?.name}>
            {ctx?.name ? <>Playing from <EntityLink uri={ctx.uri} title={ctx.name}>{ctx.name}</EntityLink></> : "Now Playing"}
          </span>
          <span className="np-head-actions">
            <button className="icon-btn sq" onClick={onExtend} aria-label="Open extended view" title="Extended view">
              <ExpandIcon size={17} />
            </button>
            <button className="icon-btn sq" onClick={onClose} aria-label="Hide Now Playing" title="Hide">
              <CloseIcon size={17} />
            </button>
          </span>
        </header>

        <div className="np-tabs sq" role="tablist" aria-label="Now Playing">
          {([["track", "Track"], ["lyrics", "Lyrics"], ["queue", "Queue"]] as const).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={`np-tab sq ${tab === id ? "on" : ""}`} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>

        {tab === "track" && (
          <>
            <button className="np-cover-btn" onClick={() => nav.open(t?.album?.uri)} disabled={!t?.album} title={t?.album ? `Open ${t.album.name}` : undefined}>
              <MotionCover track={t} />
            </button>

            <div className="np-titles">
              <div className="np-title-row">
                <h2 title={t?.title}>{t ? <EntityLink uri={t.uri} title={t.title}>{t.title}</EntityLink> : "Nothing playing"}</h2>
                {saved && (
                  <div className="np-actions">
                    <FavoriteButton track={saved} size={19} />
                    <TrackMenu tracks={[saved]} />
                  </div>
                )}
              </div>
              <p><ArtistLinks artists={t?.artists} fallback={mode === "live" ? "Press play to resume, or choose Echoes Music in Spotify's device list." : "—"} /></p>
              {t?.album && <p className="np-album"><EntityLink uri={t.album.uri} title={t.album.name}>{t.album.name}</EntityLink></p>}
              {t?.album && (
                <div className="np-quick">
                  <button className="btn btn-ghost btn-small sq" onClick={() => nav.open(t.album?.uri)}>Album</button>
                  {t.artists[0]?.uri && <button className="btn btn-ghost btn-small sq" onClick={() => nav.open(t.artists[0].uri, t.artists[0].name)}>Artist</button>}
                  <button className="btn btn-ghost btn-small sq" onClick={() => nav.open(t.uri)}>Song</button>
                  <button className="btn btn-ghost btn-small sq" onClick={() => setTab("lyrics")}>Lyrics</button>
                </div>
              )}
            </div>

            {t?.artists[0] && <ArtistCard key={t.artists[0].uri || t.artists[0].name} artist={t.artists[0]} />}

            {t && t.artists.length > 1 && (
              <section className="np-card sq">
                <h3>Also on this song</h3>
                <ul className="np-artists">
                  {t.artists.slice(1).map((a) => (
                    <li key={a.uri || a.name}>
                      <span className="np-avatar sq">{a.name.slice(0, 1)}</span>
                      <EntityLink uri={a.uri} title={a.name}>{a.name}</EntityLink>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="np-card sq">
              <div className="np-card-head">
                <h3>Next in queue</h3>
                {snapshot.queue.length > 0 && <button className="link-btn small" onClick={() => setTab("queue")}>Open queue</button>}
              </div>
              {snapshot.queue.length === 0 ? (
                <p className="muted">Nothing queued.</p>
              ) : (
                <ol className="np-queue">{snapshot.queue.slice(0, 4).map((q, i) => <QueueRow key={q.uid} item={q} onClick={() => skipTo(i)} />)}</ol>
              )}
            </section>
          </>
        )}

        {tab === "lyrics" && (
          <>
            <div className="np-mini sq">
              <Cover track={t} size="xs" />
              <span className="q-meta">
                <strong>{t?.title ?? "Nothing playing"}</strong>
                <small><ArtistLinks artists={t?.artists} /></small>
              </span>
              {saved && <FavoriteButton track={saved} size={17} />}
            </div>
            <LyricsView key={t?.uri ?? "none"} track={t} />
          </>
        )}

        {tab === "queue" && <QueueTab />}

        {mode === "mock" && tab !== "lyrics" && <p className="np-demo-note">Demo music has no sound. Connect Spotify Soloist to hear real tracks.</p>}
      </div>
    </aside>
  );
}
