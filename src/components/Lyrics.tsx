// Lyrics from LRCLIB. Synced lyrics keep the current line in view and blur and
// fade lines by their distance from it (pointing at the lyrics clears the
// blur). Words fill as they're sung when the lyrics have real word times; with
// line times only, the words are estimated ("Estimated word fill", the default)
// or the whole line lights up ("Line focus", in Settings). Plain lyrics are text.
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { usePlayer } from "../player/PlayerProvider";
import { metadata, useMetadata } from "../providers/metadata";
import type { LyricLine } from "../providers/metadata/types";
import { positionAt, type PlaybackSnapshot, type Track } from "../providers/playback/types";
import { MicIcon } from "./icons";
import { distanceStyle, wordProgress, wordTimings } from "./lyricsTiming";
import { useUiSettings } from "../settings/ui";

/** Show a line a moment early, the way people read along. */
const LEAD_MS = 250;
/** Words light up a touch early too, but less than lines. */
const WORD_LEAD_MS = 120;
/** After you scroll the lyrics yourself, auto-scroll waits this long. */
const USER_SCROLL_PAUSE_MS = 3500;

function lineAt(lines: LyricLine[], ms: number) {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeMs <= ms) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** Index of the line being sung, updated only when it changes. */
function useActiveLine(lines: LyricLine[], snapshot: PlaybackSnapshot) {
  const [index, setIndex] = useState(-1);
  const duration = snapshot.track?.durationMs ?? 0;
  useEffect(() => {
    if (!lines.length) return setIndex(-1);
    let frame = 0;
    const tick = () => {
      const i = lineAt(lines, positionAt(snapshot.position, duration) + LEAD_MS);
      setIndex((prev) => (prev === i ? prev : i));
      if (snapshot.position.speed !== 0) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [lines, snapshot.position, duration]);
  return index;
}

function SyncedLyrics({ lines, compact }: { lines: LyricLine[]; compact?: boolean }) {
  const { snapshot, seek } = usePlayer();
  const { lyricsStyle } = useUiSettings();
  const active = useActiveLine(lines, snapshot);
  const all = useMemo(() => wordTimings(lines), [lines]);
  // Estimated words only fill when the user chose that; real word times always do.
  const timings = useMemo(() => all.map((ws) => (lyricsStyle === "words" || ws[0]?.exact ? ws : [])), [all, lyricsStyle]);
  const duration = snapshot.track?.durationMs ?? 0;
  const box = useRef<HTMLDivElement>(null);
  const userScrollAt = useRef(0);
  const canSeek = snapshot.capabilities.seek;

  useEffect(() => {
    const el = box.current;
    const line = el?.querySelector<HTMLElement>(`[data-i="${Math.max(0, active)}"]`);
    if (!el || !line || Date.now() - userScrollAt.current < USER_SCROLL_PAUSE_MS) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: line.offsetTop - el.clientHeight * 0.36, behavior: reduce ? "auto" : "smooth" });
  }, [active]);

  // Fill the current line's words as they're sung. Straight to the DOM, so a
  // frame never re-renders React; only the active line's few words change.
  useEffect(() => {
    const row = active >= 0 ? box.current?.querySelector(`[data-i="${active}"]`) : null;
    const spans = row ? Array.from(row.querySelectorAll<HTMLElement>(".w")) : [];
    const words = timings[active] ?? [];
    if (!spans.length || spans.length !== words.length) return;
    const shown = spans.map(() => -1);
    let frame = 0;
    const tick = () => {
      const ms = positionAt(snapshot.position, duration) + WORD_LEAD_MS;
      spans.forEach((span, j) => {
        const p = Math.round(wordProgress(words[j], ms) * 100) / 100;
        if (p !== shown[j]) {
          shown[j] = p;
          span.style.setProperty("--p", String(p));
        }
      });
      if (snapshot.position.speed !== 0) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [active, timings, snapshot.position, duration]);

  const markUserScroll = () => (userScrollAt.current = Date.now());
  return (
    <div className={`lyrics synced ${compact ? "compact" : ""}`} ref={box} onWheel={markUserScroll} onTouchMove={markUserScroll} onKeyDown={markUserScroll}>
      <div className="lyrics-pad" />
      {lines.map((l, i) => {
        const fall = distanceStyle(i - Math.max(active, 0));
        const words = timings[i];
        const fills = words.length > 0;
        return (
        <p
          key={i}
          data-i={i}
          className={`lyric ${i === active ? "active" : i < active ? "past" : ""} ${l.text ? "" : "gap"} ${fills ? "fill" : ""}`}
          style={{ "--blur": `${fall.blur}px`, "--op": fall.opacity } as CSSProperties}
          onClick={() => {
            if (!canSeek) return;
            userScrollAt.current = 0;
            seek(l.timeMs);
          }}
          title={canSeek ? "Jump here" : undefined}
        >
          {fills
            ? words.map((w, j) => (
                <Fragment key={j}>
                  <span className="w">{w.text}</span>
                  {j < words.length - 1 && " "}
                </Fragment>
              ))
            : l.text || "♪"}
        </p>
        );
      })}
      <div className="lyrics-pad" />
    </div>
  );
}

function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="lyrics-empty">
      <MicIcon size={28} />
      <strong>{title}</strong>
      {children}
    </div>
  );
}

export function LyricsView({ track, compact }: { track: Track | null; compact?: boolean }) {
  const key = track ? `lyrics:${track.uri}` : null;
  const { data, error, loading, reload } = useMetadata(key, () =>
    metadata.lyrics({
      uri: track!.uri,
      title: track!.title,
      artist: track!.artists[0]?.name ?? "",
      album: track!.album?.name ?? null,
      durationMs: track!.durationMs,
    }),
  );

  if (!track) return <Empty title="Nothing playing" />;
  if (track.uri.startsWith("mock:")) return <Empty title="No lyrics for demo songs"><p>Lyrics appear here when you play Spotify songs through Soloist.</p></Empty>;
  if (loading && !data) return <div className="lyrics-loading">{[70, 52, 84, 60, 76].map((w, i) => <div key={i} className="sk sq" style={{ width: `${w}%` }} />)}</div>;
  if (!data) {
    return (
      <Empty title="Lyrics couldn't be loaded">
        <p>{error}</p>
        <button className="btn btn-ghost btn-small sq" onClick={reload}>Try again</button>
      </Empty>
    );
  }
  if (data.synced.length) {
    return (
      <>
        <SyncedLyrics lines={data.synced} compact={compact} />
        <p className="lyrics-credit">Lyrics from LRCLIB</p>
      </>
    );
  }
  if (data.plain) {
    return (
      <>
        <div className="lyrics plain selectable">
          {data.plain.split(/\n{2,}/).map((para, i) => <p key={i}>{para}</p>)}
        </div>
        <p className="lyrics-credit">Lyrics from LRCLIB · not time-synced</p>
      </>
    );
  }
  if (data.instrumental) return <Empty title="Instrumental"><p>This song has no lyrics.</p></Empty>;
  return <Empty title="No lyrics found"><p>LRCLIB doesn't have lyrics for this song yet.</p></Empty>;
}
