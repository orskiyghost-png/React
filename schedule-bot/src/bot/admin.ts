import type { Env, GroupRow, SourceRow, UserRow } from "../env";
import { all, first, getGroups, getSource, logAction, run, setState, updateUser } from "../lib/db";
import { button, esc, keyboard } from "../lib/telegram";
import { formatUntil, nowSec } from "../lib/time";
import { syncSource } from "../schedule/service";
import { isAdmin, randomToken, respond, say, type Ctx } from "./common";
import { adminMenu, loaderLine, type Screen } from "./ui";
import { refundLatestPayment } from "./payments";

function fmtTs(ts: number | null): string {
  if (!ts) return "—";
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ts * 1000));
}

function fmtDay(ts: number | null): string {
  if (!ts) return "—";
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(ts * 1000));
}

export async function statsScreen(env: Env): Promise<Screen> {
  const ts = nowSec();
  const dayAgo = ts - 86400;
  const weekAgo = ts - 7 * 86400;
  const [users, fresh, activeSubs, canceledSubs, revenue, refunded, balance, errors, ai, sources] =
    await Promise.all([
      first<{ c: number }>(env, "SELECT COUNT(*) c FROM users WHERE deleted = 0"),
      first<{ c: number }>(env, "SELECT COUNT(*) c FROM users WHERE created_at > ? AND deleted = 0", weekAgo),
      first<{ c: number }>(env, "SELECT COUNT(*) c FROM users WHERE subscription_until > ? AND deleted = 0", ts),
      first<{ c: number }>(env, "SELECT COUNT(*) c FROM users WHERE subscription_canceled = 1 AND subscription_until > ?", ts),
      first<{ s: number }>(env, "SELECT COALESCE(SUM(amount),0) s FROM payments WHERE refunded_at IS NULL"),
      first<{ s: number }>(env, "SELECT COALESCE(SUM(amount),0) s FROM payments WHERE refunded_at IS NOT NULL"),
      first<{ s: number }>(env, "SELECT COALESCE(SUM(balance),0) s FROM users WHERE deleted = 0"),
      first<{ c: number }>(env, "SELECT COUNT(*) c FROM error_log WHERE created_at > ?", dayAgo),
      first<{ s: number }>(env, "SELECT COALESCE(SUM(stars_cost),0) s FROM ai_usage"),
      first<{ c: number }>(env, "SELECT COUNT(*) c FROM sources WHERE enabled = 1"),
    ]);
  return {
    text:
      `<b>Статистика</b>\n\n` +
      `Пользователи: <b>${users?.c || 0}</b> · новых за 7 дней: ${fresh?.c || 0}\n` +
      `Подписки: <b>${activeSubs?.c || 0}</b> активных · ${canceledSubs?.c || 0} без продления\n` +
      `Доход: <b>${revenue?.s || 0} ⭐</b> · возвраты: ${refunded?.s || 0} ⭐\n` +
      `Балансы пользователей: ${balance?.s || 0} ⭐\n` +
      `Источники: ${sources?.c || 0} активных\n` +
      `Ошибки за 24 ч: <b>${errors?.c || 0}</b>\n` +
      `Расход ИИ: ${ai?.s || 0} ⭐`,
    markup: keyboard([[button("Обновить", "a:st"), button("Назад", "m:admin")]]),
  };
}

export async function searchPrompt(ctx: Ctx): Promise<void> {
  await setState(ctx.env, ctx.user.tg_id, "admin_search");
  await respond(ctx, {
    text: "<b>Поиск пользователя</b>\n\nПришли Telegram ID, @username или имя.",
    markup: keyboard([[button("Назад", "m:admin")]]),
  });
}

export async function handleSearch(ctx: Ctx, text: string): Promise<void> {
  const term = text.trim().replace(/^@/, "");
  const rows = await all<UserRow>(
    ctx.env,
    `SELECT * FROM users WHERE deleted = 0 AND (CAST(tg_id AS TEXT) = ? OR username = ? OR first_name LIKE ?) ORDER BY updated_at DESC LIMIT 10`,
    term,
    term,
    `%${term}%`,
  );
  await setState(ctx.env, ctx.user.tg_id, "ready");
  if (!rows.length) {
    await respond(ctx, { text: "Не нашёл. Попробуй другой запрос.", markup: keyboard([[button("Искать снова", "a:u")], [button("Назад", "m:admin")]]) });
    return;
  }
  if (rows.length === 1) {
    await userCard(ctx, rows[0].tg_id);
    return;
  }
  await respond(ctx, {
    text: `<b>Найдено: ${rows.length}</b>`,
    markup: keyboard(rows.map((u) => [button(`${u.first_name || "без имени"}${u.username ? ` · @${u.username}` : ""} · ${u.tg_id}`, `a:uc:${u.tg_id}`)]).concat([[button("Назад", "m:admin")]])),
  });
}

export async function userCard(ctx: Ctx, userId: number): Promise<void> {
  const user = await first<UserRow>(ctx.env, "SELECT * FROM users WHERE tg_id = ?", userId);
  if (!user) {
    await ctx.tg.answerCallback(ctx.callbackId || "", "Пользователь не найден", true);
    return;
  }
  const source = user.source_id ? await getSource(ctx.env, user.source_id) : null;
  const active = user.subscription_until > nowSec();
  const payments = await first<{ c: number; s: number }>(
    ctx.env,
    "SELECT COUNT(*) c, COALESCE(SUM(amount),0) s FROM payments WHERE user_id = ? AND refunded_at IS NULL",
    userId,
  );
  const status = user.banned ? "заблокирован" : active ? "подписка активна" : "без подписки";
  const rows = [
    [button(active ? "Забрать виджет" : "Выдать 30 дней", active ? `a:rv:${userId}` : `a:gr:${userId}`), button("Выдать на срок", `a:grd:${userId}`)],
    [button("Баланс", `a:bal:${userId}`), button("Вернуть платёж", `a:ref:${userId}`)],
    [
      button(user.banned ? "Разблокировать" : "Заблокировать", `a:${user.banned ? "unb" : "ban"}:${userId}`),
      button("Новый токен", `a:tok:${userId}`),
    ],
    [button("Удалить", `a:del:${userId}`), button("Назад", "a:u")],
  ];
  await respond(ctx, {
    text:
      `<b>${esc(user.first_name || "Пользователь")}</b>${user.username ? ` · @${esc(user.username)}` : ""}\n` +
      `ID: <code>${user.tg_id}</code>\n\n` +
      `Группа: ${esc(user.group_name || "—")}${source ? ` · ${esc(source.name)}` : ""}\n` +
      `Подписка: ${active ? `до ${formatUntil(user.subscription_until, ctx.env.TZ_NAME)}` : "нет"}${user.subscription_canceled ? " · без продления" : ""}\n` +
      `Баланс: <b>${user.balance} ⭐</b>\n` +
      `Платежи: ${payments?.c || 0} на ${payments?.s || 0} ⭐\n` +
      `Уведомления: ${user.notify_enabled ? "вкл" : "выкл"} · сводка: ${user.evening_summary ? "вкл" : "выкл"}\n` +
      `Создан: ${fmtDay(user.created_at)} · активность: ${fmtTs(user.last_seen)}\n` +
      `Статус: <b>${status}</b>`,
    markup: keyboard(rows),
  });
}

export async function grantPrompt(ctx: Ctx, userId: number, defaultDays = 30): Promise<void> {
  await setState(ctx.env, ctx.user.tg_id, `admin_grant:${userId}`, { defaultDays });
  await respond(ctx, {
    text: `На сколько дней выдать виджет пользователю <code>${userId}</code>? Пришли число.`,
    markup: keyboard([[button("30 дней", `a:gra:${userId}:30`)], [button("Назад", `a:uc:${userId}`)]]),
  });
}

export async function grantApply(ctx: Ctx, userId: number, days: number): Promise<void> {
  const user = await first<UserRow>(ctx.env, "SELECT * FROM users WHERE tg_id = ?", userId);
  if (!user) {
    await say(ctx, "Пользователь не найден.");
    return;
  }
  const ts = nowSec();
  const until = Math.max(user.subscription_until, ts) + days * 86400;
  await updateUser(ctx.env, userId, { subscription_until: until, subscription_canceled: 0 });
  await run(
    ctx.env,
    "INSERT INTO subscriptions (user_id, kind, status, stars, started_at, until) VALUES (?, 'admin', 'active', 0, ?, ?)",
    userId,
    ts,
    until,
  );
  await logAction(ctx.env, ctx.user.tg_id, "grant", userId, { days, until });
  await say(ctx, `Выдано ${days} дней. Подписка до <b>${formatUntil(until, ctx.env.TZ_NAME)}</b>.`);
  await userCard(ctx, userId);
}

export async function revoke(ctx: Ctx, userId: number): Promise<void> {
  await updateUser(ctx.env, userId, { subscription_until: 0, subscription_canceled: 1 });
  await run(ctx.env, "UPDATE subscriptions SET status = 'revoked' WHERE user_id = ? AND status = 'active'", userId);
  await logAction(ctx.env, ctx.user.tg_id, "revoke", userId);
  await ctx.tg.answerCallback(ctx.callbackId || "", "Подписка снята");
  await userCard(ctx, userId);
}

export async function balancePrompt(ctx: Ctx, userId: number): Promise<void> {
  await setState(ctx.env, ctx.user.tg_id, `admin_balance:${userId}`);
  await respond(ctx, {
    text: `Сколько ⭐ начислить или списать пользователю <code>${userId}</code>?\n\nПришли число: <code>+100</code> или <code>-50</code>.`,
    markup: keyboard([[button("Назад", `a:uc:${userId}`)]]),
  });
}

export async function balanceApply(ctx: Ctx, userId: number, delta: number): Promise<void> {
  const user = await first<UserRow>(ctx.env, "SELECT * FROM users WHERE tg_id = ?", userId);
  if (!user) {
    await say(ctx, "Пользователь не найден.");
    return;
  }
  const next = Math.max(0, user.balance + delta);
  const real = next - user.balance;
  await updateUser(ctx.env, userId, { balance: next });
  await run(
    ctx.env,
    "INSERT INTO balance_ledger (user_id, delta, reason, admin_id, created_at) VALUES (?, ?, 'admin', ?, ?)",
    userId,
    real,
    ctx.user.tg_id,
    nowSec(),
  );
  await logAction(ctx.env, ctx.user.tg_id, "balance", userId, { delta: real, next });
  await say(ctx, `Баланс: <b>${next} ⭐</b> (${real >= 0 ? "+" : ""}${real}).`);
  await userCard(ctx, userId);
}

export async function toggleBan(ctx: Ctx, userId: number, banned: boolean): Promise<void> {
  await updateUser(ctx.env, userId, { banned: banned ? 1 : 0 });
  await logAction(ctx.env, ctx.user.tg_id, banned ? "ban" : "unban", userId);
  await ctx.tg.answerCallback(ctx.callbackId || "", banned ? "Заблокирован" : "Разблокирован");
  await userCard(ctx, userId);
}

export async function deleteConfirm(ctx: Ctx, userId: number): Promise<void> {
  await respond(ctx, {
    text: `Удалить пользователя <code>${userId}</code> и все его данные?\n\nЭто необратимо.`,
    markup: keyboard([[button("Удалить навсегда", `a:del2:${userId}`)], [button("Отмена", `a:uc:${userId}`)]]),
  });
}

export async function deleteUser(ctx: Ctx, userId: number): Promise<void> {
  await run(ctx.env, "DELETE FROM users WHERE tg_id = ?", userId);
  await run(ctx.env, "DELETE FROM subscriptions WHERE user_id = ?", userId);
  await run(ctx.env, "DELETE FROM payments WHERE user_id = ?", userId);
  await run(ctx.env, "DELETE FROM balance_ledger WHERE user_id = ?", userId);
  await logAction(ctx.env, ctx.user.tg_id, "delete_user", userId);
  await ctx.tg.answerCallback(ctx.callbackId || "", "Удалено");
  await respond(ctx, { text: `Пользователь <code>${userId}</code> удалён.`, markup: keyboard([[button("Назад", "m:admin")]]) });
}

export async function reissueToken(ctx: Ctx, userId: number): Promise<void> {
  const token = randomToken();
  await updateUser(ctx.env, userId, { widget_token: token, widget_token_at: nowSec() });
  await logAction(ctx.env, ctx.user.tg_id, "reissue_token", userId);
  await ctx.tg.answerCallback(ctx.callbackId || "", "Токен перевыпущен");
  await say(ctx, `Новый токен выдан.\n\n<code>${esc(loaderLine(ctx.env, token))}</code>`);
  await userCard(ctx, userId);
}

export async function refund(ctx: Ctx, userId: number): Promise<void> {
  const result = await refundLatestPayment(ctx.env, ctx.tg, userId);
  await ctx.tg.answerCallback(ctx.callbackId || "", result.message, !result.ok);
  if (result.ok) await userCard(ctx, userId);
}

export async function sourcesScreen(ctx: Ctx): Promise<void> {
  const sources = await all<SourceRow>(ctx.env, "SELECT * FROM sources ORDER BY id");
  if (!sources.length) {
    await respond(ctx, {
      text: "Источников нет.",
      markup: keyboard([[button("Добавить", "a:add")], [button("Назад", "m:admin")]]),
    });
    return;
  }
  const rows = sources.map((s) => [button(`${s.enabled ? "" : "○ "}${s.name}`, `a:src:${s.id}`)]);
  rows.push([button("Добавить", "a:add"), button("Назад", "m:admin")]);
  await respond(ctx, {
    text: "<b>Источники</b>\n\nОткрой источник, чтобы перепарсить или сбросить рецепт.",
    markup: keyboard(rows),
  });
}

export async function sourceCard(ctx: Ctx, sourceId: number): Promise<void> {
  const source = await getSource(ctx.env, sourceId);
  if (!source) {
    await ctx.tg.answerCallback(ctx.callbackId || "", "Источник не найден", true);
    return;
  }
  const groups = await getGroups(ctx.env, sourceId);
  const days = await first<{ c: number }>(ctx.env, "SELECT COUNT(*) c FROM schedule_days WHERE source_id = ?", sourceId);
  await respond(ctx, {
    text:
      `<b>${esc(source.name)}</b>\n\n` +
      `${esc(source.url)}\n` +
      `Тип: ${source.parser} · ${source.enabled ? "включён" : "выключен"}\n` +
      `Групп: ${groups.length} · дней: ${days?.c || 0}\n` +
      `Последний парсинг: ${fmtTs(source.last_parsed_at)}\n` +
      `Успешно: ${fmtTs(source.last_ok_at)}\n` +
      (source.last_error ? `Ошибка: <code>${esc(source.last_error.slice(0, 300))}</code>` : "Ошибок нет"),
    markup: keyboard([
      [button("Перепарсить", `a:rp:${sourceId}`)],
      [button("Сбросить рецепт", `a:rs:${sourceId}`), button(source.enabled ? "Выключить" : "Включить", `a:tg:${sourceId}`)],
      [button("Назад", "a:s")],
    ]),
  });
}

export async function reparse(ctx: Ctx, sourceId: number): Promise<void> {
  const source = await getSource(ctx.env, sourceId);
  if (!source) return;
  await ctx.tg.answerCallback(ctx.callbackId || "", "Парсю…");
  const result = await syncSource(ctx.env, source, true);
  if (!result.ok) {
    await say(ctx, `Не вышло: <code>${esc(result.error || "ошибка")}</code>`);
    return;
  }
  await say(
    ctx,
    `Готово. Групп: ${result.groups}, дней: ${result.days}, изменений: ${result.changes.length}.\nПредупреждения: ${esc(result.warnings.join("; ") || "нет")}`,
  );
  await sourceCard(ctx, sourceId);
}

export async function resetRecipe(ctx: Ctx, sourceId: number): Promise<void> {
  await run(ctx.env, "UPDATE sources SET config = NULL, parser = 'auto' WHERE id = ?", sourceId);
  await logAction(ctx.env, ctx.user.tg_id, "reset_recipe", sourceId);
  await ctx.tg.answerCallback(ctx.callbackId || "", "Рецепт сброшен");
  await sourceCard(ctx, sourceId);
}

export async function toggleSource(ctx: Ctx, sourceId: number): Promise<void> {
  const source = await getSource(ctx.env, sourceId);
  if (!source) return;
  await run(ctx.env, "UPDATE sources SET enabled = ? WHERE id = ?", source.enabled ? 0 : 1, sourceId);
  await ctx.tg.answerCallback(ctx.callbackId || "", source.enabled ? "Выключен" : "Включён");
  await sourceCard(ctx, sourceId);
}

export async function addSourcePrompt(ctx: Ctx): Promise<void> {
  await setState(ctx.env, ctx.user.tg_id, "admin_add_url");
  await respond(ctx, {
    text: "Пришли URL страницы расписания.",
    markup: keyboard([[button("Назад", "a:s")]]),
  });
}

export async function addSourceType(ctx: Ctx, url: string): Promise<void> {
  await setState(ctx.env, ctx.user.tg_id, "admin_add_type", { url });
  await respond(ctx, {
    text: `URL: <code>${esc(url)}</code>\n\nКакой тип публикации?`,
    markup: keyboard([
      [button("Авто", "a:atype:auto"), button("Неделя", "a:atype:week")],
      [button("День", "a:atype:day"), button("Месяц", "a:atype:month")],
      [button("Назад", "a:s")],
    ]),
  });
}

export async function createSource(ctx: Ctx, url: string, parser: string): Promise<void> {
  const name = new URL(url).hostname;
  const ts = nowSec();
  await run(
    ctx.env,
    "INSERT INTO sources (name, url, parser, enabled, created_at) VALUES (?, ?, ?, 1, ?)",
    name,
    url,
    parser,
    ts,
  );
  const source = await first<SourceRow>(ctx.env, "SELECT * FROM sources ORDER BY id DESC LIMIT 1");
  if (!source) return;
  await setState(ctx.env, ctx.user.tg_id, "ready");
  await logAction(ctx.env, ctx.user.tg_id, "add_source", null, { url, parser });
  await say(ctx, "Источник добавлен. Парсю…");
  const result = await syncSource(ctx.env, source);
  await say(
    ctx,
    result.ok
      ? `Готово. Групп: ${result.groups}, дней: ${result.days}.`
      : `Не вышло: <code>${esc(result.error || "ошибка")}</code>`,
  );
  await sourceCard(ctx, source.id);
}

export async function broadcastPrompt(ctx: Ctx): Promise<void> {
  await setState(ctx.env, ctx.user.tg_id, "admin_broadcast");
  await respond(ctx, {
    text: "<b>Рассылка</b>\n\nПришли текст. Поддерживается HTML.",
    markup: keyboard([[button("Назад", "m:admin")]]),
  });
}

export async function broadcastConfirm(ctx: Ctx, text: string): Promise<void> {
  const count = await first<{ c: number }>(ctx.env, "SELECT COUNT(*) c FROM users WHERE deleted = 0 AND banned = 0");
  await setState(ctx.env, ctx.user.tg_id, "admin_broadcast_confirm", { text });
  await respond(ctx, {
    text: `<b>Проверь текст</b>\n\n${text}\n\nПолучателей: <b>${count?.c || 0}</b>.`,
    markup: keyboard([[button("Отправить всем", "a:bcc")], [button("Отмена", "m:admin")]]),
  });
}

export async function broadcastStart(ctx: Ctx): Promise<void> {
  const data = ctx.user.state_data ? (JSON.parse(ctx.user.state_data) as { text?: string }) : null;
  if (!data?.text) {
    await ctx.tg.answerCallback(ctx.callbackId || "", "Текст потерян, начни заново", true);
    return;
  }
  await run(
    ctx.env,
    "INSERT INTO broadcast_jobs (text, admin_id, created_at) VALUES (?, ?, ?)",
    data.text,
    ctx.user.tg_id,
    nowSec(),
  );
  await setState(ctx.env, ctx.user.tg_id, "ready");
  await logAction(ctx.env, ctx.user.tg_id, "broadcast_start", null, { length: data.text.length });
  await respond(ctx, {
    text: "Рассылка запущена. Сообщения уходят порциями, прогресс в журнале.",
    markup: keyboard([[button("Назад", "m:admin")]]),
  });
}

export async function logScreen(ctx: Ctx): Promise<void> {
  const rows = await all<{ actor_id: number; action: string; target_id: number | null; meta: string | null; created_at: number }>(
    ctx.env,
    "SELECT actor_id, action, target_id, meta, created_at FROM action_log ORDER BY id DESC LIMIT 20",
  );
  const lines = rows.map(
    (r) => `${fmtTs(r.created_at)} · ${r.action}${r.target_id ? ` → ${r.target_id}` : ""}`,
  );
  await respond(ctx, {
    text: `<b>Журнал</b>\n\n${lines.length ? lines.map(esc).join("\n") : "Пусто"}`,
    markup: keyboard([[button("Обновить", "a:l")], [button("Назад", "m:admin")]]),
  });
}

export async function handleAdminText(ctx: Ctx, text: string): Promise<boolean> {
  const state = ctx.user.state;
  if (state === "admin_search") {
    await handleSearch(ctx, text);
    return true;
  }
  if (state.startsWith("admin_grant:")) {
    const userId = Number(state.split(":")[1]);
    const days = Number(text.replace(/[^\d]/g, ""));
    if (!days || days < 1 || days > 3650) {
      await say(ctx, "Пришли число дней от 1 до 3650.");
      return true;
    }
    await grantApply(ctx, userId, days);
    return true;
  }
  if (state.startsWith("admin_balance:")) {
    const userId = Number(state.split(":")[1]);
    const delta = Number(text.replace(/\s/g, "").replace("+", ""));
    if (!Number.isFinite(delta) || delta === 0) {
      await say(ctx, "Пришли число со знаком: +100 или -50.");
      return true;
    }
    await balanceApply(ctx, userId, Math.trunc(delta));
    return true;
  }
  if (state === "admin_add_url") {
    try {
      const url = new URL(text.trim());
      await addSourceType(ctx, url.toString());
    } catch {
      await say(ctx, "Это не похоже на URL. Пришли полный адрес с https://");
    }
    return true;
  }
  if (state === "admin_broadcast") {
    await broadcastConfirm(ctx, text);
    return true;
  }
  return false;
}

export async function handleAdminCallback(ctx: Ctx, data: string): Promise<boolean> {
  if (!isAdmin(ctx.env, ctx.user.tg_id)) {
    await ctx.tg.answerCallback(ctx.callbackId || "", "Нет доступа", true);
    return true;
  }
  const parts = data.split(":");
  const action = parts[0];
  const id = Number(parts[1]);
  switch (action) {
    case "st":
      await ctx.tg.answerCallback(ctx.callbackId || "");
      await respond(ctx, await statsScreen(ctx.env));
      return true;
    case "u":
      await searchPrompt(ctx);
      return true;
    case "uc":
      await userCard(ctx, id);
      return true;
    case "gr":
      await grantApply(ctx, id, 30);
      return true;
    case "grd":
      await grantPrompt(ctx, id);
      return true;
    case "gra":
      await grantApply(ctx, id, Number(parts[2]) || 30);
      return true;
    case "rv":
      await revoke(ctx, id);
      return true;
    case "bal":
      await balancePrompt(ctx, id);
      return true;
    case "ban":
      await toggleBan(ctx, id, true);
      return true;
    case "unb":
      await toggleBan(ctx, id, false);
      return true;
    case "del":
      await deleteConfirm(ctx, id);
      return true;
    case "del2":
      await deleteUser(ctx, id);
      return true;
    case "tok":
      await reissueToken(ctx, id);
      return true;
    case "ref":
      await refund(ctx, id);
      return true;
    case "s":
      await sourcesScreen(ctx);
      return true;
    case "src":
      await sourceCard(ctx, id);
      return true;
    case "rp":
      await reparse(ctx, id);
      return true;
    case "rs":
      await resetRecipe(ctx, id);
      return true;
    case "tg":
      await toggleSource(ctx, id);
      return true;
    case "add":
      await addSourcePrompt(ctx);
      return true;
    case "atype": {
      const dataState = ctx.user.state_data ? (JSON.parse(ctx.user.state_data) as { url?: string }) : null;
      if (!dataState?.url) {
        await ctx.tg.answerCallback(ctx.callbackId || "", "URL потерян", true);
        return true;
      }
      await createSource(ctx, dataState.url, parts[1] || "auto");
      return true;
    }
    case "b":
      await broadcastPrompt(ctx);
      return true;
    case "bcc":
      await broadcastStart(ctx);
      return true;
    case "l":
      await logScreen(ctx);
      return true;
    default:
      return false;
  }
}

export async function adminEntry(ctx: Ctx): Promise<void> {
  if (!isAdmin(ctx.env, ctx.user.tg_id)) {
    await say(ctx, "Нет доступа.");
    return;
  }
  await respond(ctx, adminMenu());
}
