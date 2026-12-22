import { useEffect, useRef, useState } from "react";
import { AuthProvider, useAuth } from "./auth/AuthProvider";
import { useAccountActivation, type AccountState } from "./auth/account";
import { SignIn } from "./components/SignIn";
import { Sidebar } from "./components/Sidebar";
import { PlayerBar } from "./components/PlayerBar";
import { NowPlaying } from "./components/NowPlaying";
import { ExtendedView } from "./components/ExtendedView";
import { useUiSettings, useUiSettingsSync } from "./settings/ui";
import { useTheme } from "./settings/theme";
import { useSpotifyLikeSync } from "./library/spotifyLikes";
import { useDirectorySync } from "./social/directory";
import { useSpotifyPlaylistSync } from "./social/spotifyPlaylists";
import { UserPage } from "./pages/PeoplePages";
import { LibraryView } from "./components/views";
import { HomePage } from "./pages/HomePage";
import { WrappedPage } from "./pages/WrappedPage";
import { SearchPage } from "./pages/SearchPage";
import { SoloistOnboarding } from "./components/SoloistOnboarding";
import { PlayerProvider, usePlayer } from "./player/PlayerProvider";
import { useSpaceToPlayPause } from "./player/hooks";
import { NavigationProvider, useNav, type Route } from "./nav/Navigation";
import { AlbumPage, PlaylistPage, PlaylistsPage, TrackPage } from "./pages/CollectionPages";
import { ArtistPage } from "./pages/ArtistPage";
import { SettingsPage } from "./pages/SettingsPage";
import { ChevronLeftIcon, ChevronRightIcon } from "./components/icons";
import { LibraryProvider, playlistIdOf } from "./library/LibraryProvider";
import { useIdentity } from "./library/identity";
import { EchoesPlaylistPage, FavoritesPage, ProfilePage } from "./pages/LibraryPages";
import { LOCAL_MODE_KEY, SetupWizard, resetSetup, setupDone } from "./onboarding/SetupWizard";
import { UpdatePopup } from "./updates/UpdatePopup";
import "./styles.css";

const PANEL_KEY = "echoes.nowPlayingOpen";
const EXTENDED_KEY = "echoes.extendedView";

/** Leaves Extended View when the user goes to another page. */
function CloseOnNavigate({ onNavigate }: { onNavigate: () => void }) {
  const { route } = useNav();
  const first = useRef(true);
  const cb = useRef(onNavigate);
  cb.current = onNavigate;
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    cb.current();
  }, [route]);
  return null;
}

/** Applies the Appearance settings; Adaptive follows the playing song's cover. */
function ThemeController() {
  const ui = useUiSettings();
  const { snapshot } = usePlayer();
  const t = snapshot.track;
  useTheme(ui.appearance, t?.coverSmall ?? t?.coverLarge ?? null);
  useSpotifyLikeSync();
  const uid = useAuth().user?.uid ?? null;
  useSpotifyPlaylistSync(uid);
  useDirectorySync(uid);
  return null;
}

/** Soft orbs of light drifting behind the whole window; the glass panels let them through. */
function Ambient() {
  return <div className="ambient" aria-hidden="true"><i /><i /><i /><i /><i /></div>;
}

function UserChip({ onSignIn }: { onSignIn: () => void }) {
  const me = useIdentity();
  const { route, navigate } = useNav();
  return (
    <div className={`user-chip sq ${route.name === "profile" ? "on" : ""}`}>
      <button className="user-open" onClick={() => navigate({ name: "profile" })} title="Your profile">
        {me.avatar ? <img src={me.avatar} alt="" referrerPolicy="no-referrer" /> : <span className="avatar sq">{me.initial}</span>}
        <span className="user-name">{me.name}</span>
      </button>
      {me.isLocal && <button className="btn btn-small sq" onClick={onSignIn}>Sign in</button>}
    </div>
  );
}

function NavButtons() {
  const { canBack, canForward, back, forward } = useNav();
  return (
    <div className="nav-buttons">
      <button className="icon-btn round-btn" onClick={back} disabled={!canBack} aria-label="Back" title="Back (Alt+←)">
        <ChevronLeftIcon size={20} />
      </button>
      <button className="icon-btn round-btn" onClick={forward} disabled={!canForward} aria-label="Forward" title="Forward (Alt+→)">
        <ChevronRightIcon size={20} />
      </button>
    </div>
  );
}

const routeKey = (r: Route) => r.name + ("uri" in r ? `:${r.uri}` : "") + ("uid" in r ? `:${r.uid}` : "");

interface Actions {
  onOpenSetup: () => void;
  onRunSetup: () => void;
  onSignIn: () => void;
}

function Center({ onOpenSetup, onRunSetup, onSignIn }: Actions) {
  const { route } = useNav();
  switch (route.name) {
    case "home":
      return <HomePage />;
    case "search":
      return <SearchPage />;
    case "library":
      return <LibraryView />;
    case "playlists":
      return <PlaylistsPage />;
    case "settings":
      return <SettingsPage onOpenSoloist={onOpenSetup} onRunSetup={onRunSetup} />;
    case "favorites":
      return <FavoritesPage />;
    case "wrapped":
      return <WrappedPage />;
    case "profile":
      return <ProfilePage onSignIn={onSignIn} />;
    case "user":
      return <UserPage uid={route.uid} />;
    case "playlist": {
      const id = playlistIdOf(route.uri);
      return id ? <EchoesPlaylistPage id={id} /> : <PlaylistPage uri={route.uri} />;
    }
    case "album":
      return <AlbumPage uri={route.uri} />;
    case "artist":
      return <ArtistPage uri={route.uri} title={route.title} />;
    case "track":
      return <TrackPage uri={route.uri} />;
  }
}

function CenterView(actions: Actions) {
  const { route } = useNav();
  // A key per page resets page-local state and replays the enter animation.
  return <div key={routeKey(route)} className="page-enter"><Center {...actions} /></div>;
}

function Player({ onRunSetup, onSignIn }: { onRunSetup: () => void; onSignIn: () => void }) {
  const { togglePlay, error } = usePlayer();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [panelOpen, setPanelOpen] = useState(() => localStorage.getItem(PANEL_KEY) !== "false");
  const [setupOpen, setSetupOpen] = useState(false);
  const [extended, setExtended] = useState(() => localStorage.getItem(EXTENDED_KEY) === "true");

  useSpaceToPlayPause(togglePlay);

  useEffect(() => localStorage.setItem(PANEL_KEY, String(panelOpen)), [panelOpen]);
  useEffect(() => localStorage.setItem(EXTENDED_KEY, String(extended)), [extended]);

  const openSetup = () => setSetupOpen(true);
  return (
    <NavigationProvider scrollRef={scrollRef}>
      <CloseOnNavigate onNavigate={() => setExtended(false)} />
      <div className={`shell ${panelOpen ? "" : "np-collapsed"} ${extended ? "ext-open" : ""}`}>
        <Sidebar onOpenSetup={openSetup} />
        {extended && <ExtendedView onClose={() => setExtended(false)} />}
        <main className="main panel sq" inert={extended}>
          <div className="main-top">
            <NavButtons />
            <UserChip onSignIn={onSignIn} />
          </div>
          <div className="main-scroll" ref={scrollRef}>
            <CenterView onOpenSetup={openSetup} onRunSetup={onRunSetup} onSignIn={onSignIn} />
          </div>
        </main>
        <NowPlaying open={panelOpen && !extended} onClose={() => setPanelOpen(false)} onExtend={() => setExtended(true)} />
        <PlayerBar panelOpen={panelOpen} onTogglePanel={() => setPanelOpen((o) => !o)} />
        {error && <div className="toast sq" role="status">{error}</div>}
        {setupOpen && <SoloistOnboarding onClose={() => setSetupOpen(false)} />}
      </div>
    </NavigationProvider>
  );
}

/** Once per account: a connection saved before accounts were kept apart. */
function LegacyConnectionPrompt({ account }: { account: AccountState }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!account.legacyOffer) return null;
  const run = (f: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    f().catch((e) => setError(String(e))).finally(() => setBusy(false));
  };
  return (
    <div className="modal-backdrop">
      <div className="modal modal-sm sq" role="dialog" aria-modal="true" aria-labelledby="legacy-title">
        <h2 id="legacy-title">Is this Spotify connection yours?</h2>
        <p className="muted">
          This PC has a Spotify connection (Spotify sign-in, Soloist key and pairing) saved by an earlier version of Echoes Music,
          from before each account kept its own. Use it only if it's your Spotify account.
        </p>
        <p className="muted small">If it isn't yours, this account starts fresh and connects its own Spotify. The saved connection stays for its owner.</p>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button className="btn btn-ghost sq" disabled={busy} onClick={() => run(account.declineLegacy)}>Not mine, start fresh</button>
          <button className="btn sq" disabled={busy} onClick={() => run(account.claimLegacy)}>Yes, it's mine</button>
        </div>
      </div>
    </div>
  );
}

function Gate() {
  const { user, loading } = useAuth();
  const [localMode, setLocalModeState] = useState(() => localStorage.getItem(LOCAL_MODE_KEY) === "1");
  const [ready, setReady] = useState(setupDone);
  const setLocalMode = (on: boolean) => {
    setLocalModeState(on);
    if (on) localStorage.setItem(LOCAL_MODE_KEY, "1");
    else localStorage.removeItem(LOCAL_MODE_KEY);
  };
  // The account whose Spotify and Soloist connections Echoes may use.
  const profileId = loading ? null : user?.uid ?? (localMode ? "local" : null);
  const account = useAccountActivation(loading ? null : profileId);
  useUiSettingsSync(profileId, user?.uid ?? null);
  if (loading || !account.ready) return <main className="center muted">Loading…</main>;

  let screen;
  if (!ready) {
    screen = <SetupWizard localMode={localMode} onLocal={() => setLocalMode(true)} onDone={() => setReady(true)} />;
  } else if (!user && !localMode) {
    screen = (
      <main className="center">
        <div className="signin-stack">
          <SignIn />
          <button className="link-btn" onClick={() => setLocalMode(true)}>Continue without an account (local profile)</button>
        </div>
      </main>
    );
  } else {
    screen = (
      <Player
        onSignIn={() => setLocalMode(false)}
        onRunSetup={() => {
          resetSetup();
          setReady(false);
        }}
      />
    );
  }
  return (
    <LibraryProvider uid={user?.uid ?? null}>
      <PlayerProvider>
        <ThemeController />
        {screen}
        <LegacyConnectionPrompt account={account} />
        <UpdatePopup />
      </PlayerProvider>
    </LibraryProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Ambient />
      <Gate />
    </AuthProvider>
  );
}
