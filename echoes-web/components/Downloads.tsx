"use client";

import { DownloadIcon } from "./icons";
import { Reveal } from "./motion";
import { filesFor, PLATFORMS, type FileChoice } from "./DownloadButton";
import { formatDate, formatSize, type Platform } from "@/lib/releases";
import { RELEASES_URL } from "@/lib/site";
import { usePlatform, useReleases } from "@/lib/useRelease";

const NEEDS: Record<Platform, { system: string; processor: string; first: string }> = {
  windows: { system: "Windows 10 or 11", processor: "64-bit (x64)", first: "If SmartScreen appears, choose More info, then Run anyway." },
  mac: {
    system: "macOS 11 Big Sur or later",
    processor: "Apple silicon or Intel",
    first: "Drag Echoes Music to Applications. If macOS stops it, go to System Settings, Privacy & Security, and choose Open Anyway.",
  },
  linux: { system: "Ubuntu 24.04, Debian 13 or similar", processor: "64-bit (x86_64)", first: "For the AppImage, allow it to run as a program in its file properties, then double-click it." },
};

function FileButton({ file, platform, primary, fallback }: { file: FileChoice; platform: string; primary: boolean; fallback: string }) {
  return (
    <a href={file.asset?.url ?? fallback} title={file.asset?.name} className={`${primary ? "btn-primary" : "btn-glass"} file sq`}>
      <DownloadIcon size={18} />
      <span>
        <strong>{primary ? `Download for ${platform} (${file.ext})` : `Download ${file.ext}`}</strong>
        <small>{file.label}</small>
      </span>
      <small>{file.asset ? formatSize(file.asset.size) : "On GitHub"}</small>
    </a>
  );
}

export function Downloads() {
  const { latest, failed } = useReleases();
  const platform = usePlatform();
  const fallback = latest?.url ?? RELEASES_URL;
  return (
    <section id="download" className="mx-auto max-w-[1240px] -scroll-mt-8 md:-scroll-mt-16 px-5 py-32 md:py-44">
      <Reveal className="text-center">
        <h2 className="display text-[40px] md:text-[72px]">Download Echoes Music</h2>
        <p className="mt-5 text-[17px] text-white/65">
          {latest ? <>Version {latest.version}{latest.publishedAt && <>, released {formatDate(latest.publishedAt)}</>}. Free for everyone.</> : "Free for everyone."}
        </p>
      </Reveal>
      <div className="get mt-14">
        {PLATFORMS.map((p) => {
          const need = NEEDS[p.id];
          const mine = p.id === platform;
          return (
            <div key={p.id} className={`get-card sq ${mine ? "is-mine" : ""}`}>
              <h3><p.icon size={26} /> {p.name}{mine && <small>Your system</small>}</h3>
              <div className="get-files">
                {filesFor(p.id, latest?.downloads).map((f, i) => <FileButton key={f.ext + f.label} file={f} platform={p.name} primary={i === 0} fallback={fallback} />)}
              </div>
              <dl>
                <div><dt>System</dt><dd>{need.system}</dd></div>
                <div><dt>Processor</dt><dd>{need.processor}</dd></div>
                <div><dt>First time</dt><dd>{need.first}</dd></div>
              </dl>
            </div>
          );
        })}
      </div>
      <p className="mt-9 text-center text-[15px] text-white/65">
        {failed ? <>GitHub can&apos;t be reached right now, so these buttons open the release page instead. </> : <>Every system also needs Spotify Premium and Spotify Soloist. </>}
        <a className="text-link" href={failed ? fallback : "#setup"}>{failed ? "Open it on GitHub" : "See how setup works"}</a>
      </p>
    </section>
  );
}
