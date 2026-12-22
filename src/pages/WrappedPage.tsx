// Echoes Wrapped: your listening in numbers, from the log Echoes keeps on this
// PC (src-tauri/…/metadata/listens.rs). It updates while music plays.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePlayer } from "../player/PlayerProvider";
import { useLibrary } from "../library/LibraryProvider";
import { metadata } from "../providers/metadata";
import type { GenreShare, StreakRun, Wrapped, WrappedPeriod } from "../providers/metadata/types";
import { ArtistLinks, EntityLink } from "../components/Links";
import { ChevronLeftIcon, ChevronRightIcon, CopyIcon, DownloadIcon, PlayIcon } from "../components/icons";
import { CARD, copyCard, drawCard, saveCard, type CardKind } from "../wrapped/cards";
import { barName, count, day, hourName, listened, peak, periodName, range, weekdayName } from "../wrapped/format";
import { SpotifyTop } from "../wrapped/SpotifyTop";
import { Art, PageState } from "./common";

const PERIODS: [WrappedPeriod, string][] = [["week", "Week"], ["month", "Month"], ["year", "Year"], ["all", "All time"]];
const REFRESH_MS = 15_000;
const LAST = { week: "Last week", month: "Last month", year: "Last year", all: "" };

function useWrapped(period: WrappedPeriod, back: number) {
  const { profileId } = useLibrary();
  const { snapshot, isPlaying, mode } = usePlayer();
  const demo = mode === "mock";
  const [data, setData] = useState<{ key: string; value: Wrapped } | null>(null);
  const [genres, setGenres] = useState<{ key: string; value: GenreShare[] } | null>(null);
  const [images, setImages] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const key = `${profileId}:${demo}:${period}:${back}`;

  useEffect(() => {
    let alive = true;
    const load = () =>
      metadata.wrapped(period, back, demo).then(
        (value) => alive && (setData({ key, value }), setError(null)),
        (e) => alive && setError(String(e)),
      );
    void load();
    const timer = isPlaying ? setInterval(load, REFRESH_MS) : undefined;
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [key, snapshot.track?.uri, isPlaying]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let alive = true;
    metadata.wrappedGenres(period, back, demo).then((value) => alive && setGenres({ key, value }), () => alive && setGenres({ key, value: [] }));
    return () => {
      alive = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pictures of the artists; until they're here, the cover of their most played song shows.
  const artists = data?.value.topArtists.map((a) => a.uri).join() ?? "";
  useEffect(() => {
    if (!artists) return;
    let alive = true;
    metadata.artistImages(artists.split(",")).then((found) => alive && setImages((i) => ({ ...i, ...found })), () => {});
    return () => {
      alive = false;
    };
  }, [artists]);

  const value = useMemo(() => {
    if (!data) return null;
    const withImage = <T extends { uri: string; image: string | null }>(a: T): T => ({ ...a, image: images[a.uri] ?? a.image });
    const w = data.value;
    return { ...w, topArtists: w.topArtists.map(withImage), artistStreak: w.artistStreak && { ...w.artistStreak, artist: withImage(w.artistStreak.artist) } };
  }, [data, images]);
  return { data: value, current: data?.key === key, genres: genres?.key === key ? genres.value : null, error };
}

// ---------- The day as a clock ----------

const C = 170;
const INNER = 84;
const REACH = 62;

/** Listening per hour as echoes around a 24-hour clock, midnight at the top. */
function DayClock({ hours }: { hours: number[] }) {
  const [over, setOver] = useState<number | null>(null);
  const max = Math.max(...hours, 1);
  const top = peak(hours);
  const shown = over ?? (top >= 0 ? top : null);
  const at = (h: number, r: number) => {
    const a = (h / 24) * Math.PI * 2 - Math.PI / 2;
    return [C + Math.cos(a) * r, C + Math.sin(a) * r] as const;
  };
  return (
    <figure className="w-clock" onMouseLeave={() => setOver(null)}>
      <svg viewBox={`0 0 ${C * 2} ${C * 2}`} role="img" aria-label={top >= 0 ? `Listening by hour of the day. Most between ${hourName(top)} and ${hourName((top + 1) % 24)}.` : "Listening by hour of the day"}>
        {[INNER, INNER + REACH / 2, INNER + REACH].map((r) => <circle key={r} cx={C} cy={C} r={r} className="w-ring" />)}
        {hours.map((ms, h) => {
          // Spokes stand in the middle of their hour.
          const [x1, y1] = at(h + 0.5, INNER);
          const [x2, y2] = at(h + 0.5, INNER + Math.max(ms ? 6 : 0, (ms / max) * REACH));
          const [hx, hy] = at(h + 0.5, INNER + REACH + 6);
          return (
            <g key={h} onMouseEnter={() => setOver(h)}>
              {ms > 0 && <line x1={x1} y1={y1} x2={x2} y2={y2} className={`w-spoke ${shown === h ? "on" : ""}`} />}
              <line x1={x1} y1={y1} x2={hx} y2={hy} className="w-spoke-hit" />
            </g>
          );
        })}
        {[0, 6, 12, 18].map((h) => {
          const [x, y] = at(h, INNER + REACH + 13);
          return <text key={h} x={x} y={y} className="w-clock-hour">{h}</text>;
        })}
      </svg>
      <figcaption>
        {shown === null ? <small>Play something to start the clock</small> : (
          <>
            <strong>{hourName(shown)}</strong>
            <small>{over === null ? "Your busiest hour" : listened(hours[shown])}</small>
          </>
        )}
      </figcaption>
    </figure>
  );
}

// ---------- Bars ----------

interface BarItem { key: string; name: string; label?: string; ms: number }

function Bars({ title, note, items }: { title: string; note?: string; items: BarItem[] }) {
  const [table, setTable] = useState(false);
  const max = Math.max(...items.map((i) => i.ms), 1);
  return (
    <div className="w-bars-block">
      <div className="section-head">
        <h3>{title}</h3>
        <button className="link-btn small" onClick={() => setTable((t) => !t)} aria-pressed={table}>{table ? "Show chart" : "Show numbers"}</button>
      </div>
      {note && <p className="muted small">{note}</p>}
      {table ? (
        <div className="w-table"><table>
          <tbody>{items.map((i) => <tr key={i.key}><th scope="row">{i.name}</th><td>{i.ms ? listened(i.ms) : "–"}</td></tr>)}</tbody>
        </table></div>
      ) : (
        <ul className="w-bars">
          {items.map((i, n) => (
            <li key={i.key} tabIndex={0} aria-label={`${i.name}: ${listened(i.ms)}`} className={n > items.length * 0.7 ? "tip-left" : n < items.length * 0.3 ? "tip-right" : ""}>
              <span className="w-tip" aria-hidden="true"><b>{listened(i.ms)}</b>{i.name}</span>
              <span className="w-bar"><i style={{ height: `${i.ms ? Math.max(3, (i.ms / max) * 100) : 0}%` }} /></span>
              <small aria-hidden="true">{i.label ?? ""}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- Leaderboards ----------

interface BoardRow { key: string; image: string | null; name: string; title: ReactNode; sub?: ReactNode; plays: number; ms: number; onPlay?: () => void }

function Board({ title, rows, round = false }: { title: string; rows: BoardRow[]; round?: boolean }) {
  const [first, ...rest] = rows;
  if (!first) return null;
  const play = (r: BoardRow) => r.onPlay && <button className="w-play" onClick={r.onPlay} aria-label={`Play ${r.name}`} title={`Play ${r.name}`}><PlayIcon size={15} /></button>;
  return (
    <section className="w-board">
      <h2 className="section-title">{title}</h2>
      <div className="w-first">
        <span className={`w-first-art ${round ? "round" : ""}`}><Art src={first.image?.replace(/ab67616d00004851/, "ab67616d00001e02") ?? null} round={round} label={first.name} />{play(first)}</span>
        <div>
          <strong className="w-first-name">{first.title}</strong>
          {first.sub && <span className="w-first-sub">{first.sub}</span>}
          <span className="w-first-nums">{count(first.plays, "play")}, {listened(first.ms)}</span>
        </div>
      </div>
      <ol className="w-ranks" start={2}>
        {rest.map((r, i) => (
          <li key={r.key}>
            <span className="w-rank">{i + 2}</span>
            <span className="w-rank-art"><Art src={r.image} size="row" round={round} label={r.name} />{play(r)}</span>
            <span className="w-rank-main">
              <span className="w-rank-text"><strong>{r.title}</strong>{r.sub && <small>{r.sub}</small>}</span>
              <span className="w-meter" aria-hidden="true"><i style={{ width: `${(r.plays / first.plays) * 100}%` }} /></span>
            </span>
            <span className="w-rank-nums"><b>{count(r.plays, "play")}</b><small>{listened(r.ms)}</small></span>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ---------- Streaks ----------

const when = (r: StreakRun) => (r.from && r.to ? range(r.from, r.to) : "");

function Streak({ art, run, children }: { art?: ReactNode; run: StreakRun | undefined; children: ReactNode }) {
  return (
    <li>
      {art}
      <strong>{count(run?.days ?? 0, "day")}</strong>
      <span>{children}</span>
      {run && run.days > 0 && <small>{when(run)}</small>}
    </li>
  );
}

// ---------- Cards to share ----------

const CARDS: [CardKind, string][] = [["summary", "Summary"], ["artists", "Top artists"], ["songs", "Top songs"]];

function ShareCard({ kind, name, w, period }: { kind: CardKind; name: string; w: Wrapped; period: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [said, setSaid] = useState<string | null>(null);
  const { snapshot } = usePlayer();
  // Drawn again when the numbers or the song change (the theme's colors glide for a moment).
  const what = JSON.stringify([kind, period, w.listeningMs, w.plays, w.topArtists.slice(0, 5), w.topSongs.slice(0, 5)]);
  useEffect(() => {
    const draw = () => canvas.current && void drawCard(canvas.current, kind, w, period);
    draw();
    const later = setTimeout(draw, 2000);
    return () => clearTimeout(later);
  }, [what, snapshot.track?.uri]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (f: (c: HTMLCanvasElement) => Promise<string | null>) => {
    if (!canvas.current) return;
    const message = await f(canvas.current).catch((e) => (typeof e === "string" ? e : "That didn't work. Try the other button."));
    setSaid(message);
    setTimeout(() => setSaid(null), 2500);
  };
  return (
    <div className="w-share">
      <canvas ref={canvas} width={CARD.width} height={CARD.height} role="img" aria-label={`${name}, ${period}`} />
      <div className="row-gap">
        <button className="btn btn-ghost btn-small sq" onClick={() => void run(async (c) => ((await saveCard(c, `Echoes Wrapped ${name} ${period}`)) ? "Saved" : null))} aria-label={`Save the ${name} picture`}><DownloadIcon size={14} /> Save</button>
        <button className="btn btn-ghost btn-small sq" onClick={() => void run(async (c) => (await copyCard(c), "Copied"))} aria-label={`Copy the ${name} picture`}><CopyIcon size={14} /> Copy</button>
        <small className="muted" role="status">{said}</small>
      </div>
    </div>
  );
}

// ---------- The page ----------

export function WrappedPage() {
  const [period, setPeriodState] = useState<WrappedPeriod>(() => (localStorage.getItem("echoes.wrappedPeriod") as WrappedPeriod | null) ?? "week");
  const [back, setBack] = useState(0);
  const { data: w, current, genres, error } = useWrapped(period, back);
  const { playList } = usePlayer();
  const setPeriod = useCallback((p: WrappedPeriod) => {
    localStorage.setItem("echoes.wrappedPeriod", p);
    setPeriodState(p);
    setBack(0);
  }, []);

  if (!w) return <PageState loading={!error} error={error} />;

  const name = periodName(period, w);
  const songs = w.topSongs.map((s) => s.track);
  const empty = w.listeningMs === 0 && w.plays === 0;
  const oldest = period === "all" || (w.from != null && w.timesSince != null && w.from <= w.timesSince);
  const busiest = peak(w.weekdays);

  return (
    <div className={`view wrapped ${current ? "" : "stale"}`}>
      <header className="w-head">
        <h1>Echoes Wrapped</h1>
        <div className="w-filters">
          <div className="filter-chips" role="tablist" aria-label="Period">
            {PERIODS.map(([id, label]) => <button key={id} role="tab" aria-selected={period === id} className={`chip-btn sq ${period === id ? "on" : ""}`} onClick={() => setPeriod(id)}>{label}</button>)}
          </div>
          {period !== "all" && (
            <div className="w-step">
              <button className="icon-btn arrow-btn" onClick={() => setBack((b) => b + 1)} disabled={oldest} aria-label="Earlier" title="Earlier"><ChevronLeftIcon size={17} /></button>
              <span aria-live="polite">{name}</span>
              <button className="icon-btn arrow-btn" onClick={() => setBack((b) => b - 1)} disabled={back === 0} aria-label="Later" title="Later"><ChevronRightIcon size={17} /></button>
            </div>
          )}
        </div>
      </header>

      <section className="w-hero sq">
        <div className="w-hero-text">
          <p>{period === "all" ? "Since you started, you've listened for" : back ? `${period === "week" ? "" : "In "}${name} you listened for` : `This ${period}, you've listened for`}</p>
          <strong className="w-total">{listened(w.listeningMs)}</strong>
          <p>
            {w.listeningMs >= 3_600_000 && `That's ${Math.round(w.listeningMs / 60_000).toLocaleString()} minutes. `}
            {count(w.plays, "play")} of {count(w.songs, "song")} by {count(w.artists, "artist")}.
            {w.beforeMs != null && ` ${back ? "The one before" : LAST[period]}: ${listened(w.beforeMs)}.`}
          </p>
          {w.elsewhere > 0 && <p className="small">{count(w.elsewhere, "play")} came from your other devices.</p>}
        </div>
        <DayClock hours={w.hours} />
      </section>

      {w.earlierLeftOut && w.timesSince && (
        <p className="muted small w-note">Echoes keeps the time of each song since {day(w.timesSince).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}. What you played before that is in <button className="link-btn" onClick={() => setPeriod("all")}>All time</button>.</p>
      )}

      {empty ? (
        <div className="callout sq"><strong>Nothing played here yet</strong><p>Play a song for half a minute and it counts. This page fills in while you listen.</p></div>
      ) : (
        <>
          <div className="w-boards">
            <Board title="Top artists" round rows={w.topArtists.map((a) => ({ key: a.uri, image: a.image, name: a.name, title: <EntityLink uri={a.uri} title={a.name}>{a.name}</EntityLink>, plays: a.plays, ms: a.ms }))} />
            <Board title="Top songs" rows={w.topSongs.map((s, i) => ({ key: s.track.uri, image: s.track.image, name: s.track.title, title: <EntityLink uri={s.track.uri} title={s.track.title}>{s.track.title}</EntityLink>, sub: <ArtistLinks artists={s.track.artists} fallback="—" />, plays: s.plays, ms: s.ms, onPlay: () => playList(songs, i, null) }))} />
          </div>

          <section>
            <h2 className="section-title">Days in a row</h2>
            <ul className="w-streaks">
              <Streak run={w.currentStreak}>with music, up to now</Streak>
              <Streak run={w.longestStreak}>with music, your longest</Streak>
              <Streak run={w.songStreak?.run} art={w.songStreak && <Art src={w.songStreak.track.image} size="row" />}>
                {w.songStreak ? <>of <EntityLink uri={w.songStreak.track.uri} title={w.songStreak.track.title}>{w.songStreak.track.title}</EntityLink></> : "of the same song. Play one two days running."}
              </Streak>
              <Streak run={w.artistStreak?.run} art={w.artistStreak && <Art src={w.artistStreak.artist.image} size="row" round />}>
                {w.artistStreak ? <>of <EntityLink uri={w.artistStreak.artist.uri} title={w.artistStreak.artist.name}>{w.artistStreak.artist.name}</EntityLink></> : "of the same artist. Play one two days running."}
              </Streak>
            </ul>
          </section>

          <section>
            <h2 className="section-title">When you listen</h2>
            <div className="w-when">
              <Bars title={{ day: "Day by day", month: "Month by month", year: "Year by year" }[w.barUnit]} items={w.timeline.map((b, i) => ({ key: b.date, ms: b.ms, name: barName(b.date, w.barUnit), label: w.barUnit === "day" && w.timeline.length > 7 ? (i % 7 === 0 ? barName(b.date, "day", true) : "") : period === "week" ? weekdayName(i, "short") : w.timeline.length > 12 && i % 3 ? "" : barName(b.date, w.barUnit, true) }))} />
              {period !== "week" && <Bars title="By weekday" items={w.weekdays.map((ms, i) => ({ key: String(i), ms, name: weekdayName(i), label: weekdayName(i, "short") }))} note={busiest >= 0 ? `Your busiest day: ${weekdayName(busiest)}.` : undefined} />}
            </div>
          </section>

          {genres === null ? <section aria-busy="true"><h2 className="section-title">Top genres</h2><div className="sk sk-row sq" /></section> : genres.length > 0 && (
            <section>
              <h2 className="section-title">Top genres</h2>
              <ol className="w-genres">
                {genres.map((g) => (
                  <li key={g.name}><span>{g.name}</span><span className="w-meter" aria-hidden="true"><i style={{ width: `${(g.share / genres[0].share) * 100}%` }} /></span><b>{Math.round(g.share * 100)}%</b></li>
                ))}
              </ol>
              <p className="muted small w-foot">Share of your listening time. Genres come from Deezer and MusicBrainz.</p>
            </section>
          )}

          <section>
            <h2 className="section-title">Share it</h2>
            <div className="w-shares">{CARDS.map(([kind, label]) => <ShareCard key={kind} kind={kind} name={label} w={w} period={name} />)}</div>
            <p className="muted small w-foot">The pictures take the colors Echoes has right now. Turn on Adaptive in Settings and they follow the song.</p>
          </section>
        </>
      )}

      {back === 0 && <SpotifyTop period={period} />}
      <p className="muted small">A play is 30 seconds of a song, or half of a shorter one. Your listening is kept on this PC, apart for each Echoes account.</p>
    </div>
  );
}
