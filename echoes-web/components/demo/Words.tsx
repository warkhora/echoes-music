// Lyrics that fill word by word. Long words get more of the line's time.
export function Words({ text }: { text: string }) {
  return text.split(" ").map((w, i) => (
    <span key={i} className="word" data-w={w.length + 1.5}>{w} </span>
  ));
}

/** Fills the words of `line` up to `progress` (0 to 1) of it. */
export function fillWords(line: Element | null | undefined, progress: number) {
  const words = line?.querySelectorAll<HTMLElement>(".word");
  if (!words) return;
  let total = 0;
  words.forEach((w) => (total += Number(w.dataset.w)));
  let at = Math.max(0, progress) * total;
  words.forEach((w) => {
    const size = Number(w.dataset.w);
    w.style.setProperty("--f", `${Math.min(100, Math.max(0, (at / size) * 100)).toFixed(1)}%`);
    at -= size;
  });
}
