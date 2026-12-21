"use client";

import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { compareVersions, detectPlatform, fetchReleases, latestOf, type Platform, type Release } from "./releases";
import { GITHUB_REPO } from "./site";

interface Releases {
  releases: Release[];
  latest: Release | null;
  /** True once GitHub couldn't be reached and there's nothing to show. */
  failed: boolean;
}

const Context = createContext<Releases>({ releases: [], latest: null, failed: false });

const CACHE_KEY = "echoes.releases.v2";
const CACHE_MS = 10 * 60 * 1000;

async function refresh(): Promise<Release[]> {
  try {
    const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) ?? "null") as { at: number; repo: string; releases: Release[] } | null;
    if (cached && cached.repo === GITHUB_REPO && Date.now() - cached.at < CACHE_MS) return cached.releases;
  } catch {
    // a broken cache entry, or no storage
  }
  const releases = await fetchReleases(GITHUB_REPO);
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), repo: GITHUB_REPO, releases }));
  } catch {
    // private mode or full storage
  }
  return releases;
}

/** Starts with what the server knew, then asks GitHub once for anything newer. */
export function ReleaseProvider({ initial, children }: { initial: Release[]; children: ReactNode }) {
  const [releases, setReleases] = useState(initial);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!GITHUB_REPO) return;
    let alive = true;
    refresh().then(
      (list) => alive && list.length > 0 && setReleases(list),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, []);
  const value = useMemo(() => ({ releases, latest: latestOf(releases), failed: failed && releases.length === 0 }), [releases, failed]);
  return <Context value={value}>{children}</Context>;
}

export const useReleases = () => useContext(Context);

/** Whether the version people can download already has something that arrives in `version`. */
export function useReleased(version: string) {
  const { latest } = useReleases();
  return !!latest && compareVersions(latest.version, version) >= 0;
}

const noSubscribe = () => () => {};

/** The visitor's OS (null on the server and on phones and tablets). */
export function usePlatform(): Platform | null {
  return useSyncExternalStore(noSubscribe, detectPlatform, () => null);
}
