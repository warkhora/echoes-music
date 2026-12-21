// Release notes come as Markdown. Only what release notes use is understood:
// headings, bullet points, bold, code and links (shown as their text).

export type NoteLine = { kind: "heading" | "item" | "text"; text: string };

const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|`)/g, "").trim();

export function parseNotes(markdown: string, max = 60): NoteLine[] {
  const out: NoteLine[] = [];
  for (const raw of markdown.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    const line = raw.trim();
    // GitHub's own "Full Changelog: …" line and rules say nothing here.
    if (!line || /^(\*\*)?full changelog/i.test(line) || /^[-*_]{3,}$/.test(line)) continue;
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    const item = line.match(/^[-*+]\s+(.*)$/);
    const text = plain((heading ?? item)?.[1] ?? line);
    if (text) out.push({ kind: heading ? "heading" : item ? "item" : "text", text });
    if (out.length === max) break;
  }
  return out;
}
