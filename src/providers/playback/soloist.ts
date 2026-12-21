// Bridge to the Rust Soloist provider. Safe to import outside Tauri
// (e.g. in a normal browser tab), where everything reports "not available".
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  ConnectionInfo,
  ExeCheck,
  PlaybackBackend,
  PlaybackCommand,
  PlaybackSnapshot,
  SoloistSetup,
} from "./types";

export const inTauri = isTauri();

const noop: UnlistenFn = () => {};
function on<T>(event: string, cb: (payload: T) => void): Promise<UnlistenFn> {
  return inTauri ? listen<T>(event, (e) => cb(e.payload)) : Promise.resolve(noop);
}

export type SoloistLink = "dashboard" | "docs" | "download" | "premium" | "firewall" | "exeFolder" | "webDashboard" | "webApps" | "releases";

export const soloist = {
  getSetup: () => invoke<SoloistSetup>("soloist_get_setup"),
  saveSetup: (p: { exePath?: string; deviceName?: string; autoStart?: boolean; onboardingDone?: boolean }) =>
    invoke<void>("soloist_save_setup", p),
  setApiKey: (key: string) => invoke<void>("soloist_set_api_key", { key }),
  clearApiKey: () => invoke<void>("soloist_clear_api_key"),
  rememberVolume: (volume: number) => invoke<void>("soloist_remember_volume", { volume: Math.round(volume) }),
  checkExe: (path: string) => invoke<ExeCheck>("soloist_check_exe", { path }),
  start: () => invoke<void>("soloist_start"),
  stop: () => invoke<void>("soloist_stop"),
  connection: () => invoke<ConnectionInfo>("soloist_connection"),
  snapshot: () => invoke<PlaybackSnapshot | null>("playback_snapshot"),
  open: (target: SoloistLink) => invoke<void>("soloist_open", { target }),

  onConnection: (cb: (c: ConnectionInfo) => void) => on("soloist://connection", cb),
  onSnapshot: (cb: (s: PlaybackSnapshot | null) => void) => on("playback://snapshot", cb),
  onError: (cb: (message: string) => void) => on("playback://error", cb),
};

export const soloistBackend: PlaybackBackend = {
  send: (command: PlaybackCommand) => invoke<void>("playback_command", { command }),
};
