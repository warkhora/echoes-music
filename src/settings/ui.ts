// Look and feel: theme, blur, adaptive color, and how lyrics light up.
//
// Kept on this PC per profile (works offline and without an account), and
// mirrored to Firestore at users/{uid}/settings/ui when signed in, so the
// look follows you to other PCs. Newest change wins.
import { useEffect, useSyncExternalStore } from "react";
import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "../lib/firebase";
import type { LyricsStyle } from "../components/lyricsTiming";

export type Preset = "dark" | "light" | "custom";

export interface Appearance {
  preset: Preset;
  /** Custom gradient: 1–4 colors ("#rrggbb") and its angle in degrees. */
  colors: string[];
  angle: number;
  /** Frosted-glass blur behind panels, the player bar and dialogs. */
  blur: boolean;
  /** Take the accent color from the playing song's cover. */
  adaptive: boolean;
}

export interface UiSettings {
  appearance: Appearance;
  lyricsStyle: LyricsStyle;
  updatedAt: number;
}

export const MAX_COLORS = 4;
export const DEFAULT_UI: UiSettings = {
  appearance: { preset: "dark", colors: ["#3a2a7a", "#0f3b4a"], angle: 135, blur: true, adaptive: false },
  lyricsStyle: "words",
  updatedAt: 0,
};

const STORAGE_PREFIX = "echoes.ui.v1:";
const HEX = /^#[0-9a-f]{6}$/i;

/** Anything read from storage or Firestore, made safe to use. */
export function sanitize(raw: unknown): UiSettings {
  const r = (raw ?? {}) as Partial<UiSettings> & { appearance?: Partial<Appearance> };
  const a: Partial<Record<keyof Appearance, unknown>> = r.appearance ?? {};
  const colors = Array.isArray(a.colors) ? a.colors.filter((c: unknown): c is string => typeof c === "string" && HEX.test(c)).slice(0, MAX_COLORS) : [];
  return {
    appearance: {
      preset: a.preset === "light" || a.preset === "custom" ? a.preset : "dark",
      colors: colors.length ? colors : DEFAULT_UI.appearance.colors,
      angle: typeof a.angle === "number" && Number.isFinite(a.angle) ? Math.round(((a.angle % 360) + 360) % 360) : DEFAULT_UI.appearance.angle,
      blur: typeof a.blur === "boolean" ? a.blur : true,
      adaptive: a.adaptive === true,
    },
    lyricsStyle: r.lyricsStyle === "line" ? "line" : "words",
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : 0,
  };
}

// ---------- Store ----------

let profile = "local";
let current: UiSettings = load(profile);
const subscribers = new Set<() => void>();
let pushToCloud: ((s: UiSettings) => void) | null = null;

function load(id: string): UiSettings {
  try {
    return sanitize(JSON.parse(localStorage.getItem(STORAGE_PREFIX + id) ?? "null"));
  } catch {
    return DEFAULT_UI;
  }
}

function commit(next: UiSettings, fromCloud = false) {
  current = next;
  try {
    localStorage.setItem(STORAGE_PREFIX + profile, JSON.stringify(next));
  } catch {
    // Full storage: still applied for this session.
  }
  subscribers.forEach((f) => f());
  if (!fromCloud) pushToCloud?.(next);
}

/** Changes settings (and syncs them, when signed in). */
export function updateUi(change: Partial<Omit<UiSettings, "appearance">> & { appearance?: Partial<Appearance> }) {
  commit(sanitize({ ...current, ...change, appearance: { ...current.appearance, ...change.appearance }, updatedAt: Date.now() }));
}

export function useUiSettings(): UiSettings {
  return useSyncExternalStore(
    (f) => {
      subscribers.add(f);
      return () => void subscribers.delete(f);
    },
    () => current,
  );
}

/** Loads this profile's settings, and keeps them in step with Firestore while signed in. */
export function useUiSettingsSync(profileId: string | null, uid: string | null) {
  useEffect(() => {
    const id = profileId ?? "local";
    if (id !== profile) {
      profile = id;
      current = load(id);
      subscribers.forEach((f) => f());
    }
    if (!uid) return;
    const ref = doc(db, "users", uid, "settings", "ui");
    let timer: ReturnType<typeof setTimeout> | undefined;
    pushToCloud = (s) => {
      clearTimeout(timer);
      // A slider sends many changes; upload the last one.
      timer = setTimeout(() => void setDoc(ref, s).catch(() => {}), 800);
    };
    const stop = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          if (current.updatedAt > 0) pushToCloud?.(current);
          return;
        }
        const remote = sanitize(snap.data());
        if (remote.updatedAt > current.updatedAt) commit(remote, true);
        else if (remote.updatedAt < current.updatedAt) pushToCloud?.(current);
      },
      // Not allowed (rules not deployed yet) or offline: this PC's copy still works.
      () => {},
    );
    return () => {
      stop();
      clearTimeout(timer);
      pushToCloud = null;
    };
  }, [profileId, uid]);
}
