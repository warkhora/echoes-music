// Site settings. NEXT_PUBLIC_GITHUB_REPO (owner/name) overrides the repository
// that publishes releases, for example in .env.local or in Vercel.
const DEFAULT_REPO = "warkhora/echoes-music";

const repo = (process.env.NEXT_PUBLIC_GITHUB_REPO || DEFAULT_REPO).trim();

/** "owner/name" of the GitHub repository that publishes releases, or "" when not set. */
export const GITHUB_REPO = /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : "";

export const RELEASES_URL = GITHUB_REPO ? `https://github.com/${GITHUB_REPO}/releases/latest` : "";
export const REPO_URL = GITHUB_REPO ? `https://github.com/${GITHUB_REPO}` : "";
