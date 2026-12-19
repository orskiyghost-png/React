import type { Env, Lesson, UserRow } from "../env";
import { button, esc, keyboard, type ReplyMarkup } from "../lib/telegram";
import { getDay } from "../lib/db";
import {
  addDays,
  dateKey,
  formatUntil,
  humanDate,
  isWeekend,
  minutes,
  nowSec,
  shortDate,
  todayKey,
  weekdayFull,
  weekdayShort,
} from "../lib/time";

export interface Screen {
  text: string;
  markup?: ReplyMarkup;
}

export const ACCENTS: { id: string; name: string }[] = [
  { id: "blue", name: "Синий" },
  { id: "mint", name: "Мята" },
  { id: "violet", name: "Фиолетовый" },
  { id: "amber", name: "Янтарь" },
  { id: "rose", name: "Роза" },
];

export const THEMES: { id: string; name: string }[] = [
  { id: "auto", name: "авто" },
  { id: "light", name: "светлая" },
  { id: "dark", name: "тёмная" },
];

export const QUIET_PRESETS: { start: number; end: number; label: string }[] = [
  { start: 22 * 60, end: 8 * 60, label: "22:00–08:00" },
  { start: 23 * 60, end: 7 * 60, label: "23:00–07:00" },
  { start: 21 * 60, end: 9 * 60, label: "21:00–09:00" },
  { start: 0, end: 0, label: "выключены" },
];

export function accentName(id: string): string {
  return ACCENTS.find((a) => a.id === id)?.name || id;
}

export function themeName(id: string): string {
  return THEMES.find((t) => t.id === id)?.name || id;
}

export function quietLabel(start: number, end: number): string {
  if (start === end) return "выключены";
  const f = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return `${f(start)}–${f(end)}`;
}

export function baseUrl(env: Env): string {
  return (env.PUBLIC_BASE_URL || "https://schedule-widget-bot.workers.dev").replace(/\/$/, "");
}

export function loaderLine(env: Env, token: string): string {
  return `await eval(await new Request("${baseUrl(env)}/w/${token}.js").loadString())`;
}

export function subscriptionActive(user: UserRow): boolean {
  return user.subscription_until > nowSec();
}

export function menuScreen(user: UserRow, isAdmin: boolean): Screen {
  const rows = [
    [button("Сегодня", "m:today"), button("Завтра", "m:tomorrow")],
    [button("Неделя", "m:week"), button("Настройки", "m:settings")],
    [button("Виджет", "m:widget")],
  ];
  if (isAdmin) rows.push([button("Админка", "m:admin")]);
  const group = user.group_name ? ` · ${esc(user.group_name)}` : "";
  return {
    text: `<b>Расписание</b>\nГруппа${group}\n\nЧто показать?`,
    markup: keyboard(rows),
  };
}

function lessonTime(l: Lesson): string {
  return `${l.start}–${l.end}`;
}

function lessonMeta(l: Lesson): string {
  const parts: string[] = [];
  if (l.kind) parts.push(esc(l.kind));
  if (l.room) parts.push(`ауд. ${esc(l.room)}`);
  if (l.teacher) parts.push(esc(l.teacher));
  return parts.join(" · ");
}

export function renderLesson(l: Lesson, current: boolean, next: boolean): string {
  const mark = current ? "▸ " : next ? "→ " : "";
  const meta = lessonMeta(l);
  const suffix = current ? " · сейчас" : next ? " · следующая" : "";
  return `${mark}<b>${lessonTime(l)}</b> · ${esc(l.subject)}${suffix}${meta ? `\n<i>${meta}</i>` : ""}`;
}

export async function dayScreen(env: Env, user: UserRow, date: string, title?: string): Promise<Screen> {
  if (!user.source_id || !user.group_id) {
    return { text: "Сначала выбери группу: /start", markup: keyboard([[button("Выбрать группу", "onb:restart")]]) };
  }
  const day = await getDay(env, user.source_id, user.group_id, date);
  const lessons = day?.lessons || [];
  const now = nowSec();
  const today = todayKey(env.TZ_NAME);
  const isToday = date === today;
  const timeParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: env.TZ_NAME,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(now * 1000));
  const currentMinutes =
    Number(timeParts.find((p) => p.type === "hour")?.value) * 60 +
    Number(timeParts.find((p) => p.type === "minute")?.value);

  let currentIndex = -1;
  if (isToday) {
    currentIndex = lessons.findIndex((l) => {
      const s = minutes(l.start);
      const e = minutes(l.end);
      return currentMinutes >= s && currentMinutes < e;
    });
  }
  const nextIndex = lessons.findIndex((l) => minutes(l.start) > currentMinutes);

  const header = title || `${isToday ? "Сегодня" : "Завтра"}, ${humanDate(date)}`;
  const lines: string[] = [`<b>${header}</b>`, weekdayFull(date), ""];
  if (!lessons.length) {
    lines.push("Пар нет.");
    if (day?.note) lines.push(esc(day.note));
  } else {
    lessons.forEach((l, i) => {
      lines.push(renderLesson(l, i === currentIndex, i === nextIndex && i !== currentIndex));
    });
  }
  if (day) {
    const age = now - day.fetched_at;
    if (age > 86400 * 3) lines.push(`\n<i>данные от ${shortDate(dateKey(day.fetched_at, env.TZ_NAME))}</i>`);
  }
  return { text: lines.join("\n"), markup: keyboard([[button("Сегодня", "m:today"), button("Завтра", "m:tomorrow")], [button("Неделя", "m:week"), button("Меню", "m:menu")]]) };
}

export async function weekScreen(env: Env, user: UserRow): Promise<Screen> {
  if (!user.source_id || !user.group_id) {
    return { text: "Сначала выбери группу: /start" };
  }
  const start = todayKey(env.TZ_NAME);
  const lines: string[] = [`<b>Неделя</b>`, ""];
  let total = 0;
  for (let i = 0; i < 7; i++) {
    const date = addDays(start, i);
    const day = await getDay(env, user.source_id, user.group_id, date);
    const lessons = day?.lessons || [];
    total += lessons.length;
    if (!lessons.length) {
      if (i < 2) lines.push(`<b>${weekdayShort(date)} ${shortDate(date)}</b> · нет пар`);
      continue;
    }
    lines.push(`<b>${weekdayShort(date)} ${shortDate(date)}</b>`);
    for (const l of lessons) {
      const room = l.room ? ` · ${esc(l.room)}` : "";
      lines.push(`${l.start} ${esc(l.subject)}${room}`);
    }
    lines.push("");
  }
  if (!total) lines.push("На неделю данных пока нет. Проверь позже.");
  return { text: lines.join("\n").trim(), markup: keyboard([[button("Сегодня", "m:today"), button("Завтра", "m:tomorrow")], [button("Меню", "m:menu")]]) };
}

export function settingsScreen(user: UserRow): Screen {
  const rows = [
    [button(`Уведомления: ${user.notify_enabled ? "вкл" : "выкл"}`, "st:n")],
    [button(`Тихие часы: ${quietLabel(user.quiet_start, user.quiet_end)}`, "st:q")],
    [button(`Вечерняя сводка: ${user.evening_summary ? "вкл" : "выкл"}`, "st:s")],
    [button(`Тема: ${themeName(user.theme)}`, "st:t")],
    [button(`Акцент: ${accentName(user.accent)}`, "st:a")],
    [button("Виджет", "m:widget"), button("Меню", "m:menu")],
  ];
  return {
    text: `<b>Настройки</b>\n\nУведомления приходят при изменении расписания. В тихие часы сообщения не отправляются.`,
    markup: keyboard(rows),
  };
}

export function widgetScreen(env: Env, user: UserRow): Screen {
  const price = env.WIDGET_PRICE || "100";
  const active = subscriptionActive(user);
  const until = user.subscription_until ? formatUntil(user.subscription_until, env.TZ_NAME) : "—";
  const status = active
    ? `Активен до <b>${until}</b>${user.subscription_canceled ? " · продление отключено" : ""}`
    : user.subscription_until
      ? `Истёк ${until}`
      : "Не подключён";
  const lines = [
    `<b>Виджет для iPhone</b>`,
    ``,
    `Статус: ${status}`,
    `Баланс: <b>${user.balance}</b> ⭐`,
    ``,
    `Все размеры: small, medium, large и экран блокировки. Тема и акцент — из настроек.`,
  ];
  const rows: ReturnType<typeof keyboard>["inline_keyboard"] = [];
  if (active) {
    rows.push([button("Инструкция и лоадер", "w:loader")]);
    if (!user.subscription_canceled) rows.push([button("Отключить продление", "w:cancel")]);
  } else {
    rows.push([button(`Подписка · ${price} ⭐/мес`, "w:buy")]);
    rows.push([button(`Оплатить 30 дней · ${price} ⭐`, "w:once")]);
    if (user.balance >= Number(price)) rows.push([button(`Оплатить с баланса · ${user.balance} ⭐`, "w:bal")]);
  }
  rows.push([button("Меню", "m:menu")]);
  return { text: lines.join("\n"), markup: keyboard(rows) };
}

export function widgetLoaderScreen(env: Env, user: UserRow): Screen {
  const token = user.widget_token || "";
  const active = subscriptionActive(user);
  if (!active) return widgetScreen(env, user);
  return {
    text:
      `<b>Лоадер для Scriptable</b>\n\n` +
      `1. Установи Scriptable из App Store.\n` +
      `2. Нажми на строку ниже — она скопируется.\n` +
      `3. В Scriptable: <b>+</b> → Script, вставь лоадер и запусти один раз. Затем добавь виджет на экран.\n\n` +
      `<code>${esc(loaderLine(env, token))}</code>`,
    markup: keyboard([[button("Повторить инструкцию", "w:instr")], [button("Виджет", "m:widget")]]),
  };
}

export function offerScreen(env: Env): Screen {
  return {
    text:
      `<b>Расписание в Telegram</b>\n\n` +
      `Присылаю изменения расписания, вечернюю сводку на завтра и держу виджет на iPhone в актуальном состоянии.\n\n` +
      `Уведомления — бесплатно. Виджет — ${env.WIDGET_PRICE || "100"} ⭐ в месяц.\n\n` +
      `Продолжая, ты принимаешь <a href="${baseUrl(env)}/offer">оферту</a> и соглашаешься на обработку данных.`,
    markup: keyboard([
      [button("Принимаю", "onb:accept")],
      [{ text: "Оферта", url: `${baseUrl(env)}/offer` }],
    ]),
  };
}

export function widgetInstruction(env: Env, user: UserRow): Screen {
  const token = user.widget_token || "";
  return {
    text:
      `<b>Три шага</b>\n\n` +
      `1. Установи <a href="https://scriptable.app">Scriptable</a> — бесплатно.\n` +
      `2. Скопируй лоадер и вставь его в новый скрипт Scriptable.\n` +
      `3. Запусти скрипт один раз, затем добавь виджет: долгое нажатие на экран → «+» → Scriptable.\n\n` +
      `Лоадер:\n<code>${esc(loaderLine(env, token))}</code>\n\n` +
      `Необязательно: автоматизация «Время суток» в приложении «Команды» → запускать скрипт Scriptable, чтобы данные обновлялись без открытия приложения.`,
    markup: keyboard([[button("Виджет", "m:widget")]]),
  };
}

export function adminMenu(): Screen {
  return {
    text: `<b>Админка</b>\n\nСтатистика, пользователи, источники, рассылка и журнал.`,
    markup: keyboard([
      [button("Статистика", "a:st"), button("Пользователь", "a:u")],
      [button("Источники", "a:s"), button("Рассылка", "a:b")],
      [button("Журнал", "a:l"), button("Меню", "m:menu")],
    ]),
  };
}
