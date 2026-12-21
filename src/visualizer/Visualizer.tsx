// The visualizer in the Extended View. Draws only while it can be seen: not when
// the window is hidden or minimized, and not once paused music has faded out.
// With "reduce motion" on it is a still picture in the cover's colors.
import { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { inTauri } from "../providers/playback/soloist";
import { BANDS, gentle } from "./levels";
import type { EchoScene, Palette } from "./scene";

type LevelMessage = { type: "levels"; bands: number[] } | { type: "unavailable" };

const FRAME_MS = 1000 / 61;
const MINIMIZED_CHECK_MS = 1500;

/** The theme's colors as they are now; Adaptive changes them with the cover. */
function readPalette(): Palette {
  const style = getComputedStyle(document.documentElement);
  const ctx = document.createElement("canvas").getContext("2d")!;
  const hex = (name: string) => {
    ctx.fillStyle = "#888888";
    ctx.fillStyle = style.getPropertyValue(name).trim();
    return /^#[0-9a-f]{6}$/i.test(ctx.fillStyle) ? ctx.fillStyle : "#888888";
  };
  const light = document.documentElement.dataset.theme === "light";
  return { colors: [hex("--accent"), hex(light ? "--accent-2" : "--orb-2"), hex("--accent-2")], light };
}

function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduce(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduce;
}

/** False while the window is hidden, covered up by the system, or minimized. */
function useOnScreen(): boolean {
  const [on, setOn] = useState(!document.hidden);
  useEffect(() => {
    let ended = false;
    let minimized = false;
    const update = () => !ended && setOn(!document.hidden && !minimized);
    document.addEventListener("visibilitychange", update);
    // Windows doesn't tell the page about being minimized (it still says "visible"),
    // and only announces a restore, so ask: when focus changes and now and then.
    const ask = () =>
      void getCurrentWindow().isMinimized().then((m) => {
        minimized = m;
        update();
      }, () => {});
    const timer = inTauri ? setInterval(ask, MINIMIZED_CHECK_MS) : undefined;
    const off = inTauri ? getCurrentWindow().onResized(ask) : null;
    if (inTauri) window.addEventListener("blur", ask);
    return () => {
      ended = true;
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("blur", ask);
      clearInterval(timer);
      void off?.then((f) => f());
    };
  }, []);
  return on;
}

export function Visualizer({ playing, live }: { playing: boolean; live: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<EchoScene | null>(null);
  const [failed, setFailed] = useState(false);
  const [heard, setHeard] = useState<boolean | null>(null);
  const [palette, setPalette] = useState(0); // counts theme changes
  const levels = useRef(new Float32Array(BANDS));
  const reduce = useReducedMotion();
  const onScreen = useOnScreen();

  useEffect(() => {
    let current: EchoScene | null = null;
    let ended = false;
    import("./scene")
      .then(({ EchoScene }) => {
        if (ended || !canvas.current) return;
        current = new EchoScene(canvas.current);
        current.setPalette(readPalette());
        setScene(current);
      })
      .catch(() => setFailed(true)); // no WebGL
    return () => {
      ended = true;
      current?.dispose();
      setScene(null);
    };
  }, []);

  // Colors follow the theme, which follows the cover.
  useEffect(() => {
    if (!scene) return;
    const watch = new MutationObserver(() => {
      scene.setPalette(readPalette());
      setPalette((n) => n + 1);
    });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-theme"] });
    return () => watch.disconnect();
  }, [scene]);

  const [size, setSize] = useState("");
  useEffect(() => {
    if (!scene || !box.current) return;
    const watch = new ResizeObserver(([e]) => {
      scene.resize(e.contentRect.width, e.contentRect.height);
      setSize(`${Math.round(e.contentRect.width)}x${Math.round(e.contentRect.height)}`);
    });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [scene]);

  // The real sound levels, only while they're used.
  const listening = !!scene && inTauri && live && playing && onScreen && !reduce;
  useEffect(() => {
    if (!listening) return;
    const channel = new Channel<LevelMessage>();
    let ended = false;
    channel.onmessage = (m) => {
      if (ended) return;
      setHeard(m.type === "levels");
      if (m.type === "levels") m.bands.forEach((b, i) => (levels.current[i] = b / 255));
    };
    invoke("visualizer_start", { levels: channel }).catch(() => setHeard(false));
    return () => {
      ended = true;
      levels.current.fill(0);
      void invoke("visualizer_stop").catch(() => {});
    };
  }, [listening]);

  const moving = !!scene && onScreen && !reduce;
  const synthetic = !live || !inTauri || heard === false;
  useEffect(() => {
    if (!scene || !moving) return;
    let request = 0;
    let last = performance.now();
    let clock = 0;
    const quiet = new Float32Array(BANDS);
    const tick = (now: number) => {
      request = requestAnimationFrame(tick);
      if (now - last < FRAME_MS - 2) return;
      const seconds = Math.min((now - last) / 1000, 0.1);
      last = now;
      clock += seconds;
      let source: Float32Array = quiet;
      if (playing && synthetic) gentle((source = levels.current), clock);
      else if (playing) source = levels.current;
      const busy = scene.frame(source, seconds);
      // Paused and faded out: nothing left to draw until something changes.
      if (!busy && !playing) cancelAnimationFrame(request);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [scene, moving, playing, synthetic, palette, size]);

  useEffect(() => {
    if (!scene || !reduce) return;
    const shape = new Float32Array(BANDS);
    gentle(shape, 2);
    scene.still(shape);
  }, [scene, reduce, palette, size]);

  return (
    <div ref={box} className={`viz ${scene ? "ready" : ""}`}>
      <canvas ref={canvas} aria-hidden="true" />
      {failed && <p className="viz-note muted">The visualizer needs WebGL, which isn't available on this computer.</p>}
      {!failed && live && playing && heard === false && !reduce && <p className="viz-note muted small">Moving on its own: live sound can't be read here.</p>}
    </div>
  );
}
