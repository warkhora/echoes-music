// Generated cover art for the demo songs (no image files).
import type { Song } from "./songs";

/** `moving` plays it like a motion cover: the waves roll, the orbits and petals turn. */
export function Cover({ song, className = "", moving = false }: { song: Song; className?: string; moving?: boolean }) {
  const [a, b, c] = song.colors;
  const id = `cv-${song.id}`;
  return (
    <svg viewBox="0 0 200 200" className={`${className} ${moving ? "cover-moving" : ""}`} role="img" aria-label={`${song.album} cover`}>
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={b} />
          <stop offset="1" stopColor={a} />
        </linearGradient>
        <radialGradient id={`${id}-glow`} cx="0.3" cy="0.25" r="0.8">
          <stop offset="0" stopColor="#fff" stopOpacity="0.28" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="200" height="200" fill={`url(#${id}-bg)`} />
      {song.cover === "waves" &&
        [0, 1, 2, 3, 4].map((i) => (
          <path
            key={i}
            className="cv-wave"
            style={{ animationDuration: `${5 + i * 1.6}s` }}
            d={`M-240 ${112 + i * 16} q 60 -26 120 0 t 120 0 t 120 0 t 120 0`}
            stroke={c}
            strokeOpacity={0.85 - i * 0.15}
            strokeWidth={3}
            fill="none"
          />
        ))}
      {song.cover === "waves" && <circle className="cv-sun" cx="140" cy="62" r="22" fill={c} fillOpacity="0.9" />}
      {song.cover === "orbits" && (
        <g className="cv-orbits" fill="none" stroke={c}>
          {[34, 56, 78].map((r, i) => (
            <ellipse key={r} cx="100" cy="100" rx={r} ry={r * 0.42} transform="rotate(-24 100 100)" strokeOpacity={0.9 - i * 0.22} strokeWidth="2.5" />
          ))}
          <circle cx="100" cy="100" r="15" fill={c} stroke="none" />
          <circle cx="164" cy="86" r="6" fill="#fff" stroke="none" />
          <circle cx="58" cy="128" r="4.5" fill="#fff" stroke="none" fillOpacity="0.8" />
        </g>
      )}
      {song.cover === "petals" && (
        <g transform="translate(100 104)">
          <g className="cv-petals">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <ellipse key={i} cx="0" cy="-36" rx="15" ry="34" fill={i % 2 ? c : b} fillOpacity={i % 2 ? 0.85 : 0.7} transform={`rotate(${i * 45})`} />
          ))}
          </g>
          <circle r="14" fill={a} />
          <circle r="7" fill={c} />
        </g>
      )}
      <rect width="200" height="200" fill={`url(#${id}-glow)`} />
    </svg>
  );
}
