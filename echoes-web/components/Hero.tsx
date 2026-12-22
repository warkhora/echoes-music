"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { DemoPlayer } from "./demo/DemoPlayer";
import { useReducedMotion, useScrollVars } from "./motion";
import { DownloadButton } from "./DownloadButton";
import { Logo } from "./Logo";
import { startStarfield } from "./starfield";
import { useReleases } from "@/lib/useRelease";

const LINKS = [
  ["Features", "#features"],
  ["Setup", "#setup"],
  ["Update log", "#updates"],
];

export function Nav() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <header className={`nav fixed inset-x-0 top-0 z-50 ${scrolled ? "is-scrolled" : ""}`}>
      <nav className="mx-auto flex h-16 max-w-[1240px] items-center gap-5 px-5" aria-label="Main">
        <a href="#top" className="flex items-center gap-2.5 font-semibold">
          <Logo className="h-7 w-7" />
          <span className="max-[380px]:sr-only">Echoes Music</span>
        </a>
        <div className="ml-auto hidden items-center gap-7 text-[15px] text-white/70 md:flex">
          {LINKS.map(([label, href]) => <a key={href} className="nav-link" href={href}>{label}</a>)}
        </div>
        <div className="ml-auto md:ml-2"><DownloadButton size="sm" /></div>
      </nav>
    </header>
  );
}

function Starfield({ text }: { text: React.RefObject<HTMLElement | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => (canvas.current ? startStarfield(canvas.current, text.current) : undefined), [text]);
  return <canvas ref={canvas} className="starfield" aria-hidden="true" />;
}

export function Hero() {
  const stage = useScrollVars<HTMLDivElement>(0.15);
  const text = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const { latest } = useReleases();

  // The window leans a little towards the mouse.
  const lean = (e: PointerEvent<HTMLDivElement>) => {
    if (still || e.pointerType === "touch") return;
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--lean-x", ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
    e.currentTarget.style.setProperty("--lean-y", ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
  };
  const straighten = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.style.setProperty("--lean-x", "0");
    e.currentTarget.style.setProperty("--lean-y", "0");
  };

  return (
    <section id="top" className="hero relative">
      <Starfield text={text} />
      <div className="relative z-10 mx-auto max-w-[1240px] px-5">
        <div ref={text} className="hero-text">
          <h1 className="hero-title">
            <span>Your music,</span>
            {" "}<span>with room</span>
            {" "}<span className="hero-breathe">to breathe.</span>
          </h1>
          <p className="hero-lede">
            Echoes Music is a calm, fast desktop player for your Spotify library, with lyrics that follow every word, a window that takes on the colors of the song
            and your own listening stats, any day of the year.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <DownloadButton />
            <a href="#demo" className="btn-glass sq px-5 py-3.5 font-semibold" style={{ ["--r" as string]: "16px" }}>Try it here first</a>
          </div>
          <p className="mt-5 text-[14px] text-white/55">Free for Windows, macOS and Linux.{latest && <> Latest version: {latest.version}. <a className="text-link" href="#updates">See what&apos;s new</a></>}</p>
        </div>
      </div>

      <div id="demo" ref={stage} className="stage relative mx-auto max-w-6xl scroll-mt-20 px-3 md:px-5" onPointerMove={lean} onPointerLeave={straighten}>
        <div className="stage-inner">
          <DemoPlayer />
        </div>
        <p className="mx-auto mt-6 max-w-xl text-center text-[14px] text-white/55">
          A small working copy of the app. Play a song and watch the page change color. The music is made in your browser, so nothing here comes from Spotify.
        </p>
      </div>
    </section>
  );
}
