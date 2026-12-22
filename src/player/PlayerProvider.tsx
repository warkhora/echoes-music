// Player state for the whole UI. Picks the live Soloist backend when it's
// connected, paired and has something loaded; otherwise the mock player.
// Components only see the normalized snapshot and these actions.
//
// Nothing here (or anywhere in the frontend) chooses the next song: actions say
// what you want, and Rust's soloist/conductor.rs decides what plays when.
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { FadeController } from "./fade";
import { MOCK_TRACKS, MockPlayer, type MockPlaylist } from "../providers/playback/mock";
import type { TrackRow } from "../providers/metadata/types";
import { uriKind } from "../providers/metadata/types";
import { inTauri, soloist, soloistBackend } from "../providers/playback/soloist";
import type { ConnectionInfo, PlaybackBackend, PlaybackCommand, PlaybackSnapshot, RepeatMode, ShuffleMode } from "../providers/playback/types";
import { rowFromSaved, useLibrary, type SavedTrack } from "../library/LibraryProvider";
import { metadata } from "../providers/metadata";

export type PlayerMode = "live" | "mock";
type PlayContext = { uri: string; name: string } | null;

interface PlayerContextValue {
  mode: PlayerMode;
  snapshot: PlaybackSnapshot;
  connection: ConnectionInfo | null;
  isPlaying: boolean;
  /** The user's volume, 0..100 (not the momentary value during a fade). */
  volume: number;
  fading: boolean;
  error: string | null;
  togglePlay: () => void;
  next: () => void;
  previous: () => void;
  seek: (positionMs: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  shuffleMode: ShuffleMode;
  cycleShuffle: () => void;
  cycleRepeat: () => void;
  addToQueue: (tracks: SavedTrack[]) => void;
  /** Play a whole album or playlist by its link. */
  playUri: (uri: string) => void;
  /** Jump to a song in the queue. */
  skipTo: (uid: string) => void;
  removeFromQueue: (uid: string) => void;
  /** Forget the songs you queued (the playing list stays). */
  clearQueue: () => void;
  skipDisliked: boolean;
  setSkipDisliked: (on: boolean) => void;
  /** When the music runs out, Echoes' own recommendations go on. */
  autoplay: boolean;
  setAutoplay: (on: boolean) => void;
  notify: (message: string) => void;
  activate: () => void;
  playMockPlaylist: (p: MockPlaylist, startAt?: number) => void;
  /**
   * Play `rows` from `index`, or all of them (null: from the top, or from a random
   * song when shuffle is on). `shuffle` overrides the shuffle button for this list.
   */
  playList: (rows: TrackRow[], index: number | null, context?: PlayContext, shuffle?: ShuffleMode) => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);
const OWN_VOLUME_GUARD_MS = 900;
const isPlayingStatus = (s: PlaybackSnapshot) => s.status === "playing" || s.status === "buffering";
const NEXT_SHUFFLE: Record<ShuffleMode, ShuffleMode> = { off: "shuffle", shuffle: "smart", smart: "off" };
const NEXT_REPEAT: Record<RepeatMode, RepeatMode> = { off: "context", context: "track", track: "off" };
const PAUSE_CONFIRM_TIMEOUT_MS = 1500;
const SMART_KEY = "echoes.smartShuffle";
const SKIP_DISLIKED_KEY = "echoes.skipDisliked";
const AUTOPLAY_KEY = "echoes.autoplay";
/** Library songs sent along for "never recommend these". */
const MAX_LIBRARY = 5000;
const PREFS_DELAY_MS = 400;

/** Shown while Soloist is paired but hasn't reported a playback state yet. */
const EMPTY_LIVE: PlaybackSnapshot = {
  status: "idle",
  track: null,
  trackSource: "context",
  context: null,
  position: { positionMs: 0, timestampMs: 0, speed: 0 },
  volume: 80,
  isActive: false,
  shuffle: false,
  shuffleMode: "off",
  repeat: "off",
  capabilities: { play: true, pause: false, seek: false, skipNext: false, skipPrev: false, shuffle: false, repeat: false },
  queue: [],
  history: [],
};

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [mock] = useState(() => new MockPlayer());
  const [mockSnap, setMockSnap] = useState<PlaybackSnapshot>(mock.snapshot);
  const [liveSnap, setLiveSnap] = useState<PlaybackSnapshot | null>(null);
  const [connection, setConnection] = useState<ConnectionInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const library = useLibrary();
  const [skipDisliked, setSkipDislikedState] = useState(() => localStorage.getItem(SKIP_DISLIKED_KEY) !== "false");
  const [autoplay, setAutoplayState] = useState(() => localStorage.getItem(AUTOPLAY_KEY) !== "false");

  // ---- Sources ----
  useEffect(() => mock.subscribe(setMockSnap), [mock]);
  useEffect(() => () => mock.dispose(), [mock]);

  useEffect(() => {
    if (!inTauri) return;
    const offs = [soloist.onConnection(setConnection), soloist.onSnapshot(setLiveSnap), soloist.onError((m) => showError(m))];
    soloist.connection().then(setConnection).catch(() => {});
    soloist.snapshot().then(setLiveSnap).catch(() => {});
    return () => offs.forEach((p) => p.then((off) => off()));
  }, []);

  // Live as soon as Soloist is paired, even with nothing loaded: never fall back
  // to the (silent) demo while real Spotify playback is available.
  const mode: PlayerMode = inTauri && connection?.phase === "connected" && connection.loggedIn ? "live" : "mock";
  const snapshot = mode === "live" ? (liveSnap ?? EMPTY_LIVE) : mockSnap;

  // Lets a fade-out wait until Soloist has really paused before it puts the volume back.
  const pausedWaiters = useRef<(() => void)[]>([]);
  useEffect(() => {
    if (isPlayingStatus(snapshot)) return;
    pausedWaiters.current.splice(0).forEach((resolve) => resolve());
  }, [snapshot.status]);

  // ---- Commands ----
  const errorTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  function showError(message: string) {
    setError(message);
    clearTimeout(errorTimer.current);
    errorTimer.current = setTimeout(() => setError(null), 4500);
  }

  const backend = useRef<PlaybackBackend>(mock);
  backend.current = mode === "live" ? soloistBackend : mock;
  const lastOwnVolumeAt = useRef(0);

  const send = useCallback(async (cmd: PlaybackCommand) => {
    if (cmd.type === "setVolume") lastOwnVolumeAt.current = Date.now();
    try {
      await backend.current.send(cmd);
    } catch (e) {
      showError(typeof e === "string" ? e : "Couldn't reach the player.");
    }
  }, []);

  const [fade] = useState(
    () =>
      new FadeController(
        {
          setVolume: (volume) => send({ type: "setVolume", volume }),
          play: () => send({ type: "play" }),
          pause: () => send({ type: "pause" }),
          // Soloist reports `paused` ~300 ms after the command. Restoring the
          // volume before that made the last moment play at full volume.
          waitPaused: () =>
            backend.current === mock
              ? Promise.resolve()
              : new Promise<void>((resolve) => {
                  const timer = setTimeout(done, PAUSE_CONFIRM_TIMEOUT_MS);
                  function done() {
                    clearTimeout(timer);
                    resolve();
                  }
                  pausedWaiters.current.push(done);
                }),
        },
        { volume: mock.snapshot.volume, playing: isPlayingStatus(mock.snapshot) },
      ),
  );
  useEffect(() => {
    fade.onChange = rerender;
    // Closing or reloading the window mid-fade must not leave Soloist at a low volume.
    const onUnload = () => fade.dispose();
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      fade.onChange = null;
      fade.dispose();
    };
  }, [fade]);

  // Follow changes made outside Echoes Music (Spotify app, end of queue, mode switch).
  useEffect(() => {
    if (fade.isFading) return;
    const recentlyOurs = Date.now() - lastOwnVolumeAt.current < OWN_VOLUME_GUARD_MS;
    fade.sync({ playing: isPlayingStatus(snapshot), volume: recentlyOurs ? fade.volume : snapshot.volume });
    rerender();
  }, [fade, mode, snapshot.status, snapshot.volume, fade.isFading]);

  // ---- Volume that survives restarts ----
  // The Rust side starts Soloist at the remembered volume (or 80 if that was
  // near 0). A Soloist we didn't start, or one that comes up nearly silent,
  // is raised to that level once per session.
  const volumeLimits = useRef({ startup: 80, min: 15 });
  useEffect(() => {
    if (!inTauri) return;
    soloist
      .getSetup()
      .then((s) => (volumeLimits.current = { startup: s.startupVolume, min: s.minStartupVolume }))
      .catch(() => {});
  }, []);
  const hasLiveState = liveSnap !== null;
  const checkedSession = useRef(false);
  if (mode !== "live") checkedSession.current = false;
  useEffect(() => {
    if (mode !== "live" || !liveSnap || checkedSession.current || fade.isFading) return;
    checkedSession.current = true;
    const { startup, min } = volumeLimits.current;
    if (liveSnap.volume < min) {
      void fade.setVolume(startup);
      rerender();
    }
  }, [mode, liveSnap, fade]);
  useEffect(() => {
    // Only the user's own choice (never a value mid-fade, never the demo's).
    if (mode !== "live" || !hasLiveState || fade.isFading) return;
    const volume = fade.volume;
    const t = setTimeout(() => void soloist.rememberVolume(volume).catch(() => {}), 800);
    return () => clearTimeout(t);
  }, [mode, hasLiveState, fade.volume, fade.isFading]);

  // ---- What the queue control (Rust) needs to know ----
  const currentUri = snapshot.track?.uri ?? null;
  const playingNow = isPlayingStatus(snapshot);
  useEffect(() => {
    if (currentUri && playingNow) library.noteRecent(currentUri);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUri, playingNow]);

  const { favorites, playlists, disliked, recent } = library;
  useEffect(() => {
    if (!inTauri) return;
    const t = setTimeout(() => {
      const songs = playlists.flatMap((p) => p.tracks).slice(0, MAX_LIBRARY);
      const prefs = { autoplay, skipDisliked, favorites: favorites.slice(0, MAX_LIBRARY).map(rowFromSaved), library: songs.map(rowFromSaved), disliked, recent };
      void soloistBackend.send({ type: "setPrefs", prefs }).catch(() => {});
    }, PREFS_DELAY_MS);
    return () => clearTimeout(t);
  }, [autoplay, skipDisliked, favorites, playlists, disliked, recent]);

  // Smart Shuffle was remembered here before 2.3; the queue control keeps it now.
  useEffect(() => {
    if (mode !== "live" || localStorage.getItem(SMART_KEY) === null) return;
    if (localStorage.getItem(SMART_KEY) === "true") void send({ type: "setShuffle", mode: "smart" });
    localStorage.removeItem(SMART_KEY);
  }, [mode, send]);

  function playList(rows: TrackRow[], index: number | null, context: PlayContext = null, shuffle?: ShuffleMode) {
    const row = rows[index ?? 0];
    if (!row) return;
    const ctx = context ? { uri: context.uri, kind: uriKind(context.uri) ?? "playlist", name: context.name } : null;
    if (row.uri.startsWith("mock:")) {
      if (mode === "live") return showError("That's a demo song. Open one of your own playlists to play it on Spotify.");
      const tracks = rows.map((r) => MOCK_TRACKS.find((t) => t.uri === r.uri)).filter((t) => !!t);
      mock.playTracks(tracks, tracks.findIndex((t) => t.uri === row.uri), ctx);
      if (shuffle && shuffle !== "off") void mock.send({ type: "setShuffle", mode: shuffle });
      return;
    }
    if (mode !== "live") return showError("Connect Spotify Soloist to play Spotify songs.");
    void send({ type: "playList", context: ctx, rows, index, shuffle: shuffle ?? null });
  }

  /** With its songs when Echoes can read them, so Echoes keeps the order; else Spotify runs it. */
  async function playUri(uri: string) {
    if (mode !== "live") return showError("Connect Spotify Soloist to play Spotify music.");
    const kind = uriKind(uri);
    const page =
      kind === "album" ? await metadata.album(uri).then((p) => ({ ...p, name: p.album.name }), () => null)
      : kind === "playlist" ? await metadata.playlist(uri).then((p) => ({ ...p, name: p.playlist.name }), () => null)
      : null;
    if (page?.source === "spotify" && page.tracks.length) return playList(page.tracks, null, { uri, name: page.name });
    void send({ type: "play", uri });
  }

  const muteMemory = useRef(80);
  const demoNoticeShown = useRef(false);

  const value = useMemo<PlayerContextValue>(
    () => ({
      mode,
      snapshot,
      connection,
      isPlaying: fade.isFading ? fade.isPlaying : isPlayingStatus(snapshot),
      volume: fade.volume,
      fading: fade.isFading,
      error,
      togglePlay: () => {
        // Live with nothing loaded: still send play, so Soloist resumes the
        // account's last session or reports why it can't.
        if (!snapshot.track && mode !== "live") return;
        if (mode === "mock" && !fade.isPlaying && !demoNoticeShown.current) {
          demoNoticeShown.current = true;
          showError("Demo tracks have no sound. Connect Spotify Soloist to hear real music.");
        }
        void fade.toggle();
        rerender();
      },
      next: () => void send({ type: "next" }),
      previous: () => void send({ type: "previous" }),
      seek: (positionMs) => void send({ type: "seek", positionMs }),
      setVolume: (v) => {
        void fade.setVolume(v);
        rerender();
      },
      toggleMute: () => {
        if (fade.volume > 0) {
          muteMemory.current = fade.volume;
          void fade.setVolume(0);
        } else {
          void fade.setVolume(muteMemory.current || 80);
        }
        rerender();
      },
      shuffleMode: snapshot.shuffleMode,
      cycleShuffle: () => void send({ type: "setShuffle", mode: NEXT_SHUFFLE[snapshot.shuffleMode] }),
      playUri: (uri) => void playUri(uri),
      addToQueue: (items) => {
        const rows = items.map(rowFromSaved);
        const uris = rows.map((i) => i.uri);
        if (!uris.length) return;
        if (mode === "live" && !uris.some((u) => u.startsWith("spotify:track:"))) return showError("Only Spotify songs can be queued.");
        if (mode === "mock" && !uris.some((u) => u.startsWith("mock:"))) return showError("Connect Spotify Soloist to queue Spotify songs.");
        void send({ type: "addToQueue", rows }).then(() => showError(uris.length === 1 ? "Added to queue." : `Added ${uris.length} songs to the queue.`));
      },
      skipTo: (uid) => void send({ type: "skipTo", uid }),
      removeFromQueue: (uid) => void send({ type: "removeFromQueue", uid }),
      clearQueue: () => void send({ type: "clearQueue" }),
      skipDisliked,
      setSkipDisliked: (on) => {
        setSkipDislikedState(on);
        localStorage.setItem(SKIP_DISLIKED_KEY, String(on));
      },
      autoplay,
      setAutoplay: (on) => {
        setAutoplayState(on);
        localStorage.setItem(AUTOPLAY_KEY, String(on));
      },
      notify: showError,
      cycleRepeat: () => void send({ type: "setRepeat", mode: NEXT_REPEAT[snapshot.repeat] }),
      activate: () => void send({ type: "activate" }),
      playMockPlaylist: (p, startAt = 0) => {
        if (mode !== "mock") return;
        mock.playPlaylist(p, startAt);
      },
      playList,
    }),
    // fade's fields are read on every render (rerender() is called when they change)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, snapshot, connection, error, fade.isFading, fade.isPlaying, fade.volume, skipDisliked, autoplay],
  );

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayer must be used inside <PlayerProvider>");
  return ctx;
}
