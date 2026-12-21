import { test } from "node:test";
import assert from "node:assert/strict";
import { distanceStyle, wordProgress, wordTimings } from "../src/components/lyricsTiming.ts";

test("uses real word timestamps when the LRC has them", () => {
  const [line] = wordTimings([
    { timeMs: 1000, text: "Hello big world", words: [{ timeMs: 1000, text: "Hello" }, { timeMs: 1500, text: "big" }, { timeMs: 2200, text: "world" }] },
    { timeMs: 3000, text: "Next" },
  ]);
  assert.deepEqual(line.map((w) => [w.text, w.start, w.end]), [["Hello", 1000, 1500], ["big", 1500, 2200], ["world", 2200, 3000]]);
});

test("spreads words between lines by length when there are no word times", () => {
  const [line] = wordTimings([{ timeMs: 0, text: "I  love you" }, { timeMs: 1100, text: "x" }]);
  // Weights 2, 5, 4 over 1100 ms.
  assert.deepEqual(line.map((w) => w.text), ["I", "love", "you"]);
  assert.equal(line[0].start, 0);
  assert.equal(line[0].end, 200);
  assert.equal(line[1].end, 700);
  assert.equal(line[2].end, 1100);
});

test("doesn't stretch a line across a long instrumental break", () => {
  const [line] = wordTimings([{ timeMs: 0, text: "Two words" }, { timeMs: 60_000, text: "later" }]);
  assert.equal(line[1].end, 2 * 650 + 600);
});

test("the last line and empty lines", () => {
  const t = wordTimings([{ timeMs: 0, text: "" }, { timeMs: 500, text: "End" }]);
  assert.deepEqual(t[0], []);
  assert.equal(t[1][0].end, 500 + 650 + 600);
});

test("word progress and distance falloff", () => {
  const w = { text: "x", start: 100, end: 300 };
  assert.equal(wordProgress(w, 50), 0);
  assert.equal(wordProgress(w, 200), 0.5);
  assert.equal(wordProgress(w, 400), 1);
  assert.deepEqual(distanceStyle(0), { blur: 0, opacity: 1 });
  assert.ok(distanceStyle(1).blur < distanceStyle(3).blur);
  assert.ok(distanceStyle(-1).opacity > distanceStyle(4).opacity);
  assert.deepEqual(distanceStyle(9), distanceStyle(5));
});
