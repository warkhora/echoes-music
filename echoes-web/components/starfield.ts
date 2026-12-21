// The hero's black hole, on one 2D canvas.
//
// A hole with a tilted disk of light rests beside the headline. It follows the
// mouse, and the stars around it feel its pull: they fall in, swirl, and the
// ones that cross the edge come back somewhere else. Clicking sends out an echo
// that pushes the stars away. While the demo plays, its loudness lights it up.
//
// Kept cheap on purpose: small rectangles and short lines, no blur, nothing
// drawn while it's off screen, and fewer stars if a computer can't keep up.
import { getLevel, getTint, onTint } from "@/lib/ambient";

interface Star { x: number; y: number; vx: number; vy: number; dx: number; dy: number; size: number; alpha: number; born: number; phase: number; color: number }
/** A grain of the disk. `r` counts in radii of the hole. */
interface Grain { angle: number; r: number; spin: number; size: number; alpha: number; color: number; cx: number; cy: number; lag: number; halo: boolean }
interface Wave { x: number; y: number; t: number }

const TILT = -0.3;
const FLAT = 0.3;
const WAVE_SPEED = 620;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function rgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255] as const;
}
/** Towards white, so the stars stay light in every tint. */
const lighten = (hex: string, by: number) => `rgb(${rgb(hex).map((v) => Math.round(v + (255 - v) * by)).join(",")})`;
const fade = (hex: string, a: number) => `rgba(${rgb(hex).join(",")},${a})`;

/** `text` is the block the stars stay dim behind. Returns a function that stops everything. */
export function startStarfield(canvas: HTMLCanvasElement, text: HTMLElement | null) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const cos = Math.cos(TILT);
  const sin = Math.sin(TILT);

  let w = 0;
  let h = 0;
  let quality = 1;
  let quiet = { l: 0, t: 0, r: 0, b: 0 };
  let home = { x: 0, y: 0, r: 0 };
  let colors: string[] = [];
  const stars: Star[] = [];
  let grains: Grain[] = [];
  let waves: Wave[] = [];
  let mouse: { x: number; y: number } | null = null;
  const hole = { x: 0, y: 0, vx: 0, vy: 0, r: 0 };

  const paint = () => {
    const [a, b, c] = getTint();
    colors = ["#ffffff", lighten(a, 0.45), lighten(b, 0.35), lighten(c, 0.4)];
  };

  const newStar = (anywhere: boolean): Star => {
    const depth = Math.random() ** 2; // most are far away: small, faint and slow
    return {
      x: rand(0, w), y: anywhere ? rand(0, h) : Math.random() < 0.5 ? rand(0, h * 0.15) : rand(h * 0.7, h),
      vx: 0, vy: 0, dx: rand(-5, -1.5) * (0.4 + depth), dy: rand(-1.4, 1.4) * (0.4 + depth),
      size: 0.7 + depth * 1.5, alpha: 0.25 + depth * 0.65, born: anywhere ? 1 : 0, phase: rand(0, 6.28),
      color: Math.random() < 0.62 ? 0 : 1 + Math.floor(Math.random() * 3),
    };
  };
  const newGrain = (): Grain => {
    const halo = Math.random() < 0.2; // light bent over the top of the hole
    const r = halo ? rand(1.1, 1.36) : 1.5 + Math.random() ** 1.7 * 3.6;
    return {
      angle: rand(0, 6.283), r, halo, spin: 2.1 / r ** 1.5, size: rand(0.8, halo ? 1.5 : 2.3), alpha: rand(0.4, 1) * (halo ? 0.8 : 1 - (r - 1.5) / 4.4),
      color: r < 2 ? (Math.random() < 0.6 ? 0 : 1) : 1 + Math.floor(Math.random() * 3), cx: hole.x, cy: hole.y, lag: 15 - (r - 1) * 2.3,
    };
  };
  const populate = () => {
    const want = Math.round(clamp((w * h) / 3400, 90, 380) * quality);
    const wantGrains = Math.round((w < 768 ? 320 : 980) * quality);
    while (stars.length < want) stars.push(newStar(true));
    while (grains.length < wantGrains) grains.push(newGrain());
    stars.length = want;
    grains.length = wantGrains;
    // Drawn color by color: changing the fill is what costs.
    stars.sort((a, b) => a.color - b.color);
    grains.sort((a, b) => a.color - b.color);
  };

  const measure = () => {
    const box = canvas.getBoundingClientRect();
    const first = w === 0;
    w = box.width;
    h = box.height;
    const dpr = Math.min(window.devicePixelRatio || 1, quality < 1 ? 1 : 1.75);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const t = text?.getBoundingClientRect();
    quiet = t ? { l: t.left - box.left, t: t.top - box.top, r: t.right - box.left, b: t.bottom - box.top } : { l: 0, t: 0, r: 0, b: 0 };
    home = w < 1024 ? { x: w * 0.82, y: Math.max(120, quiet.t - 6), r: 20 } : { x: clamp(w * 0.77, quiet.r + 60, w - 240), y: h * 0.44, r: clamp(w * 0.043, 46, 72) };
    if (first) {
      Object.assign(hole, home);
      grains = [];
    }
    populate();
  };

  /** 1 in open space, down to 0.22 behind the headline and the text. */
  const calm = (x: number, y: number) => {
    const dx = Math.max(quiet.l - x, 0, x - quiet.r);
    const dy = Math.max(quiet.t - y, 0, y - quiet.b);
    return 0.22 + 0.78 * clamp(Math.hypot(dx, dy) / 90, 0, 1);
  };

  const step = (dt: number) => {
    // The hole is on a soft spring, so it trails the mouse a little.
    const target = mouse ? { ...mouse, r: 19 } : home;
    const pull = mouse ? 46 : 14;
    hole.vx += ((target.x - hole.x) * pull - hole.vx * 2 * Math.sqrt(pull)) * dt;
    hole.vy += ((target.y - hole.y) * pull - hole.vy * 2 * Math.sqrt(pull)) * dt;
    hole.x += hole.vx * dt;
    hole.y += hole.vy * dt;
    hole.r += (target.r - hole.r) * (1 - Math.exp(-dt * 5));

    const reach = clamp(hole.r * 9, 210, 440);
    const settle = 1 - Math.exp(-dt * 1.1);
    for (const s of stars) {
      const dx = hole.x - s.x;
      const dy = hole.y - s.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < reach) {
        const f = (1 - d / reach) ** 2;
        const inward = 330 * f * dt;
        const around = 430 * f * dt;
        s.vx += (dx / d) * inward + (dy / d) * around;
        s.vy += (dy / d) * inward - (dx / d) * around;
      }
      for (const wave of waves) {
        const ex = s.x - wave.x;
        const ey = s.y - wave.y;
        const e = Math.hypot(ex, ey) || 1;
        if (Math.abs(e - wave.t * WAVE_SPEED) < 26) {
          const push = 2600 * dt * (1 - wave.t / 1.5);
          s.vx += (ex / e) * push;
          s.vy += (ey / e) * push;
        }
      }
      s.vx -= s.vx * settle;
      s.vy -= s.vy * settle;
      s.x += (s.vx + s.dx) * dt;
      s.y += (s.vy + s.dy) * dt;
      s.born = Math.min(1, s.born + dt * 0.8);
      if (d < hole.r * 1.05) Object.assign(s, newStar(false), { color: s.color });
      else if (s.x < -20) s.x = w + 18;
      else if (s.x > w + 20) s.x = -18;
      if (s.y < -20) s.y = h + 18;
      else if (s.y > h + 20) s.y = -18;
    }
    for (const g of grains) {
      g.angle += g.spin * dt * (1 + getLevel() * 0.8);
      const k = 1 - Math.exp(-dt * g.lag);
      g.cx += (hole.x - g.cx) * k;
      g.cy += (hole.y - g.cy) * k;
    }
    waves = waves.filter((wave) => (wave.t += dt) < 1.5);
  };

  /** The disk's glow: a ring of light seen from the side, one half at a time. */
  const drawDisk = (behind: boolean, light: number) => {
    const [c1, c2] = getTint();
    const r = hole.r * (4.6 + getLevel());
    // It trails the hole like the grains do.
    const speed = Math.hypot(hole.vx, hole.vy) || 1;
    const behindBy = Math.min(speed * 0.05, hole.r * 0.55);
    const x = hole.x - (hole.vx / speed) * behindBy;
    const y = hole.y - (hole.vy / speed) * behindBy;
    const g = ctx.createRadialGradient(0, 0, hole.r * 1.3, 0, 0, r);
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(0.07, "rgba(255,244,235,0.85)");
    g.addColorStop(0.2, fade(c1, 0.6));
    g.addColorStop(0.5, fade(c2, 0.2));
    g.addColorStop(1, fade(c2, 0));
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(TILT);
    ctx.scale(1, FLAT);
    ctx.globalAlpha = light * 0.68;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, behind ? Math.PI : 0, behind ? Math.PI * 2 : Math.PI);
    ctx.fill();
    ctx.restore();
  };

  const drawGrains = (behind: boolean, light: number) => {
    let color = -1;
    for (const g of grains) {
      const s = Math.sin(g.angle);
      const isBehind = g.halo || s < 0;
      if (isBehind !== behind) continue;
      const c = Math.cos(g.angle);
      const r = g.r * hole.r;
      const lx = c * r;
      const ly = s * r * (g.halo ? 1 : FLAT);
      const x = g.cx + (g.halo ? lx : lx * cos - ly * sin);
      const y = g.cy + (g.halo ? ly : lx * sin + ly * cos);
      if (g.color !== color) ctx.fillStyle = colors[(color = g.color)];
      // The side turning towards you is brighter, as in the real thing.
      ctx.globalAlpha = Math.min(1, g.alpha * light * (0.72 - 0.42 * c));
      ctx.fillRect(x, y, g.size, g.size);
    }
  };

  const draw = (now: number) => {
    const [c1, c2] = getTint();
    const level = getLevel();
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = "lighter";

    let color = -1;
    for (const s of stars) {
      if (s.color !== color) {
        ctx.fillStyle = colors[(color = s.color)];
        ctx.strokeStyle = colors[color];
      }
      const speed = Math.hypot(s.vx, s.vy);
      ctx.globalAlpha = clamp(s.alpha * s.born * (0.8 + 0.2 * Math.sin(now * 0.0012 + s.phase) + level * 0.5 + speed * 0.002) * calm(s.x, s.y), 0, 1);
      if (speed > 26) {
        ctx.lineWidth = s.size;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x - s.vx * 0.055, s.y - s.vy * 0.055);
        ctx.stroke();
      } else ctx.fillRect(s.x, s.y, s.size, s.size);
    }

    const light = calm(hole.x, hole.y);
    const glow = hole.r * (5.4 + level * 1.6);
    const g = ctx.createRadialGradient(hole.x, hole.y, hole.r * 0.9, hole.x, hole.y, glow);
    g.addColorStop(0, fade(c1, 0.42 + level * 0.25));
    g.addColorStop(0.35, fade(c2, 0.1 + level * 0.08));
    g.addColorStop(1, fade(c1, 0));
    ctx.globalAlpha = light;
    ctx.fillStyle = g;
    ctx.fillRect(hole.x - glow, hole.y - glow, glow * 2, glow * 2);

    drawDisk(true, light);
    drawGrains(true, light);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#05060a";
    ctx.beginPath();
    ctx.arc(hole.x, hole.y, hole.r, 0, 6.2832);
    ctx.fill();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineWidth = hole.r * 0.16;
    ctx.strokeStyle = colors[1];
    ctx.globalAlpha = light * 0.22;
    ctx.beginPath();
    ctx.arc(hole.x, hole.y, hole.r * 1.09, 0, 6.2832);
    ctx.stroke();
    ctx.lineWidth = Math.max(1, hole.r * 0.022);
    ctx.strokeStyle = colors[0];
    ctx.globalAlpha = light * 0.7;
    ctx.beginPath();
    ctx.arc(hole.x, hole.y, hole.r * 1.03, 0, 6.2832);
    ctx.stroke();
    drawDisk(false, light);
    drawGrains(false, light);

    // Echoes: three arcs, like the ones in the app's icon.
    ctx.strokeStyle = colors[1];
    for (const wave of waves) {
      for (let i = 0; i < 3; i++) {
        const t = wave.t - i * 0.07;
        if (t <= 0) continue;
        ctx.globalAlpha = Math.max(0, 0.34 * (1 - t / 1.2) * (1 - i * 0.28));
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(wave.x, wave.y, t * WAVE_SPEED, 0, 6.2832);
        ctx.stroke();
      }
    }
  };

  let frame = 0;
  let last = 0;
  let visible = true;
  let slow = 0;
  const loop = (now: number) => {
    const ms = last ? now - last : 16;
    last = now;
    // Can't keep up for a second or so: fewer stars, once or twice.
    slow = ms > 24 && ms < 200 ? slow + 1 : Math.max(0, slow - 0.5);
    if (slow > 45 && quality > 0.4) {
      quality *= 0.6;
      slow = 0;
      measure();
    }
    step(Math.min(ms, 34) / 1000);
    draw(now);
    frame = requestAnimationFrame(loop);
  };
  const update = () => {
    cancelAnimationFrame(frame);
    last = 0;
    if (still.matches) draw(0);
    else if (visible) frame = requestAnimationFrame(loop);
  };

  const at = (e: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    const p = { x: e.clientX - box.left, y: e.clientY - box.top };
    return p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h ? p : null;
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== "touch") mouse = visible && !(e.target as Element | null)?.closest?.(".demo-frame") ? at(e) : null;
  };
  const onLeave = () => (mouse = null);
  const onDown = (e: PointerEvent) => {
    if (!visible || still.matches || (e.target as Element | null)?.closest?.("a, button, .demo-frame, .nav, .dl-menu")) return;
    const p = at(e);
    if (p) waves = [...waves.slice(-3), { ...p, t: 0 }];
  };

  paint();
  measure();
  update();
  const resize = new ResizeObserver(() => {
    measure();
    if (still.matches) draw(0);
  });
  resize.observe(canvas);
  if (text) resize.observe(text);
  const seen = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (!visible) mouse = null;
    update();
  });
  seen.observe(canvas);
  const offTint = onTint(() => {
    paint();
    if (still.matches) draw(0);
  });
  still.addEventListener("change", update);
  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pointerdown", onDown, { passive: true });
  document.documentElement.addEventListener("pointerleave", onLeave);
  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    seen.disconnect();
    offTint();
    still.removeEventListener("change", update);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerdown", onDown);
    document.documentElement.removeEventListener("pointerleave", onLeave);
  };
}
