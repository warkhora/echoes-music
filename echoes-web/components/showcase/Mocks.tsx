"use client";

// Small working pieces of Echoes Music for the showcase. All songs, people and
// playlists in them are made up.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Cover } from "../demo/Cover";
import { SONGS, tintOf, type Song } from "../demo/songs";
import { fillWords, Words } from "../demo/Words";
import { ExpandIcon, GlobeIcon, LockIcon, PauseIcon, PlayIcon, SyncIcon } from "../icons";
import { setTint } from "@/lib/ambient";
import { Logo } from "../Logo";

const r = (px: number) => ({ ["--r" as string]: `${px}px` }) as CSSProperties;
const [HARBOR, PAPER, BLOOM] = SONGS;

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="segmented sq" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} className={`sq ${value === v ? "is-on" : ""}`} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

const Bars = ({ widths }: { widths: number[] }) => widths.map((w, i) => <span key={i} className="bar" style={{ width: `${w}%` }} />);

// ---------------------------------------------------------------------------

export function ExtendedMock() {
  const [wide, setWide] = useState(false);
  return (
    <div className="mock">
      <div className={`mini ${wide ? "is-wide" : ""}`}>
        <div className="mini-side"><Logo className="h-6 w-6" /><Bars widths={[80, 64, 72, 50]} /></div>
        <div className="mini-main">
          <div className="mini-hero"><Cover song={PAPER} className="sq h-14 w-14 shrink-0" /><span><strong>Demo Sessions</strong><small>3 songs</small></span></div>
          {SONGS.map((s) => <div key={s.id} className="mini-row"><Cover song={s} className="sq h-7 w-7 shrink-0" /><span>{s.title}</span></div>)}
        </div>
        <div className="mini-now">
          <div className="mini-cover"><Cover song={HARBOR} className="sq w-full" /><strong>Glass Harbor</strong><small>Echoes Studio</small></div>
          <div className="mini-lyrics" aria-hidden={!wide}><p>Lights across the water</p><p className="is-on">Little boats of neon</p><p>Every wave remembers</p><p>Every song we leave on</p></div>
          <div className="mini-artist" aria-hidden={!wide}>
            <span className="mini-banner" /><strong>Echoes Studio</strong>
            <div className="mini-albums">{SONGS.map((s) => <Cover key={s.id} song={s} className="sq" />)}</div>
          </div>
        </div>
      </div>
      <button className="btn-glass sq mock-action" style={r(13)} aria-pressed={wide} onClick={() => setWide(!wide)}>
        <ExpandIcon size={17} /> {wide ? "Close Extended View" : "Open Extended View"}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function ColorMock() {
  const [song, setSong] = useState<Song>(HARBOR);
  const [a, b, c] = tintOf(song);
  return (
    <div className="mock">
      <div className="tinted" style={{ ["--m1" as string]: a, ["--m2" as string]: b, ["--m3" as string]: c }}>
        <span className="tinted-orb" /><span className="tinted-orb" /><span className="tinted-orb" />
        <div className="tinted-panel sq" style={r(20)}><Bars widths={[70, 88, 60, 76, 48]} /></div>
        <div className="tinted-panel sq" style={r(20)}>
          <Cover song={song} className="sq w-full max-w-[190px]" />
          <strong>{song.title}</strong><small>{song.album}</small>
        </div>
        <div className="tinted-panel sq" style={r(20)}><Bars widths={[92, 66, 80, 54]} /></div>
      </div>
      <div className="mock-action flex gap-3" role="group" aria-label="Pick a cover">
        {SONGS.map((s) => (
          <button key={s.id} className={`cover-pick sq ${s === song ? "is-on" : ""}`} aria-pressed={s === song} aria-label={`${s.album}, by ${s.artist}`} onClick={() => { setSong(s); setTint(tintOf(s)); }}>
            <Cover song={s} className="sq h-14 w-14" />
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function MotionMock() {
  const [moving, setMoving] = useState(true);
  return (
    <div className="mock">
      <div className="motion-stack">
        {[BLOOM, PAPER, HARBOR].map((s, i) => <div key={s.id} className="motion-card sq" style={{ ...r(24), ["--i" as string]: i }}><Cover song={s} moving={moving} className="w-full" /></div>)}
      </div>
      <div className="mock-action"><Segmented label="Cover" value={moving ? "motion" : "still"} options={[["motion", "Motion"], ["still", "Still"]]} onChange={(v) => setMoving(v === "motion")} /></div>
    </div>
  );
}

// ---------------------------------------------------------------------------

const LINES = [...PAPER.verse, ...PAPER.chorus.slice(0, 2)];
const LINE_MS = 2300;

export function LyricsMock() {
  const [style, setStyle] = useState<"words" | "lines">("words");
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const started = useRef(0);

  // Runs only while it's on screen.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      fillWords(el.children[0], 0.6);
      return;
    }
    let frame = 0;
    let pausedAt = 0;
    const loop = (now: number) => {
      if (!started.current) started.current = now;
      const t = (now - started.current) % (LINES.length * LINE_MS);
      const i = Math.floor(t / LINE_MS);
      setActive((a) => (a === i ? a : i));
      fillWords(el.children[i], (t - i * LINE_MS) / (LINE_MS * 0.82));
      frame = requestAnimationFrame(loop);
    };
    const io = new IntersectionObserver(([e]) => {
      cancelAnimationFrame(frame);
      if (e.isIntersecting) {
        if (pausedAt) started.current += performance.now() - pausedAt;
        pausedAt = 0;
        frame = requestAnimationFrame(loop);
      } else if (started.current) pausedAt = performance.now();
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className="mock">
      <div className={`big-lyrics is-${style}`} ref={box} style={{ ["--a" as string]: active }}>
        {LINES.map((l, i) => (
          <button key={l} type="button" className={`big-line ${i === active ? "is-active" : ""}`} style={{ ["--d" as string]: Math.abs(i - active) }}
            onClick={() => { started.current = performance.now() - i * LINE_MS; setActive(i); }}>
            <Words text={l} />
          </button>
        ))}
      </div>
      <div className="mock-action"><Segmented label="Lyrics style" value={style} options={[["words", "Word by word"], ["lines", "Line focus"]]} onChange={setStyle} /></div>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function CacheMock() {
  // new: never opened. loading: from Spotify. page: showing. home: closed, with a copy on this computer.
  const [state, setState] = useState<"new" | "loading" | "page" | "home">("new");
  const [saved, setSaved] = useState(false);
  const [local, setLocal] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const open = () => {
    setLocal(saved);
    if (saved) return setState("page");
    setState("loading");
    timer.current = window.setTimeout(() => {
      setSaved(true);
      setState("page");
    }, 1700);
  };
  const shown = state === "page";
  return (
    <div className="mock">
      <div className="cache">
        <div className={`cache-page sq ${state}`} style={r(22)}>
          {state === "new" || state === "home" ? (
            <p className="cache-empty">{saved ? "The page is closed. Open it again." : "You haven’t opened this artist yet."}</p>
          ) : (
            <>
              <span className="cache-banner">{shown && <strong>Echoes Studio</strong>}</span>
              <div className="cache-grid">{SONGS.map((s) => <span key={s.id}>{shown && <Cover song={s} className="sq w-full" />}</span>)}</div>
            </>
          )}
        </div>
        <p className="cache-source" role="status">
          {state === "loading" && <><SyncIcon size={16} className="spin" /> Asking Spotify…</>}
          {shown && (local ? "From this computer. No waiting." : "From Spotify, and now saved on this computer.")}
          {state === "home" && "A copy is saved on this computer."}
        </p>
      </div>
      <div className="mock-action flex flex-wrap items-center gap-3">
        <button className="btn-glass sq px-4 py-2.5 font-semibold" style={r(13)} disabled={state === "loading"} onClick={() => (shown ? setState("home") : open())}>
          {shown ? "Close the page" : state === "loading" ? "Opening…" : saved ? "Open it again" : "Open the artist page"}
        </button>
        {saved && !shown && <button className="text-link" onClick={() => { setSaved(false); setState("new"); }}>Clear the copy</button>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function SoloistMock() {
  const [playing, setPlaying] = useState(false);
  const [sent, setSent] = useState(0);
  return (
    <div className="mock">
      <div className={`local ${playing ? "is-playing" : ""}`}>
        <div className="local-pc sq" style={r(26)}>
          <p>Your computer</p>
          <div className="local-node sq" style={r(18)}>
            <Logo className="h-9 w-9" /><strong>Echoes Music</strong><small>Buttons, lyrics, library</small>
          </div>
          <div className="local-wire">
            <span>127.0.0.1</span>
            {sent > 0 && <i key={sent} />}
          </div>
          <div className="local-node sq" style={r(18)}>
            <span className="local-eq" aria-hidden="true"><i /><i /><i /><i /></span><strong>Spotify Soloist</strong><small>{playing ? "Playing Glass Harbor" : "Ready"}</small>
          </div>
        </div>
        <div className="local-out"><span /></div>
        <div className="local-cloud sq" style={r(18)}><strong>Spotify</strong><small>Streams the music with your Premium account</small></div>
      </div>
      <button className="btn-glass sq mock-action" style={r(13)} onClick={() => { setPlaying(!playing); setSent((n) => n + 1); }}>
        {playing ? <PauseIcon size={17} /> : <PlayIcon size={17} />} {playing ? "Send “pause”" : "Send “play”"}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------

const LISTS = [
  { song: HARBOR, name: "Late drives", start: true },
  { song: BLOOM, name: "Sunday kitchen", start: true },
  { song: PAPER, name: "Songs for nobody", start: false },
];

export function PrivacyMock() {
  const [profile, setProfile] = useState<"public" | "private">("public");
  const [open, setOpen] = useState(LISTS.map((l) => l.start));
  const visible = LISTS.filter((_, i) => open[i]);
  return (
    <div className="mock">
      <div className="who">
        <div className="who-card sq" style={r(22)}>
          <p>Your settings</p>
          <Segmented label="Your profile" value={profile} options={[["public", "Public"], ["private", "Private"]]} onChange={setProfile} />
          <ul>
            {LISTS.map((l, i) => (
              <li key={l.name}>
                <Cover song={l.song} className="sq h-9 w-9 shrink-0" />
                <span>{l.name}</span>
                <button type="button" className="switch" role="switch" aria-checked={open[i]} aria-label={`${l.name} is public`} onClick={() => setOpen(open.map((v, n) => (n === i ? !v : v)))}><i /></button>
              </li>
            ))}
          </ul>
        </div>
        <div className="who-card sq" style={r(22)} aria-live="polite">
          <p>What others see</p>
          {profile === "private" ? (
            <div className="who-closed"><LockIcon size={26} /><span>Nothing. You can&apos;t be found.</span></div>
          ) : (
            <>
              <div className="who-you"><span>Y</span><strong>You</strong><GlobeIcon size={16} /></div>
              <ul>
                {visible.map((l) => <li key={l.name}><Cover song={l.song} className="sq h-9 w-9 shrink-0" /><span>{l.name}</span></li>)}
                {visible.length === 0 && <li className="text-white/60">Your favorites, but no playlists.</li>}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
