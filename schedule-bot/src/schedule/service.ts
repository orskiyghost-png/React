import type { DaySchedule, Env, Lesson, SourceRow } from "../env";
import {
  getDay,
  getGroups,
  getSource,
  getSources,
  logError,
  run,
  upsertDay,
  upsertGroup,
} from "../lib/db";
import { nowSec, todayKey } from "../lib/time";
import { mockPage } from "../mock";
import { parseSchedule, type Recipe } from "./parser";

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

export interface SourceChange {
  sourceId: number;
  groupExternalId: string;
  groupName: string;
  date: string;
  before: Lesson[];
  after: Lesson[];
}

export interface SyncResult {
  ok: boolean;
  error?: string;
  groups: number;
  days: number;
  changes: SourceChange[];
  warnings: string[];
  firstSync: boolean;
}

export async function fetchPage(url: string, baseUrl?: string): Promise<string> {
  const absolute = new URL(url, baseUrl).toString();
  const res = await fetch(absolute, {
    headers: {
      "user-agent": UA,
      accept: "text/html,application/xhtml+xml",
      "accept-language": "ru-RU,ru;q=0.9,en;q=0.6",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} для ${absolute}`);
  const buf = await res.arrayBuffer();
  const contentType = res.headers.get("content-type") || "";
  let charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1]?.toLowerCase();
  if (!charset) {
    const head = new TextDecoder("latin1").decode(buf.slice(0, 4096));
    charset = /charset=["']?([\w-]+)/i.exec(head)?.[1]?.toLowerCase();
  }
  if (charset && !/^utf-?8$/.test(charset)) {
    try {
      return new TextDecoder(charset).decode(buf);
    } catch {
      // неизвестная кодировка: пробуем utf-8.
    }
  }
  return new TextDecoder("utf-8").decode(buf);
}

// Демо-страницы /mock/* отдаём напрямую из кода: subrequest воркера
// к собственному адресу на workers.dev возвращает 404.
async function fetchForSync(env: Env, url: string, baseUrl: string): Promise<string> {
  const absolute = new URL(url, baseUrl);
  try {
    const base = new URL(baseUrl);
    if (absolute.origin === base.origin && absolute.pathname.startsWith("/mock/")) {
      const kind = absolute.pathname.slice(6).replace(/\.html$/, "");
      const page = mockPage(kind, env);
      if (page) return page;
    }
  } catch {
    // не мок — идём в сеть.
  }
  return fetchPage(absolute.toString());
}

function recipeOf(source: SourceRow): Recipe {
  if (!source.config) return source.parser === "auto" ? {} : { type: source.parser as Recipe["type"] };
  try {
    const parsed = JSON.parse(source.config) as Recipe;
    if (!parsed.type && source.parser !== "auto") parsed.type = source.parser as Recipe["type"];
    return parsed;
  } catch {
    return source.parser === "auto" ? {} : { type: source.parser as Recipe["type"] };
  }
}

function lessonsEqual(a: Lesson[], b: Lesson[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((l, i) => {
    const r = b[i];
    return l.start === r.start && l.end === r.end && l.subject === r.subject && (l.room || "") === (r.room || "");
  });
}

export async function syncSource(env: Env, source: SourceRow, force = false): Promise<SyncResult> {
  const base = env.PUBLIC_BASE_URL || source.url;
  const started = nowSec();
  const firstSync = !source.last_ok_at;
  try {
    const page = await fetchForSync(env, source.url, base);
    const baseResult = parseSchedule(page, new URL(source.url, base).toString(), recipeOf(source));
    if (!baseResult.days.length && !baseResult.groups.length) {
      throw new Error("страница распознана, но занятия и группы не найдены");
    }
    const groups =
      baseResult.groups.length > 0
        ? baseResult.groups
        : [{ externalId: "all", name: "Все группы" }];

    const changes: SourceChange[] = [];
    let dayCount = 0;

    // Для больших сайтов обновляем только группы, на которые кто-то подписан,
    // плюс первые 25 групп, чтобы бот мог показать список.
    const subscribed = await env.DB.prepare(
      "SELECT DISTINCT group_id FROM users WHERE source_id = ? AND group_id IS NOT NULL AND deleted = 0",
    )
      .bind(source.id)
      .all<{ group_id: string }>();
    const subscribedSet = new Set((subscribed.results || []).map((r) => r.group_id));
    const limit = 25;
    const targets = groups.filter((g, i) => i < limit || subscribedSet.has(g.externalId));

    for (const group of groups) {
      await upsertGroup(env, source.id, group.externalId, group.name, group.url || null);
    }

    for (const group of targets) {
      let days = baseResult.days;
      if (group.url && group.url !== source.url) {
        try {
          const html = await fetchForSync(env, group.url, base);
          const result = parseSchedule(html, group.url, { ...recipeOf(source), skipGroups: true });
          if (result.days.length) days = result.days;
        } catch {
          // если страница группы недоступна, используем общую страницу.
        }
      }
      for (const day of days) {
        const before = await getDay(env, source.id, group.externalId, day.date);
        if (!before || !lessonsEqual(before.lessons, day.lessons)) {
          changes.push({
            sourceId: source.id,
            groupExternalId: group.externalId,
            groupName: group.name,
            date: day.date,
            before: before?.lessons || [],
            after: day.lessons,
          });
        }
        await upsertDay(env, source.id, group.externalId, day);
        dayCount++;
      }
    }

    await run(
      env,
      "UPDATE sources SET last_parsed_at = ?, last_ok_at = ?, last_error = NULL WHERE id = ?",
      started,
      started,
      source.id,
    );
    return { ok: true, groups: groups.length, days: dayCount, changes, warnings: baseResult.warnings, firstSync };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await run(env, "UPDATE sources SET last_parsed_at = ?, last_error = ? WHERE id = ?", started, message, source.id);
    await logError(env, "syncSource", message, { sourceId: source.id, url: source.url });
    return { ok: false, error: message, groups: 0, days: 0, changes: [], warnings: [], firstSync };
  }
}

export async function syncAllDue(env: Env, maxAgeSec = 1800): Promise<SyncResult[]> {
  const sources = await getSources(env);
  const results: SyncResult[] = [];
  const now = nowSec();
  for (const source of sources) {
    if (source.last_parsed_at && now - source.last_parsed_at < maxAgeSec) continue;
    results.push(await syncSource(env, source));
  }
  return results;
}

export async function syncUserGroup(env: Env, sourceId: number, groupExternalId: string): Promise<void> {
  const source = await getSource(env, sourceId);
  if (!source) return;
  const day = await getDay(env, sourceId, groupExternalId, todayKey(env.TZ_NAME));
  if (day) return;
  await syncSource(env, source);
}

export async function sourceSummary(env: Env) {
  const sources = await getSources(env, false);
  const groups = sources[0] ? await getGroups(env, sources[0].id) : [];
  return { sources, groups };
}
