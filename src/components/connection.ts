import type { ConnectionInfo } from "../providers/playback/types";

export type Tone = "ok" | "warn" | "busy" | "bad" | "off";

export interface StatusView {
  tone: Tone;
  label: string;
  detail: string;
  action?: "setup" | "start" | "pair" | "activate" | "update" | "details";
  actionLabel?: string;
}

/** One description of the Soloist connection, shared by the sidebar and onboarding. */
export function describeConnection(c: ConnectionInfo | null, inTauri: boolean): StatusView {
  if (!inTauri) return { tone: "off", label: "Demo mode", detail: "Open the desktop app to connect Soloist." };
  if (!c) return { tone: "busy", label: "Checking…", detail: "" };
  switch (c.phase) {
    case "stopped":
      return { tone: "off", label: "Soloist is off", detail: "Showing demo music (no sound).", action: "start", actionLabel: "Start" };
    case "notConfigured":
      return { tone: "warn", label: "Set up Soloist", detail: c.message ?? "", action: "setup", actionLabel: "Set up" };
    case "starting":
      return { tone: "busy", label: "Starting Soloist…", detail: "" };
    case "connecting":
      return { tone: "busy", label: "Connecting…", detail: c.message ?? "" };
    case "connected":
      if (!c.loggedIn)
        return { tone: "warn", label: "Waiting for pairing", detail: `Pick "${c.deviceName || "Echoes Music"}" in Spotify.`, action: "pair", actionLabel: "How to pair" };
      if (!c.isActive)
        return { tone: "ok", label: "Soloist connected", detail: `${c.deviceName} · not the active device`, action: "activate", actionLabel: "Play here" };
      return { tone: "ok", label: "Soloist connected", detail: c.deviceName };
    case "expired":
      return { tone: "bad", label: "Soloist build expired", detail: "Builds last 90 days.", action: "update", actionLabel: "Update" };
    case "error":
      return { tone: "bad", label: "Soloist stopped", detail: c.message ?? "", action: "details", actionLabel: "Details" };
  }
}
