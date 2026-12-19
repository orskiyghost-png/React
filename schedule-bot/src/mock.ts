import type { Env } from "./env";
import { addDays, dateKey, nowSec, shortDate, startOfWeek, weekdayShort } from "./lib/time";
import type { Lesson } from "./env";

const SUBJECTS: Lesson[][] = [
  [],
  [
    { start: "09:00", end: "10:30", subject: "Математический анализ", room: "302", teacher: "Иванов И.И." },
    { start: "10:40", end: "12:10", subject: "Физика", room: "101", teacher: "Петрова А.С.", kind: "семинар" },
    { start: "12:40", end: "14:10", subject: "История", room: "205" },
  ],
  [
    { start: "08:30", end: "10:00", subject: "Программирование", room: "404", teacher: "Сидоров П.П." },
    { start: "10:10", end: "11:40", subject: "Дискретная математика", room: "310" },
    { start: "12:10", end: "13:40", subject: "Английский язык", room: "212", kind: "практика" },
    { start: "14:00", end: "15:30", subject: "Физическая культура", room: "спортзал" },
  ],
  [
    { start: "10:10", end: "11:40", subject: "Базы данных", room: "404", teacher: "Кузнецова Е.В." },
    { start: "12:10", end: "13:40", subject: "Теория вероятностей", room: "301" },
  ],
  [
    { start: "09:00", end: "10:30", subject: "Алгоритмы и структуры данных", room: "404" },
    { start: "10:40", end: "12:10", subject: "Компьютерные сети", room: "308", teacher: "Морозов Д.А." },
    { start: "12:40", end: "14:10", subject: "Экономика", room: "207" },
    { start: "14:20", end: "15:50", subject: "Английский язык", room: "212" },
  ],
  [
    { start: "09:00", end: "10:30", subject: "Операционные системы", room: "404", kind: "лабораторная" },
    { start: "10:40", end: "12:10", subject: "Математическая статистика", room: "301" },
    { start: "12:40", end: "14:10", subject: "Философия", room: "205" },
  ],
  [{ start: "10:10", end: "11:40", subject: "Проектная работа", room: "404" }],
];

const GROUPS = ["ИС-21", "ИС-22", "ПМ-21"];

function groupLinks(): string {
  return `<div class="groups">${GROUPS.map((g) => `<a href="?group=${encodeURIComponent(g)}">${g}</a>`).join(" ")}</div>`;
}

function lessonHtml(l: Lesson): string {
  const meta = [l.kind, l.room ? `ауд. ${l.room}` : "", l.teacher || ""].filter(Boolean).join(" ");
  return `${l.start}–${l.end}<br>${l.subject}${meta ? `<br>${meta}` : ""}`;
}

export function weekMock(tz: string): string {
  const monday = startOfWeek(dateKey(nowSec(), tz));
  const headers = Array.from({ length: 6 }, (_, i) => {
    const date = addDays(monday, i);
    return `<th>${weekdayShort(date)} ${shortDate(date)}</th>`;
  }).join("");
  const rows: string[] = [];
  for (let slot = 0; slot < 4; slot++) {
    const cells = Array.from({ length: 6 }, (_, i) => {
      const date = addDays(monday, i);
      const wd = (i + 1) % 7;
      const lessons = SUBJECTS[wd] || [];
      const lesson = lessons[slot];
      return `<td>${lesson ? lessonHtml(lesson) : "—"}</td>`;
    }).join("");
    rows.push(`<tr>${cells}</tr>`);
  }
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Расписание на неделю</title></head>
<body><h1>Расписание занятий</h1>${groupLinks()}
<table class="schedule"><tr>${headers}</tr>${rows.join("")}</table>
<p>Публикация: неделя.</p></body></html>`;
}

export function dayMock(tz: string): string {
  const today = dateKey(nowSec(), tz);
  const wd = new Date(`${today}T00:00:00Z`).getUTCDay();
  const lessons = SUBJECTS[wd] || [];
  const rows = lessons.length
    ? lessons.map((l) => `<tr><td>${lessonHtml(l)}</td></tr>`).join("")
    : `<tr><td>Занятий нет</td></tr>`;
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Расписание на день</title></head>
<body><h1>Расписание на ${shortDate(today)}.${today.slice(0, 4)}</h1>${groupLinks()}
<table class="schedule">${rows}</table><p>Публикация: день.</p></body></html>`;
}

export function monthMock(tz: string): string {
  const today = dateKey(nowSec(), tz);
  const [y, m] = today.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const offset = (first.getUTCDay() + 6) % 7;
  const cells: string[] = [];
  for (let i = 0; i < offset; i++) cells.push("<td></td>");
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const lessons = (SUBJECTS[wd] || []).slice(0, 2);
    const body = lessons.map((l) => `${l.start}–${l.end} ${l.subject}${l.room ? ` ауд. ${l.room}` : ""}`).join("<br>");
    cells.push(`<td>${d}<br>${body || "—"}</td>`);
  }
  while (cells.length % 7) cells.push("<td></td>");
  const rows: string[] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(`<tr>${cells.slice(i, i + 7).join("")}</tr>`);
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Расписание на месяц</title></head>
<body><h1>Расписание · ${m}.${y}</h1>${groupLinks()}
<table class="calendar"><tr><th>Пн</th><th>Вт</th><th>Ср</th><th>Чт</th><th>Пт</th><th>Сб</th><th>Вс</th></tr>
${rows.join("")}</table><p>Публикация: месяц.</p></body></html>`;
}

export function mockPage(kind: string, env: Env): string | null {
  if (kind === "week") return weekMock(env.TZ_NAME);
  if (kind === "day") return dayMock(env.TZ_NAME);
  if (kind === "month") return monthMock(env.TZ_NAME);
  return null;
}
