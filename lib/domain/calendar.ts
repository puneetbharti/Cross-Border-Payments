// Working-day calendars and wall-clock time in a given time zone, shared by
// the worker's schedule and the website's freshness rules. Dates are
// YYYY-MM-DD strings; times are HH:MM on a 24-hour clock.

const pad = (n: number) => String(n).padStart(2, "0");

function parse(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

const fmt = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

export function addDays(date: string, n: number): string {
  const d = parse(date);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
}

// Anonymous Gregorian algorithm (Meeus/Jones/Butcher).
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad(month)}-${pad(day)}`;
}

// Monday–Friday, plus the 1st, 3rd and 5th Saturday of the month. Public
// holidays are not modelled.
export function isIndiaWorkingDay(date: string): boolean {
  const d = parse(date);
  const weekday = d.getUTCDay();
  if (weekday === 0) return false;
  if (weekday === 6) return Math.ceil(d.getUTCDate() / 7) % 2 === 1;
  return true;
}

// TARGET2 closing days, on which the ECB publishes no reference rate.
export function isEcbWorkingDay(date: string): boolean {
  const weekday = parse(date).getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  const mmdd = date.slice(5);
  if (["01-01", "05-01", "12-25", "12-26"].includes(mmdd)) return false;
  const easter = easterSunday(Number(date.slice(0, 4)));
  return date !== addDays(easter, -2) && date !== addDays(easter, 1);
}

const formatters = new Map<string, Intl.DateTimeFormat>();

export function localParts(ms: number, timeZone: string): { date: string; time: string } {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

function wallClockAsUtc(date: string, time: string): number {
  const [h, m] = time.split(":").map(Number);
  return parse(date).getTime() + (h * 60 + m) * 60_000;
}

function offsetMs(ms: number, timeZone: string): number {
  const { date, time } = localParts(ms, timeZone);
  return wallClockAsUtc(date, time) - Math.floor(ms / 60_000) * 60_000;
}

// The UTC instant at which the wall clock in timeZone shows date + time.
// Slots never fall in a daylight-saving gap, so the gap isn't handled.
export function zonedTimeToUtcMs(date: string, time: string, timeZone: string): number {
  const guess = wallClockAsUtc(date, time);
  const first = guess - offsetMs(guess, timeZone);
  return guess - offsetMs(first, timeZone);
}
