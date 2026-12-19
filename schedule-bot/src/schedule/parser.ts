import { parse } from "node-html-parser";
import type { DaySchedule, Lesson, ParseResult, ParsedGroup } from "../env";
import {
  MONTHS_GENITIVE,
  addDays,
  dateKey,
  keyFromParts,
  nowSec,
  startOfWeek,
  weekdayIndex,
} from "../lib/time";

export interface Recipe {
  type?: "week" | "day" | "month";
  container?: string;
  row?: string;
  cell?: string;
  weekStart?: string;
  date?: string;
  month?: number;
  year?: number;
  skipGroups?: boolean;
}

const TIME_RANGE = /(\d{1,2})[:.](\d{2})\s*[-–—−]\s*(\d{1,2})[:.](\d{2})/;
const ROOM = /(?:ауд\.?|аудитор(?:ия|ии)|каб\.?|кабинет|корп\.?)\s*([0-9]{1,4}[а-яa-z]?(?:\s*[/-]\s*[0-9]{1,4}[а-яa-z]?)?)/i;
const TEACHER = /([А-ЯЁ][а-яё]+(?:\s+[А-ЯЁ][а-яё]+)?\s+[А-ЯЁ]\.\s?[А-ЯЁ]?\.?)/;
const KIND = /^(лекция|лек|семинар|сем|лабораторная|лаб|практика|практ|зачёт|зачет|экзамен|консультация|к\.?р\.?|срс)(?![а-яёa-z])/i;
const GROUP_NAME = /^[А-ЯЁA-Z]{1,5}\s?[-–]?\s?\d{1,3}(?:\s?[-–/]\s?\d{1,2})?[А-ЯЁA-Z]?$/;
const WEEKDAY_WORDS: Record<string, number> = {
  вс: 0,
  воскресенье: 0,
  пн: 1,
  понедельник: 1,
  вт: 2,
  вторник: 2,
  ср: 3,
  среда: 3,
  чт: 4,
  четверг: 4,
  пт: 5,
  пятница: 5,
  сб: 6,
  суббота: 6,
};
const MONTH_STEMS: [RegExp, number][] = [
  [/январ/i, 1],
  [/феврал/i, 2],
  [/март/i, 3],
  [/апрел/i, 4],
  [/^ма[йя]$|мая/i, 5],
  [/июн/i, 6],
  [/июл/i, 7],
  [/август/i, 8],
  [/сентябр/i, 9],
  [/октябр/i, 10],
  [/ноябр/i, 11],
  [/декабр/i, 12],
];

function clean(text: string): string {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

function htmlToLines(html: string): string[] {
  const prepared = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|td|th|h1|h2|h3|h4|h5|h6|section|article)>/gi, "\n");
  const decoded = parse(`<div>${prepared}</div>`).text;
  return decoded.split("\n").map(clean).filter(Boolean);
}

function normalizeTime(h: string, m: string): string {
  return `${String(Number(h)).padStart(2, "0")}:${m}`;
}

function classify(line: string, lesson: Lesson): void {
  const room = ROOM.exec(line);
  const teacher = TEACHER.exec(line);
  const kind = KIND.exec(line);
  if (room) {
    lesson.room = room[1].replace(/\s+/g, " ").trim();
    const rest = line.replace(room[0], "").replace(/^[,;·\s]+/, "").trim();
    if (rest) classify(rest, lesson);
    return;
  }
  if (kind) {
    if (!lesson.subject) {
      lesson.subject = line;
      return;
    }
    lesson.kind = kind[1].toLowerCase();
    const rest = line.replace(KIND, "").replace(/^[.,:·\s-]+/, "").trim();
    if (rest) classify(rest, lesson);
    return;
  }
  if (teacher && line.length < 80) {
    lesson.teacher = teacher[1].trim();
    return;
  }
  if (!lesson.subject) {
    lesson.subject = line;
  } else if (line.length < 40 && !lesson.teacher) {
    lesson.teacher = line;
  }
}

function finalize(lesson: Lesson): Lesson | null {
  const subject = lesson.subject.replace(/\s+/g, " ").trim();
  if (!subject && !lesson.room && !lesson.teacher) return null;
  return { ...lesson, subject: subject || "Пара" };
}

export function parseLessons(text: string): Lesson[] {
  const lines = text.split("\n");
  const lessons: Lesson[] = [];
  let current: Lesson | null = null;
  for (const raw of lines) {
    const line = clean(raw);
    if (!line) continue;
    const match = TIME_RANGE.exec(line);
    if (match) {
      if (current) {
        const done = finalize(current);
        if (done) lessons.push(done);
      }
      current = {
        start: normalizeTime(match[1], match[2]),
        end: normalizeTime(match[3], match[4]),
        subject: "",
      };
      const rest = line.slice(match.index + match[0].length).replace(/^[\s—–\-·:]+/, "").trim();
      if (rest) classify(rest, current);
      continue;
    }
    if (current) classify(line, current);
  }
  if (current) {
    const done = finalize(current);
    if (done) lessons.push(done);
  }
  return lessons.sort((a, b) => a.start.localeCompare(b.start));
}

function weekdayFromText(text: string): number | null {
  const t = text.toLowerCase().replace(/[^а-яё]/g, " ").trim();
  for (const word of Object.keys(WEEKDAY_WORDS)) {
    if (new RegExp(`(^|\\s)${word}(\\s|$)`).test(t)) return WEEKDAY_WORDS[word];
  }
  return null;
}

function inferYear(month: number, day: number, now: number, tz: string): number {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(now * 1000));
  const y = Number(p.find((x) => x.type === "year")?.value);
  const m = Number(p.find((x) => x.type === "month")?.value);
  const d = Number(p.find((x) => x.type === "day")?.value);
  const current = new Date(Date.UTC(y, m - 1, d));
  const candidate = new Date(Date.UTC(y, month - 1, day));
  const diffDays = Math.abs(candidate.getTime() - current.getTime()) / 86400000;
  if (diffDays > 200) {
    if (candidate.getTime() < current.getTime()) return y + 1;
    return y - 1;
  }
  return y;
}

function parseHeaderDate(text: string, tz: string): string | null {
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dotted = /(\d{1,2})[.\-/](\d{1,2})(?:[.\-/](\d{2,4}))?/.exec(text);
  if (dotted) {
    const day = Number(dotted[1]);
    const month = Number(dotted[2]);
    let year = dotted[3] ? Number(dotted[3]) : 0;
    if (year && year < 100) year += 2000;
    if (!year) year = inferYear(month, day, nowSec(), tz);
    return keyFromParts(year, month, day);
  }
  const monthWords: [RegExp, number][] = [
    [/январ[яе]?/i, 1],
    [/феврал[яе]?/i, 2],
    [/марта?/i, 3],
    [/апрел[яе]?/i, 4],
    [/мая/i, 5],
    [/июня?/i, 6],
    [/июля?/i, 7],
    [/августа?/i, 8],
    [/сентябр[яе]?/i, 9],
    [/октябр[яе]?/i, 10],
    [/ноябр[яе]?/i, 11],
    [/декабр[яе]?/i, 12],
  ];
  for (const [re, month] of monthWords) {
    const m = new RegExp(`(\\d{1,2})\\s*${re.source}(?:\\s+(\\d{4}))?`, "i").exec(text);
    if (m) {
      const day = Number(m[1]);
      const year = m[2] ? Number(m[2]) : inferYear(month, day, nowSec(), tz);
      return keyFromParts(year, month, day);
    }
  }
  return null;
}

function findMonth(text: string): number | null {
  for (const [re, month] of MONTH_STEMS) {
    if (re.test(text)) return month;
  }
  return null;
}

function extractGroups(root: ReturnType<typeof parse>, pageUrl: string): ParsedGroup[] {
  const found = new Map<string, ParsedGroup>();
  for (const a of root.querySelectorAll("a[href]")) {
    const name = clean(a.text);
    if (!name || name.length > 40) continue;
    const href = a.getAttribute("href") || "";
    const normalized = name.replace(/\s+/g, " ");
    const looksLikeGroup =
      GROUP_NAME.test(normalized) ||
      /[А-ЯЁA-Z]{1,4}[-–]?\d{2,3}/.test(normalized) ||
      /групп/i.test(href) ||
      /group/i.test(href);
    if (!looksLikeGroup) continue;
    let url: string | undefined;
    try {
      url = new URL(href, pageUrl).toString();
    } catch {
      url = href;
    }
    const externalId = normalized;
    if (!found.has(externalId)) found.set(externalId, { externalId, name: normalized, url });
  }
  return [...found.values()].slice(0, 200);
}

function pickContainer(root: ReturnType<typeof parse>, selector?: string) {
  if (selector) {
    const el = root.querySelector(selector);
    if (el) return el;
  }
  return root.querySelector("main") || root.querySelector("body") || root;
}

function parseWeek(
  root: ReturnType<typeof parse>,
  recipe: Recipe,
  tz: string,
  warnings: string[],
): DaySchedule[] {
  const rows = root.querySelectorAll(recipe.row || "tr");
  if (!rows.length) {
    warnings.push("week: таблица не найдена");
    return [];
  }
  const table = rows[0].parentNode;
  const headerCells = rows[0].querySelectorAll(recipe.cell || "th,td");
  const headerWeekdays = headerCells.map((c) => weekdayFromText(c.text));
  const headerDates = headerCells.map((c) => parseHeaderDate(c.text, tz));
  const transposed = headerWeekdays.filter((x) => x !== null).length < 2;
  const base = recipe.weekStart || startOfWeek(dateKey(nowSec(), tz));

  const byDate = new Map<string, Lesson[]>();

  if (!transposed) {
    for (const row of rows.slice(1)) {
      const cells = row.querySelectorAll(recipe.cell || "th,td");
      cells.forEach((cell, index) => {
        const wd = headerWeekdays[index];
        if (wd === null || wd === undefined) return;
        const lessons = parseLessons(htmlToLines(cell.innerHTML).join("\n"));
        if (!lessons.length) return;
        let date = headerDates[index] || null;
        if (!date) {
          const weekBase = startOfWeek(base);
          date = addDays(weekBase, (wd + 6) % 7);
        }
        const list = byDate.get(date) || [];
        list.push(...lessons);
        byDate.set(date, list);
      });
    }
  } else {
    for (const row of rows) {
      const cells = row.querySelectorAll(recipe.cell || "th,td");
      if (!cells.length) continue;
      const wd = weekdayFromText(cells[0].text);
      if (wd === null) continue;
      const date = headerDates.find(Boolean) || addDays(startOfWeek(base), (wd + 6) % 7);
      const lessons: Lesson[] = [];
      for (const cell of cells.slice(1)) {
        lessons.push(...parseLessons(htmlToLines(cell.innerHTML).join("\n")));
      }
      if (lessons.length) byDate.set(date, lessons);
    }
  }

  if (!table) warnings.push("week: нет родителя таблицы");
  return [...byDate.entries()]
    .map(([date, lessons]) => ({ date, lessons: dedupe(lessons) }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function dedupe(lessons: Lesson[]): Lesson[] {
  const seen = new Set<string>();
  const out: Lesson[] = [];
  for (const l of lessons) {
    const key = `${l.start}|${l.subject}|${l.room || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(l);
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

function parseDay(
  root: ReturnType<typeof parse>,
  recipe: Recipe,
  tz: string,
  warnings: string[],
): DaySchedule[] {
  const container = pickContainer(root, recipe.container);
  const text = htmlToLines(container.innerHTML).join("\n");
  const lessons = parseLessons(text);
  if (!lessons.length) {
    warnings.push("day: занятия не найдены");
    return [];
  }
  const date = recipe.date || parseHeaderDate(text, tz) || dateKey(nowSec(), tz);
  return [{ date, lessons }];
}

function parseMonth(
  root: ReturnType<typeof parse>,
  recipe: Recipe,
  tz: string,
  warnings: string[],
): DaySchedule[] {
  const month = recipe.month || findMonth(root.text) || Number(dateKey(nowSec(), tz).slice(5, 7));
  const year = recipe.year || inferYear(month, 15, nowSec(), tz);
  const rows = root.querySelectorAll(recipe.row || "tr");
  const days: DaySchedule[] = [];
  for (const row of rows) {
    for (const cell of row.querySelectorAll(recipe.cell || "td")) {
      const lines = htmlToLines(cell.innerHTML);
      if (!lines.length) continue;
      const first = lines[0].match(/^(\d{1,2})(?:\s|$)/);
      if (!first) continue;
      const day = Number(first[1]);
      if (day < 1 || day > 31) continue;
      const lessons = parseLessons(lines.slice(1).join("\n"));
      if (!lessons.length) continue;
      days.push({ date: keyFromParts(year, month, day), lessons });
    }
  }
  if (!days.length) warnings.push("month: занятия не найдены");
  return days;
}

export function detectType(root: ReturnType<typeof parse>): "week" | "day" | "month" {
  const rows = root.querySelectorAll("tr");
  let weekdayHeaders = 0;
  let dayNumberCells = 0;
  for (const row of rows.slice(0, 8)) {
    const cells = row.querySelectorAll("th,td");
    const hits = cells.filter((c) => weekdayFromText(c.text) !== null).length;
    if (hits >= 2) weekdayHeaders++;
    for (const cell of cells) {
      const lines = htmlToLines(cell.innerHTML);
      if (lines.length && /^\d{1,2}$/.test(lines[0])) dayNumberCells++;
    }
  }
  if (dayNumberCells >= 10) return "month";
  if (weekdayHeaders > 0) return "week";
  return "day";
}

export function parseSchedule(html: string, pageUrl: string, recipe: Recipe = {}): ParseResult {
  const root = parse(html);
  root.querySelectorAll("script,style,noscript,svg").forEach((el) => el.remove());
  const tz = "Europe/Moscow";
  const warnings: string[] = [];
  const groups = recipe.skipGroups ? [] : extractGroups(root, pageUrl);
  const type = recipe.type || detectType(root);
  let days: DaySchedule[] = [];
  if (type === "week") days = parseWeek(root, recipe, tz, warnings);
  else if (type === "month") days = parseMonth(root, recipe, tz, warnings);
  else days = parseDay(root, recipe, tz, warnings);
  days = days.filter((d) => d.lessons.length > 0).sort((a, b) => a.date.localeCompare(b.date));
  return { type, days, groups, warnings };
}

export function describeWarnings(warnings: string[]): string {
  return warnings.length ? warnings.join("; ") : "нет";
}

export function weekdayNameRu(key: string): string {
  const names = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
  return names[weekdayIndex(key)];
}

export function monthNameRu(month: number): string {
  return MONTHS_GENITIVE[month - 1] || "";
}
