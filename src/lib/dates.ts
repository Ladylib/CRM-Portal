/**
 * Calendar-date helpers. A "date" here is a JS Date at UTC midnight, matching Prisma `@db.Date`
 * columns. Never mix these with local-time Dates: all arithmetic is done in UTC.
 * Pure (no server imports) so the seed, server and browser can share it.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function utcDate(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** `year-month-day`, clamping the day to the month's length (29 Feb → 28 Feb in common years). */
export function clampedDate(year: number, month: number, day: number): Date {
  return utcDate(year, month, Math.min(day, daysInMonth(year, month)));
}

export function isLastDayOfMonth(d: Date): boolean {
  return d.getUTCDate() === daysInMonth(d.getUTCFullYear(), d.getUTCMonth() + 1);
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 86_400_000);
}

/**
 * Adds calendar months. Month-end dates stay at month end (30 Jun + 9m = 31 Mar), and other days
 * clamp to the target month (31 Jan + 1m = 28/29 Feb). This matches how tax authorities count
 * "N months after the end of the accounting period".
 */
export function addMonths(d: Date, months: number): Date {
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  return isLastDayOfMonth(d)
    ? utcDate(year, month, daysInMonth(year, month))
    : clampedDate(year, month, d.getUTCDate());
}

export function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function parseIsoDate(s: string): Date | null {
  const m = ISO_DATE.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  return utcDate(y, mo, d);
}

/** Today's calendar date in the given IANA timezone, as a UTC-midnight Date. */
export function todayIn(timeZone: string, now: Date = new Date()): Date {
  const iso = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    now,
  );
  return parseIsoDate(iso)!;
}

/** Whole days from `a` to `b` (negative if b is earlier). */
export function daysBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

export function isWeekend(d: Date): boolean {
  const day = d.getUTCDay();
  return day === 0 || day === 6;
}

const displayFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** e.g. "31 Jan 2027". */
export function formatDate(d: Date): string {
  return displayFmt.format(d);
}
