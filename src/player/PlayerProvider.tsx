// Player state for the whole UI. Picks the live Soloist backend when it's
// connected, paired and has something loaded; otherwise the mock player.
// Components only see the normalized snapshot and these actions.
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { FadeController } from "./fade";
import { MOCK_TRACKS, MockPlayer, type MockPlaylist } from "../providers/playback/mock";
import type { TrackRow } from "../providers/metadata/types";
import { uriKind } from "../providers/metadata/types";
import { inTauri, soloist, soloistBackend } from "../providers/playback/soloist";

/** Rust's PLAY_LIST_QUEUE_MAX: songs queued after the first by `playList`. */
const PLAY_QUEUE_FIRST = 20;
import type { ConnectionInfo, PlaybackBackend, PlaybackCommand, PlaybackSnapshot, RepeatMode } from "../providers/playback/types";
import { smartOrder, smartWeight, useLibrary } from "../library/LibraryProvider";

export type PlayerMode = "live" | "mock";
/** off → Spotify's shuffle → Echoes Smart Shuffle → off. */
export type ShuffleMode = "off" | "shuffle" | "smart";
type PlayContext = { uri: string; name: string; playable: boolean } | null;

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
  setShuffle: (enabled: boolean) => void;
  shuffleMode: ShuffleMode;
  cycleShuffle: () => void;
  cycleRepeat: () => void;
  /** Start `rows` in Smart Shuffle order (whatever the shuffle mode). */
  playSmart: (rows: TrackRow[], context?: PlayContext) => void;
  addToQueue: (rows: { uri: string }[]) => void;
  /** Play a whole album/playlist from Spotify, in its own order. */
  playUri: (uri: string) => void;
  /** Skip ahead to the `index`-th song in the queue. */
  skipTo: (index: number) => void;
  skipDisliked: boolean;
  setSkipDisliked: (on: boolean) => void;
  notify: (message: string) => void;
  activate: () => void;
  playMockPlaylist: (p: MockPlaylist, startAt?: number) => void;
  /** Click-to-play: start `rows` at `index`, from `context` (a playlist/album) when given. */
  playList: (rows: TrackRow[], index: number, context?: PlayContext) => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);
const OWN_VOLUME_GUARD_MS = 900;
const isPlayingStatus = (s: PlaybackSnapshot) => s.status === "playing" || s.status === "buffering";
const NEXT_REPEAT: Record<RepeatMode, RepeatMode> = { off: "context", context: "track", track: "off" };
const PAUSE_CONFIRM_TIMEOUT_MS = 1500;
const SMART_KEY = "echoes.smartShuffle";
const SKIP_DISLIKED_KEY = "echoes.skipDisliked";
/** Smart Shuffle keeps at least this many of its songs queued in Soloist. */
const SMART_QUEUE_LOW = 5;
const SMART_TOP_UP = 10;
const SKIP_GAP_MS = 260;

interface SmartSession {
  order: string[];
  /** Next index in `order` not yet sent to Soloist. */
  next: number;
}

/** Shown while Soloist is paired but hasn't reported a playback state yet. */
const EMPTY_LIVE: PlaybackSnapshot = {
  status: "idle",
  track: null,
  context: null,
  position: { positionMs: 0, timestampMs: 0, speed: 0 },
  volume: 80,
  isActive: false,
  shuffle: false,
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
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const [smartOn, setSmartOn] = useState(() => localStorage.getItem(SMART_KEY) === "true");
  const [skipDisliked, setSkipDislikedState] = useState(() => localStorage.getItem(SKIP_DISLIKED_KEY) !== "false");
  const smartSession = useRef<SmartSession | null>(null);
  useEffect(() => localStorage.setItem(SMART_KEY, String(smartOn)), [smartOn]);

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

  // ---- Listening memory, dislikes and Smart Shuffle top-ups ----
  const currentUri = snapshot.track?.uri ?? null;
  const playingNow = isPlayingStatus(snapshot);
  const skippedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!currentUri || !playingNow) return;
    library.noteRecent(currentUri);
    if (skipDisliked && library.prefOf(currentUri) === "dislike" && skippedFor.current !== currentUri && snapshot.capabilities.skipNext) {
      skippedFor.current = currentUri;
      showError("Skipped a song you disliked.");
      void send({ type: "next" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUri, playingNow]);

  const lastTopUp = useRef(0);
  useEffect(() => {
    const s = smartSession.current;
    if (!s || mode !== "live" || s.next >= s.order.length) return;
    const ours = snapshot.queue.filter((q) => q.source === "queue").length;
    if (ours >= SMART_QUEUE_LOW || Date.now() - lastTopUp.current < 4000) return;
    lastTopUp.current = Date.now();
    const uris = s.order.slice(s.next, s.next + SMART_TOP_UP);
    s.next += uris.length;
    void send({ type: "addToQueue", uris });
  }, [snapshot.queue, mode, send]);

  /** Plays `order` (already arranged) from its first song. */
  function startOrder(rows: TrackRow[], ctx: PlayContext, smart: boolean) {
    if (!rows.length) return;
    const first = rows[0];
    if (first.uri.startsWith("mock:")) {
      if (mode === "live") return showError("That's a demo song. Open one of your own playlists to play it on Spotify.");
      const tracks = rows.map((r) => MOCK_TRACKS.find((t) => t.uri === r.uri)).filter((t) => !!t);
      const c = ctx ? { uri: ctx.uri, kind: uriKind(ctx.uri) ?? "playlist", name: ctx.name } : null;
      smartSession.current = null;
      mock.playTracks(tracks, 0, c);
      return;
    }
    if (mode !== "live") return showError("Connect Spotify Soloist to play Spotify songs.");
    const uris = rows.filter((r) => r.playable).map((r) => r.uri);
    if (!uris.length) return showError("Spotify says these songs aren't available to play.");
    if (smart) {
      // Soloist can queue but not replace a queue, so Smart Shuffle feeds it in batches.
      if (snapshot.shuffle) void send({ type: "setShuffle", enabled: false });
      smartSession.current = { order: uris, next: Math.min(uris.length, 1 + PLAY_QUEUE_FIRST) };
      lastTopUp.current = Date.now();
    } else smartSession.current = null;
    void send({ type: "playList", contextUri: null, trackUris: uris, index: 0 });
  }

  function arrangeSmart(rows: TrackRow[], first?: TrackRow): TrackRow[] {
    const lib = libraryRef.current;
    const rest = rows.filter((r) => r !== first);
    const ordered = smartOrder(rest, (u) => smartWeight(u, lib.prefOf, lib.recent));
    return first ? [first, ...ordered] : ordered;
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
      setShuffle: (enabled) => void send({ type: "setShuffle", enabled }),
      shuffleMode: smartOn ? "smart" : snapshot.shuffle ? "shuffle" : "off",
      cycleShuffle: () => {
        if (smartOn) {
          setSmartOn(false);
          smartSession.current = null;
          return;
        }
        if (!snapshot.shuffle) return void send({ type: "setShuffle", enabled: true });
        void send({ type: "setShuffle", enabled: false });
        setSmartOn(true);
        showError("Smart Shuffle is on: it starts with the next playlist, album or Favorites you play.");
      },
      playSmart: (rows, context) => startOrder(arrangeSmart(rows), context ?? null, true),
      playUri: (uri) => {
        if (mode !== "live") return showError("Connect Spotify Soloist to play Spotify music.");
        smartSession.current = null;
        void send({ type: "play", uri });
      },
      addToQueue: (items) => {
        const uris = items.map((i) => i.uri);
        if (!uris.length) return;
        if (mode === "live" && !uris.some((u) => u.startsWith("spotify:track:"))) return showError("Only Spotify songs can be queued.");
        if (mode === "mock" && !uris.some((u) => u.startsWith("mock:"))) return showError("Connect Spotify Soloist to queue Spotify songs.");
        void send({ type: "addToQueue", uris }).then(() => showError(uris.length === 1 ? "Added to queue." : `Added ${uris.length} songs to the queue.`));
      },
      skipTo: (index) => {
        void (async () => {
          for (let i = 0; i <= index; i++) {
            await send({ type: "next" });
            if (i < index) await new Promise((r) => setTimeout(r, SKIP_GAP_MS));
          }
        })();
      },
      skipDisliked,
      setSkipDisliked: (on) => {
        setSkipDislikedState(on);
        localStorage.setItem(SKIP_DISLIKED_KEY, String(on));
      },
      notify: showError,
      cycleRepeat: () => void send({ type: "setRepeat", mode: NEXT_REPEAT[snapshot.repeat] }),
      activate: () => void send({ type: "activate" }),
      playMockPlaylist: (p, startAt = 0) => {
        if (mode !== "mock") return;
        mock.playPlaylist(p, startAt);
      },
      playList: (rows, index, context) => {
        const row = rows[index];
        if (!row) return;
        if (smartOn) return startOrder(arrangeSmart(rows, row), context ?? null, true);
        smartSession.current = null;
        const isDemoRow = row.uri.startsWith("mock:");
        if (isDemoRow) {
          if (mode === "live") return showError("That's a demo song. Open one of your own playlists to play it on Spotify.");
          const tracks = rows.map((r) => MOCK_TRACKS.find((t) => t.uri === r.uri)).filter((t) => !!t);
          const start = tracks.findIndex((t) => t.uri === row.uri);
          const ctx = context ? { uri: context.uri, kind: uriKind(context.uri) ?? "playlist", name: context.name } : null;
          mock.playTracks(tracks, start, ctx);
          return;
        }
        if (mode !== "live") return showError("Connect Spotify Soloist to play Spotify songs.");
        if (!row.playable) return showError("Spotify says this song isn't available to play.");
        const playable = rows.filter((r) => r.playable);
        const at = playable.indexOf(row);
        // The context can only be used when it starts at the first playable song.
        const contextUri = context?.playable && at === 0 && rows.indexOf(row) === 0 ? context.uri : null;
        void send({ type: "playList", contextUri, trackUris: playable.map((r) => r.uri), index: at });
      },
    }),
    // fade's fields are read on every render (rerender() is called when they change)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, snapshot, connection, error, fade.isFading, fade.isPlaying, fade.volume, smartOn, skipDisliked],
  );

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayer must be used inside <PlayerProvider>");
  return ctx;
}
