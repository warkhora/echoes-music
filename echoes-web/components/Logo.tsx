// The Echoes Music app icon (same artwork as src-tauri's icons).
export function Logo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="100 100 824 824" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="logo-tile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a98bff" />
          <stop offset="0.55" stopColor="#7a55ff" />
          <stop offset="1" stopColor="#4b2bd6" />
        </linearGradient>
      </defs>
      <path d="M512 100 C840 100 924 184 924 512 C924 840 840 924 512 924 C184 924 100 840 100 512 C100 184 184 100 512 100 Z" fill="url(#logo-tile)" />
      <g fill="none" stroke="#fff" strokeWidth="58" strokeLinecap="round">
        <path d="M473.7 385.7 A170 170 0 0 1 473.7 638.3" />
        <path d="M547.3 303.9 A280 280 0 0 1 547.3 720.1" strokeOpacity="0.68" />
        <path d="M620.9 222.2 A390 390 0 0 1 620.9 801.8" strokeOpacity="0.38" />
      </g>
      <circle cx="360" cy="512" r="78" fill="#fff" />
    </svg>
  );
}
