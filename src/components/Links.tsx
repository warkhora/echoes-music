// Clickable names: artists, albums, songs and playlists open their page in
// the center view. Names without a page render as plain text.
import { Fragment, type MouseEvent, type ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { routeFor, useNav } from "../nav/Navigation";
import { inTauri } from "../providers/playback/soloist";

/** Opens an http(s) link in the default browser. */
export function openExternal(url: string) {
  if (!/^https:\/\//.test(url)) return;
  if (inTauri) void openUrl(url).catch(() => {});
  else window.open(url, "_blank", "noopener,noreferrer");
}

interface Named {
  uri: string;
  name: string;
}

export function EntityLink({ uri, children, title, className = "" }: { uri: string | null | undefined; children: ReactNode; title?: string; className?: string }) {
  const { open } = useNav();
  const route = routeFor(uri, title);
  if (!route) return <span className={className}>{children}</span>;
  return (
    <a
      href="#"
      role="link"
      className={`ent-link ${className}`}
      title={title}
      onClick={(e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation(); // don't also trigger the row (play)
        open(uri, title);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {children}
    </a>
  );
}

export function ArtistLinks({ artists, fallback = "" }: { artists: Named[] | null | undefined; fallback?: ReactNode }) {
  if (!artists?.length) return <>{fallback}</>;
  return (
    <>
      {artists.map((a, i) => (
        <Fragment key={(a.uri || a.name) + i}>
          {i > 0 && ", "}
          <EntityLink uri={a.uri} title={a.name}>{a.name}</EntityLink>
        </Fragment>
      ))}
    </>
  );
}
