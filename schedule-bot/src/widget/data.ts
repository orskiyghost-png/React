import type { DaySchedule, Env, UserRow } from "../env";
import { first, getDays, getSource, run } from "../lib/db";
import { addDays, nowSec, todayKey } from "../lib/time";
import { syncSource } from "../schedule/service";
import { baseUrl } from "../bot/ui";

export interface WidgetResponse {
  status: number;
  body: Record<string, unknown>;
  cacheControl: string;
}

function rateLimited(db: D1Database, token: string): Promise<boolean> {
  const minute = Math.floor(Date.now() / 60000);
  return (async () => {
    await db
      .prepare(
        `INSERT INTO widget_requests (token, minute, count) VALUES (?, ?, 1)
         ON CONFLICT(token, minute) DO UPDATE SET count = count + 1`,
      )
      .bind(token, minute)
      .run();
    const row = await db
      .prepare("SELECT count FROM widget_requests WHERE token = ? AND minute = ?")
      .bind(token, minute)
      .first<{ count: number }>();
    return (row?.count || 0) > 120;
  })();
}

export async function widgetPayload(env: Env, token: string): Promise<WidgetResponse> {
  if (!/^[a-f0-9]{24,64}$/.test(token)) {
    return { status: 404, body: { status: "invalid" }, cacheControl: "no-store" };
  }
  if (await rateLimited(env.DB, token)) {
    return { status: 429, body: { status: "rate_limited" }, cacheControl: "no-store" };
  }
  const user = await first<UserRow>(
    env,
    "SELECT * FROM users WHERE widget_token = ? AND deleted = 0 AND banned = 0",
    token,
  );
  if (!user) {
    return { status: 404, body: { status: "invalid" }, cacheControl: "no-store" };
  }
  const bot = env.BOT_USERNAME ? `https://t.me/${env.BOT_USERNAME}` : baseUrl(env);
  const ts = nowSec();
  const price = Number(env.WIDGET_PRICE || "100");
  const expired: WidgetResponse = {
    status: 200,
    cacheControl: "no-store",
    body: {
      status: "expired",
      until: user.subscription_until,
      group: user.group_name,
      accent: user.accent,
      theme: user.theme,
      price,
      botUrl: bot,
      now: ts,
    },
  };
  if (user.subscription_until <= ts) return expired;
  if (!user.source_id || !user.group_id) {
    return { status: 200, cacheControl: "no-store", body: { status: "no_group", botUrl: bot } };
  }

  const today = todayKey(env.TZ_NAME);
  const start = addDays(today, -1);
  const end = addDays(today, 14);
  let days = await getDays(env, user.source_id, user.group_id, start, end);

  // Если кэша на сегодня и завтра нет — обновляем источник прямо сейчас.
  const hasNear = days.some((d) => d.date === today || d.date === addDays(today, 1));
  if (!hasNear) {
    const source = await getSource(env, user.source_id);
    if (source) {
      await syncSource(env, source);
      days = await getDays(env, user.source_id, user.group_id, start, end);
    }
  }

  let newest = 0;
  const cleanDays: DaySchedule[] = days.map((d) => {
    newest = Math.max(newest, d.fetched_at);
    return { date: d.date, lessons: d.lessons, note: d.note };
  });
  const stale = !newest || ts - newest > 12 * 3600;

  return {
    status: 200,
    cacheControl: "private, max-age=120",
    body: {
      status: "ok",
      version: 1,
      group: user.group_name,
      accent: user.accent,
      theme: user.theme,
      tz: env.TZ_NAME,
      utcOffsetMinutes: env.TZ_NAME === "Europe/Moscow" ? 180 : 0,
      now: ts,
      updatedAt: newest || ts,
      stale,
      subscriptionUntil: user.subscription_until,
      canceled: !!user.subscription_canceled,
      price,
      botUrl: bot,
      days: cleanDays,
    },
  };
}


