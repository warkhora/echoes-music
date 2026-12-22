// Favorites, Echoes playlists (create, edit, delete) and the Profile page.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { updateProfile } from "firebase/auth";
import { auth } from "../lib/firebase";
import { updateDisplayName } from "../lib/db";
import { useAuth } from "../auth/AuthProvider";
import { usePlayer } from "../player/PlayerProvider";
import { useNav } from "../nav/Navigation";
import { MAX_COVER_CHARS, playlistUri, rowFromSaved, useLibrary, visibilityOf, type EchoesPlaylist, type PlaylistVisibility } from "../library/LibraryProvider";
import { useIdentity } from "../library/identity";
import { metadata, useMetadata } from "../providers/metadata";
import { CloseIcon, EditIcon, HeartIcon, ImageIcon, TrashIcon } from "../components/icons";
import { EntityLink } from "../components/Links";
import { RecommendedForPlaylist } from "../components/Recommended";
import { EchoesPlaylistVisibility, VisibilityToggle } from "../components/VisibilityToggle";
import { PlayButton, PlaylistArt, SmartShuffleButton, TrackTable, formatCount, formatDuration } from "./common";

// ---------- Modal ----------

export function Dialog({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // On the page itself: inside a glass panel, "fixed" would mean fixed to that panel.
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal sq ${wide ? "" : "modal-sm"}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <button className="icon-btn sq modal-close" onClick={onClose} aria-label="Close"><CloseIcon size={18} /></button>
        <h2>{title}</h2>
        {children}
        {footer && <footer className="ob-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

// ---------- Images ----------

/** Center-crops an image file to a square JPEG data URL small enough to sync. */
export async function squareImage(file: File, size = 400): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("That file isn't a picture.");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That picture couldn't be opened."));
      i.src = url;
    });
    for (const [px, q] of [[size, 0.86], [320, 0.78], [240, 0.7]] as const) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = px;
      const ctx = canvas.getContext("2d")!;
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, px, px);
      const data = canvas.toDataURL("image/jpeg", q);
      if (data.length <= MAX_COVER_CHARS) return data;
    }
    throw new Error("That picture is too large.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function ImagePicker({ value, onChange, round, label }: { value: string | null; onChange: (v: string | null) => void; round?: boolean; label: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="image-picker">
      <button type="button" className={`picker-frame sq ${round ? "round" : ""}`} onClick={() => input.current?.click()} title={`Choose ${label}`}>
        {value ? <img src={value} alt="" /> : <ImageIcon size={30} />}
        <span className="picker-hint">Choose picture</span>
      </button>
      <input ref={input} type="file" accept="image/*" hidden onChange={async (e) => {
        const f = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (!f) return;
        try {
          setError(null);
          onChange(await squareImage(f));
        } catch (err) {
          setError(err instanceof Error ? err.message : "That picture couldn't be used.");
        }
      }} />
      {value && <button type="button" className="link-btn small" onClick={() => onChange(null)}>Remove picture</button>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

// ---------- Playlist editor ----------

export function PlaylistEditor({ playlist, onClose, onCreated }: { playlist?: EchoesPlaylist; onClose: () => void; onCreated?: (id: string) => void }) {
  const lib = useLibrary();
  const [name, setName] = useState(playlist?.name ?? "");
  const [description, setDescription] = useState(playlist?.description ?? "");
  const [cover, setCover] = useState<string | null>(playlist?.cover ?? null);
  const [visibility, setVisibility] = useState<PlaylistVisibility>(playlist ? visibilityOf(playlist) : "public");
  const save = () => {
    if (playlist) lib.updatePlaylist(playlist.id, { name, description, cover, visibility });
    else onCreated?.(lib.createPlaylist({ name: name || `New playlist ${lib.playlists.length + 1}`, description, cover, visibility }));
    onClose();
  };
  return (
    <Dialog
      title={playlist ? "Edit playlist" : "New playlist"}
      onClose={onClose}
      footer={
        <>
          <span className="grow" />
          <button className="btn btn-ghost sq" onClick={onClose}>Cancel</button>
          <button className="btn sq" onClick={save} disabled={!!playlist && !name.trim()}>{playlist ? "Save" : "Create"}</button>
        </>
      }
    >
      <div className="editor-grid">
        <ImagePicker value={cover} onChange={setCover} label="a cover" />
        <div className="editor-fields">
          <label className="field">
            <span>Name</span>
            <input className="input sq" value={name} maxLength={200} autoFocus placeholder={`New playlist ${lib.playlists.length + 1}`}
              onChange={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
          </label>
          <label className="field">
            <span>Description</span>
            <textarea className="input sq" value={description} maxLength={1000} rows={4} placeholder="Optional" onChange={(e) => setDescription(e.currentTarget.value)} />
          </label>
          <div className="field">
            <span>Who can see it on your Echoes profile</span>
            <VisibilityToggle value={visibility} onChange={setVisibility} />
          </div>
        </div>
      </div>
      <p className="muted small">Without a picture, the cover is made from the first songs' covers. Echoes playlists live in Echoes (and your Echoes account); they aren't added to Spotify.</p>
    </Dialog>
  );
}

function ConfirmDelete({ p, onClose, onDeleted }: { p: EchoesPlaylist; onClose: () => void; onDeleted: () => void }) {
  const lib = useLibrary();
  return (
    <Dialog
      title={`Delete "${p.name}"?`}
      onClose={onClose}
      footer={
        <>
          <span className="grow" />
          <button className="btn btn-ghost sq" onClick={onClose}>Cancel</button>
          <button className="btn btn-danger sq" onClick={() => { lib.deletePlaylist(p.id); onClose(); onDeleted(); }}>Delete playlist</button>
        </>
      }
    >
      <p className="muted">This removes the playlist and its {p.tracks.length} {p.tracks.length === 1 ? "song" : "songs"} from Echoes{lib.signedIn ? " on all your devices" : ""}. It can't be undone. The songs themselves stay on Spotify.</p>
    </Dialog>
  );
}

// ---------- Pages ----------

export function FavoritesPage() {
  const lib = useLibrary();
  const { playList } = usePlayer();
  const rows = lib.favorites.map(rowFromSaved);
  const ctx = { uri: "echoes:favorites", name: "Favorites" };
  return (
    <div className="view">
      <header className="page-hero sq fav-hero">
        <div className="art art-hero sq liked-art"><HeartIcon size={72} filled /></div>
        <div className="page-hero-text">
          <span className="page-kind">Echoes collection</span>
          <h1>Favorites</h1>
          <p className="hero-meta">{formatCount(rows.length)} {rows.length === 1 ? "song" : "songs"}{rows.length ? ` · ${formatDuration(rows.reduce((s, r) => s + r.durationMs, 0))}` : ""}</p>
        </div>
      </header>
      <div className="page-actions">
        <PlayButton onClick={() => playList(rows, null, ctx)} disabled={!rows.length} label="Play Favorites" />
        <SmartShuffleButton onClick={() => playList(rows, null, ctx, "smart")} disabled={rows.length < 2} />
        <SyncChip />
      </div>
      <TrackTable rows={rows} onPlay={(i) => playList(rows, i, ctx)} showPlays={false}
        emptyText="Tap the heart on any song to add it here. Favorites play more often in Smart Shuffle." />
    </div>
  );
}

export function SyncChip() {
  const { sync, syncError } = useLibrary();
  const text = { local: "Saved on this PC", syncing: "Syncing…", synced: "Synced to your account", error: "Saved on this PC" }[sync];
  return <span className={`chip sq sync-${sync}`} title={syncError ?? (sync === "local" ? "Sign in to sync with your Echoes account" : undefined)}>{text}</span>;
}

export function EchoesPlaylistPage({ id }: { id: string }) {
  const lib = useLibrary();
  const { playList } = usePlayer();
  const { navigate } = useNav();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const p = lib.playlist(id);
  if (!p) {
    return (
      <div className="view">
        <div className="callout sq page-error"><strong>This playlist doesn't exist anymore.</strong>
          <div><button className="btn btn-ghost btn-small sq" onClick={() => navigate({ name: "playlists" })}>All playlists</button></div>
        </div>
      </div>
    );
  }
  const rows = p.tracks.map(rowFromSaved);
  const ctx = { uri: playlistUri(p.id), name: p.name };
  return (
    <div className="view">
      <header className="page-hero sq">
        {(p.cover ?? rows[0]?.image) && <div className="page-hero-bg" style={{ backgroundImage: `url("${p.cover ?? rows[0]?.image}")` }} />}
        <button className="hero-art-btn" onClick={() => setEditing(true)} title="Edit details"><PlaylistArt p={p} size="hero" /></button>
        <div className="page-hero-text">
          <span className="page-kind">Echoes playlist</span>
          <h1 className={p.name.length > 28 ? "long" : ""} title={p.name}>{p.name}</h1>
          {p.description && <p className="hero-desc">{p.description}</p>}
          <p className="hero-meta">{formatCount(rows.length)} {rows.length === 1 ? "song" : "songs"}{rows.length ? ` · ${formatDuration(rows.reduce((s, r) => s + r.durationMs, 0))}` : ""}</p>
        </div>
      </header>
      <div className="page-actions">
        <PlayButton onClick={() => playList(rows, null, ctx)} disabled={!rows.length} label={`Play ${p.name}`} />
        <SmartShuffleButton onClick={() => playList(rows, null, ctx, "smart")} disabled={rows.length < 2} />
        <button className="btn btn-ghost sq" onClick={() => setEditing(true)}><EditIcon size={16} /> Edit</button>
        <button className="btn btn-ghost sq" onClick={() => setDeleting(true)}><TrashIcon size={16} /> Delete</button>
        <SyncChip />
      </div>
      <EchoesPlaylistVisibility p={p} />
      <TrackTable rows={rows} onPlay={(i) => playList(rows, i, ctx)} onRemove={(i) => lib.removeFromPlaylist(p.id, i)} showPlays={false}
        emptyText="Add songs with the ••• menu on any song: Add to playlist." />
      {rows.length > 0 && <RecommendedForPlaylist uri={ctx.uri} name={p.name} rows={rows} mine />}
      {editing && <PlaylistEditor playlist={p} onClose={() => setEditing(false)} />}
      {deleting && <ConfirmDelete p={p} onClose={() => setDeleting(false)} onDeleted={() => navigate({ name: "playlists" })} />}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat sq">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function hoursText(ms: number) {
  const min = Math.round(ms / 60_000);
  return min < 60 ? `${min} min` : `${formatCount(Math.round(min / 6) / 10)} hr`;
}

export function ProfilePage({ onSignIn }: { onSignIn: () => void }) {
  const { user, signOut } = useAuth();
  const { navigate } = useNav();
  const lib = useLibrary();
  const me = useIdentity();
  const { playList } = usePlayer();
  const { data: stats, reload } = useMetadata("profile:stats", () => metadata.profileStats());
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(me.name);
  const [avatar, setAvatar] = useState<string | null>(lib.localProfile.avatar);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => reload(), [reload]);

  const save = async () => {
    setError(null);
    const clean = name.trim().slice(0, 100);
    try {
      if (user && clean && clean !== (user.displayName ?? "")) {
        await updateProfile(auth.currentUser ?? user, { displayName: clean });
        await updateDisplayName(user.uid, clean);
      }
      lib.setLocalProfile({ name: clean, avatar });
      setEditing(false);
    } catch {
      setError("Couldn't save the name to your account. Check your connection and try again.");
    }
  };

  const top = stats?.topTracks ?? [];
  return (
    <div className="view profile-view">
      <header className="profile-hero sq">
        <div className="profile-avatar">{me.avatar ? <img src={me.avatar} alt="" referrerPolicy="no-referrer" /> : <span>{me.initial}</span>}</div>
        <div className="page-hero-text">
          <span className="page-kind">{me.isLocal ? "Local profile" : "Profile"}</span>
          <h1>{me.name}</h1>
          <p className="hero-meta">{me.email ?? "Saved only on this PC"} · {lib.playlists.length} {lib.playlists.length === 1 ? "playlist" : "playlists"} · {lib.favorites.length} favorites</p>
        </div>
      </header>
      <div className="page-actions">
        <button className="btn btn-ghost sq" onClick={() => { setName(me.name); setAvatar(lib.localProfile.avatar); setEditing(true); }}><EditIcon size={16} /> Edit profile</button>
        {me.isLocal ? <button className="btn sq" onClick={onSignIn}>Sign in to sync</button> : <button className="btn btn-ghost sq" onClick={() => void signOut()}>Sign out</button>}
        <SyncChip />
      </div>
      {lib.syncError && <p className="muted small">{lib.syncError}</p>}

      <section>
        <h2 className="section-title">Your listening in Echoes</h2>
        <div className="stats">
          <Stat label="Plays" value={formatCount(stats?.totalPlays ?? 0)} />
          <Stat label="Different songs" value={formatCount(stats?.tracksPlayed ?? 0)} />
          <Stat label="Listening time" value={hoursText(stats?.listeningMs ?? 0)} />
          <Stat label="Favorites" value={formatCount(lib.favorites.length)} />
          <Stat label="Disliked" value={formatCount(lib.dislikedCount)} />
        </div>
        <p className="muted small">Counted on this PC. <button className="link-btn" onClick={() => navigate({ name: "wrapped" })}>Echoes Wrapped</button> has the details.</p>
      </section>

      <section>
        <h2 className="section-title">Your top songs</h2>
        <TrackTable rows={top} onPlay={(i) => playList(top, i, null)} emptyText="Play some music and your most played songs show up here." />
      </section>

      {stats && stats.topArtists.length > 0 && (
        <section>
          <h2 className="section-title">Your top artists</h2>
          <ol className="top-artists">
            {stats.topArtists.map((a, i) => (
              <li key={a.uri} className="sq">
                <span className="rank">{i + 1}</span>
                <EntityLink uri={a.uri} title={a.name}>{a.name}</EntityLink>
                <small className="muted">{formatCount(a.plays)} {a.plays === 1 ? "play" : "plays"}</small>
              </li>
            ))}
          </ol>
        </section>
      )}

      {editing && (
        <Dialog title="Edit profile" onClose={() => setEditing(false)} footer={
          <>
            <span className="grow" />
            <button className="btn btn-ghost sq" onClick={() => setEditing(false)}>Cancel</button>
            <button className="btn sq" onClick={() => void save()}>Save</button>
          </>
        }>
          <div className="editor-grid">
            <ImagePicker value={avatar ?? (me.isLocal ? null : user?.photoURL ?? null)} onChange={setAvatar} round label="a profile picture" />
            <div className="editor-fields">
              <label className="field">
                <span>Display name</span>
                <input className="input sq" value={name} maxLength={100} onChange={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => e.key === "Enter" && void save()} />
              </label>
              <p className="muted small">{me.isLocal ? "Saved on this PC." : "Your name is saved to your Echoes account. The picture is kept on this PC."}</p>
            </div>
          </div>
          {error && <p className="error">{error}</p>}
        </Dialog>
      )}
    </div>
  );
}
