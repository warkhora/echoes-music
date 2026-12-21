# Echoes Music website

The download site for Echoes Music: Next.js 16 (App Router) and Tailwind CSS 4.
The page is static and rebuilt with fresh GitHub releases at most every 10 minutes; the demo player and the mockups run in the visitor's browser.

## What's here

| Path | What it does |
|---|---|
| `components/demo/` | The in-browser demo player. `synth.ts` renders the three original demo songs with the Web Audio API (no audio files), `engine.ts` plays them with 0.4 s fades, `DemoPlayer.tsx` is the UI (Space to play/pause, Track / Lyrics / Queue panel, synced lyrics). |
| `components/Hero.tsx`, `components/starfield.ts` | Header, hero and the black hole that follows the cursor (canvas, one still frame with reduced motion). |
| `components/showcase/` | The stacked feature sheets and their working mockups. |
| `components/Sections.tsx` | Smaller features, the setup guide and the footer. |
| `components/UpdateLog.tsx`, `lib/changelog.ts` | The update log. |
| `components/DownloadButton.tsx`, `components/Downloads.tsx` | The split download button with its menu, and the download cards. |
| `lib/releases.ts`, `lib/getReleases.ts`, `lib/useRelease.tsx` | Reads the GitHub releases, on the server first and in the browser if that failed. |
| `lib/ambient.ts` | The page's three mood colors, set by the song or cover you pick. |
| `app/icon.svg` | Favicon (the app icon). |

## Develop

```bash
npm install
cp .env.example .env.local   # set NEXT_PUBLIC_GITHUB_REPO=owner/name
npm run dev
npm test                     # release files, versions and release notes
npm run lint
npm run build
```

## Downloads

The download buttons use the GitHub Releases of this project's repository (`DEFAULT_REPO` in
`lib/site.ts`); set `NEXT_PUBLIC_GITHUB_REPO` to use another one.
The server asks `https://api.github.com/repos/<owner>/<name>/releases` (no token, cached for
10 minutes) and links each platform to its file:

- Windows: `*-setup.exe` (and `.msi`)
- macOS: `.dmg` (universal, or one per chip if Apple silicon and Intel are built apart)
- Linux: `.AppImage`, `.deb` (and `.rpm` if present)

If a file is missing or GitHub can't be reached, its button opens the release page on GitHub.

## Update log

New releases show up by themselves. An entry uses the text of the GitHub release (headings,
lists, bold, code and links); when that is empty or only GitHub's "Full Changelog" link, it uses
the notes in `lib/changelog.ts`. `NEXT_VERSION` and `UPCOMING` there describe what isn't released
yet: the "In the next version" labels disappear once that version is out.

Releases are made by `.github/workflows/release.yml` in the main project when a `v*.*.*` tag is pushed.

## Deploy on Vercel

1. Import the GitHub repository in Vercel.
2. Set **Root Directory** to `echoes-web` (Framework preset: Next.js is detected).
3. Deploy. Pushes to the main branch redeploy automatically.
