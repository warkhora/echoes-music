import { useEffect, useRef, useState } from "react";
import { AuthProvider, useAuth } from "./auth/AuthProvider";
import { SignIn } from "./components/SignIn";
import { Sidebar } from "./components/Sidebar";
import { PlayerBar } from "./components/PlayerBar";
import { NowPlaying } from "./components/NowPlaying";
import { HomeView, LibraryView, SearchView } from "./components/views";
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
import "./styles.css";

const PANEL_KEY = "echoes.nowPlayingOpen";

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

const routeKey = (r: Route) => r.name + ("uri" in r ? `:${r.uri}` : "");

interface Actions {
  onOpenSetup: () => void;
  onRunSetup: () => void;
  onSignIn: () => void;
}

function Center({ onOpenSetup, onRunSetup, onSignIn }: Actions) {
  const { route } = useNav();
  switch (route.name) {
    case "home":
      return <HomeView />;
    case "search":
      return <SearchView />;
    case "library":
      return <LibraryView />;
    case "playlists":
      return <PlaylistsPage />;
    case "settings":
      return <SettingsPage onOpenSoloist={onOpenSetup} onRunSetup={onRunSetup} />;
    case "favorites":
      return <FavoritesPage />;
    case "profile":
      return <ProfilePage onSignIn={onSignIn} />;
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

  useSpaceToPlayPause(togglePlay);

  useEffect(() => localStorage.setItem(PANEL_KEY, String(panelOpen)), [panelOpen]);

  const openSetup = () => setSetupOpen(true);
  return (
    <NavigationProvider scrollRef={scrollRef}>
      <div className={`shell ${panelOpen ? "" : "np-collapsed"}`}>
        <Sidebar onOpenSetup={openSetup} />
        <main className="main panel sq">
          <div className="main-top">
            <NavButtons />
            <UserChip onSignIn={onSignIn} />
          </div>
          <div className="main-scroll" ref={scrollRef}>
            <CenterView onOpenSetup={openSetup} onRunSetup={onRunSetup} onSignIn={onSignIn} />
          </div>
        </main>
        <NowPlaying open={panelOpen} onClose={() => setPanelOpen(false)} />
        <PlayerBar panelOpen={panelOpen} onTogglePanel={() => setPanelOpen((o) => !o)} />
        {error && <div className="toast sq" role="status">{error}</div>}
        {setupOpen && <SoloistOnboarding onClose={() => setSetupOpen(false)} />}
      </div>
    </NavigationProvider>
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
  if (loading) return <main className="center muted">Loading…</main>;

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
      <PlayerProvider>{screen}</PlayerProvider>
    </LibraryProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}
