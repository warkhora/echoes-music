# Echoes Music

Desktop music player built with Tauri 2 (Rust) + React + TypeScript, using Firebase Auth and Cloud Firestore (project `roywegian`).

## Setup

1. `npm install`
2. Copy `.env.example` to `.env.local` and fill in the Firebase web config.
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

1. Add these repository secrets (Settings → Secrets and variables → Actions), with the same
   values as `.env.local`: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`,
   `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`,
   `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`.
2. Set the version in `src-tauri/tauri.conf.json` (and `package.json`), commit, then:
   `git tag v0.1.0 && git push origin v0.1.0`
   The workflow refuses a tag that doesn't match the version in `tauri.conf.json`.

To build one platform into an existing release (for example when a Mac runner wasn't available),
open Actions → Release → Run workflow, enter the tag and choose the platform. For the Mac you can
pick an Apple silicon or an Intel runner; both produce the universal `.dmg`.

The builds aren't code-signed, so Windows SmartScreen and macOS Gatekeeper warn on first launch.

## Website

The download site lives in `echoes-web/` (see its README). It reads the latest release from
GitHub. To deploy on Vercel, import this repository and set Root Directory to `echoes-web`.
