"use client";

// A working miniature of Echoes Music: song list, player bar, and the squircle
// right panel with Track / Lyrics / Queue tabs. Songs are synthesized in the browser.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DemoEngine } from "./engine";
import { Cover } from "./Cover";
import { ARTIST_BIO, SONGS, tintOf, type LyricLine, type Song } from "./songs";
import { fillWords, Words } from "./Words";
import { setLevel, setTint } from "@/lib/ambient";
import { HeartIcon, MicIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon, RepeatIcon, VolumeIcon } from "../icons";

type Tab = "track" | "lyrics" | "queue";
type Repeat = "all" | "one" | "off";
const REPEAT_NEXT: Record<Repeat, Repeat> = { all: "one", one: "off", off: "all" };
const REPEAT_LABEL: Record<Repeat, string> = { all: "Repeat: all", one: "Repeat: one", off: "Repeat: off" };
const LEAD_MS = 250;

const fmt = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

function useEngine() {
  const [engine] = useState(() => new DemoEngine());
  const state = useSyncExternalStore(engine.subscribe, engine.getState, engine.getState);
  useEffect(() => () => engine.pause(), [engine]);
  return { engine, state };
}

/** Calls `fn` every animation frame while `active`. */
function useFrame(active: boolean, fn: () => void) {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  useEffect(() => {
    ref.current();
    if (!active) return;
    let id = 0;
    const loop = () => {
      ref.current();
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [active]);
}

function lineAt(lines: LyricLine[], ms: number) {
  let found = -1;
  for (let i = 0; i < lines.length && lines[i].timeMs <= ms; i++) found = i;
  return found;
}

// ---------------------------------------------------------------------------

function Lyrics({ song, engine, playing, onSeek }: { song: Song; engine: DemoEngine; playing: boolean; onSeek: (ms: number) => void }) {
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const userScrollAt = useRef(0);

  useFrame(playing, () => {
    const now = engine.position() * 1000;
    const i = lineAt(song.lyrics, now + LEAD_MS);
    setActive((prev) => (prev === i ? prev : i));
    // Each word of the line fills as it's sung.
    const line = song.lyrics[i];
    const end = song.lyrics[i + 1]?.timeMs ?? song.durationMs;
    if (line?.text) fillWords(box.current?.querySelector(`[data-i="${i}"]`), (now - line.timeMs) / (Math.min(end - line.timeMs, 4200) * 0.86));
  });

  // Keep the active line in view by scrolling the lyrics box only (never the page).
  useEffect(() => {
    const el = box.current;
    const line = el?.querySelector<HTMLElement>(`[data-i="${Math.max(0, active)}"]`);
    if (!el || !line || Date.now() - userScrollAt.current < 3000) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: line.offsetTop - el.clientHeight * 0.36, behavior: reduce ? "auto" : "smooth" });
  }, [active, song.id]);

  const mark = () => (userScrollAt.current = Date.now());
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={box} onWheel={mark} onTouchMove={mark} className="lyrics-box relative min-h-0 flex-1 overflow-y-auto">
        <div className="h-[30%]" />
        {song.lyrics.map((l, i) => (
          <p
            key={i}
            data-i={i}
            onClick={() => {
              userScrollAt.current = 0;
              onSeek(l.timeMs);
            }}
            className={`lyric ${i === active ? "is-active" : i < active ? "is-past" : ""}`}
          >
            {l.text ? <Words text={l.text} /> : "♪"}
          </p>
        ))}
        <div className="h-[40%]" />
      </div>
      <p className="pt-2 text-center text-[11px] text-white/55">Click a line to jump to it</p>
    </div>
  );
}

function Progress({ engine, song, playing }: { engine: DemoEngine; song: Song; playing: boolean }) {
  const range = useRef<HTMLInputElement>(null);
  const now = useRef<HTMLSpanElement>(null);
  const dragging = useRef(false);
  const total = song.durationMs / 1000;
  useFrame(playing, () => {
    const pos = engine.position();
    if (range.current && !dragging.current) {
      range.current.value = String(pos);
      range.current.style.setProperty("--p", `${(pos / total) * 100}%`);
    }
    if (now.current && !dragging.current) now.current.textContent = fmt(pos);
  });
  return (
    <div className="flex w-full items-center gap-2.5 text-[11px] tabular-nums text-white/60">
      <span ref={now} className="w-8 text-right">0:00</span>
      <input
        ref={range}
        type="range"
        min={0}
        max={total}
        step={0.1}
        defaultValue={0}
        aria-label="Seek"
        className="range flex-1"
        onPointerDown={() => (dragging.current = true)}
        onInput={(e) => {
          const v = Number(e.currentTarget.value);
          e.currentTarget.style.setProperty("--p", `${(v / total) * 100}%`);
          if (now.current) now.current.textContent = fmt(v);
        }}
        onChange={(e) => {
          dragging.current = false;
          void engine.seek(Number(e.currentTarget.value));
        }}
        onPointerUp={() => (dragging.current = false)}
      />
      <span className="w-8">{fmt(total)}</span>
    </div>
  );
}

function Fav({ on, onClick, size = 18 }: { on: boolean; onClick: () => void; size?: number }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      aria-label={on ? "Remove from Favorites" : "Add to Favorites"}
      title={on ? "Remove from Favorites" : "Add to Favorites"}
      className={`grid h-8 w-8 place-items-center rounded-full transition-colors ${on ? "text-[#b29bff]" : "text-white/60 hover:text-white"}`}
    >
      <HeartIcon size={size} filled={on} />
    </button>
  );
}

// ---------------------------------------------------------------------------

export function DemoPlayer() {
  const { engine, state } = useEngine();
  const [index, setIndex] = useState(0);
  const [tab, setTab] = useState<Tab>("lyrics");
  const [repeat, setRepeat] = useState<Repeat>("all");
  const [favs, setFavs] = useState<Set<string>>(() => new Set(["glass-harbor"]));
  const [bioOpen, setBioOpen] = useState(false);
  const [hint, setHint] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const inView = useRef(false);
  const song = SONGS[index];
  const playingThis = state.playing && state.songId === song.id;

  const playIndex = useCallback(
    (i: number, from?: number) => {
      const n = (i + SONGS.length) % SONGS.length;
      setIndex(n);
      setHint(false);
      setTint(tintOf(SONGS[n]));
      void engine.play(SONGS[n], from);
      engine.prefetch(SONGS[(n + 1) % SONGS.length]);
    },
    [engine],
  );

  const toggle = useCallback(() => {
    setHint(false);
    setTint(tintOf(song));
    engine.toggle(song);
    engine.prefetch(SONGS[(index + 1) % SONGS.length]);
  }, [engine, song, index]);

  // What happens when a song ends.
  useEffect(() => {
    engine.setOnEnded(() => {
      if (repeat === "one") playIndex(index, 0);
      else if (repeat === "all" || index < SONGS.length - 1) playIndex(index + 1, 0);
    });
  }, [engine, repeat, index, playIndex]);

  // Space plays/pauses while the demo is on screen.
  useEffect(() => {
    const io = new IntersectionObserver(
      ([e]) => {
        inView.current = e.isIntersecting && e.intersectionRatio > 0.3;
        if (inView.current) engine.prefetch(SONGS[0]); // so the first play is instant
      },
      { threshold: [0, 0.3, 0.6] },
    );
    if (root.current) io.observe(root.current);
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || e.ctrlKey || e.metaKey || e.altKey || !inView.current) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      io.disconnect();
      window.removeEventListener("keydown", onKey);
    };
  }, [engine, toggle]);

  // A soft glow that follows the music.
  useFrame(state.playing, () => {
    const level = engine.loudness();
    root.current?.style.setProperty("--level", level.toFixed(3));
    setLevel(level);
  });
  useEffect(() => {
    if (!state.playing) setLevel(0);
  }, [state.playing]);

  const seekTo = (ms: number) => {
    if (playingThis) void engine.seek(ms / 1000);
    else playIndex(index, ms / 1000);
  };
  const toggleFav = (id: string) =>
    setFavs((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div ref={root} className="demo-frame sq relative mx-auto w-full max-w-[1120px] overflow-hidden text-left text-[13px] text-white" style={{ ["--r" as string]: "26px" }}>
      {/* Title bar */}
      <div className="flex h-10 items-center gap-2 border-b border-white/[0.06] px-4">
        <span className="h-3 w-3 rounded-full bg-[#ff6f7d]/80" />
        <span className="h-3 w-3 rounded-full bg-[#f5c35b]/80" />
        <span className="h-3 w-3 rounded-full bg-[#5fdc9b]/80" />
        <span className="ml-3 text-[12px] font-medium text-white/60">Echoes Music, live demo</span>
        <span className="ml-auto hidden items-center gap-1.5 text-[11.5px] text-white/55 sm:flex">
          <kbd className="kbd">Space</kbd> play / pause
        </span>
      </div>

      <div className="grid md:h-[560px] md:grid-cols-[minmax(0,1fr)_330px]">
        {/* Center: the playlist */}
        <section className="min-w-0 overflow-y-auto p-5 md:p-6">
          <div className="flex items-end gap-5">
            <div className="sq grid h-28 w-28 shrink-0 grid-cols-2 overflow-hidden shadow-2xl shadow-black/50 md:h-36 md:w-36" style={{ ["--r" as string]: "18px" }}>
              {[...SONGS, SONGS[0]].map((s, i) => <Cover key={i} song={s} className="h-full w-full" />)}
            </div>
            <div className="min-w-0 pb-1">
              <p className="text-[13px] font-semibold text-white/60">Playlist</p>
              <h3 className="mt-1 text-[28px] font-bold leading-[1.15] tracking-tight md:text-[34px]">Demo Sessions</h3>
              <p className="mt-1 text-white/50">3 songs, made live in your browser</p>
            </div>
          </div>

          <div className="mt-5 flex items-center gap-3">
            <button onClick={toggle} className="play-btn sq grid h-12 w-12 place-items-center" aria-label={playingThis ? "Pause" : "Play"} style={{ ["--r" as string]: "16px" }}>
              {playingThis ? <PauseIcon size={20} /> : <PlayIcon size={20} />}
            </button>
            {hint && (
              <span className="hint text-[12.5px] text-white/55">
                Press play, or hit <kbd className="kbd">Space</kbd>
              </span>
            )}
          </div>

          <ol className="mt-5 flex flex-col gap-0.5">
            {SONGS.map((s, i) => {
              const current = s.id === song.id;
              return (
                <li key={s.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => (current ? toggle() : playIndex(i, 0))}
                    onKeyDown={(e) => e.key === "Enter" && (current ? toggle() : playIndex(i, 0))}
                    className={`track-row sq grid cursor-pointer grid-cols-[28px_minmax(0,1fr)_32px_44px] items-center gap-3 px-2 py-1.5 sm:grid-cols-[28px_minmax(0,1.4fr)_minmax(0,1fr)_32px_44px] ${current ? "is-current" : ""}`}
                    style={{ ["--r" as string]: "12px" }}
                  >
                    <span className="text-center tabular-nums text-white/55">
                      {current && state.playing ? <span className="eq" aria-label="Playing"><i /><i /><i /></span> : i + 1}
                    </span>
                    <span className="flex min-w-0 items-center gap-3">
                      <Cover song={s} className="sq h-9 w-9 shrink-0" />
                      <span className="min-w-0">
                        <strong className={`block truncate font-semibold ${current ? "text-[#b29bff]" : ""}`}>{s.title}</strong>
                        <small className="block truncate text-white/60">{s.artist}</small>
                      </span>
                    </span>
                    <span className="hidden truncate text-white/60 sm:block">{s.album}</span>
                    <span onClick={(e) => e.stopPropagation()}>
                      <Fav on={favs.has(s.id)} onClick={() => toggleFav(s.id)} size={16} />
                    </span>
                    <span className="text-right tabular-nums text-white/60">{fmt(s.durationMs / 1000)}</span>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Right: the squircle Now Playing panel */}
        <aside className="np-panel sq m-2 flex min-h-[420px] min-w-0 flex-col gap-3 p-3.5 md:min-h-0" style={{ ["--r" as string]: "22px" }}>
          <div className="np-bg" style={{ background: `radial-gradient(120% 70% at 50% 0%, ${song.colors[1]}55, transparent 70%)` }} />
          <div className="relative flex items-center justify-between">
            <span className="truncate text-[12px] font-medium text-white/50">Playing from Demo Sessions</span>
          </div>
          <div className="tabs sq relative grid grid-cols-3 gap-0.5 p-[3px]" role="tablist" style={{ ["--r" as string]: "12px" }}>
            {(["track", "lyrics", "queue"] as const).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`tab sq capitalize ${tab === t ? "is-on" : ""}`} style={{ ["--r" as string]: "9px" }}>
                {t}
              </button>
            ))}
          </div>

          {tab === "track" && (
            <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-0.5">
              <div className="cover-glow sq aspect-square w-full shrink-0 overflow-hidden" style={{ ["--r" as string]: "18px" }}>
                <Cover song={song} className="h-full w-full" />
              </div>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="truncate text-[19px] font-bold leading-[1.25] tracking-tight">{song.title}</h4>
                  <p className="text-white/55">{song.artist}</p>
                </div>
                <Fav on={favs.has(song.id)} onClick={() => toggleFav(song.id)} />
              </div>
              <div className="card sq shrink-0 p-3.5" style={{ ["--r" as string]: "16px" }}>
                <p className="text-[12px] font-semibold text-white/70">About the artist</p>
                <p className={`mt-2 leading-relaxed text-white/60 ${bioOpen ? "" : "line-clamp-4"}`}>{ARTIST_BIO}</p>
                <button className="mt-1.5 text-[12.5px] font-semibold text-[#b29bff] hover:underline" onClick={() => setBioOpen((o) => !o)}>
                  {bioOpen ? "Show less" : "Show more"}
                </button>
              </div>
            </div>
          )}

          {tab === "lyrics" && (
            <div className="relative flex min-h-0 flex-1 flex-col gap-2">
              <div className="card sq flex items-center gap-2.5 p-2" style={{ ["--r" as string]: "14px" }}>
                <Cover song={song} className="sq h-9 w-9 shrink-0" />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate">{song.title}</strong>
                  <small className="block truncate text-white/60">{song.artist}</small>
                </span>
                <MicIcon size={16} className="mr-1.5 text-white/55" />
              </div>
              <Lyrics key={song.id} song={song} engine={engine} playing={playingThis} onSeek={seekTo} />
            </div>
          )}

          {tab === "queue" && (
            <div className="relative flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
              {[0, 1, 2].map((k) => {
                const i = (index + k) % SONGS.length;
                const s = SONGS[i];
                return (
                  <div key={s.id}>
                    {k < 2 && <p className="mb-1.5 mt-1 text-[12px] font-semibold text-white/60">{k === 0 ? "Now playing" : "Next up"}</p>}
                    <button onClick={() => (k === 0 ? toggle() : playIndex(i, 0))} className="track-row sq grid w-full grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-2.5 p-1.5 text-left" style={{ ["--r" as string]: "12px" }}>
                      <Cover song={s} className="sq h-10 w-10" />
                      <span className="min-w-0">
                        <strong className={`block truncate ${k === 0 ? "text-[#b29bff]" : ""}`}>{s.title}</strong>
                        <small className="block truncate text-white/60">{s.album}</small>
                      </span>
                      <span className="text-[11.5px] tabular-nums text-white/55">{fmt(s.durationMs / 1000)}</span>
                    </button>
                  </div>
                );
              })}
              <p className="mt-auto pt-2 text-[11.5px] leading-relaxed text-white/55">Click a song to skip to it.</p>
            </div>
          )}
        </aside>
      </div>

      {/* Player bar */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-t border-white/[0.06] px-4 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 items-center gap-3">
          <Cover song={song} className="sq h-11 w-11 shrink-0" />
          <div className="min-w-0">
            <strong className="block truncate">{song.title}</strong>
            <small className="block truncate text-white/50">{song.artist}</small>
          </div>
          <Fav on={favs.has(song.id)} onClick={() => toggleFav(song.id)} size={16} />
        </div>
        <div className="flex flex-col items-center gap-1.5 max-md:order-last max-md:col-span-2">
          <div className="flex items-center gap-2">
            <button className="ctrl" onClick={() => playIndex(index - 1, 0)} aria-label="Previous song"><PrevIcon size={18} /></button>
            <button className="ctrl-main" onClick={toggle} aria-label={playingThis ? "Pause" : "Play"}>
              {state.loading && !playingThis ? <span className="spinner" /> : playingThis ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
            </button>
            <button className="ctrl" onClick={() => playIndex(index + 1, 0)} aria-label="Next song"><NextIcon size={18} /></button>
            <button className={`ctrl ${repeat !== "off" ? "is-on" : ""}`} onClick={() => setRepeat(REPEAT_NEXT[repeat])} aria-label={REPEAT_LABEL[repeat]} title={REPEAT_LABEL[repeat]}>
              <RepeatIcon size={17} one={repeat === "one"} />
            </button>
          </div>
          <Progress key={song.id} engine={engine} song={song} playing={playingThis} />
        </div>
        <div className="hidden items-center justify-end gap-2 md:flex">
          <button className="ctrl" onClick={() => engine.setVolume(state.volume > 0 ? 0 : 0.8)} aria-label={state.volume > 0 ? "Mute" : "Unmute"}>
            <VolumeIcon size={17} muted={state.volume === 0} />
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={state.volume}
            onChange={(e) => engine.setVolume(Number(e.currentTarget.value))}
            aria-label="Volume"
            className="range w-28"
            style={{ ["--p" as string]: `${state.volume * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}
