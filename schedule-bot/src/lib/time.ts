export const WEEKDAYS_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
export const WEEKDAYS_FULL = [
  "воскресенье",
  "понедельник",
  "вторник",
  "среда",
  "четверг",
  "пятница",
  "суббота",
];
export const MONTHS_GENITIVE = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

interface Parts {
  y: number;
  m: number;
  d: number;
  hh: number;
  mm: number;
  ss: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function fmt(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    formatters.set(tz, f);
  }
  return f;
}

export function tzParts(ts: number, tz: string): Parts {
  const parts = fmt(tz).formatToParts(new Date(ts * 1000));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: get("year"), m: get("month"), d: get("day"), hh: get("hour") % 24, mm: get("minute"), ss: get("second") };
}

export function dateKey(ts: number, tz: string): string {
  const p = tzParts(ts, tz);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

export function todayKey(tz: string): string {
  return dateKey(nowSec(), tz);
}

export function parseDateKey(key: string): { y: number; m: number; d: number } {
  const [y, m, d] = key.split("-").map(Number);
  return { y, m, d };
}

export function keyFromParts(y: number, m: number, d: number): string {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function addDays(key: string, n: number): string {
  const { y, m, d } = parseDateKey(key);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return keyFromParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function weekdayIndex(key: string): number {
  const { y, m, d } = parseDateKey(key);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function startOfWeek(key: string): string {
  const idx = weekdayIndex(key);
  const diff = idx === 0 ? -6 : 1 - idx;
  return addDays(key, diff);
}

export function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function humanDate(key: string): string {
  const { m, d } = parseDateKey(key);
  return `${d} ${MONTHS_GENITIVE[m - 1]}`;
}

export function shortDate(key: string): string {
  const { m, d } = parseDateKey(key);
  return `${String(d).padStart(2, "0")}.${String(m).padStart(2, "0")}`;
}

export function weekdayShort(key: string): string {
  return WEEKDAYS_SHORT[weekdayIndex(key)];
}

export function weekdayFull(key: string): string {
  return WEEKDAYS_FULL[weekdayIndex(key)];
}

export function isWeekend(key: string): boolean {
  const i = weekdayIndex(key);
  return i === 0 || i === 6;
}

export function inQuietHours(nowMinutes: number, start: number, end: number): boolean {
  if (start === end) return false;
  if (start > end) return nowMinutes >= start || nowMinutes < end;
  return nowMinutes >= start && nowMinutes < end;
}

export function formatUntil(ts: number, tz: string): string {
  if (!ts) return "—";
  return humanDate(dateKey(ts, tz)) + " " + tzParts(ts, tz).y;
}

export function tsFromKey(key: string, hh: number, mm: number, tz: string): number {
  // Москва без перехода на летнее время: фиксированный offset +3.
  const offset = tz === "Europe/Moscow" ? 3 : 0;
  const { y, m, d } = parseDateKey(key);
  return Math.floor(Date.UTC(y, m - 1, d, hh - offset, mm) / 1000);
}

export function timeToTs(key: string, hhmm: string, tz: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return tsFromKey(key, h || 0, m || 0, tz);
}
