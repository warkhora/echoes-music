// Run with: npm run test:autoplay
import assert from "node:assert/strict";
import { test } from "node:test";
import { autoplayPlan, without } from "../src/library/autoplay.ts";

const q = (...sources: string[]) => sources.map((source) => ({ source }));
const song = (id: string, title = id, artist = "A") => ({ uri: `spotify:track:${id}`, title, artists: [{ name: artist }] });

test("recommendations wait until the playlist is done", () => {
  assert.equal(autoplayPlan(q("context", "context", "context", "context", "context")), "none");
  assert.equal(autoplayPlan(q("context", "context")), "prepare");
  assert.equal(autoplayPlan(q("context")), "prepare", "adding now would jump ahead of the playlist's last song");
  assert.equal(autoplayPlan([]), "add");
  assert.equal(autoplayPlan(q("queue")), "add");
  assert.equal(autoplayPlan(q("queue", "queue")), "prepare");
});

test("Spotify's own autoplay doesn't count as music that's left", () => {
  assert.equal(autoplayPlan(q("autoplay", "autoplay", "autoplay", "autoplay", "autoplay", "autoplay")), "add");
});

test("never a song from the playlist, the queue or recent plays", () => {
  const playlist = [song("a", "Yellow", "Coldplay")];
  const got = without([song("a"), song("other", "Yellow - Remastered 2020", "Coldplay"), song("recent"), song("b", "Yellow", "Someone Else"), song("b2", "yellow", "someone else"), song("c")], playlist, ["spotify:track:recent"]);
  assert.deepEqual(got.map((s) => s.uri), ["spotify:track:b", "spotify:track:c"]);
});
