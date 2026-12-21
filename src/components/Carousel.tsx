// A row of cards that scrolls sideways, with round arrow buttons.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "./icons";

export function Carousel({ title, label, action, children }: { title: string; label?: string; action?: ReactNode; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const [ends, setEnds] = useState({ start: true, end: true });

  const measure = useCallback(() => {
    const el = row.current;
    if (!el) return;
    const start = el.scrollLeft <= 4;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4;
    setEnds((e) => (e.start === start && e.end === end ? e : { start, end }));
  }, []);

  useEffect(() => {
    const el = row.current;
    if (!el) return;
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [measure, children]);

  const page = (dir: 1 | -1) => row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.85, behavior: "smooth" });

  return (
    <section className="carousel">
      <div className="section-head">
        <div>
          {label && <span className="micro">{label}</span>}
          <h2 className="section-title">{title}</h2>
        </div>
        <div className="carousel-actions">
          {action}
          <button className="icon-btn arrow-btn" onClick={() => page(-1)} disabled={ends.start} aria-label={`Scroll ${title} back`}><ChevronLeftIcon size={18} /></button>
          <button className="icon-btn arrow-btn" onClick={() => page(1)} disabled={ends.end} aria-label={`Scroll ${title} forward`}><ChevronRightIcon size={18} /></button>
        </div>
      </div>
      <div className={`carousel-row ${ends.start ? "at-start" : ""} ${ends.end ? "at-end" : ""}`} ref={row} onScroll={measure}>{children}</div>
    </section>
  );
}
