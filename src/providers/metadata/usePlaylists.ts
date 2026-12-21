// Your Spotify playlists (or the demo's), shared by every page that lists them.
import { usePlayer } from "../../player/PlayerProvider";
import { metadata, useMetadata } from "./index";

export function usePlaylists() {
  const { mode } = usePlayer();
  return useMetadata(`playlists:${mode}`, () => metadata.playlists(mode === "mock"));
}
