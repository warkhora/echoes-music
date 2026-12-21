"use client";

// Pinned scroll story: the visual stays put while four chapters scroll past.
import { useEffect, useRef, useState } from "react";
import { CheckIcon, HeartIcon, LockIcon, MicIcon, ShuffleSmartIcon, SyncIcon } from "./icons";

const CHAPTERS = [
  {
    kicker: "Synced lyrics",
    title: "Lyrics that keep time.",
    body: "Open the Lyrics tab and every word fills as it's sung, while the lines around it soften and blur, scrolling itself to stay in view. Click a line to jump there. Lyrics come from LRCLIB, an open lyrics library, and are cached on your computer.",
    icon: MicIcon,
  },
  {
    kicker: "Smart Shuffle",
    title: "Shuffle that knows you.",
    body: "Smart Shuffle plays your favorites more often and keeps songs you just heard from coming straight back. Plain shuffle and repeat one or all are a click away.",
    icon: ShuffleSmartIcon,
  },
  {
    kicker: "Your library",
    title: "Likes that follow you.",
    body: "Heart a song and it lands in your Spotify Liked Songs too. Build playlists with your own cover, title and description, sync them between your computers, and let friends find your profile, or keep it private. Your choice.",
    icon: HeartIcon,
  },
  {
    kicker: "Real playback",
    title: "Spotify sound, Echoes calm.",
    body: "Echoes plays your music through Spotify Soloist, Spotify's own player for developers, running quietly on your computer. Setup takes a few guided steps, with a live status light for every one.",
    icon: SyncIcon,
  },
];

const LYRIC_DEMO = ["Lights across the water", "Little boats of neon", "Every wave remembers", "Every song we leave on", "Turn it up, the harbor's glowing"];

function LyricsVisual() {
  const [i, setI] = useState(1);
  useEffect(() => {
    const id = setInterval(() => setI((n) => (n + 1) % LYRIC_DEMO.length), 1600);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="flex h-full flex-col justify-center gap-3 px-7">
      {LYRIC_DEMO.map((l, n) => (
        <p key={l} className={`story-lyric ${n === i ? "is-active" : n < i ? "is-past" : ""}`}>{l}</p>
      ))}
    </div>
  );
}

const QUEUE = [
  { t: "Glass Harbor", w: 0.92, tag: "Favorite", fav: true },
  { t: "Night Drive", w: 0.74, tag: "" },
  { t: "Paper Satellites", w: 0.66, tag: "Favorite", fav: true },
  { t: "Morning Static", w: 0.38, tag: "Played recently" },
  { t: "Old Habit", w: 0.06, tag: "Just played · waits its turn" },
];

function ShuffleVisual() {
  return (
    <div className="flex h-full flex-col justify-center gap-2.5 px-6">
      <p className="mb-1 text-[12px] font-semibold uppercase tracking-[0.14em] text-white/45">Up next · Smart Shuffle</p>
      {QUEUE.map((q, n) => (
        <div key={q.t} className="card sq flex items-center gap-3 px-3.5 py-2.5" style={{ ["--r" as string]: "14px", animationDelay: `${n * 90}ms` }}>
          <span className="w-4 text-center text-[12px] tabular-nums text-white/40">{n + 1}</span>
          <span className="min-w-0 flex-1">
            <strong className="block truncate text-[14px]">{q.t}</strong>
            {q.tag && <small className={q.fav ? "text-[#b29bff]" : "text-white/45"}>{q.tag}</small>}
          </span>
          <span className="h-1.5 w-20 overflow-hidden rounded-full bg-white/10">
            <span className="block h-full rounded-full bg-gradient-to-r from-[#7a55ff] to-[#b29bff]" style={{ width: `${q.w * 100}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

function SyncVisual() {
  return (
    <div className="relative flex h-full items-center justify-center gap-6 px-6">
      {["Desktop", "Laptop"].map((d, n) => (
        <div key={d} className="card sq w-40 p-4" style={{ ["--r" as string]: "18px" }}>
          <p className="text-[12px] font-semibold text-white/50">{d}</p>
          <div className="mt-3 flex flex-col gap-2">
            {["Glass Harbor", "Slow Bloom", "Paper Satellites"].map((s) => (
              <div key={s} className="flex items-center justify-between gap-2 text-[13px]">
                <span className="truncate">{s}</span>
                <HeartIcon size={14} filled className={`text-[#b29bff] ${n ? "sync-pop" : ""}`} />
              </div>
            ))}
          </div>
        </div>
      ))}
      <span className="sync-orb absolute grid h-11 w-11 place-items-center rounded-full">
        <SyncIcon size={18} />
      </span>
    </div>
  );
}

function SoloistVisual() {
  const steps = ["Spotify Premium account", "Personal Soloist key saved securely", "Soloist running (local WebSocket)", "Paired as “Echoes Music”"];
  return (
    <div className="flex h-full flex-col justify-center gap-2.5 px-6">
      <div className="card sq mb-2 flex items-center gap-3 px-4 py-3" style={{ ["--r" as string]: "14px" }}>
        <span className="status-dot" />
        <span>
          <strong className="block text-[14px]">Soloist connected</strong>
          <small className="text-white/50">Playing on Echoes Music</small>
        </span>
      </div>
      {steps.map((s, n) => (
        <div key={s} className="flex items-center gap-3 px-1 text-[14px] text-white/75" style={{ animationDelay: `${n * 120}ms` }}>
          <span className="grid h-6 w-6 place-items-center rounded-full bg-[#5fdc9b] text-[#06210f]"><CheckIcon size={14} /></span>
          {s}
        </div>
      ))}
      <p className="mt-3 flex items-center gap-2 text-[12.5px] text-white/45">
        <LockIcon size={14} /> Keys stay in your system&apos;s secure credential store.
      </p>
    </div>
  );
}

const VISUALS = [LyricsVisual, ShuffleVisual, SyncVisual, SoloistVisual];

export function Story() {
  const ref = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const p = Math.min(0.9999, Math.max(0, -r.top / Math.max(1, r.height - window.innerHeight)));
      el.style.setProperty("--p", p.toFixed(4));
      setActive(Math.floor(p * CHAPTERS.length));
    };
    const on = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
    };
  }, []);

  return (
    <section ref={ref} id="features" className="story relative" style={{ height: `${CHAPTERS.length * 90 + 40}vh` }}>
      <div className="sticky top-0 flex h-screen items-center">
        <div className="mx-auto grid w-full max-w-6xl items-center gap-6 px-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] md:gap-16">
          <div className="relative min-h-[250px] md:min-h-[360px]">
            {CHAPTERS.map((c, n) => {
              const Icon = c.icon;
              return (
                <article key={c.title} className={`chapter absolute inset-0 flex flex-col justify-center ${n === active ? "is-on" : n < active ? "is-past" : ""}`} aria-hidden={n !== active}>
                  <p className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.16em] text-[#b29bff]">
                    <Icon size={16} /> {c.kicker}
                  </p>
                  <h2 className="mt-3 text-[34px] font-semibold leading-[1.1] tracking-[-0.03em] md:text-[56px]">{c.title}</h2>
                  <p className="mt-4 max-w-md text-[15.5px] leading-relaxed text-white/60 md:mt-5 md:text-[17px]">{c.body}</p>
                </article>
              );
            })}
            <div className="absolute -left-5 top-1/2 hidden h-40 w-[3px] -translate-y-1/2 overflow-hidden rounded-full bg-white/10 md:block" aria-hidden="true">
              <span className="story-progress block w-full rounded-full bg-[#b29bff]" />
            </div>
          </div>

          <div className="glass sq relative mx-auto aspect-square w-full max-w-[min(100%,52vh)] overflow-hidden md:max-w-none" style={{ ["--r" as string]: "30px" }}>
            <div className="story-glow" aria-hidden="true" />
            {VISUALS.map((V, n) => (
              <div key={n} className={`visual absolute inset-0 ${n === active ? "is-on" : ""}`} aria-hidden={n !== active}>
                {n === active && <V />}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
