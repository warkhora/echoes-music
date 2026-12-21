// Writes latest.json, the file installed copies of Echoes look at for updates:
// the version, its release notes, and a signed download for each platform.
// Used by .github/workflows/release.yml once every platform has uploaded.
//
//   node scripts/latest-json.mjs <owner/repo> <tag> <folder with the .sig files> <notes.md> <assets.json>
//
// assets.json is the list of the release's file names. Prints the JSON.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Tauri's updater looks for "os-arch-installer" first, then "os-arch".
const KINDS = [
  [/x64-setup\.exe$/i, ["windows-x86_64-nsis", "windows-x86_64"]],
  [/x64.*\.msi$/i, ["windows-x86_64-msi"]],
  [/universal\.app\.tar\.gz$/i, ["darwin-aarch64-app", "darwin-x86_64-app", "darwin-aarch64", "darwin-x86_64"]],
  [/(aarch64|arm64)\.app\.tar\.gz$/i, ["darwin-aarch64-app", "darwin-aarch64"]],
  [/(x64|x86_64)\.app\.tar\.gz$/i, ["darwin-x86_64-app", "darwin-x86_64"]],
  [/(amd64|x86_64)\.AppImage$/i, ["linux-x86_64-appimage", "linux-x86_64"]],
  [/(amd64|x86_64)\.deb$/i, ["linux-x86_64-deb"]],
  [/(amd64|x86_64)\.rpm$/i, ["linux-x86_64-rpm"]],
];

/** `signatures`: the text of each .sig by the name of the file it signs. */
export function latestJson({ repo, tag, notes, date, names, signatures }) {
  const platforms = {};
  const unsigned = [];
  for (const name of names) {
    const kind = KINDS.find(([test]) => test.test(name));
    if (!kind) continue;
    const signature = signatures[name]?.trim();
    if (!signature) {
      unsigned.push(name);
      continue;
    }
    const url = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(name)}`;
    for (const key of kind[1]) platforms[key] = { signature, url };
  }
  if (unsigned.length) throw new Error(`Not signed: ${unsigned.join(", ")}. Check the TAURI_SIGNING_PRIVATE_KEY secret.`);
  if (!platforms["windows-x86_64"] && !platforms["darwin-aarch64"] && !platforms["linux-x86_64"]) throw new Error("The release has no installers the updater can use.");
  const missing = ["windows-x86_64", "darwin-aarch64", "darwin-x86_64", "linux-x86_64"].filter((k) => !platforms[k]);
  return { json: { version: tag.replace(/^v/, ""), notes: notes.trim(), pub_date: date, platforms }, missing };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [repo, tag, sigs, notesFile, assetsFile] = process.argv.slice(2);
  const signatures = Object.fromEntries(readdirSync(sigs).filter((f) => f.endsWith(".sig")).map((f) => [f.slice(0, -4), readFileSync(join(sigs, f), "utf8")]));
  const notes = existsSync(notesFile) ? readFileSync(notesFile, "utf8") : "";
  const { json, missing } = latestJson({ repo, tag, notes, date: new Date().toISOString(), names: JSON.parse(readFileSync(assetsFile, "utf8")), signatures });
  for (const m of missing) console.error(`::warning::No update for ${m} in this release.`);
  console.log(JSON.stringify(json, null, 2));
}
