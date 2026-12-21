import type { Track } from "../providers/playback/types";

/** Squircle album art with a soft placeholder when there's no image. */
export function Cover({ track, src, size = "md", alt }: { track?: Track | null; src?: string | null; size?: "xs" | "sm" | "md" | "lg" | "xl"; alt?: string }) {
  const url = src ?? (size === "lg" || size === "xl" ? track?.coverLarge : track?.coverSmall) ?? null;
  return (
    <div className={`cover sq cover-${size}`}>
      {url ? <img src={url} alt={alt ?? track?.album?.name ?? ""} draggable={false} /> : <div className="cover-empty" />}
    </div>
  );
}

export const artistNames = (t: Track | null | undefined) => t?.artists.map((a) => a.name).join(", ") ?? "";
