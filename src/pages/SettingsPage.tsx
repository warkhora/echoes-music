// Settings: your profile and account (log out any time), Appearance, lyrics,
// playback and Soloist, the Spotify Web API connection (optional, for
// playlists and full album/artist pages), artist info and covers.
import { updater, useUpdate } from "../updates/updater";
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invalidateMetadata, metadata } from "../providers/metadata";
import type { MetadataSettings, WebStatus } from "../providers/metadata/types";
import { inTauri, soloist } from "../providers/playback/soloist";
import { usePlayer } from "../player/PlayerProvider";
import { useAuth } from "../auth/AuthProvider";
import { useLibrary } from "../library/LibraryProvider";
import { describeConnection } from "../components/connection";
import { useIdentity } from "../library/identity";
import { setVisibility, useVisibility, type Visibility } from "../social/directory";
import { useNav } from "../nav/Navigation";
import { AppearanceSettings, LyricsStyleSetting } from "../settings/AppearanceSettings";

const message = (e: unknown) => (typeof e === "string" ? e : "Something went wrong.");

export function SpotifyConnect({ onStatus }: { onStatus?: (s: WebStatus) => void } = {}) {
  const [status, setStatusState] = useState<WebStatus | null>(null);
  const setStatus = (s: WebStatus) => {
    setStatusState(s);
    onStatus?.(s);
  };
  const [clientId, setClientId] = useState("");
  // The user chose "Use my own Spotify app" before entering a Client ID.
  const [ownChosen, setOwnChosen] = useState(false);
  const [busy, setBusy] = useState<null | "save" | "signin" | "builtin">(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    metadata.webStatus().then((s) => {
      setStatus(s);
      setClientId(s.clientId ?? "");
      if (s.signedIn) metadata.webRefreshStatus().then(setStatus).catch(() => metadata.webStatus().then(setStatus).catch(() => {}));
    }).catch((e) => setError(message(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run<T>(kind: "save" | "signin" | "builtin", f: () => Promise<T>) {
    setBusy(kind);
    setError(null);
    try {
      return await f();
    } catch (e) {
      setError(message(e));
      // A refusal of the built-in app changes the status: show the fallback.
      metadata.webStatus().then(setStatus).catch(() => {});
    } finally {
      setBusy(null);
    }
  }

  if (!status) return <p className="muted">{error ?? "Loading…"}</p>;

  const saveId = () =>
    run("save", async () => {
      const s = await metadata.webSetClientId(clientId);
      setStatus(s);
      invalidateMetadata();
    });
  const signIn = () =>
    run("signin", async () => {
      const s = await metadata.webSignIn();
      setStatus(s);
      invalidateMetadata();
    });
  const useBuiltIn = () =>
    run("builtin", async () => {
      const s = await metadata.webUseBuiltIn();
      setStatus(s);
      setClientId("");
      setOwnChosen(false);
      invalidateMetadata();
    });
  const signOut = async () => {
    setStatus(await metadata.webSignOut());
    invalidateMetadata();
  };
  const copy = async () => {
    await navigator.clipboard.writeText(status.redirectUri);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (status.signedIn) {
    return (
      <div className="callout ok sq">
        <strong>Connected to Spotify{status.userName ? ` as ${status.userName}` : ""}</strong>
        <p>
          Your playlists, Liked Songs, saved albums and full album and artist pages now come from Spotify. Echoes only changes something there when you do: a like, or a song you add to your own playlist.
          {status.builtIn ? " Connected through Echoes' built-in Spotify app." : " Connected through your own Spotify app."}
        </p>
        {status.moreToAllow && <p><strong>Reconnect once to allow everything.</strong> Your sign-in is from before Echoes could add songs to your Spotify playlists, or show your top artists, the artists you follow and what you play on other devices. Some of that is missing now.</p>}
        <div className="row-gap">
          {status.moreToAllow && <button className="btn btn-small sq" disabled={busy !== null} onClick={signIn}>{busy === "signin" ? "Waiting for the browser…" : "Reconnect Spotify"}</button>}
          <button className="btn btn-ghost btn-small sq" onClick={signOut}>Disconnect</button>
          <button className="btn btn-ghost btn-small sq" onClick={() => soloist.open("webApps")}>Manage app access on Spotify</button>
        </div>
      </div>
    );
  }

  const refused = status.builtIn && status.builtinRefused;
  const showOwn = !status.builtIn || refused || ownChosen;

  // Default: one click with Echoes' built-in Spotify app.
  if (!showOwn) {
    return (
      <div className="settings-steps">
        <p className="muted">
          Optional. Without it, pages show what has played in Echoes Music. With it, you get all your playlists and full albums and artists.
          Spotify's own sign-in page opens in your browser; Echoes Music never sees your password.
        </p>
        <div className="row-gap">
          <button className="btn sq" disabled={busy !== null} onClick={signIn}>
            {busy === "signin" ? "Waiting for the browser…" : "Connect Spotify"}
          </button>
          <button className="link-btn" onClick={() => setOwnChosen(true)}>Use my own Spotify app instead</button>
        </div>
        {error && <div className="callout bad sq"><p>{error}</p></div>}
      </div>
    );
  }

  return (
    <div className="settings-steps">
      {refused ? (
        <div className="callout warn sq">
          <strong>Spotify didn't let your account use Echoes' built-in app</strong>
          <p>
            Spotify only opens a new app to a few accounts its owner adds by hand. Connect with your own free Spotify app
            instead: it takes about two minutes and needs Spotify Premium, which Soloist needs anyway.
          </p>
        </div>
      ) : (
        <p className="muted">Connect with your own free Spotify developer app (needs Spotify Premium).</p>
      )}
      <ol className="steps">
        <li>
          <strong>Create an app</strong> in the Spotify developer dashboard (sign in with your Spotify account).{" "}
          <button className="link-btn" onClick={() => soloist.open("webDashboard")}>Open dashboard</button>
          <p className="muted small">Any name and description. Under "Which API/SDKs", tick <b>Web API</b>.</p>
        </li>
        <li>
          <strong>Add this Redirect URI</strong> in the app's settings, exactly:
          <div className="copy-row">
            <code>{status.redirectUri}</code>
            <button className="btn btn-ghost btn-small sq" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
          </div>
        </li>
        <li>
          <strong>Paste the app's Client ID</strong> (from its Settings). It's not a secret, and it's stored only on this PC.
          <div className="copy-row">
            <input className="input sq" value={clientId} onChange={(e) => setClientId(e.currentTarget.value.trim())} placeholder="32 characters, e.g. 1a2b3c…" spellCheck={false} />
            <button className="btn btn-small sq" disabled={!clientId || busy !== null || clientId === status.clientId} onClick={saveId}>{busy === "save" ? "Saving…" : "Save"}</button>
          </div>
        </li>
        <li>
          <strong>Sign in</strong>: Spotify's own sign-in page opens in your browser. Echoes Music never sees your password.
          <div>
            <button className="btn btn-small sq" disabled={!status.clientId || busy !== null} onClick={signIn}>
              {busy === "signin" ? "Waiting for the browser…" : "Connect Spotify"}
            </button>
          </div>
        </li>
      </ol>
      <div>
        <button className="link-btn" disabled={busy !== null} onClick={useBuiltIn}>
          {refused ? "Try Echoes' built-in app again" : "Use Echoes' built-in app instead"}
        </button>
      </div>
      {error && !(refused && error.includes("built-in app")) && <div className="callout bad sq"><p>{error}</p></div>}
    </div>
  );
}

function BioSetting() {
  const [s, setS] = useState<MetadataSettings | null>(null);
  useEffect(() => void metadata.settings().then(setS).catch(() => {}), []);
  if (!s) return null;
  const change = async (patch: Partial<MetadataSettings>) => {
    const next = { ...s, ...patch };
    setS(next);
    await metadata.saveSettings(next).catch(() => {});
    invalidateMetadata();
  };
  return (
    <>
      <label className="toggle-row sq">
        <input type="checkbox" checked={s.wikipediaBios} onChange={(e) => change({ wikipediaBios: e.currentTarget.checked })} />
        <span>
          <strong>Artist biographies from Wikipedia</strong>
          <small className="muted">Looks up the artist's name on wikipedia.org (nothing else is sent). Results are cached for 30 days.</small>
        </span>
      </label>
      <label className="toggle-row sq">
        <input type="checkbox" checked={s.animatedCovers} onChange={(e) => change({ animatedCovers: e.currentTarget.checked })} />
        <span>
          <strong>Animated album covers</strong>
          <small className="muted">Plays Apple Music's motion artwork when an album has it (searches the iTunes catalog with the artist and album name). Results are cached on this PC.</small>
        </span>
      </label>
      <label className="toggle-row sq">
        <input type="checkbox" checked={s.recommendationLookups} onChange={(e) => change({ recommendationLookups: e.currentTarget.checked })} />
        <span>
          <strong>Look up new music for recommendations</strong>
          <small className="muted">Finds similar artists, tempo and genres on deezer.com and musicbrainz.org (artist names and song titles are sent, nothing else). Off: recommendations only come from your own library.</small>
        </span>
      </label>
    </>
  );
}

/** Is Soloist running on this PC and connected, and what that means. */
function SoloistStatus({ onManage }: { onManage: () => void }) {
  const { connection } = usePlayer();
  const view = describeConnection(connection, inTauri);
  const connected = connection?.phase === "connected";
  const where = connection?.port ? `127.0.0.1:${connection.port}` : "127.0.0.1";
  return (
    <div className={`callout sq soloist-status tone-${view.tone}`}>
      <div className="settings-row">
        <span>
          <strong className="status-line">
            <span className="conn-dot" aria-hidden="true" />
            {connected ? `Connected to Soloist on ${where}` : inTauri ? `Not running on ${where}` : "Not available in the browser"}
          </strong>
          <small>{view.label}{view.detail ? ` · ${view.detail}` : ""}</small>
        </span>
        <button className="btn btn-ghost btn-small sq" onClick={onManage}>Manage Soloist</button>
      </div>
      <p>
        Spotify Soloist is a small Spotify player that runs on your own computer; Echoes controls it over a local connection (127.0.0.1, never the internet).
        Everyone who uses Echoes needs Soloist on their own machine, with their own Soloist API key and their own Spotify account paired. These belong to
        your Echoes account: another account on this PC never sees them.
      </p>
    </div>
  );
}

function AutoplaySetting() {
  const { autoplay, setAutoplay } = usePlayer();
  return (
    <label className="toggle-row sq">
      <input type="checkbox" checked={autoplay} onChange={(e) => setAutoplay(e.currentTarget.checked)} />
      <span>
        <strong>Keep playing when the music runs out</strong>
        <small className="muted">Echoes picks songs that fit what you played, by artist, genre and tempo. Never a song from that playlist, your other playlists, your queue or your recent plays.</small>
      </span>
    </label>
  );
}

/** Dislikes are gone from the app; this only shows while songs disliked
 *  earlier remain (each one's "…" menu has "Remove dislike"). */
function PlaybackSettings() {
  const { skipDisliked, setSkipDisliked } = usePlayer();
  const { dislikedCount } = useLibrary();
  if (!dislikedCount) return null;
  return (
    <label className="toggle-row sq">
      <input type="checkbox" checked={skipDisliked} onChange={(e) => setSkipDisliked(e.currentTarget.checked)} />
      <span>
        <strong>Skip the {dislikedCount} {dislikedCount === 1 ? "song" : "songs"} I disliked before</strong>
        <small className="muted">The dislike button is gone. Songs you disliked earlier are skipped while this is on; remove a dislike from the song's "…" menu.</small>
      </span>
    </label>
  );
}

function VisibilitySetting() {
  const { visibility, loaded } = useVisibility();
  const [error, setError] = useState<string | null>(null);
  const change = (v: Visibility) => {
    setError(null);
    setVisibility(v).catch(() => setError("Couldn't change who can see your profile. Check your connection and try again."));
  };
  return (
    <div className="settings-row visibility-row">
      <span>
        <strong>Profile visibility</strong>
        <small>
          {visibility === "public"
            ? "Public: other Echoes listeners can find you by name and see your favorite songs and public playlists, including playlists of yours that are public on Spotify. Change any playlist on its own page. Never your email."
            : "Private: nobody else can find you or see your profile. Takes effect right away."}
          {!loaded && " (Not confirmed with the server yet.)"}
        </small>
        {error && <small className="bad-text">{error}</small>}
      </span>
      <div className="segmented sq" role="radiogroup" aria-label="Profile visibility">
        {(["public", "private"] as const).map((v) => (
          <button key={v} role="radio" aria-checked={visibility === v} className={`sq ${visibility === v ? "on" : ""}`} onClick={() => change(v)}>
            {v === "public" ? "Public" : "Private"}
          </button>
        ))}
      </div>
    </div>
  );
}

function AccountSettings() {
  const { user, signOut } = useAuth();
  const lib = useLibrary();
  const me = useIdentity();
  const { navigate } = useNav();
  const [busy, setBusy] = useState(false);
  const logOut = async () => {
    setBusy(true);
    try {
      await signOut();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="callout sq">
      <div className="settings-row">
        <span>
          <strong>{user ? `Signed in as ${me.name || user.email}` : "Local profile"}</strong>
          {user?.email && <small>{user.email}</small>}
        </span>
        <div className="row-gap">
          <button className="btn btn-ghost btn-small sq" onClick={() => navigate({ name: "profile" })}>Edit profile</button>
          {user && <button className="btn btn-ghost btn-small sq" onClick={() => void logOut()} disabled={busy}>{busy ? "Logging out…" : "Log out"}</button>}
        </div>
      </div>
      <p>
        {lib.sync === "synced" && "Favorites, dislikes and Echoes playlists are synced to your Echoes account."}
        {lib.sync === "syncing" && "Syncing your library…"}
        {lib.sync === "local" && "Favorites, dislikes and Echoes playlists are saved on this PC. Sign in from your profile to sync them."}
        {lib.sync === "error" && lib.syncError}
        {user && " Your Spotify connection and Soloist pairing belong to this account; logging out disconnects them on this PC until you sign in again."}
      </p>
      {user && <VisibilitySetting />}
    </div>
  );
}

function AboutSettings() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => void getVersion().then(setVersion).catch(() => {}), []);
  const update = useUpdate();
  const [checking, setChecking] = useState(false);
  const [said, setSaid] = useState("");
  const working = !!update && ["downloading", "waiting", "installing"].includes(update.phase);
  const offer = update?.phase === "available";
  const check = async () => {
    // Builds that can't update themselves open the download page.
    if (!update || update.phase === "off") return void soloist.open("releases");
    setChecking(true);
    setSaid(await updater.check().then((s) => (s.phase === "current" ? "You have the newest version." : ""), (e) => String(e)));
    setChecking(false);
  };
  return (
    <div className="row-gap about-row">
      <span className="muted">Echoes Music{version ? ` ${version}` : ""}</span>
      <button className="btn btn-ghost btn-small sq" disabled={checking || working} onClick={() => void check()}>{checking ? "Checking…" : "Check for updates"}</button>
      {offer && <button className="btn btn-small sq" onClick={() => void updater.install().catch(() => {})}>Update to {update.version}</button>}
      {said && !offer && <span className="muted small" role="status">{said}</span>}
      {offer && update.installAt && <span className="muted small">Installs by itself after {new Date(update.installAt).toLocaleString("en-GB", { weekday: "long", hour: "2-digit", minute: "2-digit" })}.</span>}
    </div>
  );
}

export function SettingsPage({ onOpenSoloist, onRunSetup }: { onOpenSoloist: () => void; onRunSetup: () => void }) {
  return (
    <div className="view settings-view">
      <header className="view-head"><h1>Settings</h1></header>
      <section>
        <h2 className="section-title">Profile &amp; account</h2>
        <AccountSettings />
        <div className="row-gap"><button className="btn btn-ghost btn-small sq" onClick={onRunSetup}>Run setup again</button></div>
      </section>
      <section>
        <h2 className="section-title">Appearance</h2>
        <AppearanceSettings />
      </section>
      <section>
        <h2 className="section-title">Lyrics</h2>
        <LyricsStyleSetting />
      </section>
      <section>
        <h2 className="section-title">Playback &amp; Soloist</h2>
        <SoloistStatus onManage={onOpenSoloist} />
        <AutoplaySetting />
        <PlaybackSettings />
      </section>
      {inTauri ? (
        <>
          <section>
            <h2 className="section-title">Spotify account (library &amp; pages)</h2>
            <SpotifyConnect />
          </section>
          <section>
            <h2 className="section-title">Music information</h2>
            <BioSetting />
          </section>
          <section>
            <h2 className="section-title">About</h2>
            <AboutSettings />
          </section>
        </>
      ) : (
        <p className="muted">Open the Echoes Music desktop app to change these settings.</p>
      )}
    </div>
  );
}
