// Settings: connect the official Spotify Web API (optional, for playlists and
// full album/artist pages) and choose whether bios come from Wikipedia.
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invalidateMetadata, metadata } from "../providers/metadata";
import type { MetadataSettings, WebStatus } from "../providers/metadata/types";
import { inTauri, soloist } from "../providers/playback/soloist";
import { usePlayer } from "../player/PlayerProvider";
import { useAuth } from "../auth/AuthProvider";
import { useLibrary } from "../library/LibraryProvider";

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
          Your playlists, Liked Songs and full album and artist pages now come from Spotify. Echoes Music only reads; it never changes your library.
          {status.builtIn ? " Connected through Echoes' built-in Spotify app." : " Connected through your own Spotify app."}
        </p>
        <div className="row-gap">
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
  const toggle = async (wikipediaBios: boolean) => {
    const next = { ...s, wikipediaBios };
    setS(next);
    await metadata.saveSettings(next).catch(() => {});
    invalidateMetadata();
  };
  return (
    <label className="toggle-row sq">
      <input type="checkbox" checked={s.wikipediaBios} onChange={(e) => toggle(e.currentTarget.checked)} />
      <span>
        <strong>Artist biographies from Wikipedia</strong>
        <small className="muted">Looks up the artist's name on wikipedia.org (nothing else is sent). Results are cached for 30 days.</small>
      </span>
    </label>
  );
}

function PlaybackSettings() {
  const { skipDisliked, setSkipDisliked } = usePlayer();
  return (
    <label className="toggle-row sq">
      <input type="checkbox" checked={skipDisliked} onChange={(e) => setSkipDisliked(e.currentTarget.checked)} />
      <span>
        <strong>Skip songs I've disliked</strong>
        <small className="muted">When a disliked song comes up, Echoes skips to the next one. Smart Shuffle always plays disliked songs last.</small>
      </span>
    </label>
  );
}

function AccountSettings() {
  const { user } = useAuth();
  const lib = useLibrary();
  return (
    <div className="callout sq">
      <strong>{user ? `Signed in as ${user.displayName || user.email}` : "Local profile"}</strong>
      <p>
        {lib.sync === "synced" && "Favorites, dislikes and Echoes playlists are synced to your Echoes account."}
        {lib.sync === "syncing" && "Syncing your library…"}
        {lib.sync === "local" && "Favorites, dislikes and Echoes playlists are saved on this PC. Sign in from your profile to sync them."}
        {lib.sync === "error" && lib.syncError}
      </p>
    </div>
  );
}

function AboutSettings() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => void getVersion().then(setVersion).catch(() => {}), []);
  return (
    <div className="row-gap about-row">
      <span className="muted">Echoes Music{version ? ` ${version}` : ""}</span>
      <button className="btn btn-ghost btn-small sq" onClick={() => void soloist.open("releases")}>Check for updates</button>
    </div>
  );
}

export function SettingsPage({ onOpenSoloist, onRunSetup }: { onOpenSoloist: () => void; onRunSetup: () => void }) {
  return (
    <div className="view settings-view">
      <header className="view-head"><h1>Settings</h1></header>
      <section>
        <h2 className="section-title">Account &amp; sync</h2>
        <AccountSettings />
        <div className="row-gap"><button className="btn btn-ghost btn-small sq" onClick={onRunSetup}>Run setup again</button></div>
      </section>
      <section>
        <h2 className="section-title">Playback</h2>
        <p className="muted">Spotify Soloist plays the music. <button className="link-btn" onClick={onOpenSoloist}>Soloist settings</button></p>
        <PlaybackSettings />
      </section>
      {inTauri ? (
        <>
          <section>
            <h2 className="section-title">Spotify library &amp; pages</h2>
            <SpotifyConnect />
          </section>
          <section>
            <h2 className="section-title">Artist info</h2>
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
