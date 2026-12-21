// Run with: npm run test:updates
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseNotes } from "../src/updates/notes.ts";

test("release notes become headings, points and plain text", () => {
  const md = "## New\r\n- **Visualizer** in [Extended View](https://x.y)\n* `Later` works\n\nThanks!\n---\n**Full Changelog**: https://github.com/a/b\n<!-- hidden -->";
  assert.deepEqual(parseNotes(md), [
    { kind: "heading", text: "New" },
    { kind: "item", text: "Visualizer in Extended View" },
    { kind: "item", text: "Later works" },
    { kind: "text", text: "Thanks!" },
  ]);
  assert.deepEqual(parseNotes(""), []);
  assert.equal(parseNotes("- a\n".repeat(500)).length, 60);
});
