import { Reveal } from "./motion";
import { ExpandIcon, HeartIcon, LockIcon, MicIcon, PaletteIcon, PauseIcon, PeopleIcon, ShuffleSmartIcon, SparkleCoverIcon, SyncIcon } from "./icons";
import { Logo } from "./Logo";
import { REPO_URL } from "@/lib/site";

const FEATURES = [
  { icon: PauseIcon, title: "Space to pause, softly", body: "Every play and pause fades over 0.4 seconds, so music never stops with a jolt." },
  { icon: MicIcon, title: "Word-by-word lyrics", body: "Each word fills as it's sung, with a soft blur on the lines around it. Click any line to jump there." },
  { icon: HeartIcon, title: "Likes that reach Spotify", body: "Heart a song and it's in your Spotify Liked Songs too. Unlike it and it's gone from both." },
  { icon: SparkleCoverIcon, title: "Animated album covers", body: "Albums with motion artwork come alive in the Now Playing panel. Others keep their cover." },
  { icon: ExpandIcon, title: "Extended View", body: "Open Now Playing across the window: cover, live lyrics, the artist and their albums, EPs and singles." },
  { icon: PaletteIcon, title: "Your colors", body: "Soft Dark, soft Light or your own gradient. Adaptive color picks up each song's cover." },
  { icon: ShuffleSmartIcon, title: "Smart Shuffle", body: "Favorites more often, and songs you just heard don't come straight back." },
  { icon: PeopleIcon, title: "Find your friends", body: "Look up other listeners and play their favorites and playlists. Your profile can be public or private." },
  { icon: SyncIcon, title: "Sync or stay local", body: "Use an Echoes account to sync between computers, or a local profile." },
];

export function Features() {
  return (
    <section className="relative mx-auto max-w-6xl px-5 py-28 md:py-36">
      <Reveal>
        <h2 className="max-w-3xl text-[36px] font-semibold leading-[1.12] tracking-[-0.03em] md:text-[52px]">
          Small details, <span className="text-white/40">all the way down.</span>
        </h2>
      </Reveal>
      <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((f, i) => {
          const Icon = f.icon;
          return (
            <Reveal as="li" key={f.title} delay={i * 70}>
              <div className="feature glass sq h-full p-6" style={{ ["--r" as string]: "24px" }}>
                <span className="icon-tile sq grid h-11 w-11 place-items-center" style={{ ["--r" as string]: "13px" }}>
                  <Icon size={20} />
                </span>
                <h3 className="mt-5 text-[18px] font-semibold tracking-tight">{f.title}</h3>
                <p className="mt-2 leading-relaxed text-white/55">{f.body}</p>
              </div>
            </Reveal>
          );
        })}
      </ul>
    </section>
  );
}

export function Privacy() {
  const points = [
    ["Your keys stay on your computer", "Your Soloist key and Spotify sign-in are kept in your system's secure credential store, never in the app's files or our servers."],
    ["Secure Spotify sign-in", "Connecting your library uses Spotify's official browser sign-in (PKCE). Echoes never sees your password."],
    ["One account, one connection", "Each Echoes account keeps its own Spotify sign-in and Soloist pairing. Someone else signing in on the same computer never gets yours."],
    ["Public or private, your call", "Profiles are public by default: signed-in listeners can find you by name and see your favorites and Echoes playlists, never your email. Switch to Private in Settings and it's closed at once."],
  ];
  return (
    <section id="privacy" className="relative mx-auto max-w-6xl scroll-mt-20 px-5 pb-28 md:pb-36">
      <div className="glass sq relative overflow-hidden p-8 md:p-14" style={{ ["--r" as string]: "34px" }}>
        <div className="privacy-glow" aria-hidden="true" />
        <Reveal>
          <p className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.16em] text-[#b29bff]">
            <LockIcon size={16} /> Privacy
          </p>
          <h2 className="mt-4 max-w-2xl text-[34px] font-semibold leading-[1.12] tracking-[-0.03em] md:text-[46px]">Built to keep your things yours.</h2>
        </Reveal>
        <div className="mt-10 grid gap-8 md:grid-cols-2">
          {points.map(([t, b], i) => (
            <Reveal key={t} delay={i * 90}>
              <h3 className="text-[17px] font-semibold">{t}</h3>
              <p className="mt-2 leading-relaxed text-white/55">{b}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="border-t border-white/[0.06]">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-10 text-[13px] text-white/45 md:flex-row md:items-start md:justify-between">
        <div className="flex items-center gap-2.5 text-white/70">
          <Logo className="h-6 w-6" />
          <span className="font-semibold">Echoes Music</span>
        </div>
        <p className="max-w-xl leading-relaxed">
          Echoes Music is an independent app and is not affiliated with, endorsed by or sponsored by Spotify. Spotify is a trademark of Spotify AB. Playback
          needs Spotify Premium and Spotify Soloist. Lyrics in the app come from LRCLIB.
        </p>
        <div className="flex gap-5">
          {REPO_URL && <a className="hover:text-white" href={REPO_URL}>GitHub</a>}
          <a className="hover:text-white" href="#download">Download</a>
          <span>© 2026</span>
        </div>
      </div>
    </footer>
  );
}
