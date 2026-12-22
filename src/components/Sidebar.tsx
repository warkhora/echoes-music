import { usePlayer } from "../player/PlayerProvider";
import { inTauri, soloist } from "../providers/playback/soloist";
import { useNav, type Route } from "../nav/Navigation";
import { usePlaylists } from "../providers/metadata/usePlaylists";
import { LIKED_SONGS_URI } from "../providers/metadata/types";
import { describeConnection } from "./connection";
import { HeartIcon, HomeIcon, LibraryIcon, PlaylistIcon, PlusIcon, SearchIcon, SettingsIcon, WrappedIcon } from "./icons";
import { useState } from "react";
import { playlistUri, useLibrary } from "../library/LibraryProvider";
import { PlaylistArt } from "../pages/common";
import { PlaylistEditor } from "../pages/LibraryPages";

type TopRoute = "home" | "search" | "library" | "playlists" | "favorites" | "wrapped" | "settings";

const NAV: { id: TopRoute; label: string; Icon: typeof HomeIcon }[] = [
  { id: "home", label: "Home", Icon: HomeIcon },
  { id: "search", label: "Search", Icon: SearchIcon },
  { id: "library", label: "Library", Icon: LibraryIcon },
  { id: "playlists", label: "Playlists", Icon: PlaylistIcon },
  { id: "favorites", label: "Favorites", Icon: HeartIcon },
  { id: "wrapped", label: "Echoes Wrapped", Icon: WrappedIcon },
];

function SidebarPlaylists() {
  const { data, loading, error } = usePlaylists();
  const lib = useLibrary();
  const { route, navigate } = useNav();
  const current = route.name === "playlist" ? route.uri : null;
  return (
    <div className="sidebar-playlists">
      {lib.playlists.map((p) => {
        const uri = playlistUri(p.id);
        return (
          <button key={p.id} className={`sidebar-playlist sq ${current === uri ? "active" : ""}`} onClick={() => navigate({ name: "playlist", uri })} title={p.name}>
            <PlaylistArt p={p} size="side" />
            <span>
              <strong>{p.name}</strong>
              <small>Echoes · {p.tracks.length} {p.tracks.length === 1 ? "song" : "songs"}</small>
            </span>
          </button>
        );
      })}
      {!data && <p className="sidebar-empty">{loading ? "Loading…" : (error ?? "")}</p>}
      {data && !data.playlists.length && <p className="sidebar-empty">Spotify playlists you play show up here, or all of them once Spotify is connected in Settings.</p>}
      {data?.playlists.map((p) => (
        <button key={p.uri} className={`sidebar-playlist sq ${current === p.uri ? "active" : ""}`} onClick={() => navigate({ name: "playlist", uri: p.uri })} title={p.name}>
          {p.uri === LIKED_SONGS_URI ? <span className="sq liked-art small">♥</span> : p.image ? <img className="sq" src={p.image} alt="" /> : <span className="sq art-empty-sm">♪</span>}
          <span>
            <strong>{p.name}</strong>
            <small>{[p.owner ?? (data.source === "demo" ? "Sample playlist" : "Playlist"), p.trackCount != null ? `${p.trackCount} songs` : null].filter(Boolean).join(" · ")}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

export function Sidebar({ onOpenSetup }: { onOpenSetup: () => void }) {
  const { connection, activate } = usePlayer();
  const { route, navigate } = useNav();
  const status = describeConnection(connection, inTauri);
  const active = (id: TopRoute) => route.name === id || (id === "playlists" && route.name === "playlist");
  const [creating, setCreating] = useState(false);

  function runAction() {
    switch (status.action) {
      case "start":
        void soloist.start();
        break;
      case "activate":
        activate();
        break;
      default:
        onOpenSetup();
    }
  }

  return (
    <aside className="sidebar panel sq">
      <div className="brand-row">
        <div className="brand-mark sq" aria-hidden="true" />
        <span className="brand">Echoes</span>
      </div>

      <nav className="nav">
        {NAV.map(({ id, label, Icon }) => (
          <button key={id} className={`nav-item sq ${active(id) ? "active" : ""}`} onClick={() => navigate({ name: id } as Route)}>
            <Icon size={20} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <div className="sidebar-section">
        <div className="section-label-row">
          <div className="section-label">Your playlists</div>
          <button className="icon-btn sq small-icon" onClick={() => setCreating(true)} aria-label="New playlist" title="New playlist"><PlusIcon size={16} /></button>
        </div>
        <SidebarPlaylists />
        {creating && <PlaylistEditor onClose={() => setCreating(false)} onCreated={(id) => navigate({ name: "playlist", uri: playlistUri(id) })} />}
      </div>

      <div className={`conn-card sq tone-${status.tone}`}>
        <div className="conn-head">
          <span className="conn-dot" />
          <div className="conn-text">
            <strong>{status.label}</strong>
            {status.detail && <small>{status.detail}</small>}
          </div>
        </div>
        <div className="conn-actions">
          {status.action && (
            <button className="btn btn-small sq" onClick={runAction}>{status.actionLabel}</button>
          )}
          <button className={`btn btn-ghost btn-small sq ${route.name === "settings" ? "on" : ""}`} onClick={() => navigate({ name: "settings" })}>
            <SettingsIcon size={14} /> Settings
          </button>
        </div>
      </div>
    </aside>
  );
}
