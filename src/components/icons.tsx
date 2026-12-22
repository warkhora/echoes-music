import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 20, children, ...rest }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

export const PlayIcon = (p: P) => (
  <Svg {...p}><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" fill="currentColor" stroke="none" /></Svg>
);
export const PauseIcon = (p: P) => (
  <Svg {...p}><rect x="6.5" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none" /><rect x="13.9" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none" /></Svg>
);
export const NextIcon = (p: P) => (
  <Svg {...p}><path d="M6 6.2v11.6a.8.8 0 0 0 1.24.66l8.3-5.8a.8.8 0 0 0 0-1.32l-8.3-5.8A.8.8 0 0 0 6 6.2Z" fill="currentColor" stroke="none" /><path d="M18 6v12" strokeWidth={2.2} /></Svg>
);
export const PrevIcon = (p: P) => (
  <Svg {...p}><path d="M18 6.2v11.6a.8.8 0 0 1-1.24.66l-8.3-5.8a.8.8 0 0 1 0-1.32l8.3-5.8A.8.8 0 0 1 18 6.2Z" fill="currentColor" stroke="none" /><path d="M6 6v12" strokeWidth={2.2} /></Svg>
);
export const ShuffleIcon = (p: P) => (
  <Svg {...p}><path d="M16 4h4v4" /><path d="M4 20 20 4" /><path d="M20 16v4h-4" /><path d="m15 15 5 5" /><path d="M4 4l5 5" /></Svg>
);
export const RepeatIcon = ({ one, ...p }: P & { one?: boolean }) => (
  <Svg {...p}>
    <path d="M17 2l3 3-3 3" /><path d="M4 11V9a4 4 0 0 1 4-4h12" /><path d="M7 22l-3-3 3-3" /><path d="M20 13v2a4 4 0 0 1-4 4H4" />
    {one && <path d="M11.5 10.5 13 9.5v5" strokeWidth={1.7} />}
  </Svg>
);
export const VolumeIcon = ({ level, ...p }: P & { level: number }) => (
  <Svg {...p}>
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4Z" fill="currentColor" stroke="none" />
    {level === 0 ? (<><path d="m16 9.5 5 5" /><path d="m21 9.5-5 5" /></>) : (
      <>
        <path d="M15.5 9.2a4 4 0 0 1 0 5.6" />
        {level > 50 && <path d="M18.3 6.6a8 8 0 0 1 0 10.8" />}
      </>
    )}
  </Svg>
);
export const HomeIcon = (p: P) => (
  <Svg {...p}><path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1v-8.5Z" /></Svg>
);
export const SearchIcon = (p: P) => (
  <Svg {...p}><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></Svg>
);
export const LibraryIcon = (p: P) => (
  <Svg {...p}><path d="M5 4v16" /><path d="M10 4v16" /><path d="m14.5 4.8 4.6 14.6" /></Svg>
);
export const PanelIcon = ({ open, ...p }: P & { open: boolean }) => (
  <Svg {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M14.5 4.5v15" />{open && <path d="M14.5 4.5h3a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-3Z" fill="currentColor" fillOpacity="0.35" stroke="none" />}</Svg>
);
export const ChevronRightIcon = (p: P) => (<Svg {...p}><path d="m9 6 6 6-6 6" /></Svg>);
export const CheckIcon = (p: P) => (<Svg {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></Svg>);
export const CloseIcon = (p: P) => (<Svg {...p}><path d="M6 6l12 12M18 6 6 18" /></Svg>);
export const ExternalIcon = (p: P) => (<Svg {...p}><path d="M14 4h6v6" /><path d="M20 4 11 13" /><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></Svg>);
export const SpeakerIcon = (p: P) => (<Svg {...p}><rect x="6" y="3" width="12" height="18" rx="3" /><circle cx="12" cy="14.5" r="3" /><circle cx="12" cy="7.5" r="1" fill="currentColor" /></Svg>);
export const ChevronLeftIcon = (p: P) => (<Svg {...p}><path d="m15 6-6 6 6 6" /></Svg>);
export const PlaylistIcon = (p: P) => (<Svg {...p}><path d="M4 6h12M4 11h12M4 16h7" /><circle cx="17.5" cy="16.5" r="2.5" /><path d="M20 16.5V9l-2.5-1" /></Svg>);
export const SettingsIcon = (p: P) => (
  <Svg {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.54V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.1-1.54 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.54-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.54V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.54 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9c.26.6.85 1 1.54 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.54 1Z" /></Svg>
);
export const HeartIcon = ({ filled, ...p }: P & { filled?: boolean }) => (
  <Svg {...p}><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.1a4.3 4.3 0 0 1 7.5 2.7C19.5 15.4 12 20 12 20Z" fill={filled ? "currentColor" : "none"} /></Svg>
);
export const DislikeIcon = ({ filled, ...p }: P & { filled?: boolean }) => (
  <Svg {...p}><path d="M10 15v4.2a1.8 1.8 0 0 0 3.4.8L16.5 14V4.5H7.7a2 2 0 0 0-2 1.6l-1.2 6.2A2 2 0 0 0 6.5 15H10Z" fill={filled ? "currentColor" : "none"} /><path d="M16.5 4.5h2.5a.8.8 0 0 1 .8.8V13a.8.8 0 0 1-.8.8h-2.5" /></Svg>
);
export const MoreIcon = (p: P) => (<Svg {...p}><circle cx="5.5" cy="12" r="1.4" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" /><circle cx="18.5" cy="12" r="1.4" fill="currentColor" stroke="none" /></Svg>);
export const PlusIcon = (p: P) => (<Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>);
export const QueueIcon = (p: P) => (<Svg {...p}><path d="M4 6h11M4 11h11M4 16h6" /><path d="M15 14.5v5l4-2.5-4-2.5Z" fill="currentColor" /></Svg>);
export const MicIcon = (p: P) => (<Svg {...p}><rect x="9" y="3.5" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" /><path d="M12 18v3" /></Svg>);
export const UserIcon = (p: P) => (<Svg {...p}><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></Svg>);
export const TrashIcon = (p: P) => (<Svg {...p}><path d="M4.5 7h15" /><path d="M9.5 7V5h5v2" /><path d="M6.5 7l.9 12a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4l.9-12" /></Svg>);
export const EditIcon = (p: P) => (<Svg {...p}><path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3Z" /><path d="m14 8 3 3" /></Svg>);
export const ImageIcon = (p: P) => (<Svg {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><circle cx="9" cy="10" r="1.8" /><path d="m5 18 5-5 3 3 2.5-2.5L20 18" /></Svg>);
export const SmartShuffleIcon = (p: P) => (
  <Svg {...p}><path d="M16 4h4v4" /><path d="M4 20 20 4" /><path d="M20 16v4h-4" /><path d="m15 15 5 5" /><path d="M4 4l5 5" /><path d="M6.5 13.5v3M5 15h3" strokeWidth={1.6} /></Svg>
);
export const InfoIcon = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5" /><circle cx="12" cy="8" r="0.6" fill="currentColor" /></Svg>);
export const ExpandIcon = (p: P) => (<Svg {...p}><path d="M14 4h6v6" /><path d="M20 4l-7 7" /><path d="M10 20H4v-6" /><path d="M4 20l7-7" /></Svg>);
export const DownloadIcon = (p: P) => (<Svg {...p}><path d="M12 4v11" /><path d="m7.500 10.800 4.500 4.500 4.500-4.500" /><path d="M5 19.500h14" /></Svg>);
export const CopyIcon = (p: P) => (<Svg {...p}><rect x="9" y="9" width="11" height="11" rx="2.6" /><path d="M5.600 15A1.600 1.600 0 0 1 4 13.400V6.200A2.200 2.200 0 0 1 6.200 4h7.200A1.600 1.600 0 0 1 15 5.600" /></Svg>);
/** Echoes going out from one point. */
export const WrappedIcon = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" /><path d="M8.300 8.300a5.200 5.200 0 0 0 0 7.400" /><path d="M15.700 8.300a5.200 5.200 0 0 1 0 7.400" /><path d="M5.400 5.400a9.300 9.300 0 0 0 0 13.200" /><path d="M18.600 5.400a9.300 9.300 0 0 1 0 13.200" /></Svg>);
export const EchoIcon = (p: P) => (<Svg {...p}><ellipse cx="12" cy="13" rx="2.6" ry="1.3" /><ellipse cx="12" cy="13" rx="6" ry="3.2" /><path d="M3.2 14.6c1.2 2.4 4.7 4 8.8 4s7.600-1.600 8.800-4" /><path d="M12 9.500V5" /><path d="M8.500 8V6.500" /><path d="M15.500 8V6.500" /></Svg>);
export const CollapseIcon = (p: P) => (<Svg {...p}><path d="M20 10h-6V4" /><path d="M14 10l7-7" /><path d="M4 14h6v6" /><path d="M10 14l-7 7" /></Svg>);
export const GlobeIcon = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="8.2" /><path d="M3.8 12h16.4" /><path d="M12 3.8c2.6 2.4 3.6 5.2 3.6 8.2s-1 5.8-3.6 8.2c-2.6-2.4-3.6-5.2-3.6-8.2s1-5.8 3.6-8.2Z" /></Svg>);
export const LockIcon = (p: P) => (<Svg {...p}><rect x="5" y="10.5" width="14" height="9.5" rx="2.6" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></Svg>);
export const ClockIcon = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="8.2" /><path d="M12 7.5V12l3 2" /></Svg>);
export const FlameIcon = (p: P) => (<Svg {...p}><path d="M12 3.5c.6 3-3.2 4.6-4.7 7.6A6.2 6.2 0 0 0 12.6 20c3.4 0 6-2.6 6-6 0-3-1.8-4.6-2.8-6.4-.5 1.4-1 2-2 2.6.3-2.7-.2-5-1.8-6.7Z" /></Svg>);
export const DiscIcon = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="8.2" /><circle cx="12" cy="12" r="2.4" /><path d="M12 6.6a5.4 5.4 0 0 1 5.4 5.4" /></Svg>);
