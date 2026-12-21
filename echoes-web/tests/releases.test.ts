import { test } from "node:test";
import assert from "node:assert/strict";
import { compareVersions, latestOf, parseRelease, parseReleases, pickDownloads, primaryAsset } from "../lib/releases.ts";
import { notesFor, parseNotes, pieces, WRITTEN } from "../lib/changelog.ts";

const a = (name: string) => ({ name, browser_download_url: `https://example.test/${encodeURIComponent(name)}`, size: 4_000_000 });

// The file names tauri-action uploads for a Tauri v2 app called "Echoes Music".
const ASSETS = [
  a("Echoes Music_0.1.0_x64-setup.exe"),
  a("Echoes Music_0.1.0_x64-setup.exe.sig"),
  a("Echoes Music_0.1.0_x64_en-US.msi"),
  a("Echoes Music_0.1.0_universal.dmg"),
  a("Echoes Music_universal.app.tar.gz"),
  a("Echoes Music_0.1.0_amd64.AppImage"),
  a("Echoes Music_0.1.0_amd64.deb"),
  a("Echoes Music-0.1.0-1.x86_64.rpm"),
  a("latest.json"),
];

test("picks one installer per platform and skips signatures and updater files", () => {
  const d = pickDownloads(ASSETS);
  assert.equal(d.windowsExe?.name, "Echoes Music_0.1.0_x64-setup.exe");
  assert.equal(d.windowsMsi?.name, "Echoes Music_0.1.0_x64_en-US.msi");
  assert.equal(d.mac[0]?.asset.name, "Echoes Music_0.1.0_universal.dmg");
  assert.equal(d.linuxAppImage?.name, "Echoes Music_0.1.0_amd64.AppImage");
  assert.equal(d.linuxDeb?.name, "Echoes Music_0.1.0_amd64.deb");
  assert.equal(d.linuxRpm?.name, "Echoes Music-0.1.0-1.x86_64.rpm");
});

test("missing platforms stay undefined so the page can fall back", () => {
  const d = pickDownloads([a("Echoes Music_0.1.0_x64-setup.exe")]);
  assert.deepEqual(d.mac, []);
  assert.equal(primaryAsset(d, "mac"), undefined);
  assert.equal(d.linuxDeb, undefined);
});

test("reads the version from the tag", () => {
  const r = parseRelease({ tag_name: "v0.2.1", html_url: "https://github.com/o/r/releases/tag/v0.2.1", published_at: null, assets: ASSETS });
  assert.equal(r.version, "0.2.1");
  assert.equal(r.downloads.windowsExe?.name.endsWith("setup.exe"), true);
});

test("matches the names GitHub gives uploads (spaces become dots)", () => {
  const d = pickDownloads([
    a("Echoes.Music_0.1.0_x64-setup.exe"),
    a("Echoes.Music_0.1.0_x64_en-US.msi"),
    a("Echoes.Music_0.1.0_universal.dmg"),
    a("Echoes.Music_0.1.0_amd64.AppImage"),
    a("Echoes.Music_0.1.0_amd64.deb"),
    a("Echoes.Music-0.1.0-1.x86_64.rpm"),
  ]);
  assert.equal(d.windowsExe?.name, "Echoes.Music_0.1.0_x64-setup.exe");
  assert.equal(d.windowsMsi?.name, "Echoes.Music_0.1.0_x64_en-US.msi");
  assert.equal(d.mac[0]?.asset.name, "Echoes.Music_0.1.0_universal.dmg");
  assert.equal(d.linuxAppImage?.name, "Echoes.Music_0.1.0_amd64.AppImage");
  assert.equal(d.linuxDeb?.name, "Echoes.Music_0.1.0_amd64.deb");
  assert.equal(d.linuxRpm?.name, "Echoes.Music-0.1.0-1.x86_64.rpm");
});

test("one .dmg per processor: both are offered, and the main button doesn't guess", () => {
  const d = pickDownloads([a("Echoes.Music_0.4.0_x64.dmg"), a("Echoes.Music_0.4.0_aarch64.dmg"), a("Echoes.Music_0.4.0_x64-setup.exe")]);
  assert.deepEqual(d.mac.map((m) => m.arch), ["arm64", "x64"]);
  assert.equal(primaryAsset(d, "mac"), undefined);
  assert.equal(primaryAsset(d, "windows")?.name, "Echoes.Music_0.4.0_x64-setup.exe");
});

test("releases: newest version first, no drafts, and a pre-release is never the main download", () => {
  const r = (tag_name: string, more = {}) => ({ tag_name, html_url: "https://github.com/o/r", published_at: "2026-12-21T00:00:00Z", assets: [], ...more });
  const list = parseReleases([r("v0.9.0"), r("v0.10.0"), r("v0.11.0-beta.1", { prerelease: true }), r("v0.12.0", { draft: true }), r("v0.2.0")]);
  assert.deepEqual(list.map((x) => x.tag), ["v0.11.0-beta.1", "v0.10.0", "v0.9.0", "v0.2.0"]);
  assert.equal(latestOf(list)?.tag, "v0.10.0");
  assert.ok(compareVersions("0.3.0", "0.2.9") > 0);
});

test("notes: GitHub's automatic link falls back to the written summary, or to nothing for a new tag", () => {
  const auto = "**Full Changelog**: https://github.com/o/r/compare/v0.1.1...v0.2.0";
  assert.equal(parseNotes(auto), null);
  assert.equal(notesFor("v0.2.0", auto), WRITTEN["v0.2.0"]);
  assert.equal(notesFor("v9.9.9", auto), null);
});

test("notes: Markdown from GitHub becomes a summary and groups, and wins over the written one", () => {
  const n = notesFor("v0.2.0", "A big one.\r\n\r\n## New\r\n- **Orbs** behind glass\r\n* Search\r\n\r\n### Fixed\n1. A crash\n\n**Full Changelog**: https://x.test");
  assert.equal(n?.summary, "A big one.");
  assert.deepEqual(n?.groups, [{ title: "New", items: ["**Orbs** behind glass", "Search"] }, { title: "Fixed", items: ["A crash"] }]);
});

test("notes: only web links become links", () => {
  assert.deepEqual(pieces("See **this** [page](https://e.test/a) and `code`"), [
    { kind: "text", text: "See " }, { kind: "bold", text: "this" }, { kind: "text", text: " " },
    { kind: "link", text: "page", href: "https://e.test/a" }, { kind: "text", text: " and " }, { kind: "code", text: "code" },
  ]);
  assert.ok(pieces("[x](javascript:alert(1))").every((p) => p.kind === "text"));
});
