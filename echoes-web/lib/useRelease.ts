"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { detectPlatform, fetchLatestRelease, type Platform, type Release } from "./releases";
import { GITHUB_REPO } from "./site";

export type ReleaseState =
  | { status: "loading" }
  | { status: "ready"; release: Release }
  | { status: "none" } // no release published yet, or no repo configured
  | { status: "error" };

// One request per page load, shared by every component that asks.
let pending: Promise<Release | null> | null = null;

export function useLatestRelease(): ReleaseState {
  const [state, setState] = useState<ReleaseState>(() => (GITHUB_REPO ? { status: "loading" } : { status: "none" }));
  useEffect(() => {
    if (!GITHUB_REPO) return;
    let alive = true;
    pending ??= fetchLatestRelease(GITHUB_REPO);
    pending.then(
      (release) => alive && setState(release ? { status: "ready", release } : { status: "none" }),
      () => {
        pending = null;
        if (alive) setState({ status: "error" });
      },
    );
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

const noSubscribe = () => () => {};

/** The visitor's OS (null on the server and on phones and tablets). */
export function usePlatform(): Platform | null {
  return useSyncExternalStore(noSubscribe, detectPlatform, () => null);
}
