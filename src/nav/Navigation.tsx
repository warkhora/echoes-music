// Browser-like history for the center view: navigate, back, forward, with
// each page's scroll position remembered. Alt+←/→ and the mouse's back and
// forward buttons work too.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { uriKind } from "../providers/metadata/types";
import { isEditableTarget } from "../player/hooks";

export type Route =
  | { name: "home" }
  | { name: "search" }
  | { name: "library" }
  | { name: "playlists" }
  | { name: "settings" }
  | { name: "favorites" }
  | { name: "wrapped" }
  | { name: "profile" }
  | { name: "user"; uid: string }
  | { name: "playlist"; uri: string }
  | { name: "album"; uri: string }
  | { name: "artist"; uri: string; title?: string }
  | { name: "track"; uri: string };

const MAX_HISTORY = 100;

export const sameRoute = (a: Route, b: Route) =>
  a.name === b.name && ("uri" in a ? a.uri : "") === ("uri" in b ? b.uri : "") && ("uid" in a ? a.uid : "") === ("uid" in b ? b.uid : "");

/** The page for a Spotify/demo link, or null if it has none. */
export function routeFor(uri: string | null | undefined, title?: string): Route | null {
  if (!uri) return null;
  switch (uriKind(uri)) {
    case "artist":
      return { name: "artist", uri, title };
    case "album":
      return { name: "album", uri };
    case "track":
      return { name: "track", uri };
    case "playlist":
    case "collection":
      return { name: "playlist", uri };
    default:
      return null;
  }
}

interface NavValue {
  route: Route;
  canBack: boolean;
  canForward: boolean;
  navigate: (r: Route) => void;
  back: () => void;
  forward: () => void;
  /** Open the page for a link (no-op if it has none). */
  open: (uri: string | null | undefined, title?: string) => void;
}

const NavContext = createContext<NavValue | null>(null);

export function NavigationProvider({ children, scrollRef }: { children: ReactNode; scrollRef: RefObject<HTMLElement | null> }) {
  const [state, setState] = useState<{ stack: Route[]; index: number }>({ stack: [{ name: "home" }], index: 0 });
  const scrolls = useRef<number[]>([0]);
  const pendingScroll = useRef<number>(0);

  const saveScroll = () => {
    scrolls.current[state.index] = scrollRef.current?.scrollTop ?? 0;
  };

  const navigate = useCallback(
    (r: Route) => {
      if (sameRoute(r, state.stack[state.index])) {
        scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      saveScroll();
      const stack = [...state.stack.slice(0, state.index + 1), r].slice(-MAX_HISTORY);
      scrolls.current = [...scrolls.current.slice(0, state.index + 1), 0].slice(-MAX_HISTORY);
      pendingScroll.current = 0;
      setState({ stack, index: stack.length - 1 });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state],
  );

  const go = useCallback(
    (delta: number) => {
      const index = state.index + delta;
      if (index < 0 || index >= state.stack.length) return;
      saveScroll();
      pendingScroll.current = scrolls.current[index] ?? 0;
      setState({ ...state, index });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state],
  );

  // Restore the scroll position after the page has rendered (twice: pages
  // with cached data render at full height at once, others a moment later).
  useEffect(() => {
    const top = pendingScroll.current;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = top;
    const t = setTimeout(() => (el.scrollTop = top), 120);
    return () => clearTimeout(t);
  }, [state, scrollRef]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || isEditableTarget(e.target)) return;
      if (e.key === "ArrowLeft") (e.preventDefault(), go(-1));
      if (e.key === "ArrowRight") (e.preventDefault(), go(1));
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) (e.preventDefault(), go(-1));
      if (e.button === 4) (e.preventDefault(), go(1));
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onMouse);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onMouse);
    };
  }, [go]);

  const value = useMemo<NavValue>(
    () => ({
      route: state.stack[state.index],
      canBack: state.index > 0,
      canForward: state.index < state.stack.length - 1,
      navigate,
      back: () => go(-1),
      forward: () => go(1),
      open: (uri, title) => {
        const r = routeFor(uri, title);
        if (r) navigate(r);
      },
    }),
    [state, navigate, go],
  );

  return <NavContext.Provider value={value}>{children}</NavContext.Provider>;
}

export function useNav(): NavValue {
  const ctx = useContext(NavContext);
  if (!ctx) throw new Error("useNav must be used inside <NavigationProvider>");
  return ctx;
}
