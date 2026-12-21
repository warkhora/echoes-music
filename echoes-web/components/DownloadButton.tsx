"use client";

// The split download button: the main part downloads the file for this visitor's
// system, the arrow opens a menu with every other one.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { AppleIcon, ChevronIcon, DownloadIcon, LinuxIcon, WindowsIcon } from "./icons";
import { useReleases, usePlatform } from "@/lib/useRelease";
import { formatSize, MAC_LABEL, primaryAsset, type Asset, type Downloads, type Platform } from "@/lib/releases";
import { RELEASES_URL } from "@/lib/site";

export const PLATFORMS: { id: Platform; name: string; icon: typeof WindowsIcon }[] = [
  { id: "windows", name: "Windows", icon: WindowsIcon },
  { id: "mac", name: "macOS", icon: AppleIcon },
  { id: "linux", name: "Linux", icon: LinuxIcon },
];

export interface FileChoice {
  label: string;
  ext: string;
  asset?: Asset;
}

/** Every file for a platform. One without an asset links to the release page on GitHub. */
export function filesFor(platform: Platform, d?: Downloads): FileChoice[] {
  if (platform === "windows") return [{ label: "Installer", ext: ".exe", asset: d?.windowsExe }, ...(d?.windowsMsi ? [{ label: "MSI package", ext: ".msi", asset: d.windowsMsi }] : [])];
  if (platform === "mac") return d?.mac.length ? d.mac.map((m) => ({ label: MAC_LABEL[m.arch], ext: ".dmg", asset: m.asset })) : [{ label: "Apple silicon and Intel", ext: ".dmg" }];
  return [
    { label: "Any distribution", ext: ".AppImage", asset: d?.linuxAppImage },
    { label: "Debian and Ubuntu", ext: ".deb", asset: d?.linuxDeb },
    ...(d?.linuxRpm ? [{ label: "Fedora", ext: ".rpm", asset: d.linuxRpm }] : []),
  ];
}

export function DownloadButton({ size = "lg" }: { size?: "lg" | "sm" }) {
  const platform = usePlatform();
  const { latest } = useReleases();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();

  const mine = PLATFORMS.find((p) => p.id === platform);
  const asset = platform && latest ? primaryAsset(latest.downloads, platform) : undefined;
  const Icon = mine?.icon ?? DownloadIcon;

  const items = () => [...(root.current?.querySelectorAll<HTMLElement>(".dl-item") ?? [])];
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) toggle.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || (!open && e.target !== toggle.current)) return;
    e.preventDefault();
    if (!open) {
      setOpen(true);
      requestAnimationFrame(() => items()[0]?.focus());
      return;
    }
    const all = items();
    const now = all.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : e.key === "ArrowDown" ? now + 1 : now < 0 ? all.length - 1 : now - 1;
    all[(next + all.length) % all.length]?.focus();
  };

  return (
    <div
      ref={root}
      className={`dl dl-${size}`}
      onKeyDown={onKeyDown}
      onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}
    >
      <div className="dl-split sq">
        <a className="dl-main" href={asset?.url ?? "#download"}>
          <Icon size={size === "lg" ? 19 : 16} />
          <span>{mine && size === "lg" ? `Download for ${mine.name}` : "Download"}</span>
        </a>
        <button ref={toggle} className="dl-toggle" aria-expanded={open} aria-controls={id} aria-label="Choose another system" onClick={() => setOpen((o) => !o)}>
          <ChevronIcon size={size === "lg" ? 18 : 16} />
        </button>
      </div>
      <div id={id} className={`dl-menu sq ${open ? "is-open" : ""}`} inert={!open}>
        {PLATFORMS.map((p) => (
          <div key={p.id} className="dl-group" role="group" aria-label={p.name}>
            <p className="dl-name"><p.icon size={16} /> {p.name}{p.id === platform && <small>Your system</small>}</p>
            {filesFor(p.id, latest?.downloads).map((f) => (
              <a key={f.ext + f.label} className="dl-item sq" href={f.asset?.url ?? latest?.url ?? RELEASES_URL} onClick={() => close(false)}>
                <strong>{f.ext}</strong>
                <span>{f.label}</span>
                <small>{f.asset ? formatSize(f.asset.size) : "On GitHub"}</small>
              </a>
            ))}
          </div>
        ))}
        <p className="dl-foot">{latest ? `Version ${latest.version}. ` : ""}Free on every system.</p>
      </div>
    </div>
  );
}
