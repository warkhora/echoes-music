// Album cover that comes alive when Apple Music has an animated version.
// The static cover always shows first; the video (HLS, played with hls.js,
// or natively where the webview supports HLS) fades in over it once it plays,
// and anything that goes wrong simply leaves the static cover.
import { useEffect, useRef, useState } from "react";
import { metadata, useMetadata } from "../providers/metadata";
import type { Track } from "../providers/playback/types";
import { Cover } from "./Cover";

export function useMotionCover(artist: string | null | undefined, album: string | null | undefined) {
  const key = artist && album ? `motion:${artist}|${album}` : null;
  return useMetadata<string | null>(key, () => metadata.motionCover(artist!, album!)).data ?? null;
}

/** Safari/WebKit (the macOS app) plays HLS itself, HEVC included. Chromium
 *  (WebView2 on Windows) says it can too, but hls.js picks a rendition the
 *  PC can decode, so it's used there. */
const isWebKit = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg\//.test(navigator.userAgent);

function MotionVideo({ src, onPlaying, onFail }: { src: string; onPlaying: () => void; onFail: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  // Callbacks change every render; the player shouldn't restart for that.
  const fail = useRef(onFail);
  fail.current = onFail;
  useEffect(() => {
    const onFail = () => fail.current();
    const video = ref.current;
    if (!video) return;
    let destroy = () => {};
    let alive = true;
    if (isWebKit && video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
      void video.play().catch(() => {});
    } else {
      void import("hls.js").then(({ default: Hls }) => {
        if (!alive) return;
        if (!Hls.isSupported()) {
          if (!video.canPlayType("application/vnd.apple.mpegurl")) return onFail();
          video.src = src;
          void video.play().catch(() => {});
          return;
        }
        // Small renditions are plenty for a cover, and quick to start.
        const hls = new Hls({ capLevelToPlayerSize: true, maxBufferLength: 12, startLevel: -1 });
        hls.on(Hls.Events.ERROR, (_e, data) => data.fatal && onFail());
        hls.loadSource(src);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => void video.play().catch(() => {}));
        destroy = () => hls.destroy();
      }, onFail);
    }
    return () => {
      alive = false;
      destroy();
      video.removeAttribute("src");
      video.load();
    };
  }, [src]);
  return <video ref={ref} className="motion-video" autoPlay loop muted playsInline disablePictureInPicture onPlaying={onPlaying} onTimeUpdate={(e) => e.currentTarget.currentTime > 0 && onPlaying()} onError={() => fail.current()} aria-hidden="true" />;
}

/** The cover, animated when one exists. Square frame; the video keeps its own shape inside it. */
export function MotionCover({ track, size = "xl" }: { track: Track | null; size?: "xl" | "lg" }) {
  const src = useMotionCover(track?.artists[0]?.name, track?.album?.name);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => setPlaying(false), [src]);
  // Turned off in Settings → Artist info & covers when not wanted.
  const show = src && failed !== src;
  return (
    <div className={`motion-cover ${playing && show ? "live" : ""}`}>
      <Cover track={track} size={size} />
      {show && <MotionVideo key={src} src={src} onPlaying={() => !playing && setPlaying(true)} onFail={() => setFailed(src)} />}
    </div>
  );
}
