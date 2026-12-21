// Lyrics from LRCLIB. Synced lyrics highlight the current line and keep it
// in view; plain lyrics are shown as text; otherwise a quiet empty state.
import { useEffect, useRef, useState } from "react";
import { usePlayer } from "../player/PlayerProvider";
import { metadata, useMetadata } from "../providers/metadata";
import type { LyricLine } from "../providers/metadata/types";
import { positionAt, type PlaybackSnapshot, type Track } from "../providers/playback/types";
import { MicIcon } from "./icons";

/** Show a line a moment early, the way people read along. */
const LEAD_MS = 250;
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

function SyncedLyrics({ lines }: { lines: LyricLine[] }) {
  const { snapshot, seek } = usePlayer();
  const active = useActiveLine(lines, snapshot);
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

  const markUserScroll = () => (userScrollAt.current = Date.now());
  return (
    <div className="lyrics synced" ref={box} onWheel={markUserScroll} onTouchMove={markUserScroll} onKeyDown={markUserScroll}>
      <div className="lyrics-pad" />
      {lines.map((l, i) => (
        <p
          key={i}
          data-i={i}
          className={`lyric ${i === active ? "active" : i < active ? "past" : ""} ${l.text ? "" : "gap"}`}
          onClick={() => {
            if (!canSeek) return;
            userScrollAt.current = 0;
            seek(l.timeMs);
          }}
          title={canSeek ? "Jump here" : undefined}
        >
          {l.text || "♪"}
        </p>
      ))}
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

export function LyricsView({ track }: { track: Track | null }) {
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
        <SyncedLyrics lines={data.synced} />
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
