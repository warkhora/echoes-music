// The page's side of src-tauri/src/updater.rs, which does the checking,
// remembering and installing.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { inTauri } from "../providers/playback/soloist";

export interface UpdateState {
  phase: "off" | "current" | "available" | "downloading" | "waiting" | "installing";
  current: string;
  version: string | null;
  notes: string;
  progress: number | null;
  /** After "Later": when it installs by itself (Unix ms). */
  installAt: number | null;
  quiet: boolean;
  error: string | null;
}

export const updater = {
  state: () => invoke<UpdateState>("updater_state"),
  check: () => invoke<UpdateState>("updater_check"),
  install: () => invoke<void>("updater_install"),
  later: () => invoke<void>("updater_later"),
};

export function useUpdate(): UpdateState | null {
  const [state, setState] = useState<UpdateState | null>(null);
  useEffect(() => {
    if (!inTauri) return;
    let ended = false;
    const off = listen<UpdateState>("updater://state", (e) => setState(e.payload));
    // Anything that happened before the page was ready.
    void off.then(() => updater.state()).then((s) => !ended && setState(s)).catch(() => {});
    return () => {
      ended = true;
      void off.then((f) => f());
    };
  }, []);
  return state;
}
