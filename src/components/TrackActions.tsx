// Favorite / Dislike toggles and the "more" menu (queue, playlists, links)
// used on track rows, the player bar and the Now Playing panel.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLibrary, type SavedTrack } from "../library/LibraryProvider";
import { usePlayer } from "../player/PlayerProvider";
import { useNav } from "../nav/Navigation";
import { ChevronLeftIcon, ChevronRightIcon, DislikeIcon, HeartIcon, MoreIcon, PlusIcon, QueueIcon, TrashIcon } from "./icons";

export function FavoriteButton({ track, size = 17, className = "" }: { track: SavedTrack | null; size?: number; className?: string }) {
  const lib = useLibrary();
  const on = lib.prefOf(track?.uri) === "favorite";
  return (
    <button
      className={`icon-btn sq fav-btn ${on ? "on" : ""} ${className}`}
      disabled={!track}
      aria-pressed={on}
      aria-label={on ? "Remove from Favorites" : "Add to Favorites"}
      title={on ? "Remove from Favorites" : "Add to Favorites"}
      onClick={(e) => {
        e.stopPropagation();
        if (track) lib.toggleFavorite(track);
      }}
    >
      <HeartIcon size={size} filled={on} />
    </button>
  );
}

export function DislikeButton({ track, size = 17, className = "" }: { track: SavedTrack | null; size?: number; className?: string }) {
  const lib = useLibrary();
  const on = lib.prefOf(track?.uri) === "dislike";
  return (
    <button
      className={`icon-btn sq dislike-btn ${on ? "on" : ""} ${className}`}
      disabled={!track}
      aria-pressed={on}
      aria-label={on ? "Remove dislike" : "Dislike"}
      title={on ? "Remove dislike" : "Dislike: Smart Shuffle plays it last, and it's skipped if you choose that in Settings"}
      onClick={(e) => {
        e.stopPropagation();
        if (track) lib.toggleDislike(track);
      }}
    >
      <DislikeIcon size={size} filled={on} />
    </button>
  );
}

function MenuItem({ icon, children, onClick, danger }: { icon?: ReactNode; children: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button role="menuitem" className={`menu-item sq ${danger ? "danger" : ""}`} onClick={onClick}>
      <span className="menu-icon">{icon}</span>
      <span className="menu-label">{children}</span>
    </button>
  );
}

/** "…" menu for one or more songs. `onRemove` adds "Remove from this playlist". */
export function TrackMenu({ tracks, onRemove, size = 18, className = "" }: { tracks: SavedTrack[]; onRemove?: () => void; size?: number; className?: string }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"main" | "playlists">("main");
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const lib = useLibrary();
  const { addToQueue, notify } = usePlayer();
  const { open: openUri } = useNav();
  const one = tracks.length === 1 ? tracks[0] : null;
  const pref = one ? lib.prefOf(one.uri) : null;

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const w = 248;
    const h = menu.current?.offsetHeight ?? 260;
    const x = Math.min(window.innerWidth - w - 8, Math.max(8, r.right - w));
    const below = r.bottom + 6;
    const y = below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : below;
    setPos({ x, y });
  }, [open, view]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onDown = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", close, true);
    };
  }, [open]);

  const done = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const addTo = (id: string, name: string) => {
    const n = lib.addToPlaylist(id, tracks);
    notify(n === 0 ? `Already in ${name}.` : n === 1 ? `Added to ${name}.` : `Added ${n} songs to ${name}.`);
  };

  return (
    <>
      <button
        ref={btn}
        className={`icon-btn sq more-btn ${open ? "on" : ""} ${className}`}
        disabled={!tracks.length}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="More options"
        title="More options"
        onClick={(e) => {
          e.stopPropagation();
          setView("main");
          setOpen((o) => !o);
        }}
      >
        <MoreIcon size={size} />
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            className="menu sq"
            role="menu"
            style={{ left: pos?.x ?? -9999, top: pos?.y ?? -9999 }}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {view === "main" ? (
              <>
                <MenuItem icon={<QueueIcon size={16} />} onClick={done(() => addToQueue(tracks))}>Add to queue</MenuItem>
                <MenuItem icon={<PlusIcon size={16} />} onClick={() => setView("playlists")}>
                  Add to playlist <ChevronRightIcon size={14} className="menu-chev" />
                </MenuItem>
                {onRemove && <MenuItem icon={<TrashIcon size={16} />} onClick={done(onRemove)}>Remove from this playlist</MenuItem>}
                {one && (
                  <>
                    <div className="menu-sep" />
                    <MenuItem icon={<HeartIcon size={16} filled={pref === "favorite"} />} onClick={done(() => lib.toggleFavorite(one))}>
                      {pref === "favorite" ? "Remove from Favorites" : "Add to Favorites"}
                    </MenuItem>
                    <MenuItem icon={<DislikeIcon size={16} filled={pref === "dislike"} />} onClick={done(() => lib.toggleDislike(one))}>
                      {pref === "dislike" ? "Remove dislike" : "Dislike"}
                    </MenuItem>
                    {(one.album?.uri || one.artists[0]?.uri) && <div className="menu-sep" />}
                    {one.album?.uri && <MenuItem onClick={done(() => openUri(one.album!.uri))}>Go to album</MenuItem>}
                    {one.artists[0]?.uri && <MenuItem onClick={done(() => openUri(one.artists[0].uri, one.artists[0].name))}>Go to artist</MenuItem>}
                  </>
                )}
              </>
            ) : (
              <>
                <MenuItem icon={<ChevronLeftIcon size={16} />} onClick={() => setView("main")}>Back</MenuItem>
                <div className="menu-sep" />
                <MenuItem
                  icon={<PlusIcon size={16} />}
                  onClick={done(() => {
                    const name = one ? one.title : `New playlist ${lib.playlists.length + 1}`;
                    lib.createPlaylist({ name, tracks });
                    notify(`Created the playlist "${name}".`);
                  })}
                >
                  New playlist
                </MenuItem>
                <div className="menu-scroll">
                  {lib.playlists.map((p) => (
                    <MenuItem key={p.id} onClick={done(() => addTo(p.id, p.name))}>{p.name}</MenuItem>
                  ))}
                </div>
                {!lib.playlists.length && <p className="menu-note">No Echoes playlists yet.</p>}
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
