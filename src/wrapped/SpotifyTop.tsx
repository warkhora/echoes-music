// What Spotify itself says you play most, from all your devices. Everything
// else on Echoes Wrapped is counted by Echoes and doesn't need this.
import { useState } from "react";
import { usePlayer } from "../player/PlayerProvider";
import { Carousel } from "../components/Carousel";
import { invalidateMetadata, metadata, useMetadata } from "../providers/metadata";
import type { SpotifyRange, WrappedPeriod } from "../providers/metadata/types";
import { ArtistCard, SongCard } from "../pages/common";

const RANGE_TEXT: Record<SpotifyRange, string> = { short: "the last four weeks", medium: "the last six months", long: "the last year" };

export const useSpotifyTop = (range: SpotifyRange) => {
  const demo = usePlayer().mode === "mock";
  return useMetadata(`spotify:top:${range}:${demo}`, () => metadata.spotifyTop(range, demo)).data;
};

/** Shown when Echoes was connected before it asked for this. */
export function ReconnectSpotify({ children }: { children: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await metadata.webSignIn();
      invalidateMetadata();
    } catch (e) {
      setError(String(e));
    }
    setBusy(false);
  };
  return (
    <div className="callout sq">
      <strong>Reconnect Spotify once</strong>
      <p>{children} Spotify's page opens in your browser. Until then, everything Echoes counts itself works as usual.</p>
      <div><button className="btn btn-small sq" disabled={busy} onClick={() => void reconnect()}>{busy ? "Waiting for the browser…" : "Reconnect Spotify"}</button></div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

export function SpotifyTop({ period }: { period: WrappedPeriod }) {
  const range: SpotifyRange = period === "week" || period === "month" ? "short" : "long";
  const top = useSpotifyTop(range);
  const { playList } = usePlayer();
  if (!top?.connected) return null;
  if (top.moreToAllow) return <ReconnectSpotify>Spotify can also share your top artists and songs from all your devices, and count what you play on your phone.</ReconnectSpotify>;
  if (!top.artists.length && !top.tracks.length) return null;
  return (
    <>
      {top.artists.length > 0 && (
        <Carousel title="Your top artists on Spotify">
          {top.artists.slice(0, 20).map((a, i) => <ArtistCard key={a.uri} a={a} sub={`Number ${i + 1}`} />)}
        </Carousel>
      )}
      {top.tracks.length > 0 && (
        <Carousel title="Your top songs on Spotify">
          {top.tracks.slice(0, 20).map((t, i) => <SongCard key={t.uri} row={t} onPlay={() => playList(top.tracks, i, null)} />)}
        </Carousel>
      )}
      <p className="muted small w-note">Spotify works these out from all your devices over {RANGE_TEXT[range]}.</p>
    </>
  );
}
