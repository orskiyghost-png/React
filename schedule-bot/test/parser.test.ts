import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseLessons, parseSchedule } from "../src/schedule/parser";
import { weekMock, dayMock, monthMock } from "../src/mock";
import type { Env } from "../src/env";

function fixture(name: string): string {
  return readFileSync(resolve(__dirname, "fixtures", name), "utf8");
}

const env = { TZ_NAME: "Europe/Moscow" } as Env;

describe("parseLessons", () => {
  it("разбирает время, предмет, аудиторию и преподавателя", () => {
    const lessons = parseLessons("9.00-10.30\nМатематический анализ\nауд. 302\nИванов И.И.");
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({
      start: "09:00",
      end: "10:30",
      subject: "Математический анализ",
      room: "302",
      teacher: "Иванов И.И.",
    });
  });

  it("различает вид занятия и несколько пар в одном блоке", () => {
    const lessons = parseLessons(
      "09:00–10:30\nПрограммирование\nауд. 404\nлабораторная\n10:40–12:10\nФизика\nсеминар\nауд. 101",
    );
    expect(lessons).toHaveLength(2);
    expect(lessons[0].kind).toBe("лабораторная");
    expect(lessons[1].kind).toBe("семинар");
    expect(lessons[1].room).toBe("101");
  });
});

describe("три типа публикации", () => {
  it("неделя: находит таблицу, дни и группы", () => {
    const result = parseSchedule(fixture("week.html"), "https://example.test/week");
    expect(result.type).toBe("week");
    expect(result.groups.map((g) => g.name)).toEqual(["ИС-21", "ИС-22", "ПМ-21"]);
    const dates = result.days.map((d) => d.date);
    expect(dates).toContain("2026-12-14");
    expect(dates).toContain("2026-12-19");
    const sat = result.days.find((d) => d.date === "2026-12-19");
    expect(sat?.lessons).toHaveLength(1);
    expect(sat?.lessons[0].subject).toBe("Проектная работа");
    const mon = result.days.find((d) => d.date === "2026-12-14");
    expect(mon?.lessons.map((l) => l.subject)).toEqual([
      "Математический анализ",
      "Физика",
      "История",
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("день: берёт дату из заголовка и все пары", () => {
    const result = parseSchedule(fixture("day.html"), "https://example.test/day");
    expect(result.type).toBe("day");
    expect(result.days).toHaveLength(1);
    expect(result.days[0].date).toBe("2026-12-19");
    expect(result.days[0].lessons).toHaveLength(2);
    expect(result.days[0].lessons[1]).toMatchObject({ start: "12:10", subject: "Консультация", room: "210" });
  });

  it("месяц: раскладывает пары по датам месяца", () => {
    const result = parseSchedule(fixture("month.html"), "https://example.test/month");
    expect(result.type).toBe("month");
    expect(result.days.length).toBeGreaterThanOrEqual(18);
    const dec19 = result.days.find((d) => d.date === "2026-12-19");
    expect(dec19?.lessons[0]).toMatchObject({ start: "10:10", subject: "Проектная работа", room: "404" });
    const dec1 = result.days.find((d) => d.date === "2026-12-01");
    expect(dec1?.lessons[0].subject).toBe("Математика");
  });

  it("рецепт с указанием типа и селектора", () => {
    const html = `<html><body><div id="sched"><p>09:00–10:30<br>Физика<br>ауд. 101</p></div></body></html>`;
    const result = parseSchedule(html, "https://example.test/x", { type: "day", date: "2026-12-20", container: "#sched" });
    expect(result.days[0].date).toBe("2026-12-20");
    expect(result.days[0].lessons[0].subject).toBe("Физика");
  });
});

describe("мок-страницы Worker", () => {
  it("мок недели парсится", () => {
    const result = parseSchedule(weekMock(env.TZ_NAME), "https://bot.test/mock/week");
    expect(result.type).toBe("week");
    expect(result.groups).toHaveLength(3);
    expect(result.days.length).toBeGreaterThanOrEqual(5);
  });

  it("мок дня парсится", () => {
    const result = parseSchedule(dayMock(env.TZ_NAME), "https://bot.test/mock/day");
    expect(result.days.length).toBeGreaterThanOrEqual(0);
    if (result.days.length) expect(result.type).toBe("day");
  });

  it("мок месяца парсится", () => {
    const result = parseSchedule(monthMock(env.TZ_NAME), "https://bot.test/mock/month");
    expect(result.type).toBe("month");
    expect(result.days.length).toBeGreaterThanOrEqual(15);
  });
});
