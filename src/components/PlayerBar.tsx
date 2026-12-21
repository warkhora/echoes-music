import { useRef, useState } from "react";
import { usePlayer } from "../player/PlayerProvider";
import { formatTime, usePosition } from "../player/hooks";
import { artistNames, Cover } from "./Cover";
import { ArtistLinks, EntityLink } from "./Links";
import { useNav } from "../nav/Navigation";
import { NextIcon, PanelIcon, PauseIcon, PlayIcon, PrevIcon, RepeatIcon, ShuffleIcon, SmartShuffleIcon, VolumeIcon } from "./icons";
import { DislikeButton, FavoriteButton } from "./TrackActions";
import { savedFromTrack } from "../library/LibraryProvider";
import type { RepeatMode } from "../providers/playback/types";

const SHUFFLE_LABEL = { off: "Shuffle: off", shuffle: "Shuffle: on", smart: "Smart Shuffle: on (favorites more, recent and disliked songs later)" };
const REPEAT_LABEL: Record<RepeatMode, string> = { off: "Repeat: off", context: "Repeat: all", track: "Repeat: one" };

type RangeProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "max" | "onChange"> & {
  value: number;
  max: number;
  label: string;
  onValue: (v: number) => void;
};

function Range({ value, max, label, onValue, className = "", ...rest }: RangeProps) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <input
      {...rest}
      type="range"
      className={`range ${className}`}
      min={0}
      max={max || 1}
      step="any"
      value={Math.min(value, max || 1)}
      aria-label={label}
      style={{ "--pct": `${pct}%` } as React.CSSProperties}
      onChange={(e) => onValue(Number(e.currentTarget.value))}
    />
  );
}

function SeekBar() {
  const { snapshot, seek } = usePlayer();
  const pos = usePosition(snapshot);
  const [drag, setDrag] = useState<number | null>(null);
  const dragging = useRef(false);
  const duration = snapshot.track?.durationMs ?? 0;
  const canSeek = snapshot.capabilities.seek && duration > 0;
  const shown = drag ?? pos;

  return (
    <div className="seek">
      <span className="time">{formatTime(shown)}</span>
      <Range
        label="Seek"
        value={shown}
        max={duration}
        disabled={!canSeek}
        onPointerDown={() => {
          dragging.current = true;
        }}
        onValue={(v) => {
          if (dragging.current) setDrag(v); // follow the pointer; seek on release
          else seek(v); // keyboard (arrow keys)
        }}
        onPointerUp={(e) => {
          if (!dragging.current) return;
          dragging.current = false;
          seek(Number(e.currentTarget.value));
          setDrag(null);
        }}
        onPointerCancel={() => {
          dragging.current = false;
          setDrag(null);
        }}
      />
      <span className="time">{formatTime(duration)}</span>
    </div>
  );
}

export function PlayerBar({ panelOpen, onTogglePanel }: { panelOpen: boolean; onTogglePanel: () => void }) {
  const { snapshot, isPlaying, togglePlay, next, previous, volume, setVolume, toggleMute, shuffleMode, cycleShuffle, cycleRepeat, mode, fading } = usePlayer();
  const t = snapshot.track;
  const caps = snapshot.capabilities;
  const { open } = useNav();

  return (
    <footer className="playerbar panel sq">
      <div className="pb-track">
        <button className="pb-cover" onClick={() => open(t?.album?.uri)} disabled={!t?.album} aria-label={t?.album ? `Open ${t.album.name}` : undefined} title={t?.album?.name}>
          <Cover track={t} size="sm" />
        </button>
        <div className="pb-meta">
          <div className="pb-title" title={t?.title}>{t ? <EntityLink uri={t.uri} title={t.title}>{t.title}</EntityLink> : "Nothing playing"}</div>
          <div className="pb-artist" title={artistNames(t)}>
            <ArtistLinks artists={t?.artists} fallback={mode === "live" ? "Press play, or pick Echoes Music in Spotify" : "—"} />
          </div>
        </div>
        {t && (
          <div className="pb-like">
            <FavoriteButton track={savedFromTrack(t)} size={17} />
            <DislikeButton track={savedFromTrack(t)} size={16} />
          </div>
        )}
        {mode === "mock" && <span className="chip sq" title="Demo tracks have no sound. Connect Spotify Soloist to hear real music.">Demo · no sound</span>}
      </div>

      <div className="pb-center">
        <div className="pb-controls">
          <button className={`icon-btn sq mode-btn ${shuffleMode !== "off" ? "on" : ""}`} disabled={!caps.shuffle && shuffleMode === "off"} onClick={cycleShuffle}
            aria-label={SHUFFLE_LABEL[shuffleMode]} aria-pressed={shuffleMode !== "off"} title={`${SHUFFLE_LABEL[shuffleMode]}. Click to change.`}>
            {shuffleMode === "smart" ? <SmartShuffleIcon size={18} /> : <ShuffleIcon size={18} />}
            {shuffleMode !== "off" && <i className="mode-dot" />}
          </button>
          <button className="icon-btn sq" disabled={!caps.skipPrev} onClick={previous} aria-label="Previous" title="Previous">
            <PrevIcon size={20} />
          </button>
          <button className={`play-btn sq ${fading ? "fading" : ""}`} onClick={togglePlay} disabled={!t && mode !== "live"}
            aria-label={isPlaying ? "Pause" : "Play"} title={`${isPlaying ? "Pause" : "Play"} (Space)`}>
            {isPlaying ? <PauseIcon size={22} /> : <PlayIcon size={22} />}
          </button>
          <button className="icon-btn sq" disabled={!caps.skipNext} onClick={next} aria-label="Next" title="Next">
            <NextIcon size={20} />
          </button>
          <button className={`icon-btn sq mode-btn ${snapshot.repeat !== "off" ? "on" : ""}`} disabled={!caps.repeat} onClick={cycleRepeat}
            aria-label={REPEAT_LABEL[snapshot.repeat]} title={`${REPEAT_LABEL[snapshot.repeat]}. Click to change.`}>
            <RepeatIcon size={18} one={snapshot.repeat === "track"} />
            {snapshot.repeat !== "off" && <i className="mode-dot" />}
          </button>
        </div>
        <SeekBar />
      </div>

      <div className="pb-right">
        <button className="icon-btn sq" onClick={toggleMute} aria-label={volume === 0 ? "Unmute" : "Mute"} title={volume === 0 ? "Unmute" : "Mute"}>
          <VolumeIcon size={19} level={volume} />
        </button>
        <div className="volume">
          <Range label="Volume" value={volume} max={100} onValue={setVolume} />
        </div>
        <button className={`icon-btn sq ${panelOpen ? "on" : ""}`} onClick={onTogglePanel} aria-label="Now Playing panel" aria-pressed={panelOpen} title="Now Playing">
          <PanelIcon size={19} open={panelOpen} />
        </button>
      </div>
    </footer>
  );
}
