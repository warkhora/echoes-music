// Words and dates for Echoes Wrapped. Days come from Rust as "2026-12-22".
import type { Wrapped, WrappedPeriod } from "../providers/metadata/types";

export const day = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};

/** "3 hr 17 min", "48 min", "35 sec". */
export function listened(ms: number): string {
  if (ms > 0 && ms < 60_000) return `${Math.round(ms / 1000)} sec`;
  const min = Math.round(ms / 60_000);
  const [h, m] = [Math.floor(min / 60), min % 60];
  return h ? `${h.toLocaleString()} hr${m ? ` ${m} min` : ""}` : `${m} min`;
}

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export const range = (from: string, to: string) =>
  from === to
    ? day(from).toLocaleDateString(undefined, { day: "numeric", month: "short" })
    : new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).formatRange(day(from), day(to));

/** "21 – 27 Dec 2026", "December 2026", "2026", "All time". */
export function periodName(period: WrappedPeriod, w: Pick<Wrapped, "from" | "to">): string {
  if (period === "all" || !w.from || !w.to) return "All time";
  if (period === "year") return w.from.slice(0, 4);
  if (period === "month") return day(w.from).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).formatRange(day(w.from), day(w.to));
}

/** 21 → "21:00", or "9 PM" where people say it like that. */
export const hourName = (h: number) => new Date(2026, 0, 1, h).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** Monday first, like Rust sends them. */
export const weekdayName = (i: number, style: "long" | "short" = "long") => new Date(2026, 0, 5 + i).toLocaleDateString(undefined, { weekday: style });

export function barName(date: string, unit: Wrapped["barUnit"], short = false): string {
  const d = day(date);
  if (unit === "year") return date.slice(0, 4);
  if (unit === "month") return d.toLocaleDateString(undefined, short ? { month: "short" } : { month: "long", year: "numeric" });
  return d.toLocaleDateString(undefined, short ? { day: "numeric" } : { weekday: "long", day: "numeric", month: "long" });
}

/** The index of the largest number, or -1 when all are 0. */
export const peak = (values: number[]) => values.reduce((best, v, i) => (v > (values[best] ?? 0) ? i : best), -1);
