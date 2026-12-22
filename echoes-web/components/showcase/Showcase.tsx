"use client";

// Nine sheets of glass that stack up as you scroll: each one slides over the
// last, which sinks back a little. Every sheet has a small part of the app to
// play with. On small or short screens they simply follow each other.
import { useEffect, useRef, type ReactNode } from "react";
import { Reveal } from "../motion";
import { NEXT_VERSION } from "@/lib/changelog";
import { useReleased } from "@/lib/useRelease";
import { CacheMock, ColorMock, ExtendedMock, LyricsMock, MotionMock, OrderMock, PrivacyMock, SoloistMock, WrappedMock } from "./Mocks";

/** Marks what isn't in the download yet. Goes away by itself once that version is out. */
export function NextVersion({ children = "In the next version" }: { children?: ReactNode }) {
  return useReleased(NEXT_VERSION) ? null : <span className="soon">{children}</span>;
}

const SHEETS: { id: string; name: string; title: string; body: ReactNode; mock: () => ReactNode }[] = [
  {
    id: "wrapped",
    name: "Echoes Wrapped",
    title: "Your year in music, any day of the year",
    body: (
      <>
        <p><NextVersion /> See how long you&apos;ve listened, your top artists and songs, your genres, your busiest hours and how many days in a row you&apos;ve kept it up. For this week, month, year or all time.</p>
        <p>Echoes counts it on your own computer, separately for each account. Save a summary card as a picture when you want to share it.</p>
      </>
    ),
    mock: WrappedMock,
  },
  {
    id: "play-order",
    name: "Play in order",
    title: "The next song is the next song",
    body: (
      <>
        <p><NextVersion /> Songs you add to the queue come first, then your playlist or album, from top to bottom. Echoes decides what comes next, so Spotify&apos;s autoplay doesn&apos;t cut in.</p>
        <p>After the last song, Keep playing finds one that fits and isn&apos;t already in your playlist. Turn it off, and the music simply ends.</p>
      </>
    ),
    mock: OrderMock,
  },
  {
    id: "extended-view",
    name: "Extended View",
    title: "The whole song, across the whole window",
    body: (
      <>
        <p>Open Now Playing wide, and the cover, the lyrics and the artist sit side by side. Their albums, EPs and singles are right below, one click from playing.</p>
        <p>The Visualizer button at the top right turns it all into a calm 3D landscape in the colors of the cover. On Windows it moves to the real sound.</p>
      </>
    ),
    mock: ExtendedMock,
  },
  {
    id: "adaptive",
    name: "Adaptive color and glass",
    title: "The window takes on the color of the song",
    body: (
      <>
        <p>Adaptive color finds the strongest colors in the cover and tints the app with them, gliding from one song to the next. Text stays dark on light or light on dark, so it&apos;s always easy to read.</p>
        <p>Soft orbs of that light drift behind the window, and every panel turns to frosted glass.</p>
        <p>Pick a cover. This page changes too.</p>
      </>
    ),
    mock: ColorMock,
  },
  {
    id: "motion-covers",
    name: "Animated covers",
    title: "Some covers were made to move",
    body: <p>When an album has motion artwork on Apple Music, Echoes plays it in place of the still picture. Other albums keep the cover they have, and you can turn motion off in Settings.</p>,
    mock: MotionMock,
  },
  {
    id: "lyrics",
    name: "Synced lyrics",
    title: "Every word, as it’s sung",
    body: (
      <>
        <p>Lyrics come from LRCLIB, an open library of time-synced lyrics. Words fill one by one, and when a song only has times for whole lines, Echoes works out the words from syllables and pauses.</p>
        <p>Prefer it calmer? Line focus lights up one line at a time. Click any line to jump there.</p>
      </>
    ),
    mock: LyricsMock,
  },
  {
    id: "local-first",
    name: "Local-first cache",
    title: "Open it again and it’s already there",
    body: (
      <>
        <p>Pages, lyrics and covers are kept on your computer. The next time you open one, Echoes shows its own copy straight away and checks for news in the background.</p>
        <p>Artist pages count as fresh for a day, albums for a week and lyrics for a month.</p>
      </>
    ),
    mock: CacheMock,
  },
  {
    id: "soloist",
    name: "Spotify Soloist",
    title: "Played by Spotify, controlled by you",
    body: (
      <>
        <p>The sound comes from Spotify Soloist, Spotify&apos;s own small player for developers. It runs on your computer, and Echoes talks to it there, on 127.0.0.1. That address never leaves your machine.</p>
        <p>Your Soloist key and Spotify sign-in stay in your system&apos;s secure credential store.</p>
      </>
    ),
    mock: SoloistMock,
  },
  {
    id: "privacy",
    name: "Privacy",
    title: "You choose what others can hear",
    body: (
      <>
        <p>With a Public profile, other listeners can find you by name and play your favorites and playlists. They never see your email. Switch to Private and it closes at once.</p>
        <p>Each playlist gets its own switch. Private in Echoes stays private, even if the playlist is public on Spotify.</p>
      </>
    ),
    mock: PrivacyMock,
  },
];

export function Showcase() {
  const list = useRef<HTMLOListElement>(null);

  // How far the next sheet covers each one (0 to 1), for the sinking.
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const sheets = [...el.children] as HTMLElement[];
    let frame = 0;
    const update = () => {
      frame = 0;
      const tops = sheets.map((s) => s.getBoundingClientRect());
      sheets.forEach((s, i) => {
        const next = tops[i + 1];
        const covered = next ? Math.min(1, Math.max(0, (tops[i].bottom - next.top) / tops[i].height)) : 0;
        s.style.setProperty("--covered", covered.toFixed(3));
      });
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

  // The sheets are sticky, so a plain #link would stop at the wrong place.
  const jump = (e: React.MouseEvent, i: number) => {
    const el = list.current;
    if (!el) return;
    e.preventDefault();
    const sheets = [...el.children] as HTMLElement[];
    const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
    const top = sheets.slice(0, i).reduce((sum, s) => sum + s.offsetHeight + gap, el.getBoundingClientRect().top + window.scrollY);
    window.scrollTo({ top: top - 84 });
    sheets[i].querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
  };

  return (
    <section id="features" className="mx-auto max-w-[1240px] scroll-mt-10 px-4 pt-32 md:px-5 md:pt-44">
      <Reveal>
        <h2 className="display max-w-[18ch] text-[38px] md:text-[64px]">Nine things to try before you download</h2>
        <ul className="sheet-index mt-9">
          {SHEETS.map((s, i) => <li key={s.id}><a href={`#${s.id}`} onClick={(e) => jump(e, i)}>{s.name}</a></li>)}
        </ul>
      </Reveal>
      <ol ref={list} className="sheets mt-12">
        {SHEETS.map((s) => (
          <li key={s.id} id={s.id} className="sheet">
            <article className="sheet-inner sq">
              <div className="sheet-text">
                <h3 className="display text-[28px] md:text-[42px]" tabIndex={-1}>{s.title}</h3>
                <div className="prose mt-5">{s.body}</div>
              </div>
              <div className="sheet-mock"><s.mock /></div>
            </article>
          </li>
        ))}
      </ol>
    </section>
  );
}
