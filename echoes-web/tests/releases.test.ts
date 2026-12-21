import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRelease, pickDownloads } from "../lib/releases.ts";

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
  assert.equal(d.macDmg?.name, "Echoes Music_0.1.0_universal.dmg");
  assert.equal(d.linuxAppImage?.name, "Echoes Music_0.1.0_amd64.AppImage");
  assert.equal(d.linuxDeb?.name, "Echoes Music_0.1.0_amd64.deb");
  assert.equal(d.linuxRpm?.name, "Echoes Music-0.1.0-1.x86_64.rpm");
});

test("missing platforms stay undefined so the page can fall back", () => {
  const d = pickDownloads([a("Echoes Music_0.1.0_x64-setup.exe")]);
  assert.equal(d.macDmg, undefined);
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
  assert.equal(d.macDmg?.name, "Echoes.Music_0.1.0_universal.dmg");
  assert.equal(d.linuxAppImage?.name, "Echoes.Music_0.1.0_amd64.AppImage");
  assert.equal(d.linuxDeb?.name, "Echoes.Music_0.1.0_amd64.deb");
  assert.equal(d.linuxRpm?.name, "Echoes.Music-0.1.0-1.x86_64.rpm");
});
