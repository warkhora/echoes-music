"use client";

import { useEffect, useState } from "react";
import { DemoPlayer } from "./demo/DemoPlayer";
import { useScrollVars } from "./motion";
import { DownloadButton } from "./DownloadButton";
import { ArrowRightIcon } from "./icons";
import { Logo } from "./Logo";
import { useLatestRelease } from "@/lib/useRelease";

export function Nav() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <header className={`nav fixed inset-x-0 top-0 z-50 transition-[background,border-color,backdrop-filter] duration-300 ${scrolled ? "is-scrolled" : ""}`}>
      <nav className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5" aria-label="Main">
        <a href="#top" className="flex items-center gap-2.5 font-semibold tracking-tight">
          <Logo className="h-7 w-7" />
          <span>Echoes Music</span>
        </a>
        <div className="ml-auto hidden items-center gap-7 text-sm text-white/65 md:flex">
          <a className="hover:text-white" href="#demo">Demo</a>
          <a className="hover:text-white" href="#features">Features</a>
          <a className="hover:text-white" href="#privacy">Privacy</a>
        </div>
        <a href="#download" className="btn-glass sq ml-auto px-4 py-2 text-sm font-semibold md:ml-0" style={{ ["--r" as string]: "12px" }}>
          Download
        </a>
      </nav>
    </header>
  );
}

export function Hero() {
  const stage = useScrollVars<HTMLDivElement>(0.15);
  const release = useLatestRelease();
  const version = release.status === "ready" ? `Version ${release.release.version} · ` : "";
  return (
    <section id="top" className="relative overflow-hidden pt-36 md:pt-44">
      <div className="aurora" aria-hidden="true">
        <span className="blob blob-a" />
        <span className="blob blob-b" />
        <span className="blob blob-c" />
      </div>

      <div className="relative mx-auto max-w-4xl px-5 text-center">
        <p className="chip sq mx-auto inline-flex items-center gap-2 px-3 py-1.5 text-[12.5px] text-white/70" style={{ ["--r" as string]: "999px" }}>
          <span className="h-1.5 w-1.5 rounded-full bg-[#5fdc9b]" />
          {version}Free for Windows, macOS and Linux
        </p>
        <h1 className="hero-title mt-6 text-[44px] font-semibold leading-[1.06] tracking-[-0.035em] sm:text-[64px] md:text-[80px]">
          Your music,
          <br />
          <span className="text-gradient">with room to breathe.</span>
        </h1>
        <p className="mx-auto mt-6 max-w-2xl text-[17px] leading-relaxed text-white/60 md:text-[19px]">
          Echoes Music is a calm, fast desktop player for your Spotify music. Word-by-word lyrics, animated album covers, Smart Shuffle, and likes and
          playlists that follow you from computer to computer. For Windows, macOS and Linux.
        </p>
        <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <DownloadButton />
          <a href="#demo" className="btn-glass sq inline-flex items-center gap-2 px-5 py-3.5 font-semibold" style={{ ["--r" as string]: "16px" }}>
            Try it in your browser <ArrowRightIcon size={17} />
          </a>
        </div>
      </div>

      {/* The demo tilts up into place as you scroll, like a product shot. */}
      <div id="demo" ref={stage} className="stage relative mx-auto mt-16 max-w-6xl scroll-mt-24 px-3 pb-10 md:mt-20 md:px-5">
        <div className="stage-inner">
          <DemoPlayer />
        </div>
        <p className="mt-5 text-center text-[13px] text-white/40">
          This is a live miniature of the app. The songs are synthesized in your browser, so nothing is streamed from Spotify here.
        </p>
      </div>
    </section>
  );
}
