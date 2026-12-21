"use client";

import { AppleIcon, DownloadIcon, LinuxIcon, WindowsIcon } from "./icons";
import { Reveal } from "./motion";
import { formatSize, type Asset, type Platform } from "@/lib/releases";
import { RELEASES_URL } from "@/lib/site";
import { useLatestRelease, usePlatform } from "@/lib/useRelease";

interface Choice {
  label: string;
  asset?: Asset;
}

interface Card {
  id: Platform;
  name: string;
  icon: typeof WindowsIcon;
  requirement: string;
  choices: Choice[];
  note: string;
}

function FileButton({ choice, primary, fallback }: { choice: Choice; primary: boolean; fallback: string }) {
  const href = choice.asset?.url ?? fallback;
  const cls = primary ? "btn-primary" : "btn-glass";
  if (!href) {
    return (
      <span className={`${cls} sq is-disabled flex items-center justify-between gap-3 px-4 py-3 text-[14px] font-semibold`} style={{ ["--r" as string]: "14px" }} aria-disabled="true">
        {choice.label}
        <small className="font-medium opacity-70">Soon</small>
      </span>
    );
  }
  return (
    <a href={href} className={`${cls} sq flex items-center justify-between gap-3 px-4 py-3 text-[14px] font-semibold`} style={{ ["--r" as string]: "14px" }}>
      <span className="flex items-center gap-2">
        <DownloadIcon size={16} />
        {choice.label}
      </span>
      <small className="shrink-0 whitespace-nowrap font-medium opacity-70">{choice.asset ? formatSize(choice.asset.size) : "GitHub"}</small>
    </a>
  );
}

export function Downloads() {
  const state = useLatestRelease();
  const platform = usePlatform();
  const d = state.status === "ready" ? state.release.downloads : {};
  // Without a matching file, buttons open the release page instead (or show "Soon").
  const fallback = state.status === "ready" ? state.release.url : RELEASES_URL;

  const cards: Card[] = [
    {
      id: "windows",
      name: "Windows",
      icon: WindowsIcon,
      requirement: "Windows 10 or 11, 64-bit",
      choices: [{ label: "Installer (.exe)", asset: d.windowsExe }, { label: "MSI package (.msi)", asset: d.windowsMsi }],
      note: "If SmartScreen shows a warning, choose More info → Run anyway.",
    },
    {
      id: "mac",
      name: "macOS",
      icon: AppleIcon,
      requirement: "macOS 11 or later · one app for Apple silicon (M1–M4) and Intel",
      choices: [{ label: "Disk image (.dmg)", asset: d.macDmg }],
      note: "Open the .dmg and drag Echoes Music to Applications. It isn't from the App Store, so the first time Control-click it and choose Open (or System Settings → Privacy & Security → Open Anyway).",
    },
    {
      id: "linux",
      name: "Linux",
      icon: LinuxIcon,
      requirement: "64-bit · Ubuntu 24.04+, Debian 13+ or similar",
      choices: [{ label: "AppImage", asset: d.linuxAppImage }, { label: "Debian / Ubuntu (.deb)", asset: d.linuxDeb }, ...(d.linuxRpm ? [{ label: "Fedora (.rpm)", asset: d.linuxRpm }] : [])],
      note: "AppImage: mark it executable, then double-click.",
    },
  ];

  const published = state.status === "ready" && state.release.publishedAt ? new Date(state.release.publishedAt).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : null;

  return (
    <section id="download" className="relative scroll-mt-16 overflow-hidden py-28 md:py-36">
      <div className="download-glow" aria-hidden="true" />
      <div className="relative mx-auto max-w-6xl px-5">
        <Reveal className="text-center">
          <h2 className="text-[40px] font-semibold leading-[1.1] tracking-[-0.03em] md:text-[60px]">Download Echoes Music</h2>
          <p className="mx-auto mt-4 max-w-xl text-[17px] text-white/55">
            {state.status === "ready" && <>Version {state.release.version}{published && <> · released {published}</>} · </>}
            {state.status === "loading" && "Checking for the latest version… · "}
            Free for everyone.
          </p>
        </Reveal>

        <div className="mt-14 grid gap-4 md:grid-cols-3">
          {cards.map((c, i) => {
            const Icon = c.icon;
            const mine = c.id === platform;
            return (
              <Reveal key={c.id} delay={i * 90}>
                <div className={`glass sq flex h-full flex-col p-6 ${mine ? "is-mine" : ""}`} style={{ ["--r" as string]: "26px" }}>
                  <div className="flex items-center gap-3">
                    <span className="icon-tile sq grid h-12 w-12 place-items-center" style={{ ["--r" as string]: "14px" }}>
                      <Icon size={22} />
                    </span>
                    <div>
                      <h3 className="text-[20px] font-semibold tracking-tight">{c.name}</h3>
                      <p className="text-[12.5px] text-white/45">{c.requirement}</p>
                    </div>
                    {mine && <span className="chip sq ml-auto shrink-0 whitespace-nowrap px-2.5 py-1 text-[11px] font-semibold text-[#b29bff]" style={{ ["--r" as string]: "999px" }}>Your system</span>}
                  </div>
                  <div className="mt-6 flex flex-col gap-2.5">
                    {c.choices.map((ch, n) => <FileButton key={ch.label} choice={ch} primary={n === 0 && (mine || !platform)} fallback={fallback} />)}
                  </div>
                  <p className="mt-auto pt-5 text-[12.5px] leading-relaxed text-white/40">{c.note}</p>
                </div>
              </Reveal>
            );
          })}
        </div>

        <div className="mt-8 text-center text-[13.5px] text-white/45">
          {state.status === "none" && !RELEASES_URL && <p>The first release is on its way. Check back soon.</p>}
          {state.status === "none" && RELEASES_URL && <p>No release is published yet. <a className="text-[#b29bff] hover:underline" href={RELEASES_URL}>Watch for it on GitHub</a>.</p>}
          {state.status === "error" && RELEASES_URL && <p>Couldn&apos;t reach GitHub just now. <a className="text-[#b29bff] hover:underline" href={RELEASES_URL}>Open the latest release on GitHub</a>.</p>}
          {state.status === "ready" && <p><a className="text-[#b29bff] hover:underline" href={state.release.url}>Release notes and all files on GitHub</a></p>}
          <p className="mt-3">
            You&apos;ll need Spotify Premium. Each person runs Spotify Soloist on their own computer (Echoes controls it locally), and Echoes walks you through
            setting it up the first time you open it.
          </p>
        </div>
      </div>
    </section>
  );
}
