# Echoes Music website

The download and story site for Echoes Music: Next.js 16 (App Router) and Tailwind CSS 4.
The whole page is static; the demo player and the release lookup run in the visitor's browser.

## What's here

| Path | What it does |
|---|---|
| `components/demo/` | The in-browser demo player. `synth.ts` renders the three original demo songs with the Web Audio API (no audio files), `engine.ts` plays them with 0.4 s fades, `DemoPlayer.tsx` is the UI (Space to play/pause, Track / Lyrics / Queue panel, synced lyrics). |
| `components/Story.tsx` | The pinned scroll story. |
| `components/Downloads.tsx`, `lib/releases.ts` | Download buttons, filled from the latest GitHub release. |
| `app/icon.svg` | Favicon (the app icon). |

## Develop

```bash
npm install
cp .env.example .env.local   # set NEXT_PUBLIC_GITHUB_REPO=owner/name
npm run dev
npm test                     # release-asset matching
npm run lint
npm run build
```

## Downloads

`NEXT_PUBLIC_GITHUB_REPO` names the repository whose GitHub Releases hold the installers.
The page asks `https://api.github.com/repos/<owner>/<name>/releases/latest` (no token, cached
for 10 minutes per visitor) and links each platform to its file:

- Windows: `*-setup.exe` (and `.msi`)
- macOS: `.dmg` (universal)
- Linux: `.AppImage`, `.deb` (and `.rpm` if present)

If a file is missing, its button opens the release page on GitHub. If no release is published
(or the variable isn't set), the buttons say "Soon".

Releases are made by `.github/workflows/release.yml` in the main project when a `v*.*.*` tag is pushed.

## Deploy on Vercel

1. Import the GitHub repository in Vercel.
2. Set **Root Directory** to `echoes-web` (Framework preset: Next.js is detected).
3. Add the environment variable `NEXT_PUBLIC_GITHUB_REPO` = `owner/name`.
4. Deploy. Pushes to the main branch redeploy automatically.
