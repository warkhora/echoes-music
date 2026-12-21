import { test } from "node:test";
import assert from "node:assert/strict";
import { distanceStyle, syllables, wordProgress, wordTimings, SYLLABLE_MS } from "../src/components/lyricsTiming.ts";

test("uses real word timestamps when the LRC has them", () => {
  const [line] = wordTimings([
    { timeMs: 1000, text: "Hello big world", words: [{ timeMs: 1000, text: "Hello" }, { timeMs: 1500, text: "big" }, { timeMs: 2200, text: "world" }] },
    { timeMs: 3000, text: "Next" },
  ]);
  assert.deepEqual(line.map((w) => [w.text, w.start, w.end, w.exact]), [["Hello", 1000, 1500, true], ["big", 1500, 2200, true], ["world", 2200, 3000, true]]);
});

test("counts syllables, not letters", () => {
  assert.equal(syllables("love"), 1);
  assert.equal(syllables("make"), 1);
  assert.equal(syllables("little"), 2);
  assert.equal(syllables("beautiful"), 3);
  assert.equal(syllables("strength"), 1);
  assert.equal(syllables("I"), 1);
  assert.equal(syllables("..."), 1);
});

test("estimated words follow syllables: a long one-syllable word isn't slower than 'a'", () => {
  const [line] = wordTimings([{ timeMs: 0, text: "strength a beautiful" }, { timeMs: 10_000, text: "x" }]);
  const len = (i: number) => line[i].end - line[i].start;
  assert.ok(Math.abs(len(0) - len(1)) < 1, "one syllable each");
  assert.ok(len(2) > 2 * len(0), "three syllables");
  assert.ok(line.every((w) => !w.exact));
});

test("pauses at punctuation: the next word starts later than the comma word ends", () => {
  const [line] = wordTimings([{ timeMs: 0, text: "Wait, now" }, { timeMs: 10_000, text: "x" }]);
  assert.ok(line[1].start - line[0].end > 0.5 * SYLLABLE_MS);
});

test("fast lines finish a breath before the next line", () => {
  const [line] = wordTimings([{ timeMs: 0, text: "one two three four five six seven eight" }, { timeMs: 1000, text: "x" }]);
  const last = line[line.length - 1];
  assert.ok(last.end <= 1000 - 100 && last.end > 700);
});

test("doesn't stretch a line across a long instrumental break", () => {
  const [line] = wordTimings([{ timeMs: 0, text: "Two words" }, { timeMs: 60_000, text: "later" }]);
  assert.ok(line[1].end < 2000);
});

test("the last line and empty lines", () => {
  const t = wordTimings([{ timeMs: 0, text: "" }, { timeMs: 500, text: "End" }]);
  assert.deepEqual(t[0], []);
  assert.ok(t[1][0].end > 500 && t[1][0].end < 1500);
});

test("word progress eases estimated words, keeps exact ones linear; distance falloff", () => {
  const exact = { text: "x", start: 100, end: 300, exact: true };
  assert.equal(wordProgress(exact, 50), 0);
  assert.equal(wordProgress(exact, 150), 0.25);
  assert.equal(wordProgress(exact, 400), 1);
  const est = { ...exact, exact: false };
  assert.equal(wordProgress(est, 200), 0.5);
  assert.ok(wordProgress(est, 150) < 0.25);
  assert.deepEqual(distanceStyle(0), { blur: 0, opacity: 1 });
  assert.ok(distanceStyle(1).blur < distanceStyle(3).blur);
  assert.ok(distanceStyle(-1).opacity > distanceStyle(4).opacity);
  assert.deepEqual(distanceStyle(9), distanceStyle(5));
});
