// Small stroke icons, matching the desktop app's set.
import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };
const base = (size = 20) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
});

export const PlayIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} fill="currentColor" stroke="none"><path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.2-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6Z" /></svg>
);
export const PauseIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} fill="currentColor" stroke="none"><rect x="6" y="5" width="4" height="14" rx="1.2" /><rect x="14" y="5" width="4" height="14" rx="1.2" /></svg>
);
export const PrevIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} fill="currentColor" stroke="none"><path d="M17 6.2v11.6a.9.9 0 0 1-1.4.75L8.6 13.3v4.2a1 1 0 0 1-2 0v-11a1 1 0 0 1 2 0v4.2l7-5.25A.9.9 0 0 1 17 6.2Z" /></svg>
);
export const NextIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} fill="currentColor" stroke="none"><path d="M7 6.2v11.6a.9.9 0 0 0 1.4.75l7-5.25v4.2a1 1 0 0 0 2 0v-11a1 1 0 0 0-2 0v4.2l-7-5.25A.9.9 0 0 0 7 6.2Z" /></svg>
);
export const RepeatIcon = ({ size, one, ...p }: P & { one?: boolean }) => (
  <svg {...base(size)} {...p}>
    <path d="M17 2.5 20 5.5l-3 3" /><path d="M4 11V9.5a4 4 0 0 1 4-4h12" /><path d="m7 21.5-3-3 3-3" /><path d="M20 13v1.5a4 4 0 0 1-4 4H4" />
    {one && <path d="M11.2 10.6 12.4 10v4.4" strokeWidth={1.7} />}
  </svg>
);
export const HeartIcon = ({ size, filled, ...p }: P & { filled?: boolean }) => (
  <svg {...base(size)} {...p} fill={filled ? "currentColor" : "none"}>
    <path d="M12 20.3s-7.6-4.6-9.2-9.4C1.6 7.2 3.9 4 7.3 4c2 0 3.5 1.1 4.7 2.7C13.2 5.1 14.7 4 16.7 4c3.4 0 5.7 3.2 4.5 6.9-1.6 4.8-9.2 9.4-9.2 9.4Z" />
  </svg>
);
export const VolumeIcon = ({ size, muted, ...p }: P & { muted?: boolean }) => (
  <svg {...base(size)} {...p}>
    <path d="M11 5 6.5 8.6H3.8a.8.8 0 0 0-.8.8v5.2c0 .44.36.8.8.8h2.7L11 19V5Z" fill="currentColor" />
    {muted ? <path d="m16 9.5 5 5m0-5-5 5" /> : <><path d="M15.5 8.6a5 5 0 0 1 0 6.8" /><path d="M18.3 6a8.6 8.6 0 0 1 0 12" /></>}
  </svg>
);
export const DownloadIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M12 4v11" /><path d="m7 10.5 5 5 5-5" /><path d="M5 20h14" /></svg>
);
export const ArrowRightIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></svg>
);
export const CheckIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
);
export const MicIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0" /><path d="M12 17.5V21" /></svg>
);
export const ShuffleSmartIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M3 7h3.5c2.4 0 3.8 1.3 5 3.4l1 1.8c1.2 2.1 2.6 3.3 5 3.3H21" /><path d="m18.5 13 2.5 2.5-2.5 2.5" />
    <path d="M3 17h3.5c1.6 0 2.7-.6 3.6-1.6" /><path d="M14 8.4c.9-.9 2-1.4 3.5-1.4H21" /><path d="m18.5 4.5 2.5 2.5-2.5 2.5" />
  </svg>
);
export const LockIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}><rect x="4.5" y="10.5" width="15" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></svg>
);
export const SyncIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M20 11a8 8 0 0 0-14.5-4.6L4 8" /><path d="M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.5 4.6L20 16" /><path d="M20 20v-4h-4" /></svg>
);
export const ListIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M4 6h11M4 12h11M4 18h7" /><circle cx="19" cy="17" r="2.2" /><path d="M21.2 17V8.5" /></svg>
);
export const WindowsIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} fill="currentColor" stroke="none"><path d="M3 5.4 10.4 4.4v7.1H3V5.4Zm8.4-1.15L21 3v8.5h-9.6V4.25ZM3 12.5h7.4v7.1L3 18.6v-6.1Zm8.4 0H21V21l-9.6-1.3v-7.2Z" /></svg>
);
export const AppleIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} fill="currentColor" stroke="none"><path d="M16.4 12.6c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-1.9-.9-3.2-.8-1.6 0-3.2 1-4 2.4-1.7 3-.4 7.4 1.2 9.8.8 1.2 1.8 2.5 3 2.4 1.2 0 1.7-.8 3.1-.8 1.5 0 1.9.8 3.2.8 1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8 0 0-2.5-1-2.5-3.9ZM14 5.4c.7-.8 1.1-1.9 1-3-1 0-2.1.7-2.8 1.5-.6.7-1.2 1.8-1 2.9 1.1.1 2.1-.6 2.8-1.4Z" /></svg>
);
export const LinuxIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M12 3c-2.2 0-3.4 1.8-3.4 4.3 0 1.6-.6 2.6-1.6 4-1.2 1.7-2.2 3.6-2 5.5" /><path d="M12 3c2.2 0 3.4 1.8 3.4 4.3 0 1.6.6 2.6 1.6 4 1.2 1.7 2.2 3.6 2 5.5" />
    <path d="M7.5 18.5c-1.2.4-2.6.3-3 1.2-.3.8 1.4 1.3 3.6 1.3 1.4 0 2-.7 2.2-1.6" /><path d="M16.5 18.5c1.2.4 2.6.3 3 1.2.3.8-1.4 1.3-3.6 1.3-1.4 0-2-.7-2.2-1.6" />
    <path d="M10.3 19.4h3.4" /><circle cx="10.3" cy="7.6" r=".6" fill="currentColor" /><circle cx="13.7" cy="7.6" r=".6" fill="currentColor" /><path d="m10.8 9.8 1.2.8 1.2-.8" />
  </svg>
);
export const SparkleCoverIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}><rect x="3.5" y="3.5" width="17" height="17" rx="3.5" /><path d="M10 8.5v7l5.5-3.5z" /></svg>
);
export const ExpandIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M14 4h6v6" /><path d="M20 4l-7 7" /><path d="M10 20H4v-6" /><path d="M4 20l7-7" /></svg>
);
export const PaletteIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.3-1.3-1.6-1.3-2.8 0-1 .8-1.6 1.8-1.6h2.2a4 4 0 0 0 4-4c0-3.8-3.8-6.9-8.5-6.9Z" /><circle cx="7.8" cy="11" r="1.1" /><circle cx="10.5" cy="7.4" r="1.1" /><circle cx="15" cy="7.8" r="1.1" /></svg>
);
export const PeopleIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}><circle cx="9" cy="8.5" r="3.2" /><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" /><circle cx="17" cy="9.5" r="2.5" /><path d="M16 14.2c2.3-.3 4.1 1.3 4.6 4.3" /></svg>
);

export const ChevronIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="m6 9.5 6 6 6-6" /></svg>
);
export const GlobeIcon = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}><circle cx="12" cy="12" r="8.6" /><path d="M3.6 12h16.8M12 3.4c2.4 2.5 3.6 5.4 3.6 8.6s-1.2 6.1-3.6 8.6c-2.4-2.5-3.6-5.4-3.6-8.6S9.6 5.9 12 3.4Z" /></svg>
);
