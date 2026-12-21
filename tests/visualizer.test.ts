// Run with: npm run test:visualizer
import assert from "node:assert/strict";
import { test } from "node:test";
import { BANDS, History, RINGS, RINGS_PER_SECOND, follow, gentle, hexRgb } from "../src/visualizer/levels.ts";

test("levels rise fast, fall slowly and don't depend on the frame rate", () => {
  const up = new Float32Array(1), down = new Float32Array([1]);
  follow(up, [1], 0.05);
  follow(down, [0], 0.05);
  assert.ok(up[0] > 0.5 && down[0] > 0.75);
  const fast = new Float32Array(1), slow = new Float32Array(1);
  for (let i = 0; i < 12; i++) follow(fast, [1], 1 / 120);
  for (let i = 0; i < 3; i++) follow(slow, [1], 1 / 30);
  assert.ok(Math.abs(fast[0] - slow[0]) < 1e-5);
});

test("a moment travels outwards ring by ring, then is gone", () => {
  const h = new History();
  const loud = new Float32Array(BANDS).fill(1), quiet = new Float32Array(BANDS);
  h.advance(loud, 1 / RINGS_PER_SECOND + 1e-6);
  const at = (ring: number) => h.data[((h.head + ring) % RINGS) * BANDS];
  assert.equal(at(0), 255);
  for (let i = 0; i < 5; i++) h.advance(quiet, 1 / RINGS_PER_SECOND + 1e-6);
  assert.deepEqual([at(0), at(5)], [0, 255]);
  for (let i = 0; i < RINGS; i++) h.advance(quiet, 1 / RINGS_PER_SECOND + 1e-6);
  assert.ok(h.still);
});

test("coming back after a long pause doesn't replay the missed time", () => {
  const h = new History();
  h.advance(new Float32Array(BANDS).fill(1), 3600);
  assert.ok(h.data.filter((v) => v > 0).length <= BANDS * 5);
});

test("gentle motion stays gentle", () => {
  const b = new Float32Array(BANDS);
  for (let s = 0; s < 60; s += 0.1) {
    gentle(b, s);
    assert.ok(b.every((v) => v >= 0 && v <= 0.55));
  }
  assert.deepEqual(hexRgb("#ff8000").map((v) => Math.round(v * 255)), [255, 128, 0]);
});
