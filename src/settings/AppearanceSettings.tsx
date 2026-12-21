// Settings → Appearance: soft Dark / soft Light / a custom 1–4 color gradient,
// frosted-glass blur, and Adaptive color from the playing song's cover.
import { MAX_COLORS, updateUi, useUiSettings, type Preset } from "./ui";
import { CloseIcon, PlusIcon } from "../components/icons";

const PRESETS: { id: Preset; name: string; note: string; bg: string; bars: string[] }[] = [
  { id: "dark", name: "Soft Dark", note: "Deep charcoal", bg: "#131418", bars: ["#282a33", "#8d6cff", "#a6a9b6"] },
  { id: "light", name: "Soft Light", note: "Warm off-white", bg: "#ebe8e3", bars: ["#dcd8d1", "#6a48e8", "#585b66"] },
  { id: "custom", name: "Custom gradient", note: "Your colors", bg: "", bars: [] },
];

/** A new stop: a hue step away from the last one. */
function nextColor(colors: string[]) {
  const last = parseInt((colors[colors.length - 1] ?? "#3a2a7a").slice(1), 16);
  const [r, g, b] = [(last >> 16) & 255, (last >> 8) & 255, last & 255];
  return "#" + [b, r, g].map((v) => v.toString(16).padStart(2, "0")).join("");
}

export function AppearanceSettings() {
  const { appearance: a } = useUiSettings();
  const gradient = `linear-gradient(${a.angle}deg, ${(a.colors.length === 1 ? [a.colors[0], a.colors[0]] : a.colors).join(", ")})`;
  const setColor = (i: number, c: string) => updateUi({ appearance: { colors: a.colors.map((x, j) => (j === i ? c : x)) } });

  return (
    <div className="appearance">
      <div className="preset-row" role="radiogroup" aria-label="Theme">
        {PRESETS.map((p) => (
          <button key={p.id} role="radio" aria-checked={a.preset === p.id} className={`preset sq ${a.preset === p.id ? "on" : ""}`} onClick={() => updateUi({ appearance: { preset: p.id } })}>
            <span className="preset-swatch sq" style={{ background: p.id === "custom" ? gradient : p.bg }}>
              {p.bars.map((c) => <i key={c} style={{ background: c }} />)}
            </span>
            <strong>{p.name}</strong>
            <small>{p.note}</small>
          </button>
        ))}
      </div>

      {a.preset === "custom" && (
        <div className="gradient-editor sq">
          <div className="gradient-preview sq" style={{ background: gradient }} aria-hidden="true">
            <span className="angle-dot" style={{ transform: `rotate(${a.angle - 90}deg)` }} />
          </div>
          <div className="gradient-controls">
            <strong>Colors</strong>
            <div className="color-stops">
              {a.colors.map((c, i) => (
                <span key={i} className="color-stop">
                  <input type="color" value={c} onChange={(e) => setColor(i, e.currentTarget.value)} aria-label={`Color ${i + 1}`} />
                  {a.colors.length > 1 && (
                    <button className="icon-btn sq small-icon" onClick={() => updateUi({ appearance: { colors: a.colors.filter((_, j) => j !== i) } })} aria-label={`Remove color ${i + 1}`} title="Remove">
                      <CloseIcon size={14} />
                    </button>
                  )}
                </span>
              ))}
              {a.colors.length < MAX_COLORS && (
                <button className="btn btn-ghost btn-small sq" onClick={() => updateUi({ appearance: { colors: [...a.colors, nextColor(a.colors)] } })}>
                  <PlusIcon size={14} /> Add color
                </button>
              )}
            </div>
            <label className="angle-row">
              <span>Angle</span>
              <input type="range" min={0} max={359} step={1} value={a.angle} onChange={(e) => updateUi({ appearance: { angle: Number(e.currentTarget.value) } })} />
              <output>{a.angle}°</output>
            </label>
            <small className="muted">Text switches between light and dark to suit how bright your colors are.</small>
          </div>
        </div>
      )}

      <label className="toggle-row sq">
        <input type="checkbox" checked={a.blur} onChange={(e) => updateUi({ appearance: { blur: e.currentTarget.checked } })} />
        <span>
          <strong>Blur effects</strong>
          <small className="muted">Frosted glass behind the player bar, panels and dialogs, and the soft blur on lyrics. Turn off for a crisper look or on slower PCs.</small>
        </span>
      </label>
      <label className="toggle-row sq">
        <input type="checkbox" checked={a.adaptive} onChange={(e) => updateUi({ appearance: { adaptive: e.currentTarget.checked } })} />
        <span>
          <strong>Adaptive color</strong>
          <small className="muted">Tints the background around the panels (10%) and the buttons with the playing song's cover color, gliding to the next song's. The panels keep your Light or Dark colors.</small>
        </span>
      </label>
    </div>
  );
}

export function LyricsStyleSetting() {
  const { lyricsStyle } = useUiSettings();
  return (
    <div className="settings-row">
      <span>
        <strong>When lyrics only have line timing</strong>
        <small>Most lyrics are timed per line. Estimated word fill guesses each word from syllables and pauses; Line focus lights the whole line crisply instead. Lyrics with real word timing always fill word by word.</small>
      </span>
      <div className="segmented sq" role="radiogroup" aria-label="Lyrics style">
        {([["words", "Estimated word fill"], ["line", "Line focus"]] as const).map(([id, label]) => (
          <button key={id} role="radio" aria-checked={lyricsStyle === id} className={`sq ${lyricsStyle === id ? "on" : ""}`} onClick={() => updateUi({ lyricsStyle: id })}>{label}</button>
        ))}
      </div>
    </div>
  );
}
