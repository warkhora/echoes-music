// Run with: npm run test:without
import assert from "node:assert/strict";
import { test } from "node:test";
import { without } from "../src/library/without.ts";

const song = (id: string, title = id, artist = "A") => ({ uri: `spotify:track:${id}`, title, artists: [{ name: artist }] });

test("never a song from the playlist, the queue or recent plays", () => {
  const playlist = [song("a", "Yellow", "Coldplay")];
  const got = without([song("a"), song("other", "Yellow - Remastered 2020", "Coldplay"), song("recent"), song("b", "Yellow", "Someone Else"), song("b2", "yellow", "someone else"), song("c")], playlist, ["spotify:track:recent"]);
  assert.deepEqual(got.map((s) => s.uri), ["spotify:track:b", "spotify:track:c"]);
});
