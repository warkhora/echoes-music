// Word timing for synced lyrics.
//
// Real word timestamps (Enhanced LRC) are always used when the lyrics have
// them. With only line times, the words are estimated the way lines are
// actually sung: by syllables rather than letters, with short pauses at
// commas and full stops, finishing a breath before the next line, and never
// stretched across an instrumental break. In Settings the estimate can be
// turned off ("Line focus"), which lights the whole current line instead.

export interface TimedLine {
  timeMs: number;
  text: string;
  words?: { timeMs: number; text: string }[];
}

export interface WordTiming {
  text: string;
  start: number;
  end: number;
  /** From the lyrics file (true) or estimated (false). */
  exact: boolean;
}

/** About how long a sung syllable takes. */
export const SYLLABLE_MS = 210;
/** Extra time at the end of a line (the last word is held). */
const LINE_HOLD_MS = 260;
/** A line finishes this long before the next one starts (a breath). */
const BREATH_MS = 140;
/** Estimated lines never take longer than this many times their natural length. */
const MAX_STRETCH = 1.35;
/** A pause after a word, in syllables: "," ";" ":" "—" vs "." "!" "?". */
const SHORT_PAUSE = 0.6;
const LONG_PAUSE = 1.1;
/** The last word of a line with exact times is held at most this long. */
const LAST_WORD_MAX_MS = 1200;

/** A rough syllable count: vowel groups, at least one. "Love" → 1, "beautiful" → 3. */
export function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-zà-ÿæøå]/g, "");
  if (!w) return word.trim() ? 1 : 0;
  const groups = w.match(/[aeiouyà-ÿæøå]+/g)?.length ?? 1;
  // A silent final "e" ("love", "make"), but not "le" ("little") or one-syllable words.
  const silentE = groups > 1 && /[^aeiouyl]e$/.test(w) ? 1 : 0;
  return Math.max(1, groups - silentE);
}

/** How long a word takes to sing, in syllables, including any pause after it. */
function weight(word: string, last: boolean) {
  let w = syllables(word) + 0.25;
  if (!last) {
    if (/[.!?…]["')\]]*$/.test(word)) w += LONG_PAUSE;
    else if (/[,;:—–-]["')\]]*$/.test(word)) w += SHORT_PAUSE;
  }
  return w;
}

/** The pause share of a word's weight is silent: the fill ends before it. */
function pauseShare(word: string, last: boolean) {
  const total = weight(word, last);
  return (total - syllables(word) - 0.25) / total;
}

export function wordTimings(lines: TimedLine[]): WordTiming[][] {
  return lines.map((line, i) => {
    const next = lines[i + 1];
    if (line.words?.length) {
      const words = line.words;
      return words.map((w, j) => ({
        text: w.text,
        start: w.timeMs,
        // The last word runs until the next line, but not much past a word's length.
        end: j + 1 < words.length ? words[j + 1].timeMs : Math.max(w.timeMs + 200, Math.min(next?.timeMs ?? Infinity, w.timeMs + LAST_WORD_MAX_MS)),
        exact: true,
      }));
    }
    const texts = line.text.split(/\s+/).filter(Boolean);
    if (!texts.length) return [];
    const weights = texts.map((t, j) => weight(t, j === texts.length - 1));
    const total = weights.reduce((a, b) => a + b, 0);
    const natural = total * SYLLABLE_MS + LINE_HOLD_MS;
    const available = next ? Math.max(250, next.timeMs - line.timeMs - BREATH_MS) : Infinity;
    // Fast lines fill their time; slow ones keep a natural pace (a little slower
    // at most) and then wait, rather than crawling through a break.
    const length = Math.min(available, natural * MAX_STRETCH);
    let at = line.timeMs;
    return texts.map((text, j) => {
      const share = (length * weights[j]) / total;
      const start = at;
      at += share;
      // The fill ends where the pause after the word begins.
      const end = start + share * (1 - pauseShare(text, j === texts.length - 1));
      return { text, start, end: Math.max(start + 1, end), exact: false };
    });
  });
}

/** Smooth start and finish, so estimated words glide instead of ticking. */
const ease = (t: number) => t * t * (3 - 2 * t);

/** 0 before the word, 1 once it's sung, in between while it is. */
export function wordProgress(w: WordTiming, ms: number) {
  if (ms <= w.start) return 0;
  if (ms >= w.end) return 1;
  const t = (ms - w.start) / (w.end - w.start);
  return w.exact ? t : ease(t);
}

/** How blurred and faded a line is at `distance` lines from the current one. */
export function distanceStyle(distance: number) {
  const d = Math.min(Math.abs(distance), 5);
  return { blur: d === 0 ? 0 : 0.4 + d * 0.55, opacity: d === 0 ? 1 : Math.max(0.28, 0.92 - d * 0.14) };
}

/** "words" (default): fill estimated words as they're likely sung.
 *  "line": light the whole current line instead. Real word times always fill. */
export type LyricsStyle = "line" | "words";
