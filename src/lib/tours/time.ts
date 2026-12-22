/**
 * Date and time helpers for tour departures.
 *
 * Departures are stored as a calendar date ("YYYY-MM-DD") plus a wall-clock
 * time ("HH:MM") in the tenant's timezone, because that is what a customer
 * picks and what an operator reads. These helpers convert between that pair
 * and real instants without pulling in a date library, and they are correct
 * across daylight-saving changes.
 *
 * Pure: every function takes `now` / the timezone as an argument.
 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidDateString(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function isValidTimeString(value: unknown): value is string {
  return typeof value === "string" && TIME_RE.test(value);
}

function parts(date: string): [number, number, number] {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`Invalid date string: ${date}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function toDateString(dt: Date): string {
  return dt.toISOString().slice(0, 10);
}

/** The calendar date it currently is in `timezone`, as "YYYY-MM-DD". */
export function todayInZone(now: Date, timezone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** The wall-clock hour (0–23) it currently is in `timezone`. */
export function hourInZone(now: Date, timezone: string): number {
  const hour = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "2-digit",
    hourCycle: "h23",
  }).format(now);
  return Number(hour);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = parts(date);
  return toDateString(new Date(Date.UTC(y, m - 1, d + days)));
}

/** Adds calendar months, clamping to the last day (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = parts(date);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
  ).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return toDateString(target);
}

/** Whole days from `a` to `b` (positive when `b` is later). */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** Every date from `from` to `to`, inclusive. */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Offset of `timezone` from UTC at `instant`, in minutes (PDT = -420). */
function zoneOffsetMinutes(instant: Date, timezone: string): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const map: Record<string, number> = {};
  for (const part of fmt.formatToParts(instant)) {
    if (part.type !== "literal") map[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(map.year, map.month - 1, map.day, map.hour, map.minute, map.second);
  return Math.round((asUtc - instant.getTime()) / 60_000);
}

/**
 * The instant at which the clock in `timezone` reads `date` `time`.
 * (An 8:00 AM Pacific departure is 15:00 UTC in summer, 16:00 UTC in winter.)
 */
export function zonedDateTimeToUtc(date: string, time: string, timezone: string): Date {
  const [y, m, d] = parts(date);
  const t = TIME_RE.exec(time);
  if (!t) throw new Error(`Invalid time string: ${time}`);
  const wallAsUtc = Date.UTC(y, m - 1, d, Number(t[1]), Number(t[2]));
  // Two passes: the offset at the first guess can differ from the offset at
  // the real instant when the guess straddles a daylight-saving change.
  let instant = wallAsUtc - zoneOffsetMinutes(new Date(wallAsUtc), timezone) * 60_000;
  instant = wallAsUtc - zoneOffsetMinutes(new Date(instant), timezone) * 60_000;
  return new Date(instant);
}

/** "08:15" → "8:15 AM". */
export function formatTime12(time: string): string {
  const t = TIME_RE.exec(time);
  if (!t) return time;
  const hour = Number(t[1]);
  const suffix = hour >= 12 ? "PM" : "AM";
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:${t[2]} ${suffix}`;
}

/** "2027-01-15" → "Friday, January 15, 2027" (no timezone shift). */
export function formatDateLong(date: string): string {
  if (!isValidDateString(date)) return date;
  const [y, m, d] = parts(date);
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** "2027-01-15" → "Fri, Jan 15". */
export function formatDateShort(date: string): string {
  if (!isValidDateString(date)) return date;
  const [y, m, d] = parts(date);
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}
