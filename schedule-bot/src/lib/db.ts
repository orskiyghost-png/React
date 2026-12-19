import type { DaySchedule, Env, GroupRow, SourceRow, UserRow } from "../env";
import { nowSec } from "./time";

export async function first<T>(env: Env, sql: string, ...args: unknown[]): Promise<T | null> {
  return (await env.DB.prepare(sql).bind(...args).first<T>()) ?? null;
}

export async function all<T>(env: Env, sql: string, ...args: unknown[]): Promise<T[]> {
  const res = await env.DB.prepare(sql).bind(...args).all<T>();
  return res.results ?? [];
}

export async function run(env: Env, sql: string, ...args: unknown[]) {
  return env.DB.prepare(sql).bind(...args).run();
}

export async function getUser(env: Env, tgId: number): Promise<UserRow | null> {
  return first<UserRow>(env, "SELECT * FROM users WHERE tg_id = ?", tgId);
}

export async function ensureUser(
  env: Env,
  tgId: number,
  username: string | null,
  firstName: string | null,
): Promise<UserRow> {
  const ts = nowSec();
  await run(
    env,
    `INSERT INTO users (tg_id, username, first_name, created_at, updated_at, last_seen)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(tg_id) DO UPDATE SET
       username = excluded.username,
       first_name = excluded.first_name,
       last_seen = excluded.last_seen,
       updated_at = excluded.updated_at,
       deleted = 0`,
    tgId,
    username,
    firstName,
    ts,
    ts,
    ts,
  );
  const user = await getUser(env, tgId);
  if (!user) throw new Error("user insert failed");
  return user;
}

const USER_COLUMNS = new Set([
  "username",
  "first_name",
  "state",
  "state_data",
  "offer_accepted_at",
  "captcha_passed_at",
  "source_id",
  "group_id",
  "group_name",
  "notify_enabled",
  "quiet_start",
  "quiet_end",
  "evening_summary",
  "theme",
  "accent",
  "widget_token",
  "widget_token_at",
  "subscription_until",
  "subscription_canceled",
  "last_charge_id",
  "balance",
  "banned",
  "deleted",
  "last_summary_date",
  "pending_summary_date",
  "updated_at",
]);

export async function updateUser(env: Env, tgId: number, patch: Record<string, unknown>): Promise<void> {
  const entries = Object.entries(patch).filter(([k]) => USER_COLUMNS.has(k));
  if (!entries.length) return;
  entries.push(["updated_at", nowSec()]);
  const sets = entries.map(([k]) => `${k} = ?`).join(", ");
  await run(env, `UPDATE users SET ${sets} WHERE tg_id = ?`, ...entries.map(([, v]) => v), tgId);
}

export async function setState(env: Env, tgId: number, state: string, data: unknown = null): Promise<void> {
  await updateUser(env, tgId, { state, state_data: data == null ? null : JSON.stringify(data) });
}

export function stateData<T>(user: UserRow): T | null {
  if (!user.state_data) return null;
  try {
    return JSON.parse(user.state_data) as T;
  } catch {
    return null;
  }
}

export async function getSources(env: Env, onlyEnabled = true): Promise<SourceRow[]> {
  return all<SourceRow>(
    env,
    `SELECT * FROM sources ${onlyEnabled ? "WHERE enabled = 1" : ""} ORDER BY id`,
  );
}

export async function getSource(env: Env, id: number): Promise<SourceRow | null> {
  return first<SourceRow>(env, "SELECT * FROM sources WHERE id = ?", id);
}

export async function getGroups(env: Env, sourceId: number): Promise<GroupRow[]> {
  return all<GroupRow>(env, "SELECT * FROM groups WHERE source_id = ? ORDER BY name", sourceId);
}

export async function getGroup(env: Env, id: number): Promise<GroupRow | null> {
  return first<GroupRow>(env, "SELECT * FROM groups WHERE id = ?", id);
}

export async function upsertGroup(
  env: Env,
  sourceId: number,
  externalId: string,
  name: string,
  url: string | null,
): Promise<GroupRow> {
  const ts = nowSec();
  await run(
    env,
    `INSERT INTO groups (source_id, external_id, name, url, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(source_id, external_id) DO UPDATE SET
       name = excluded.name,
       url = COALESCE(excluded.url, groups.url),
       updated_at = excluded.updated_at`,
    sourceId,
    externalId,
    name,
    url,
    ts,
  );
  const row = await first<GroupRow>(
    env,
    "SELECT * FROM groups WHERE source_id = ? AND external_id = ?",
    sourceId,
    externalId,
  );
  if (!row) throw new Error("group upsert failed");
  return row;
}

export async function getDays(
  env: Env,
  sourceId: number,
  groupId: string,
  from: string,
  to: string,
): Promise<(DaySchedule & { fetched_at: number })[]> {
  const rows = await all<{ date: string; lessons: string; note: string | null; fetched_at: number }>(
    env,
    "SELECT date, lessons, note, fetched_at FROM schedule_days WHERE source_id = ? AND group_id = ? AND date BETWEEN ? AND ? ORDER BY date",
    sourceId,
    groupId,
    from,
    to,
  );
  return rows.map((r) => ({
    date: r.date,
    lessons: safeJson(r.lessons, []),
    note: r.note ?? undefined,
    fetched_at: r.fetched_at,
  }));
}

export async function getDay(
  env: Env,
  sourceId: number,
  groupId: string,
  date: string,
): Promise<(DaySchedule & { fetched_at: number }) | null> {
  const row = await first<{ date: string; lessons: string; note: string | null; fetched_at: number }>(
    env,
    "SELECT date, lessons, note, fetched_at FROM schedule_days WHERE source_id = ? AND group_id = ? AND date = ?",
    sourceId,
    groupId,
    date,
  );
  if (!row) return null;
  return { date: row.date, lessons: safeJson(row.lessons, []), note: row.note ?? undefined, fetched_at: row.fetched_at };
}

export async function upsertDay(
  env: Env,
  sourceId: number,
  groupId: string,
  day: DaySchedule,
  fetchedAt = nowSec(),
): Promise<void> {
  await run(
    env,
    `INSERT INTO schedule_days (source_id, group_id, date, lessons, note, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(source_id, group_id, date) DO UPDATE SET
       lessons = excluded.lessons,
       note = excluded.note,
       fetched_at = excluded.fetched_at`,
    sourceId,
    groupId,
    day.date,
    JSON.stringify(day.lessons),
    day.note ?? null,
    fetchedAt,
  );
}

export async function logAction(
  env: Env,
  actorId: number,
  action: string,
  targetId: number | null = null,
  meta: unknown = null,
): Promise<void> {
  await run(
    env,
    "INSERT INTO action_log (actor_id, action, target_id, meta, created_at) VALUES (?, ?, ?, ?, ?)",
    actorId,
    action,
    targetId,
    meta == null ? null : JSON.stringify(meta),
    nowSec(),
  );
}

export async function logError(env: Env, scope: string, message: string, meta: unknown = null): Promise<void> {
  try {
    await run(
      env,
      "INSERT INTO error_log (scope, message, meta, created_at) VALUES (?, ?, ?, ?)",
      scope,
      message.slice(0, 900),
      meta == null ? null : JSON.stringify(meta).slice(0, 2000),
      nowSec(),
    );
  } catch {
    // журнал ошибок не должен ломать обработку.
  }
}

export async function getSetting(env: Env, key: string): Promise<string | null> {
  const row = await first<{ value: string }>(env, "SELECT value FROM settings WHERE key = ?", key);
  return row?.value ?? null;
}

export async function setSetting(env: Env, key: string, value: string): Promise<void> {
  await run(
    env,
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    key,
    value,
    nowSec(),
  );
}

export function safeJson<T>(text: string | null, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}
