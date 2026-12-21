import { useEffect, useState } from "react";
import { positionAt, type PlaybackSnapshot } from "../providers/playback/types";

/** Live playback position, interpolated every frame while playing. */
export function usePosition(snapshot: PlaybackSnapshot): number {
  const duration = snapshot.track?.durationMs ?? 0;
  const [pos, setPos] = useState(() => positionAt(snapshot.position, duration));

  useEffect(() => {
    setPos(positionAt(snapshot.position, duration));
    if (snapshot.position.speed === 0) return;
    let frame = 0;
    const loop = () => {
      setPos(positionAt(snapshot.position, duration));
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [snapshot.position, duration]);

  return pos;
}

const TEXT_INPUT_TYPES = new Set(["", "text", "search", "email", "password", "number", "url", "tel", "date", "time"]);

/** True when a keypress there should type text rather than control the app. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") return TEXT_INPUT_TYPES.has((target as HTMLInputElement).type);
  return target.closest("[contenteditable=''], [contenteditable='true']") !== null;
}

/** Space toggles play/pause anywhere, except while typing. */
export function useSpaceToPlayPause(toggle: () => void) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.code !== "Space" && e.key !== " ") return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (isEditableTarget(e.target)) return;
      // Inside a dialog Space keeps its normal job (ticking boxes, pressing buttons).
      if (e.target instanceof Element && e.target.closest("[role='dialog']")) return;
      // Stop the page scrolling and a focused button "clicking" as well.
      e.preventDefault();
      if (!e.repeat) toggle();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);
}

export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}
