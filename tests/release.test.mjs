// Run with: npm run test:updates
import assert from "node:assert/strict";
import { test } from "node:test";
import { latestJson } from "../scripts/latest-json.mjs";

// The names v2.1.0's files have on GitHub.
const names = ["Echoes.Music_2.2.0_x64-setup.exe", "Echoes.Music_2.2.0_x64_en-US.msi", "Echoes.Music_2.2.0_universal.dmg", "Echoes.Music_universal.app.tar.gz", "Echoes.Music_2.2.0_amd64.AppImage", "Echoes.Music_2.2.0_amd64.deb", "Echoes.Music-2.2.0-1.x86_64.rpm"];
const all = [...names, ...names.filter((n) => !n.endsWith(".dmg")).map((n) => `${n}.sig`)];
const signatures = Object.fromEntries(names.filter((n) => !n.endsWith(".dmg")).map((n) => [n, `sig of ${n}\n`]));
const make = (over = {}) => latestJson({ repo: "o/r", tag: "v2.2.0", notes: "Hi\n", date: "2026-12-21T00:00:00Z", names: all, signatures, ...over });

test("every platform and installer gets its own signed download", () => {
  const { json, missing } = make();
  assert.deepEqual(missing, []);
  assert.equal(json.version, "2.2.0");
  assert.equal(json.notes, "Hi");
  const p = json.platforms;
  assert.equal(p["windows-x86_64"].url, "https://github.com/o/r/releases/download/v2.2.0/Echoes.Music_2.2.0_x64-setup.exe");
  assert.match(p["windows-x86_64-msi"].url, /\.msi$/);
  assert.equal(p["darwin-aarch64"].url, p["darwin-x86_64"].url);
  assert.match(p["linux-x86_64-deb"].url, /\.deb$/);
  assert.match(p["linux-x86_64-rpm"].url, /\.rpm$/);
  for (const v of Object.values(p)) assert.equal(v.signature, `sig of ${v.url.split("/").pop()}`);
});

test("an unsigned installer stops the release", () => {
  assert.throws(() => make({ signatures: { ...signatures, "Echoes.Music_2.2.0_amd64.deb": "" } }), /Not signed: .*deb/);
  assert.throws(() => make({ names: [] }), /no installers/);
});

test("a platform that wasn't built is reported", () => {
  assert.deepEqual(make({ names: all.filter((n) => !n.includes("universal")) }).missing, ["darwin-aarch64", "darwin-x86_64"]);
});
