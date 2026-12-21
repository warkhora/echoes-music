# Echoes Music

Desktop music player built with Tauri 2 (Rust) + React + TypeScript, using Firebase Auth and Cloud Firestore (project `roywegian`).

## Setup

1. `npm install`
2. The Firebase web config is built in (`src/lib/firebaseConfig.ts`); `.env.local` can override it (see `.env.example`).
3. `npm run tauri dev`

## Firebase

| Path | Contents |
|---|---|
| `users/{uid}` | Profile and preferences (`schemaVersion: 1`) |
| `users/{uid}/playlists/{id}` | Playlist |
| `users/{uid}/playlists/{id}/tracks/{id}` | Track in a playlist |
| `users/{uid}/likedTracks/{source:sourceId}` | Liked track |
| `users/{uid}/history/{id}` | Play history (append-only) |

Types and helpers: `src/lib/db.ts`. Security rules: `firestore.rules`. Each user can only reach their own `users/{uid}` subtree, and everything else is denied.

- `npm run test:rules`: runs the rules tests in the Firestore emulator (needs Java)
- `npm run deploy:rules`: publishes `firestore.rules` to `roywegian`

## Building installers

- `npm run tauri build` builds the installers for the computer you're on. On Windows that's
  `src-tauri/target/release/bundle/nsis/*-setup.exe` and `bundle/msi/*.msi`.
- The app icon comes from `app-icon.svg`: after changing it, run `npx tauri icon app-icon.svg -o src-tauri/icons`
  and delete the `android` and `ios` folders it creates.

## Releases (GitHub Actions)

`.github/workflows/release.yml` builds Windows (`.exe`, `.msi`), macOS (universal `.dmg`) and
Linux (`.deb`, `.AppImage`, `.rpm`) when a version tag is pushed, and attaches them to one
GitHub Release. The release stays a draft until all three platforms have finished, then it's published.

1. The Firebase web config and the built-in Spotify Client ID are in the source, so they need no
   secrets. Updates inside the app do, see below.
2. Write what's new in `release-notes/<version>.md`. It's shown on GitHub, on the website and in the
   app's update window.
3. Set the version in `src-tauri/tauri.conf.json` (and `package.json`), commit, then:
   `git tag v0.1.0 && git push origin v0.1.0`
   The workflow refuses a tag that doesn't match the version in `tauri.conf.json`.

### Updates inside the app

Installed copies look at `latest.json` of the newest release (at start, then every 30 seconds) and only
install files signed with our own key. To turn this on, once:

1. Make a key pair outside this repository and choose a password:
   `npx tauri signer generate -w "$HOME\.tauri\echoes-music.key"`
2. Put the text of `echoes-music.key.pub` in `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`.
   The public key is meant to be public.
3. Add two repository secrets (Settings → Secrets and variables → Actions):
   `TAURI_SIGNING_PRIVATE_KEY` (the whole text of `echoes-music.key`) and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

Keep a backup of the private key and its password. Without them, installed copies can never be updated
again. While `pubkey` is empty, updates are off and releases are built as before.

The parts: `src-tauri/src/updater.rs` (checking, "Later" for 48 hours, installing), `src/updates/` (the
window), `src-tauri/tauri.updater.conf.json` (makes signed files, used only by the workflow) and
`scripts/latest-json.mjs`. To try the window in a development build, set `ECHOES_UPDATE_TEST_URL` to the
address of a `latest.json`.

To build one platform into an existing release (for example when a Mac runner wasn't available),
open Actions → Release → Run workflow, enter the tag and choose the platform. For the Mac you can
pick an Apple silicon or an Intel runner; both produce the universal `.dmg`.

The builds have no Windows or Apple code signature (the update key is something else), so Windows SmartScreen and macOS Gatekeeper warn on first launch.

## Website

The download site lives in `echoes-web/` (see its README). It reads the latest release from
GitHub. To deploy on Vercel, import this repository and set Root Directory to `echoes-web`.
