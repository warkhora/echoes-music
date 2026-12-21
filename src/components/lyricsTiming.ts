// Word timing for synced lyrics. Real word timestamps are used when the LRC
// has them; otherwise each line's words are spread between its start and the
// next line, weighted by word length, the way they're usually sung.

export interface TimedLine {
  timeMs: number;
  text: string;
  words?: { timeMs: number; text: string }[];
}

export interface WordTiming {
  text: string;
  start: number;
  end: number;
}

/** A word takes about this long when the next line is far away (a break). */
const MS_PER_WORD = 650;
/** …plus this much for the line as a whole. */
const LINE_TAIL_MS = 600;

/** When the line's last word should be done: the next line, or sooner after a long break. */
function lineEnd(line: TimedLine, next: TimedLine | undefined, wordCount: number) {
  const natural = line.timeMs + wordCount * MS_PER_WORD + LINE_TAIL_MS;
  return next ? Math.min(next.timeMs, natural) : natural;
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
        end: j + 1 < words.length ? words[j + 1].timeMs : Math.max(w.timeMs + 200, Math.min(next?.timeMs ?? Infinity, w.timeMs + MS_PER_WORD + LINE_TAIL_MS)),
      }));
    }
    const texts = line.text.split(/\s+/).filter(Boolean);
    if (!texts.length) return [];
    const end = Math.max(line.timeMs + 200, lineEnd(line, next, texts.length));
    // Longer words take longer; +1 so short words ("I", "a") still get a moment.
    const weights = texts.map((t) => t.length + 1);
    const total = weights.reduce((a, b) => a + b, 0);
    let at = line.timeMs;
    return texts.map((text, j) => {
      const start = at;
      at += ((end - line.timeMs) * weights[j]) / total;
      return { text, start, end: at };
    });
  });
}

/** 0 before the word, 1 once it's sung, in between while it is. */
export function wordProgress(w: WordTiming, ms: number) {
  if (ms <= w.start) return 0;
  if (ms >= w.end) return 1;
  return (ms - w.start) / (w.end - w.start);
}

/** How blurred and faded a line is at `distance` lines from the current one. */
export function distanceStyle(distance: number) {
  const d = Math.min(Math.abs(distance), 5);
  return { blur: d === 0 ? 0 : 0.4 + d * 0.55, opacity: d === 0 ? 1 : Math.max(0.28, 0.92 - d * 0.14) };
}
