// Site settings. Set NEXT_PUBLIC_GITHUB_REPO (owner/name) in .env.local
// and in the Vercel project's environment variables.

const repo = (process.env.NEXT_PUBLIC_GITHUB_REPO ?? "").trim();

/** "owner/name" of the GitHub repository that publishes releases, or "" when not set. */
export const GITHUB_REPO = /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : "";

export const RELEASES_URL = GITHUB_REPO ? `https://github.com/${GITHUB_REPO}/releases/latest` : "";
export const REPO_URL = GITHUB_REPO ? `https://github.com/${GITHUB_REPO}` : "";
