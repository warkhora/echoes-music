// The words and dates on Echoes Wrapped.
import test from "node:test";
import assert from "node:assert/strict";
import * as format from "../src/wrapped/format.ts";

test("listening time reads naturally", () => {
  assert.equal(format.listened(0), "0 min");
  assert.equal(format.listened(43 * 60_000), "43 min");
  assert.match(format.listened(154 * 60_000), /^2 hr 34 min$/);
});

test("a week starts on Monday, and an empty period has no peak", () => {
  assert.equal(format.weekdayName(0), new Date(2026, 11, 21).toLocaleDateString(undefined, { weekday: "long" }));
  assert.equal(format.peak([0, 0, 0]), -1);
  assert.equal(format.peak([1, 5, 5]), 1);
});

test("dates keep their own day in every time zone", () => {
  for (const zone of ["Pacific/Auckland", "America/Los_Angeles", "Europe/Oslo"]) {
    process.env.TZ = zone;
    assert.match(format.barName("2026-12-22", "day", true), /22/);
    assert.equal(format.day("2026-01-01").getFullYear(), 2026);
  }
});
