// Renders a demo song to an AudioBuffer with an OfflineAudioContext:
// pads, bass, an arpeggio, drums and a lead line that "sings" the lyrics.
import { FORM, type Song } from "./songs";

const SAMPLE_RATE = 44_100;

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** Melody rhythms: [beat offset, chord tone index (3 = octave), length in beats]. */
const VERSE_MOTIF: [number, number, number][] = [
  [0, 0, 1], [1, 1, 1], [2, 2, 1.5], [3.5, 1, 0.5], [4, 2, 1], [5, 1, 1], [6, 0, 2],
];
const CHORUS_MOTIF: [number, number, number][] = [
  [0, 2, 1], [1, 3, 1.5], [2.5, 2, 0.5], [3, 1, 1], [4, 2, 1], [5, 3, 0.5], [5.5, 2, 0.5], [6, 1, 2],
];

interface Rig {
  ctx: OfflineAudioContext;
  out: GainNode;
  reverb: GainNode;
  echo: GainNode;
  noise: AudioBuffer;
}

function envelope(ctx: BaseAudioContext, t: number, peak: number, attack: number, hold: number, release: number) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  g.gain.setValueAtTime(peak, t + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
  return g;
}

function pad(r: Rig, t: number, notes: number[], len: number, cutoff: number) {
  const { ctx } = r;
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = cutoff * 0.55;
  filter.Q.value = 0.4;
  const env = envelope(ctx, t, 0.05, 0.5, Math.max(0, len - 0.5), 0.9);
  filter.connect(env).connect(r.out);
  env.connect(r.reverb);
  for (const n of notes) {
    for (const detune of [-8, 8]) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = hz(n);
      o.detune.value = detune;
      o.connect(filter);
      o.start(t);
      o.stop(t + len + 1);
    }
  }
}

function bass(r: Rig, t: number, note: number, len: number) {
  const { ctx } = r;
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 520;
  const env = envelope(ctx, t, 0.26, 0.01, Math.max(0, len - 0.12), 0.1);
  filter.connect(env).connect(r.out);
  for (const [type, mult] of [["triangle", 1], ["sine", 0.5]] as const) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = hz(note) * mult;
    o.connect(filter);
    o.start(t);
    o.stop(t + len + 0.2);
  }
}

function pluck(r: Rig, t: number, note: number, cutoff: number) {
  const { ctx } = r;
  const o = ctx.createOscillator();
  o.type = "square";
  o.frequency.value = hz(note);
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(cutoff, t);
  filter.frequency.exponentialRampToValueAtTime(380, t + 0.28);
  const env = envelope(ctx, t, 0.045, 0.004, 0.02, 0.3);
  o.connect(filter).connect(env).connect(r.out);
  env.connect(r.echo);
  o.start(t);
  o.stop(t + 0.4);
}

function lead(r: Rig, t: number, note: number, len: number) {
  const { ctx } = r;
  const o = ctx.createOscillator();
  o.type = "triangle";
  o.frequency.value = hz(note);
  // A little vibrato so it reads as a voice.
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 5.2;
  const depth = ctx.createGain();
  depth.gain.setValueAtTime(0, t);
  depth.gain.linearRampToValueAtTime(9, t + Math.min(0.35, len));
  lfo.connect(depth).connect(o.detune);
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 2400;
  const env = envelope(ctx, t, 0.13, 0.04, Math.max(0, len - 0.12), 0.18);
  o.connect(filter).connect(env).connect(r.out);
  env.connect(r.reverb);
  env.connect(r.echo);
  for (const n of [o, lfo]) {
    n.start(t);
    n.stop(t + len + 0.3);
  }
}

function kick(r: Rig, t: number, level = 0.9) {
  const { ctx } = r;
  const o = ctx.createOscillator();
  o.frequency.setValueAtTime(150, t);
  o.frequency.exponentialRampToValueAtTime(42, t + 0.13);
  const env = envelope(ctx, t, level, 0.002, 0.02, 0.32);
  o.connect(env).connect(r.out);
  o.start(t);
  o.stop(t + 0.4);
}

function noiseHit(r: Rig, t: number, type: BiquadFilterType, freq: number, level: number, decay: number, reverb = 0) {
  const { ctx } = r;
  const src = ctx.createBufferSource();
  src.buffer = r.noise;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  const env = envelope(ctx, t, level, 0.001, 0.005, decay);
  src.connect(filter).connect(env).connect(r.out);
  if (reverb) {
    const send = ctx.createGain();
    send.gain.value = reverb;
    env.connect(send).connect(r.reverb);
  }
  src.start(t, Math.random() * 0.5);
  src.stop(t + decay + 0.05);
}

function snare(r: Rig, t: number, soft = false) {
  noiseHit(r, t, "highpass", 1300, soft ? 0.16 : 0.3, 0.17, 0.5);
  const o = r.ctx.createOscillator();
  o.type = "triangle";
  o.frequency.value = 190;
  const env = envelope(r.ctx, t, soft ? 0.08 : 0.16, 0.002, 0.01, 0.09);
  o.connect(env).connect(r.out);
  o.start(t);
  o.stop(t + 0.15);
}

function impulse(ctx: BaseAudioContext, seconds: number) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  }
  return buf;
}

function rig(song: Song, seconds: number): Rig {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * SAMPLE_RATE), SAMPLE_RATE);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 3;
  comp.connect(ctx.destination);
  const out = ctx.createGain();
  out.gain.value = 0.8;
  out.connect(comp);

  const convolver = ctx.createConvolver();
  convolver.buffer = impulse(ctx, 2.4);
  const reverb = ctx.createGain();
  reverb.gain.value = 0.28;
  reverb.connect(convolver).connect(comp);

  const beat = 60 / song.bpm;
  const delay = ctx.createDelay(2);
  delay.delayTime.value = beat * 0.75;
  const feedback = ctx.createGain();
  feedback.gain.value = 0.32;
  const echo = ctx.createGain();
  echo.gain.value = 0.3;
  echo.connect(delay);
  delay.connect(feedback).connect(delay);
  delay.connect(comp);

  const noise = ctx.createBuffer(1, SAMPLE_RATE, SAMPLE_RATE);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  return { ctx, out, reverb, echo, noise };
}

/** Keep chord roots near the song's root so the bass doesn't wander. */
const nearRoot = (semis: number) => ((semis % 12) + 12 + 5) % 12 - 5;

export async function renderSong(song: Song): Promise<AudioBuffer> {
  const beat = 60 / song.bpm;
  const bar = beat * 4;
  const seconds = song.durationMs / 1000;
  const r = rig(song, seconds);

  const verseStart = FORM.intro;
  const chorusStart = FORM.intro + FORM.verse;
  const outroStart = chorusStart + FORM.chorus;

  const writeBar = (b: number) => {
    const t = b * bar;
    const chord = song.progression[b % song.progression.length];
    const section = b < verseStart ? "intro" : b < chorusStart ? "verse" : b < outroStart ? "chorus" : "outro";
    const last = b === song.bars - 1;

    pad(r, t, chord.map((c) => song.root + c), last ? bar * 1.5 : bar, song.brightness);

    if (section !== "intro" && section !== "outro") {
      const root = song.root - 24 + nearRoot(chord[0]);
      const pattern = song.drums === "lofi" ? [0, 2.5] : section === "chorus" ? [0, 1, 2, 3] : [0, 1.5, 2, 3.5];
      pattern.forEach((p, i) => bass(r, t + p * beat, root + (i === pattern.length - 1 && section === "chorus" ? 12 : 0), beat * 0.9));
    }

    // Arpeggio: eighth notes through the chord, an octave up.
    if (section !== "outro") {
      const tones = chord.map((c) => song.root + 12 + c);
      for (let i = 0; i < 8; i++) {
        const swing = i % 2 ? song.swing * beat : 0;
        if (section === "intro" && i % 2) continue;
        pluck(r, t + (i * beat) / 2 + swing, tones[i % tones.length] + (i >= 4 && section === "chorus" ? 12 : 0), song.brightness);
      }
    }

    // Drums.
    if (section === "verse" || section === "chorus") {
      const full = section === "chorus";
      for (let q = 0; q < 4; q++) {
        const qt = t + q * beat;
        if (song.drums === "four") kick(r, qt, full ? 0.9 : 0.7);
        else if (q === 0 || (q === 2 && song.drums === "backbeat" && full) || (song.drums === "lofi" && q === 2 && b % 2)) kick(r, qt, 0.8);
        if (q === 1 || q === 3) snare(r, qt, song.drums === "lofi");
        for (let e = 0; e < 2; e++) {
          const swing = e ? song.swing * beat : 0;
          noiseHit(r, qt + (e * beat) / 2 + swing, "highpass", 7500, e ? 0.05 : 0.08, full && e ? 0.12 : 0.05);
        }
      }
    }
    if (b === chorusStart - 1) {
      // A short snare fill into the chorus.
      [2.5, 3, 3.25, 3.5, 3.75].forEach((p) => snare(r, t + p * beat, true));
    }

    // Lead melody: one phrase per lyric line (every 2 bars).
    if ((section === "verse" || section === "chorus") && (b - verseStart) % 2 === 0) {
      const motif = section === "chorus" ? CHORUS_MOTIF : VERSE_MOTIF;
      for (const [offset, tone, len] of motif) {
        const c = song.progression[(b + (offset >= 4 ? 1 : 0)) % song.progression.length];
        const tones = [...c.slice(0, 3), c[0] + 12];
        lead(r, t + offset * beat, song.root + 12 + nearRoot(tones[0]) + (tones[tone] - tones[0]), len * beat * 0.92);
      }
    }
  };

  // Write each bar just before rendering reaches it. With the whole song wired up
  // from the start, every silent note costs time all the way through.
  // Firefox can't pause an offline render, so there it's all written up front.
  const canPause = typeof r.ctx.suspend === "function";
  for (let b = 0; b < song.bars; b++) {
    const at = b * bar - 0.1;
    if (!canPause || at <= 0) writeBar(b);
    else if (at < seconds)
      void r.ctx.suspend(at).then(() => {
        writeBar(b);
        void r.ctx.resume();
      });
  }

  return r.ctx.startRendering();
}
