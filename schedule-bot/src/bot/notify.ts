import type { Env, UserRow } from "../env";
import { all, getDay, run, updateUser } from "../lib/db";
import { esc, Telegram, sleep } from "../lib/telegram";
import { addDays, dateKey, humanDate, inQuietHours, minutes, nowSec, shortDate, todayKey, weekdayFull } from "../lib/time";
import type { SourceChange, SyncResult } from "../schedule/service";
import { renderLesson } from "./ui";

function diffText(change: SourceChange): string {
  const date = shortDate(change.date);
  if (!change.before.length) {
    const n = change.after.length;
    const word = n % 10 === 1 && n % 100 !== 11 ? "пара" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "пары" : "пар";
    return `Появилось расписание на ${date}: ${n} ${word}.`;
  }
  const lines: string[] = [`${date}: изменения.`];
  change.after.forEach((lesson, i) => {
    const before = change.before[i];
    if (!before) {
      lines.push(`${i + 1} пара: добавлена ${lesson.subject}.`);
      return;
    }
    if (before.subject !== lesson.subject) {
      lines.push(`${i + 1} пара: ${before.subject} → ${lesson.subject}.`);
    } else if (before.start !== lesson.start || before.end !== lesson.end) {
      lines.push(`${i + 1} пара: время ${before.start}–${before.end} → ${lesson.start}–${lesson.end}.`);
    } else if ((before.room || "") !== (lesson.room || "")) {
      lines.push(`${i + 1} пара: аудитория ${before.room || "—"} → ${lesson.room || "—"}.`);
    }
  });
  if (lines.length === 1) lines.push("Расписание обновлено.");
  return lines.join("\n");
}

export async function notifyChanges(env: Env, tg: Telegram, results: SyncResult[]): Promise<void> {
  const changes = results.flatMap((r) => r.changes);
  if (!changes.length) return;
  const now = nowSec();
  const today = todayKey(env.TZ_NAME);
  const nowParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: env.TZ_NAME,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(now * 1000));
  const nowMinutes =
    Number(nowParts.find((p) => p.type === "hour")?.value) * 60 +
    Number(nowParts.find((p) => p.type === "minute")?.value);

  let sent = 0;
  for (const change of changes) {
    if (change.date < today) continue;
    const users = await all<UserRow>(
      env,
      "SELECT * FROM users WHERE source_id = ? AND group_id = ? AND deleted = 0 AND banned = 0 AND notify_enabled = 1",
      change.sourceId,
      change.groupExternalId,
    );
    const text = `<b>${esc(change.groupName)}</b>\n${diffText(change)}`;
    for (const user of users) {
      if (inQuietHours(nowMinutes, user.quiet_start, user.quiet_end)) continue;
      try {
        await tg.sendMessage(user.tg_id, text, {
          reply_markup: { inline_keyboard: [[{ text: "Открыть расписание", callback_data: "m:today" }]] },
        });
        sent++;
        if (sent % 25 === 0) await sleep(1000);
      } catch {
        // пользователь мог заблокировать бота.
      }
    }
  }
}

export async function sendSummaries(env: Env, tg: Telegram): Promise<void> {
  const now = nowSec();
  const today = todayKey(env.TZ_NAME);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: env.TZ_NAME,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(now * 1000));
  const nowMinutes =
    Number(parts.find((p) => p.type === "hour")?.value) * 60 +
    Number(parts.find((p) => p.type === "minute")?.value);

  const users = await all<UserRow>(
    env,
    "SELECT * FROM users WHERE deleted = 0 AND banned = 0 AND evening_summary = 1 AND group_id IS NOT NULL AND source_id IS NOT NULL",
  );
  for (const user of users) {
    const pending = user.pending_summary_date;
    const due = user.last_summary_date !== today && nowMinutes >= 20 * 60;
    if (!pending && !due) continue;
    if (inQuietHours(nowMinutes, user.quiet_start, user.quiet_end)) {
      if (due) await updateUser(env, user.tg_id, { pending_summary_date: today });
      continue;
    }
    const targetDate = pending || addDays(today, 1);
    const day = await getDay(env, user.source_id as number, user.group_id as string, targetDate);
    const lessons = day?.lessons || [];
    const lines = [`<b>Завтра, ${humanDate(targetDate)}</b>`, weekdayFull(targetDate), ""];
    if (!lessons.length) {
      lines.push("Пар нет.");
    } else {
      lessons.forEach((l, i) => lines.push(renderLesson(l, false, i === 0)));
    }
    try {
      await tg.sendMessage(user.tg_id, lines.join("\n"), {
        reply_markup: { inline_keyboard: [[{ text: "Открыть завтра", callback_data: "m:tomorrow" }]] },
      });
      await updateUser(env, user.tg_id, { last_summary_date: today, pending_summary_date: null });
      await sleep(50);
    } catch {
      // игнорируем недоступных пользователей.
    }
  }
}

export async function processBroadcasts(env: Env, tg: Telegram): Promise<void> {
  const job = await env.DB.prepare("SELECT * FROM broadcast_jobs WHERE done = 0 ORDER BY id LIMIT 1").first<{
    id: number;
    text: string;
    cursor_id: number;
    sent: number;
    failed: number;
  }>();
  if (!job) return;
  const users = await all<{ tg_id: number }>(
    env,
    "SELECT tg_id FROM users WHERE deleted = 0 AND banned = 0 AND tg_id > ? ORDER BY tg_id LIMIT 20",
    job.cursor_id,
  );
  if (!users.length) {
    await run(env, "UPDATE broadcast_jobs SET done = 1 WHERE id = ?", job.id);
    await tg.sendMessage(Number(env.ADMIN_TG_ID), `Рассылка завершена. Отправлено: ${job.sent}, ошибок: ${job.failed}.`);
    return;
  }
  let sent = job.sent;
  let failed = job.failed;
  for (const user of users) {
    try {
      await tg.sendMessage(user.tg_id, job.text);
      sent++;
    } catch {
      failed++;
    }
    await sleep(40);
  }
  await run(
    env,
    "UPDATE broadcast_jobs SET cursor_id = ?, sent = ?, failed = ? WHERE id = ?",
    users[users.length - 1].tg_id,
    sent,
    failed,
    job.id,
  );
}

export async function cleanup(env: Env): Promise<void> {
  const now = nowSec();
  await run(env, "DELETE FROM widget_requests WHERE minute < ?", now - 2 * 86400);
  await run(env, "DELETE FROM error_log WHERE created_at < ?", now - 60 * 86400);
  await run(env, "DELETE FROM schedule_days WHERE date < ?", dateKey(now - 14 * 86400, env.TZ_NAME));
}
