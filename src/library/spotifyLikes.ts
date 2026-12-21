// The heart button and Spotify's Liked Songs, kept in step.
//
// - Clicking the heart updates Echoes at once, then saves or removes the song
//   on Spotify (when Spotify is connected). If Spotify refuses, the heart goes
//   back and a message says why.
// - When a song starts playing, its heart is set to match Spotify, so liking
//   in the Spotify app shows here too.
import { useEffect } from "react";
import { invalidateMetadata, metadata, onSpotifyConnectionChange } from "../providers/metadata";
import { inTauri } from "../providers/playback/soloist";
import { usePlayer } from "../player/PlayerProvider";
import { savedFromTrack, useLibrary, type SavedTrack } from "./LibraryProvider";

let webSignedIn: boolean | null = null;
let checkedAt = 0;

/** Whether Spotify is connected; asked again at most once a minute. */
async function spotifyConnected() {
  if (!inTauri) return false;
  if (webSignedIn === null || Date.now() - checkedAt > 60_000) {
    webSignedIn = await metadata.webStatus().then((s) => s.signedIn, () => false);
    checkedAt = Date.now();
  }
  return webSignedIn;
}

// Ask again after connecting or disconnecting Spotify in Settings.
onSpotifyConnectionChange(() => (webSignedIn = null));

const isSpotifyTrack = (uri: string | undefined) => !!uri?.startsWith("spotify:track:");

/** The heart's click: Echoes right away, Spotify right after. */
export function useToggleLike() {
  const lib = useLibrary();
  const { notify } = usePlayer();
  return (track: SavedTrack) => {
    const liked = lib.prefOf(track.uri) !== "favorite";
    lib.setPref(track, liked ? "favorite" : null);
    if (!isSpotifyTrack(track.uri)) return;
    void spotifyConnected().then(async (connected) => {
      if (!connected) return;
      try {
        await metadata.setLiked(track.uri, liked);
        invalidateMetadata();
      } catch (e) {
        lib.setPref(track, liked ? null : "favorite");
        notify(typeof e === "string" ? e : "Couldn't update your Spotify Liked Songs.");
      }
    });
  };
}

/** Sets the playing song's heart to its Spotify Liked Songs state. */
export function useSpotifyLikeSync() {
  const { snapshot } = usePlayer();
  const lib = useLibrary();
  const track = snapshot.track;
  const uri = track?.uri;
  useEffect(() => {
    if (!track || !isSpotifyTrack(uri)) return;
    let alive = true;
    void spotifyConnected().then(async (connected) => {
      if (!connected || !alive) return;
      const [liked] = await metadata.likedContains([uri!]).catch(() => [] as boolean[]);
      if (!alive || liked === undefined) return;
      const local = lib.prefOf(uri) === "favorite";
      if (liked !== local) lib.setPref(savedFromTrack(track), liked ? "favorite" : null);
    });
    return () => {
      alive = false;
    };
    // Only when the song changes, not on every position update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uri]);
}
