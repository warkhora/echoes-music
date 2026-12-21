// Reads the latest Echoes Music release from GitHub's public Releases API
// and picks the installer for each platform from its assets.
// No token: this runs in the visitor's browser (60 requests/hour per visitor IP),
// and the answer is cached in sessionStorage.

export interface Asset {
  name: string;
  url: string;
  size: number;
}

export interface Downloads {
  windowsExe?: Asset;
  windowsMsi?: Asset;
  macDmg?: Asset;
  linuxAppImage?: Asset;
  linuxDeb?: Asset;
  linuxRpm?: Asset;
}

export interface Release {
  version: string;
  tag: string;
  url: string;
  publishedAt: string | null;
  downloads: Downloads;
}

interface GitHubAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface GitHubRelease {
  tag_name: string;
  html_url: string;
  published_at: string | null;
  draft?: boolean;
  assets: GitHubAsset[];
}

const CACHE_KEY = "echoes.latestRelease.v1";
const CACHE_MS = 10 * 60 * 1000;

const asset = (a: GitHubAsset): Asset => ({ name: a.name, url: a.browser_download_url, size: a.size });

/** Prefer the asset whose name mentions one of `prefer` (for example the arch). */
function pick(assets: GitHubAsset[], test: (name: string) => boolean, prefer: string[] = []) {
  const matches = assets.filter((a) => test(a.name.toLowerCase()));
  for (const p of prefer) {
    const hit = matches.find((a) => a.name.toLowerCase().includes(p));
    if (hit) return asset(hit);
  }
  return matches[0] ? asset(matches[0]) : undefined;
}

/** Maps Tauri's bundle names (e.g. "Echoes Music_0.1.0_x64-setup.exe") to platforms. */
export function pickDownloads(assets: GitHubAsset[]): Downloads {
  const real = assets.filter((a) => !/\.(sig|json|tar\.gz|zip|blockmap)$/i.test(a.name));
  return {
    windowsExe: pick(real, (n) => n.endsWith(".exe"), ["x64-setup", "x64", "setup"]),
    windowsMsi: pick(real, (n) => n.endsWith(".msi"), ["x64"]),
    macDmg: pick(real, (n) => n.endsWith(".dmg"), ["universal", "aarch64", "x64"]),
    linuxAppImage: pick(real, (n) => n.endsWith(".appimage"), ["amd64", "x86_64"]),
    linuxDeb: pick(real, (n) => n.endsWith(".deb"), ["amd64", "x86_64"]),
    linuxRpm: pick(real, (n) => n.endsWith(".rpm"), ["x86_64", "amd64"]),
  };
}

export function parseRelease(r: GitHubRelease): Release {
  return {
    version: r.tag_name.replace(/^v/i, ""),
    tag: r.tag_name,
    url: r.html_url,
    publishedAt: r.published_at,
    downloads: pickDownloads(r.assets ?? []),
  };
}

export async function fetchLatestRelease(repo: string, signal?: AbortSignal): Promise<Release | null> {
  if (typeof window !== "undefined") {
    try {
      const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) ?? "null") as { at: number; repo: string; release: Release | null } | null;
      if (cached && cached.repo === repo && Date.now() - cached.at < CACHE_MS) return cached.release;
    } catch {
      // ignore a broken cache entry
    }
  }
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    signal,
  });
  // 404: no published release yet. Anything else unexpected: let the caller fall back.
  if (res.status === 404) return remember(repo, null);
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return remember(repo, parseRelease((await res.json()) as GitHubRelease));
}

function remember(repo: string, release: Release | null) {
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), repo, release }));
  } catch {
    // private mode or full storage
  }
  return release;
}

export function formatSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export type Platform = "windows" | "mac" | "linux";

export function detectPlatform(): Platform | null {
  if (typeof navigator === "undefined") return null;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const p = `${nav.userAgentData?.platform ?? ""} ${navigator.platform ?? ""} ${navigator.userAgent}`.toLowerCase();
  if (/android|iphone|ipad|ipod/.test(p)) return null;
  if (p.includes("win")) return "windows";
  if (p.includes("mac")) return "mac";
  if (p.includes("linux") || p.includes("x11")) return "linux";
  return null;
}
