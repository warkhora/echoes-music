import { cacheLife } from "next/cache";
import { fetchReleases, type Release } from "./releases";
import { GITHUB_REPO } from "./site";

/**
 * The releases, for the server-rendered page. Refreshed in the background about
 * every ten minutes, so a new tag shows up without a new deployment. If GitHub
 * can't be reached it returns none (never an error, which would fail the build):
 * the visitor's browser then asks GitHub itself.
 */
export async function getReleases(): Promise<Release[]> {
  "use cache";
  if (!GITHUB_REPO) {
    cacheLife("max");
    return [];
  }
  try {
    const releases = await fetchReleases(GITHUB_REPO, { signal: AbortSignal.timeout(8000) });
    cacheLife({ stale: 300, revalidate: 600, expire: 86400 });
    return releases;
  } catch {
    cacheLife({ stale: 300, revalidate: 60, expire: 3600 });
    return [];
  }
}
