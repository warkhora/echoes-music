// Applies the Appearance settings as CSS variables on <html>.
//
// - Soft Dark (deep charcoal) and soft Light (warm off-white) palettes.
// - Custom: a 1–4 color gradient behind translucent panels; text goes light
//   or dark to suit how bright the gradient is.
// - Adaptive: the panels keep their Light or Dark colors; the background
//   around them gets a 10% tint of the playing song's cover color, and buttons
//   take the cover's accent. Both glide to the next song (the variables are
//   registered with @property in styles.css, so they transition).
// - Blur off: no frosted glass anywhere (cheaper on older PCs, too).
import { useEffect, useState } from "react";
import type { Appearance } from "./ui";

type Base = "dark" | "light";

const PALETTES: Record<Base, Record<string, string>> = {
  dark: {
    "--bg": "#131418",
    "--surface-1": "#1a1b21",
    "--surface-2": "#202128",
    "--surface-3": "#282a33",
    "--surface-hover": "#2f313b",
    "--surface-top": "#1f1f29",
    "--line": "rgba(255, 255, 255, 0.07)",
    "--line-strong": "rgba(255, 255, 255, 0.12)",
    "--text": "#eceef3",
    "--text-2": "#a6a9b6",
    "--text-3": "#717480",
    "--ink": "#131418",
    "--shade": "0, 0, 0",
  },
  light: {
    "--bg": "#ebe8e3",
    "--surface-1": "#f7f5f1",
    "--surface-2": "#efece7",
    "--surface-3": "#e5e2dc",
    "--surface-hover": "#dcd8d1",
    "--surface-top": "#f1ede6",
    "--line": "rgba(30, 28, 24, 0.08)",
    "--line-strong": "rgba(30, 28, 24, 0.14)",
    "--text": "#1e1f24",
    "--text-2": "#585b66",
    "--text-3": "#8a8c95",
    "--ink": "#f7f5f1",
    "--shade": "70, 60, 45",
  },
};

export const DEFAULT_ACCENT: Record<Base, string> = { dark: "#8d6cff", light: "#6a48e8" };

// ---------- Color helpers ----------

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");

/** Relative luminance (0 = black, 1 = white). */
export function luminance([r, g, b]: [number, number, number]) {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function rgbToHsl([r, g, b]: [number, number, number]): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h * 60, s, l];
}

function hslToHex(h: number, s: number, l: number) {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex(f(0) * 255, f(8) * 255, f(4) * 255);
}

/** Light or dark text for a custom gradient, from how bright its colors are. */
export function baseFor(colors: string[]): Base {
  const avg = colors.reduce((sum, c) => sum + luminance(hexToRgb(c)), 0) / Math.max(1, colors.length);
  return avg > 0.4 ? "light" : "dark";
}

/** An accent that reads well on the base: same hue, lightness kept in range. */
export function tuneAccent(hex: string, base: Base) {
  const [h, s, l] = rgbToHsl(hexToRgb(hex));
  const sat = Math.max(0.45, Math.min(0.9, s));
  const light = base === "dark" ? Math.max(0.58, Math.min(0.72, l)) : Math.max(0.36, Math.min(0.48, l));
  return { accent: hslToHex(h, sat, light), accent2: hslToHex(h, sat, base === "dark" ? Math.min(0.82, light + 0.12) : Math.max(0.28, light - 0.08)) };
}

/**
 * The cover's accent: the most common clearly colored hue (not grays, not
 * near-black or near-white), weighted toward vivid pixels. `pixels` is RGBA.
 */
export function pickAccent(pixels: ArrayLike<number>): string | null {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 200) continue;
    const rgb: [number, number, number] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const [h, s, l] = rgbToHsl(rgb);
    if (s < 0.25 || l < 0.12 || l > 0.9) continue;
    const key = Math.round(h / 20) % 18;
    const weight = s * (1 - Math.abs(l - 0.5));
    const bucket = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bucket.n += weight;
    bucket.r += rgb[0] * weight;
    bucket.g += rgb[1] * weight;
    bucket.b += rgb[2] * weight;
    buckets.set(key, bucket);
  }
  let best: { n: number; r: number; g: number; b: number } | null = null;
  for (const b of buckets.values()) if (!best || b.n > best.n) best = b;
  if (!best || best.n < 1) return null;
  return toHex(best.r / best.n, best.g / best.n, best.b / best.n);
}

/** Reads a cover (scaled down) and picks its accent. Spotify's image host allows this (CORS). */
export function accentFromImage(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      try {
        const size = 40;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, size, size);
        resolve(pickAccent(ctx.getImageData(0, 0, size, size).data));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// ---------- Applying ----------

/** Sets the theme on <html>. `coverAccent` is the adaptive color (or null). */
export function applyTheme(a: Appearance, coverAccent: string | null) {
  const root = document.documentElement;
  const base: Base = a.preset === "custom" ? baseFor(a.colors) : a.preset;
  for (const [k, v] of Object.entries(PALETTES[base])) root.style.setProperty(k, v);
  const cover = a.adaptive && coverAccent ? coverAccent : DEFAULT_ACCENT[base];
  const { accent, accent2 } = tuneAccent(cover, base);
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--accent-2", accent2);
  // The cover's own color, for the 10% tint behind the panels.
  root.style.setProperty("--cover", cover);
  const colors = a.colors.length === 1 ? [a.colors[0], a.colors[0]] : a.colors;
  root.style.setProperty("--app-bg", a.preset === "custom" ? `linear-gradient(${a.angle}deg, ${colors.join(", ")})` : "var(--bg)");
  root.style.colorScheme = base;
  root.dataset.theme = base;
  root.classList.toggle("theme-custom", a.preset === "custom");
  root.classList.toggle("theme-adaptive", a.adaptive);
  root.classList.toggle("no-blur", !a.blur);
}

/** Keeps the theme applied, following the cover when Adaptive is on. */
export function useTheme(a: Appearance, coverUrl: string | null) {
  const [coverAccent, setCoverAccent] = useState<string | null>(null);
  useEffect(() => {
    if (!a.adaptive || !coverUrl) return setCoverAccent(null);
    let alive = true;
    void accentFromImage(coverUrl).then((c) => alive && setCoverAccent(c));
    return () => {
      alive = false;
    };
  }, [a.adaptive, coverUrl]);
  useEffect(() => applyTheme(a, coverAccent), [a, coverAccent]);
}
