"use client";

import { AppleIcon, DownloadIcon, LinuxIcon, WindowsIcon } from "./icons";
import { useLatestRelease, usePlatform } from "@/lib/useRelease";
import type { Platform, Release } from "@/lib/releases";

const NAMES: Record<Platform, string> = { windows: "Windows", mac: "macOS", linux: "Linux" };
const ICONS: Record<Platform, typeof WindowsIcon> = { windows: WindowsIcon, mac: AppleIcon, linux: LinuxIcon };

export function primaryAsset(release: Release, platform: Platform) {
  const d = release.downloads;
  if (platform === "windows") return d.windowsExe ?? d.windowsMsi;
  if (platform === "mac") return d.macDmg;
  return d.linuxAppImage ?? d.linuxDeb;
}

/** The big hero button: the installer for this visitor's OS when we know it. */
export function DownloadButton() {
  const platform = usePlatform();
  const release = useLatestRelease();
  const asset = platform && release.status === "ready" ? primaryAsset(release.release, platform) : undefined;
  const Icon = platform ? ICONS[platform] : DownloadIcon;
  // Direct file when we have it; otherwise the download section (which explains what's available).
  const href = asset?.url ?? "#download";
  const label = platform ? `Download for ${NAMES[platform]}` : "Download Echoes";
  return (
    <a href={href} className="btn-primary sq inline-flex items-center gap-2.5 px-6 py-3.5 font-semibold" style={{ ["--r" as string]: "16px" }}>
      <Icon size={18} />
      {label}
    </a>
  );
}
