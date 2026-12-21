"use client";

import { useState } from "react";
import { Reveal } from "./motion";
import { filesFor, PLATFORMS } from "./DownloadButton";
import { NEXT_VERSION, notesFor, pieces, UPCOMING, WRITTEN, type Notes } from "@/lib/changelog";
import { formatDate, type Release } from "@/lib/releases";
import { ALL_RELEASES_URL } from "@/lib/site";
import { useReleased, useReleases } from "@/lib/useRelease";

const SHOWN = 4;

function Line({ text }: { text: string }) {
  return pieces(text).map((p, i) =>
    p.kind === "link" ? <a key={i} className="text-link" href={p.href}>{p.text}</a> : p.kind === "bold" ? <strong key={i}>{p.text}</strong> : p.kind === "code" ? <code key={i}>{p.text}</code> : p.text,
  );
}

function NoteList({ notes }: { notes: Notes }) {
  return (
    <>
      {notes.summary && <p className="log-summary"><Line text={notes.summary} /></p>}
      {notes.groups.length > 0 && (
        <div className="log-groups">
          {notes.groups.map((g, i) => (
            <div key={i}>
              {g.title && <h4>{g.title}</h4>}
              <ul>{g.items.map((t, n) => <li key={n}><Line text={t} /></li>)}</ul>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function Entry({ release, latest }: { release: Release; latest: boolean }) {
  const notes = notesFor(release.tag, release.body);
  return (
    <li className={`log-entry ${latest ? "is-latest" : ""}`}>
      <div className="log-when">
        <h3>{release.version}</h3>
        {release.publishedAt && <time dateTime={release.publishedAt}>{formatDate(release.publishedAt)}</time>}
        {latest && <span className="log-tag">Latest</span>}
        {release.prerelease && <span className="log-tag">Pre-release</span>}
      </div>
      <div className="log-what">
        {notes ? <NoteList notes={notes} /> : <p className="log-summary">The list of changes for this version is on GitHub.</p>}
        <p className="log-files">
          {PLATFORMS.flatMap((p) => filesFor(p.id, release.downloads).filter((f) => f.asset).map((f) => <a key={p.id + f.asset!.name} className="log-file sq" href={f.asset!.url} title={f.asset!.name}><p.icon size={14} /> {f.ext}</a>))}
          <a className="text-link" href={release.url}>View on GitHub</a>
        </p>
      </div>
    </li>
  );
}

export function UpdateLog() {
  const { releases, latest } = useReleases();
  const [all, setAll] = useState(false);
  const nextIsOut = useReleased(NEXT_VERSION);
  const shown = all ? releases : releases.slice(0, SHOWN);
  return (
    <section id="updates" className="mx-auto max-w-[1240px] -scroll-mt-8 md:-scroll-mt-16 px-5 pt-32 md:pt-44">
      <Reveal>
        <h2 className="display text-[34px] md:text-[52px]">Update log</h2>
        <p className="mt-4 max-w-xl text-[17px] text-white/65">Every version, newest first. It comes straight from the releases on GitHub.</p>
      </Reveal>
      <ol className="log mt-12">
        {!nextIsOut && (
          <li className="log-entry is-next">
            <div className="log-when"><h3>Next version</h3><span>In progress</span></div>
            <div className="log-what"><NoteList notes={UPCOMING} /></div>
          </li>
        )}
        {shown.map((r) => <Entry key={r.tag} release={r} latest={r.tag === latest?.tag} />)}
        {/* GitHub can't be reached at all: what we know, without files or dates. */}
        {releases.length === 0 && Object.entries(WRITTEN).map(([tag, notes]) => (
          <li key={tag} className="log-entry">
            <div className="log-when"><h3>{tag.replace(/^v/, "")}</h3></div>
            <div className="log-what"><NoteList notes={notes} /><p className="log-files"><a className="text-link" href={`${ALL_RELEASES_URL}/tag/${tag}`}>View on GitHub</a></p></div>
          </li>
        ))}
      </ol>
      {releases.length > SHOWN && !all && <button className="btn-glass sq mt-8 px-5 py-3 font-semibold" style={{ ["--r" as string]: "14px" }} onClick={() => setAll(true)}>Show all {releases.length} versions</button>}
    </section>
  );
}
