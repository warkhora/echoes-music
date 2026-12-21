// Public / Private for one playlist: who sees it on your Echoes profile.
import { useState, type ReactNode } from "react";
import { useAuth } from "../auth/AuthProvider";
import { useLibrary, visibilityOf, type EchoesPlaylist, type PlaylistVisibility } from "../library/LibraryProvider";
import type { PlaylistSummary } from "../providers/metadata/types";
import { useVisibility } from "../social/directory";
import { setPlaylistVisibility, useSpotifyPlaylistVisibility } from "../social/spotifyPlaylists";
import { GlobeIcon, LockIcon } from "./icons";

export function VisibilityToggle({ value, onChange, disabled }: { value: PlaylistVisibility; onChange: (v: PlaylistVisibility) => void; disabled?: boolean }) {
  return (
    <div className="segmented visibility-toggle sq" role="radiogroup" aria-label="Who can see this playlist in Echoes">
      {(["public", "private"] as const).map((v) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} disabled={disabled} className={`sq ${value === v ? "on" : ""}`} onClick={() => value !== v && onChange(v)}>
          {v === "public" ? <GlobeIcon size={15} /> : <LockIcon size={15} />} {v === "public" ? "Public" : "Private"}
        </button>
      ))}
    </div>
  );
}

function Row({ toggle, children }: { toggle: ReactNode; children: ReactNode }) {
  return <div className="playlist-visibility">{toggle}<small>{children}</small></div>;
}

const PRIVATE_TEXT = "Private in Echoes: no other listener can find or open it.";
const SAVING = "Saving… Until your account has it, others may still see the old setting.";
const PROFILE_PRIVATE = "Your profile is Private, so nobody sees it until you make the profile Public.";

export function EchoesPlaylistVisibility({ p }: { p: EchoesPlaylist }) {
  const lib = useLibrary();
  const profile = useVisibility();
  const value = visibilityOf(p);
  return (
    <Row toggle={<VisibilityToggle value={value} onChange={(visibility) => lib.updatePlaylist(p.id, { visibility })} />}>
      {!lib.signedIn ? "Only on this PC for now. This counts once you sign in."
        : lib.sync === "error" ? "Saved on this PC, but not on your account yet, so others may still see the old setting."
        : lib.sync === "syncing" ? SAVING
        : value === "private" ? PRIVATE_TEXT
        : profile.visibility === "private" ? PROFILE_PRIVATE
        : "Public: other listeners can see and play it on your profile."}
    </Row>
  );
}

export function SpotifyPlaylistVisibility({ p }: { p: PlaylistSummary }) {
  const { user } = useAuth();
  const v = useSpotifyPlaylistVisibility(p);
  const profile = useVisibility();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  if (!user) return null;
  const change = (choice: PlaylistVisibility | "spotify") => {
    setBusy(true);
    setError(false);
    setPlaylistVisibility(p, choice).catch(() => setError(true)).finally(() => setBusy(false));
  };
  return (
    <Row toggle={<VisibilityToggle value={v.visibility} onChange={change} disabled={busy || !v.loaded} />}>
      {error ? <span className="bad-text">That couldn't be saved, so nothing changed. Check your connection and try again.</span>
        : busy ? SAVING
        : !v.loaded ? "Waiting for your Echoes account to load this setting."
        : v.choice === null ? `Same as on Spotify (${v.spotify}).${v.spotify === "public" && profile.visibility === "private" ? ` ${PROFILE_PRIVATE}` : ""}`
        : (
          <>
            {v.choice === "private" ? PRIVATE_TEXT : v.spotify === "private" ? "Public in Echoes. It's private on Spotify, so others see it but may not be able to play it." : "Public in Echoes."}{" "}
            <button className="link-btn" onClick={() => change("spotify")} disabled={busy}>Follow Spotify ({v.spotify})</button>
          </>
        )}
    </Row>
  );
}
