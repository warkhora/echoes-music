// Reads Echoes Music's releases from GitHub's public Releases API and picks the
// installer for each platform from their files. Used twice: on the server (so the
// page arrives with real links, see getReleases.ts) and once more in the
// visitor's browser, so a release published a minute ago shows up too.
// No token needed (60 requests an hour per address).

export interface Asset {
  name: string;
  url: string;
  size: number;
}

export interface MacBuild {
  /** Which Macs it runs on. */
  arch: "universal" | "arm64" | "x64" | "unknown";
  asset: Asset;
}

export interface Downloads {
  windowsExe?: Asset;
  windowsMsi?: Asset;
  /** One universal .dmg, or one per processor. */
  mac: MacBuild[];
  linuxAppImage?: Asset;
  linuxDeb?: Asset;
  linuxRpm?: Asset;
}

export interface Release {
  version: string;
  tag: string;
  url: string;
  publishedAt: string | null;
  prerelease: boolean;
  /** The release notes as written on GitHub (Markdown). */
  body: string;
  downloads: Downloads;
}

export interface GitHubAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

export interface GitHubRelease {
  tag_name: string;
  html_url: string;
  published_at: string | null;
  draft?: boolean;
  prerelease?: boolean;
  body?: string | null;
  assets?: GitHubAsset[];
}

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

function macArch(name: string): MacBuild["arch"] {
  if (/universal/i.test(name)) return "universal";
  if (/aarch64|arm64|silicon/i.test(name)) return "arm64";
  if (/x64|x86_64|intel/i.test(name)) return "x64";
  return "unknown";
}

function pickMac(assets: GitHubAsset[]): MacBuild[] {
  const all = assets.filter((a) => /\.dmg$/i.test(a.name)).map((a) => ({ arch: macArch(a.name), asset: asset(a) }));
  const universal = all.find((m) => m.arch === "universal");
  if (universal) return [universal];
  const order = ["arm64", "x64", "unknown"];
  return all.sort((a, b) => order.indexOf(a.arch) - order.indexOf(b.arch));
}

/** Maps Tauri's bundle names (e.g. "Echoes Music_0.1.0_x64-setup.exe") to platforms. */
export function pickDownloads(assets: GitHubAsset[]): Downloads {
  const real = assets.filter((a) => !/\.(sig|json|tar\.gz|zip|blockmap)$/i.test(a.name));
  return {
    windowsExe: pick(real, (n) => n.endsWith(".exe"), ["x64-setup", "x64", "setup"]),
    windowsMsi: pick(real, (n) => n.endsWith(".msi"), ["x64"]),
    mac: pickMac(real),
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
    prerelease: !!r.prerelease,
    body: r.body ?? "",
    downloads: pickDownloads(r.assets ?? []),
  };
}

/** Compares "0.10.0" and "0.9.1" as versions: negative when a is older. */
export function compareVersions(a: string, b: string) {
  const parts = (v: string) => v.replace(/^v/i, "").split(/[-+]/)[0].split(".").map((n) => Number(n) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/** Published releases, newest version first. */
export function parseReleases(list: GitHubRelease[]): Release[] {
  return list
    .filter((r) => !r.draft)
    .map(parseRelease)
    .sort((a, b) => compareVersions(b.version, a.version) || (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
}

/** The one the download buttons offer: the newest that isn't a pre-release. */
export const latestOf = (releases: Release[]): Release | null => releases.find((r) => !r.prerelease) ?? null;

export async function fetchReleases(repo: string, init?: RequestInit): Promise<Release[]> {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=30`, {
    headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    ...init,
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return parseReleases((await res.json()) as GitHubRelease[]);
}

export function formatSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** The same on the server and in every browser, so the page never shifts. */
export function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

export type Platform = "windows" | "mac" | "linux";

export function detectPlatform(): Platform | null {
  if (typeof navigator === "undefined") return null;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const p = `${nav.userAgentData?.platform ?? ""} ${navigator.platform ?? ""} ${navigator.userAgent}`.toLowerCase();
  // iPads say they're Macs, but Macs have no touch screen.
  if (/android|iphone|ipad|ipod/.test(p) || (p.includes("mac") && navigator.maxTouchPoints > 1)) return null;
  if (p.includes("win")) return "windows";
  if (p.includes("mac")) return "mac";
  if (p.includes("linux") || p.includes("x11")) return "linux";
  return null;
}

export const MAC_LABEL: Record<MacBuild["arch"], string> = {
  universal: "Apple silicon and Intel",
  arm64: "Apple silicon",
  x64: "Intel",
  unknown: "All Macs",
};

/** What the main button downloads. Undefined when the visitor has to choose (one .dmg per processor) or there's no file. */
export function primaryAsset(d: Downloads, platform: Platform): Asset | undefined {
  if (platform === "windows") return d.windowsExe ?? d.windowsMsi;
  if (platform === "mac") return d.mac.length === 1 ? d.mac[0].asset : undefined;
  return d.linuxAppImage ?? d.linuxDeb ?? d.linuxRpm;
}
