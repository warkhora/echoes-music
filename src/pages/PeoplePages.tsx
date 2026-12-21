// Other Echoes accounts: the "People" results in Search and someone's public
// profile (their favorite songs and Echoes playlists, playable here).
import { useEffect, useState } from "react";
import { useAuth } from "../auth/AuthProvider";
import { usePlayer } from "../player/PlayerProvider";
import { useNav } from "../nav/Navigation";
import { rowFromSaved, type EchoesPlaylist } from "../library/LibraryProvider";
import { searchPeople, usePublicProfile, type PublicProfile } from "../social/directory";
import { metadata, useMetadata } from "../providers/metadata";
import type { SharedPlaylist } from "../social/spotifyPlaylists";
import { Art, PlayButton, PlaylistArt, TrackTable, formatCount } from "./common";

function Avatar({ p, size = "card" }: { p: Pick<PublicProfile, "displayName" | "photoURL">; size?: "card" | "hero" }) {
  return (
    <div className={size === "hero" ? "profile-avatar" : "person-avatar"}>
      {p.photoURL ? <img src={p.photoURL} alt="" referrerPolicy="no-referrer" draggable={false} /> : <span>{p.displayName.slice(0, 1).toUpperCase()}</span>}
    </div>
  );
}

/** People whose name starts with what was typed in Search. */
export function PeopleResults({ text }: { text: string }) {
  const { user } = useAuth();
  const { navigate } = useNav();
  const [people, setPeople] = useState<PublicProfile[] | null>(null);
  const [error, setError] = useState(false);
  const needle = text.trim();

  useEffect(() => {
    if (!user || !needle) return setPeople(null);
    let alive = true;
    const timer = setTimeout(() => {
      searchPeople(needle).then(
        (r) => alive && (setPeople(r), setError(false)),
        () => alive && setError(true),
      );
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [needle, user]);

  if (!needle) return null;
  return (
    <section>
      <h2 className="section-title">People</h2>
      {!user ? (
        <p className="muted small">Sign in to find other Echoes listeners.</p>
      ) : error ? (
        <p className="muted small">People search isn't available right now.</p>
      ) : people === null ? (
        <p className="muted small">Searching…</p>
      ) : people.length === 0 ? (
        <p className="muted small">No public profiles named "{needle}".</p>
      ) : (
        <div className="card-grid">
          {people.map((p) => (
            <button key={p.uid} className="card person-card sq" onClick={() => navigate({ name: "user", uid: p.uid })} title={p.displayName}>
              <Avatar p={p} />
              <strong>{p.displayName}{p.uid === user.uid ? " (you)" : ""}</strong>
              <small>{formatCount(p.favoritesCount)} favorites · {formatCount(p.playlistsCount)} playlists</small>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function PublicPlaylist({ p, onBack }: { p: EchoesPlaylist; onBack: () => void }) {
  const { playList } = usePlayer();
  const rows = p.tracks.map(rowFromSaved);
  return (
    <section className="public-playlist">
      <div className="section-head">
        <h2 className="section-title">{p.name || "Untitled playlist"}</h2>
        <button className="link-btn" onClick={onBack}>All playlists</button>
      </div>
      {p.description && <p className="muted">{p.description}</p>}
      <div className="page-actions">
        <PlayButton onClick={() => playList(rows, 0, null)} disabled={!rows.length} />
        <span className="muted small">{rows.length} {rows.length === 1 ? "song" : "songs"}</span>
      </div>
      <TrackTable rows={rows} onPlay={(i) => playList(rows, i, null)} />
    </section>
  );
}

/** Someone's Spotify playlist: Spotify may not let this account list its songs, but it can still play. */
function PublicSpotifyPlaylist({ p, onBack }: { p: SharedPlaylist; onBack: () => void }) {
  const { playList, playUri } = usePlayer();
  const uri = `spotify:playlist:${p.id}`;
  const { data, loading } = useMetadata(`playlist:${uri}`, () => metadata.playlist(uri));
  const rows = data?.source === "spotify" ? data.tracks : [];
  const ctx = { uri, name: p.name ?? "Playlist", playable: true };
  return (
    <section className="public-playlist">
      <div className="section-head">
        <h2 className="section-title">{p.name || "Untitled playlist"}</h2>
        <button className="link-btn" onClick={onBack}>All playlists</button>
      </div>
      {p.description && <p className="muted">{p.description}</p>}
      <div className="page-actions">
        <PlayButton onClick={() => (rows.length ? playList(rows, 0, ctx) : playUri(uri))} />
        <span className="muted small">Spotify playlist{p.trackCount != null ? ` · ${formatCount(p.trackCount)} ${p.trackCount === 1 ? "song" : "songs"}` : ""}</span>
      </div>
      {rows.length ? <TrackTable rows={rows} onPlay={(i) => playList(rows, i, ctx)} />
        : <p className="muted small">{loading ? "Loading songs…" : "Spotify only lists a playlist's songs to its owner. You can still play it."}</p>}
    </section>
  );
}

export function UserPage({ uid }: { uid: string }) {
  const page = usePublicProfile(uid);
  const { playList } = usePlayer();
  const { user } = useAuth();
  const [open, setOpen] = useState<string | null>(null);

  if (!user) return <div className="view"><p className="muted">Sign in to see other listeners' profiles.</p></div>;
  if (page.state === "loading") return <div className="view"><p className="muted">Loading profile…</p></div>;
  if (page.state === "error") return <div className="view"><p className="muted">This profile couldn't be loaded.</p></div>;
  if (page.state === "private") {
    return (
      <div className="view">
        <div className="lyrics-empty">
          <strong>This profile is private</strong>
          <p>Only its owner can see it.</p>
        </div>
      </div>
    );
  }

  const { profile, favorites, playlists, spotify } = page;
  const favRows = favorites.map(rowFromSaved);
  const shown = playlists.find((p) => p.id === open) ?? null;
  const shownSpotify = spotify.find((p) => p.id === open) ?? null;
  return (
    <div className="view profile-view">
      <header className="profile-hero sq">
        <Avatar p={profile} size="hero" />
        <div className="page-hero-text">
          <span className="page-kind">Public profile{profile.uid === user.uid ? " · you" : ""}</span>
          <h1>{profile.displayName}</h1>
          <p className="hero-meta">{formatCount(profile.favoritesCount)} favorites · {formatCount(profile.playlistsCount)} playlists</p>
        </div>
      </header>

      {shown ? (
        <PublicPlaylist p={shown} onBack={() => setOpen(null)} />
      ) : shownSpotify ? (
        <PublicSpotifyPlaylist p={shownSpotify} onBack={() => setOpen(null)} />
      ) : (
        playlists.length + spotify.length > 0 && (
          <section>
            <h2 className="section-title">Playlists</h2>
            <div className="card-grid">
              {playlists.map((p) => (
                <button key={p.id} className="card sq" onClick={() => setOpen(p.id)} title={p.name}>
                  <div className="card-art"><PlaylistArt p={p} /></div>
                  <strong>{p.name || "Untitled playlist"}</strong>
                  <small>{p.tracks.length} {p.tracks.length === 1 ? "song" : "songs"}</small>
                </button>
              ))}
              {spotify.map((p) => (
                <button key={p.id} className="card sq" onClick={() => setOpen(p.id)} title={p.name}>
                  <div className="card-art"><Art src={p.image ?? null} size="card" label={p.name} /></div>
                  <strong>{p.name || "Untitled playlist"}</strong>
                  <small>{["Spotify", p.trackCount != null ? `${formatCount(p.trackCount)} songs` : null].filter(Boolean).join(" · ")}</small>
                </button>
              ))}
            </div>
          </section>
        )
      )}

      <section>
        <h2 className="section-title">Favorite songs</h2>
        {favRows.length ? (
          <>
            <div className="page-actions"><PlayButton onClick={() => playList(favRows, 0, null)} /></div>
            <TrackTable rows={favRows} onPlay={(i) => playList(favRows, i, null)} />
          </>
        ) : (
          <p className="muted small">No favorites yet.</p>
        )}
      </section>
    </div>
  );
}
