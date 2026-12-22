import { Reveal } from "./motion";
import { Logo } from "./Logo";
import { ALL_RELEASES_URL, REPO_URL } from "@/lib/site";

const DETAILS = [
  ["Updates that wait for you", "Echoes tells you about a new version, checks its signature and installs it. Not now? Choose Later for up to 48 hours."],
  ["Your Spotify, up front", "The artists you play most are on Home, and your saved albums and followed artists are in Library."],
  ["You and the artist", "An artist's page shows how often you've played them, where they rank for you and which of their songs you like."],
  ["Songs you don't have yet", "Recommendations by artist, genre and tempo, worked out by Echoes itself."],
  ["Pause without the jolt", "Press Space and the music fades out over 0.4 seconds. Press it again and it fades back in."],
  ["Hearts that reach Spotify", "Like a song and it's in your Spotify Liked Songs too. Unlike it and it's gone from both."],
  ["Smart Shuffle", "Plays your favorites more often, and keeps songs you just heard from coming straight back."],
  ["Playlists of your own", "Give them a cover, a title and a description, and they follow you from computer to computer."],
  ["Other listeners", "Look people up by name and play from their public favorites and playlists."],
  ["Proper artist pages", "Monthly listeners, a biography, and albums, EPs and singles each in their own place."],
  ["Your own colors", "Soft Dark, Soft Light, or a gradient you mix yourself."],
  ["An account if you want one", "Sign in to sync between computers, or keep a profile that never leaves this one."],
];

export function Details() {
  return (
    <section className="mx-auto max-w-[1240px] px-5 pt-32 md:pt-44">
      <Reveal>
        <h2 className="display max-w-[20ch] text-[34px] md:text-[52px]">And the small things you notice later</h2>
      </Reveal>
      <dl className="details mt-12">
        {DETAILS.map(([t, b]) => <div key={t}><dt>{t}</dt><dd>{b}</dd></div>)}
      </dl>
    </section>
  );
}

const STEPS = [
  ["Install Echoes Music", "Download it for your system below and open it. A short guide starts by itself."],
  ["Pick a profile", "Sign in to sync between computers, or choose a local profile."],
  ["Connect Spotify", "Your browser opens Spotify's own sign-in page, so Echoes never sees your password. If Spotify doesn't accept your account there, Echoes shows you how to make a free Client ID of your own."],
  ["Add Spotify Soloist", "Create your personal key at Spotify for Developers, download Soloist, and point Echoes to it. The guide has the links."],
  ["Pair it once", "Play any song in Spotify on your phone, tap the devices icon and choose Echoes Music. Soloist remembers you after that."],
];

export function Setup() {
  return (
    <section id="setup" className="mx-auto max-w-[1240px] -scroll-mt-8 md:-scroll-mt-16 px-5 pt-32 md:pt-44">
      <div className="setup">
        <Reveal>
          <h2 className="display text-[34px] md:text-[52px]">Set up once, then just press play</h2>
          <div className="prose mt-6">
            <p>You need <strong>Spotify Premium</strong> and <strong>Spotify Soloist</strong>, a small player from Spotify that each person runs on their own computer.</p>
          </div>
          <div className="local-note sq" style={{ ["--r" as string]: "22px" }}>
            <h3>What 127.0.0.1 means</h3>
            <p>It&apos;s the address a computer uses for itself. Soloist opens a connection there, Echoes finds it and sends play, pause and skip. Echoes refuses to connect to any other address, so nobody else on your network is part of it.</p>
            <p>Soloist versions stop working 90 days after they&apos;re built. Echoes tells you when it&apos;s time and links to the new one.</p>
          </div>
        </Reveal>
        <ol className="steps">
          {STEPS.map(([t, b], i) => (
            <li key={t}><span aria-hidden="true">{i + 1}</span><div><h3>{t}</h3><p>{b}</p></div></li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="mt-20 border-t border-white/10">
      <div className="mx-auto flex max-w-[1240px] flex-col gap-7 px-5 py-12 text-[14px] text-white/60 md:flex-row md:justify-between">
        <div className="flex items-center gap-2.5 self-start text-white">
          <Logo className="h-7 w-7" />
          <span className="font-semibold">Echoes Music</span>
        </div>
        <p className="max-w-xl leading-relaxed">
          Echoes Music is an independent app. It isn&apos;t affiliated with, endorsed by or sponsored by Spotify, Apple or LRCLIB. Spotify is a trademark of
          Spotify AB. Apple Music is a trademark of Apple Inc.
        </p>
        <div className="flex gap-6 self-start">
          {REPO_URL && <a className="nav-link" href={REPO_URL}>GitHub</a>}
          {ALL_RELEASES_URL && <a className="nav-link" href={ALL_RELEASES_URL}>Releases</a>}
        </div>
      </div>
    </footer>
  );
}
