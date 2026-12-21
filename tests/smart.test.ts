import { test } from "node:test";
import assert from "node:assert/strict";
import { smartOrder, smartWeight } from "../src/library/smart.ts";

const prefs: Record<string, "favorite" | "dislike"> = { fav: "favorite", bad: "dislike" };
const prefOf = (u: string) => prefs[u] ?? null;

test("disliked songs always come last", () => {
  const items = ["a", "bad", "b", "fav", "c"].map((uri) => ({ uri }));
  for (let run = 0; run < 200; run++) {
    const order = smartOrder(items, (u) => smartWeight(u, prefOf, []));
    assert.equal(order.at(-1)!.uri, "bad");
    assert.equal(order.length, items.length);
  }
});

test("favorites tend to come early and recent plays late", () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ uri: `t${i}` })).concat([{ uri: "fav" }, { uri: "recent" }]);
  let favPos = 0;
  let recentPos = 0;
  const runs = 2000;
  for (let run = 0; run < runs; run++) {
    const order = smartOrder(items, (u) => smartWeight(u, prefOf, ["recent"])).map((x) => x.uri);
    favPos += order.indexOf("fav");
    recentPos += order.indexOf("recent");
  }
  const mid = (items.length - 1) / 2;
  assert.ok(favPos / runs < mid - 1.5, `favorite average position ${favPos / runs}`);
  assert.ok(recentPos / runs > mid + 1.5, `recent average position ${recentPos / runs}`);
});
