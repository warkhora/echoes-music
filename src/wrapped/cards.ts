// The pictures you can share from Echoes Wrapped, drawn in the colors the app
// is using right now (the playing song's cover colors when Adaptive is on).
import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "../providers/playback/soloist";
import type { Wrapped } from "../providers/metadata/types";
import { count, listened } from "./format";

export type CardKind = "summary" | "artists" | "songs";
export const CARD = { width: 1080, height: 1350 };
const FONT = 'Inter, "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
const PAD = 84;

function loadImage(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

const themeColor = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

type Ctx = CanvasRenderingContext2D;

function background(c: Ctx, cx: number, cy: number) {
  const { width: W, height: H } = CARD;
  c.fillStyle = "#101116";
  c.fillRect(0, 0, W, H);
  const glow = (color: string, x: number, y: number, r: number, alpha: number) => {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, "transparent");
    c.globalAlpha = alpha;
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
  };
  glow(themeColor("--orb-1") || "#8d6cff", cx, cy, 900, 0.75);
  glow(themeColor("--orb-2") || "#c06cff", W, H * 0.1, 700, 0.4);
  glow(themeColor("--orb-3") || "#6c8dff", 0, H, 800, 0.4);
  // White words stay readable on any cover's colors.
  c.globalAlpha = 1;
  const shade = c.createLinearGradient(0, H * 0.3, 0, H);
  shade.addColorStop(0, "rgba(12, 13, 17, 0.12)");
  shade.addColorStop(1, "rgba(12, 13, 17, 0.72)");
  c.fillStyle = shade;
  c.fillRect(0, 0, W, H);
  // Echoes, going out from the picture.
  c.strokeStyle = "#fff";
  for (let i = 0; i < 6; i++) {
    c.globalAlpha = 0.26 - i * 0.04;
    c.lineWidth = 3;
    c.beginPath();
    c.arc(cx, cy, 250 + i * 74, 0, Math.PI * 2);
    c.stroke();
  }
  c.globalAlpha = 1;
}

function text(c: Ctx, s: string, x: number, y: number, size: number, weight: number, max: number, alpha = 1) {
  c.font = `${weight} ${size}px ${FONT}`;
  c.fillStyle = `rgba(255, 255, 255, ${alpha})`;
  let shown = s;
  while (shown.length > 1 && c.measureText(shown).width > max) shown = `${shown.replace(/…$/, "").slice(0, -1).trimEnd()}…`;
  c.fillText(shown, x, y);
}

function picture(c: Ctx, img: HTMLImageElement | null, cx: number, cy: number, size: number, round: boolean, letter: string) {
  c.save();
  c.beginPath();
  if (round) c.arc(cx, cy, size / 2, 0, Math.PI * 2);
  else c.roundRect(cx - size / 2, cy - size / 2, size, size, size * 0.09);
  c.clip();
  if (img) {
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    c.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, cx - size / 2, cy - size / 2, size, size);
  } else {
    c.fillStyle = "rgba(255, 255, 255, 0.16)";
    c.fillRect(cx - size / 2, cy - size / 2, size, size);
    c.textAlign = "center";
    text(c, letter.slice(0, 1).toUpperCase(), cx, cy + size * 0.13, size * 0.38, 700, size);
    c.textAlign = "left";
  }
  c.restore();
}

/** Spotify's covers come in 64, 300 and 640 px; a big picture wants the big one. */
const larger = (url: string | null) => url?.replace(/ab67616d0000(4851|1e02)/, "ab67616d0000b273") ?? null;

export async function drawCard(canvas: HTMLCanvasElement, kind: CardKind, w: Wrapped, period: string) {
  const { width: W, height: H } = CARD;
  const [artist, song] = [w.topArtists[0], w.topSongs[0]];
  const image = await loadImage(larger(kind === "songs" ? song?.track.image ?? null : artist?.image ?? song?.track.image ?? null));
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d");
  if (!c) return;
  const cy = kind === "summary" ? 400 : 372;
  background(c, W / 2, cy);
  const letter = (kind === "songs" ? song?.track.title : artist?.name) ?? "♪";
  picture(c, image, W / 2, cy, 380, kind !== "songs", letter);

  const max = W - PAD * 2;
  if (kind === "summary") {
    text(c, listened(w.listeningMs), PAD, 822, 124, 800, max);
    text(c, `of music, ${count(w.plays, "play")}`, PAD, 884, 40, 500, max, 0.82);
    const pair = (label: string, value: string, x: number, y: number) => {
      text(c, label, x, y, 30, 500, max / 2 - 20, 0.72);
      text(c, value, x, y + 48, 42, 700, max / 2 - 20);
    };
    const right = PAD + max / 2 + 10;
    pair("Top artist", artist?.name ?? "None yet", PAD, 990);
    pair("Top song", song?.track.title ?? "None yet", right, 990);
    pair("Longest streak", count(w.longestStreak.days, "day"), PAD, 1110);
    pair("Different songs", w.songs.toLocaleString(), right, 1110);
  } else {
    const rows = kind === "artists" ? w.topArtists.map((a) => ({ name: a.name, plays: a.plays })) : w.topSongs.map((s) => ({ name: s.track.title, by: s.track.artists.map((a) => a.name).join(", "), plays: s.plays }));
    text(c, kind === "artists" ? "My top artists" : "My top songs", PAD, 742, 68, 800, max);
    rows.slice(0, 5).forEach((r, i) => {
      const y = 832 + i * 86;
      text(c, String(i + 1), PAD, y, 44, 700, 60, 0.62);
      const plays = count(r.plays, "play");
      c.font = `500 32px ${FONT}`;
      const room = max - 70 - c.measureText(plays).width - 30;
      const by = "by" in r ? String(r.by ?? "") : "";
      text(c, r.name, PAD + 70, by ? y - 10 : y, by ? 40 : 46, 700, room);
      if (by) text(c, by, PAD + 70, y + 26, 28, 500, room, 0.72);
      c.textAlign = "right";
      text(c, plays, W - PAD, y, 32, 500, 260, 0.82);
      c.textAlign = "left";
    });
  }
  text(c, "Echoes Wrapped", PAD, H - 66, 34, 700, max / 2);
  c.textAlign = "right";
  text(c, period, W - PAD, H - 66, 34, 500, max / 2, 0.8);
  c.textAlign = "left";
}

const toBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The picture couldn't be made."))), "image/png"));

/** Asks where to save the picture; false when you cancel. */
export async function saveCard(canvas: HTMLCanvasElement, name: string): Promise<boolean> {
  const file = `${name.replace(/[^\p{L}\p{N} -]+/gu, "-")}.png`;
  if (inTauri) return invoke<boolean>("save_picture", { name: file, data: canvas.toDataURL("image/png").split(",")[1] });
  const url = URL.createObjectURL(await toBlob(canvas));
  Object.assign(document.createElement("a"), { href: url, download: file }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

export const copyCard = (canvas: HTMLCanvasElement) => navigator.clipboard.write([new ClipboardItem({ "image/png": toBlob(canvas) })]);
