// "A new version is here": the version, what's new, Update and Later.
import { useEffect, useRef, useState } from "react";
import { parseNotes } from "./notes";
import { updater, useUpdate, type UpdateState } from "./updater";

export function UpdateCard({ state, onInstall, onLater }: { state: UpdateState; onInstall: () => void; onLater: () => void }) {
  const working = state.phase === "downloading" || state.phase === "installing" || state.phase === "waiting";
  const notes = parseNotes(state.notes);
  const percent = state.progress === null ? null : Math.round(state.progress * 100);
  const main = useRef<HTMLButtonElement>(null);
  useEffect(() => main.current?.focus({ preventScroll: true }), []);
  return (
    <div className="update-layer" onKeyDown={(e) => e.key === "Escape" && !working && onLater()}>
      <section className="update-card sq" role="dialog" aria-modal="true" aria-labelledby="update-title">
        <h2 id="update-title">Echoes Music {state.version} is ready</h2>
        <p className="muted">You have {state.current}.</p>
        <div className="update-notes" tabIndex={0} aria-label="What's new">
          {notes.length === 0 && <p>Fixes and improvements.</p>}
          {notes.map((n, i) => (n.kind === "heading" ? <h3 key={i}>{n.text}</h3> : <p key={i} className={n.kind === "item" ? "item" : undefined}>{n.text}</p>))}
        </div>
        {working ? (
          <div className="update-progress" role="status">
            <span>{state.phase === "installing" ? "Installing. Echoes opens again by itself." : `Downloading${percent === null ? "" : ` ${percent}%`}`}</span>
            <div className="update-bar"><i style={{ transform: `scaleX(${state.phase === "installing" ? 1 : (state.progress ?? 0)})` }} /></div>
          </div>
        ) : (
          <>
            {state.error && <p className="update-error" role="alert">{state.error}</p>}
            <footer>
              <button ref={main} className="btn sq" onClick={onInstall}>{state.error ? "Try again" : "Update"}</button>
              <button className="btn btn-ghost sq" onClick={onLater}>Later</button>
              <small className="muted">Music stops for a moment while Echoes restarts. If you choose Later, it installs by itself after 48 hours.</small>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}

export function UpdatePopup() {
  const state = useUpdate();
  // "Later" closes it even if remembering that failed.
  const [closed, setClosed] = useState<string | null>(null);
  if (!state?.version || state.quiet) return null;
  const working = state.phase === "downloading" || state.phase === "installing";
  const asking = state.phase === "available" && (!state.installAt || !!state.error) && closed !== state.version;
  if (!working && !asking) return null;
  return (
    <UpdateCard
      state={state}
      onInstall={() => {
        setClosed(null);
        void updater.install().catch(() => {});
      }}
      onLater={() => {
        setClosed(state.version);
        void updater.later().catch(() => {});
      }}
    />
  );
}
