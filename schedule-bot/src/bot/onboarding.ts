import type { Env, GroupRow, UserRow } from "../env";
import { getGroups, getSource, getSources, setState, updateUser } from "../lib/db";
import { button, esc, keyboard } from "../lib/telegram";
import { nowSec } from "../lib/time";
import { syncSource } from "../schedule/service";
import { ensureWidgetToken, isAdmin, respond, say, type Ctx } from "./common";
import { menuScreen, offerScreen, type Screen } from "./ui";

const PAGE_SIZE = 8;

export async function startFlow(ctx: Ctx): Promise<void> {
  const { env, user } = ctx;
  if (user.banned) {
    await say(ctx, "Доступ к боту заблокирован. Напиши администратору.");
    return;
  }
  if (!user.offer_accepted_at) {
    await setState(env, user.tg_id, "offer");
    await respond(ctx, offerScreen(env));
    return;
  }
  if (!user.captcha_passed_at) {
    await sendCaptcha(ctx);
    return;
  }
  if (!user.source_id) {
    await chooseSource(ctx);
    return;
  }
  if (!user.group_id) {
    await chooseGroup(ctx, user.source_id, 0);
    return;
  }
  await ensureWidgetToken(env, user);
  await respond(ctx, menuScreen(user, isAdmin(env, user.tg_id)));
}

async function sendCaptcha(ctx: Ctx): Promise<void> {
  const a = 2 + Math.floor(Math.random() * 8);
  const b = 2 + Math.floor(Math.random() * 8);
  const answer = a + b;
  const options = new Set<number>([answer]);
  while (options.size < 4) options.add(answer + Math.floor(Math.random() * 9) - 4);
  const list = [...options].filter((n) => n > 0).slice(0, 4);
  if (!list.includes(answer)) list[0] = answer;
  list.sort(() => Math.random() - 0.5);
  await setState(ctx.env, ctx.user.tg_id, "captcha", { answer });
  await respond(ctx, {
    text: `<b>Проверка</b>\n\nСколько будет ${a} + ${b}?`,
    markup: keyboard([list.map((n) => button(String(n), `onb:cap:${n}`))]),
  });
}

export async function handleOfferAccept(ctx: Ctx): Promise<void> {
  await updateUser(ctx.env, ctx.user.tg_id, { offer_accepted_at: nowSec() });
  ctx.user.offer_accepted_at = nowSec();
  await sendCaptcha(ctx);
}

export async function handleCaptcha(ctx: Ctx, value: number): Promise<void> {
  let expected: number | null = null;
  try {
    expected = (JSON.parse(ctx.user.state_data || "{}") as { answer?: number }).answer ?? null;
  } catch {
    expected = null;
  }
  if (expected === null || value !== expected) {
    await ctx.tg.answerCallback(ctx.callbackId || "", "Неверно, попробуй ещё");
    await sendCaptcha(ctx);
    return;
  }
  await ctx.tg.answerCallback(ctx.callbackId || "", "Верно");
  await updateUser(ctx.env, ctx.user.tg_id, { captcha_passed_at: nowSec() });
  ctx.user.captcha_passed_at = nowSec();
  await chooseSource(ctx);
}

export async function chooseSource(ctx: Ctx): Promise<void> {
  const sources = await getSources(ctx.env);
  if (!sources.length) {
    await respond(ctx, {
      text: "Источники расписания ещё не настроены. Администратор скоро добавит их.",
      markup: keyboard([[button("Проверить снова", "onb:restart")]]),
    });
    return;
  }
  if (sources.length === 1) {
    await pickSource(ctx, sources[0].id);
    return;
  }
  await respond(ctx, {
    text: "<b>Откуда берём расписание?</b>",
    markup: keyboard(sources.map((s) => [button(s.name, `onb:src:${s.id}`)])),
  });
}

export async function pickSource(ctx: Ctx, sourceId: number): Promise<void> {
  const source = await getSource(ctx.env, sourceId);
  if (!source) {
    await ctx.tg.answerCallback(ctx.callbackId || "", "Источник не найден", true);
    return;
  }
  let groups = await getGroups(ctx.env, sourceId);
  if (!groups.length) {
    await say(ctx, "Загружаю список групп…");
    await syncSource(ctx.env, source);
    groups = await getGroups(ctx.env, sourceId);
  }
  if (!groups.length) {
    await respond(ctx, {
      text: "Не удалось получить список групп. Попробуй позже.",
      markup: keyboard([[button("Повторить", "onb:restart")]]),
    });
    return;
  }
  if (groups.length === 1) {
    await selectGroup(ctx, groups[0]);
    return;
  }
  await chooseGroup(ctx, sourceId, 0);
}

export async function chooseGroup(ctx: Ctx, sourceId: number, page: number): Promise<void> {
  const groups = await getGroups(ctx.env, sourceId);
  if (!groups.length) {
    await respond(ctx, {
      text: "Список групп пуст. Попробуй позже.",
      markup: keyboard([[button("Повторить", "onb:restart")]]),
    });
    return;
  }
  const pages = Math.max(1, Math.ceil(groups.length / PAGE_SIZE));
  const current = Math.min(Math.max(0, page), pages - 1);
  const slice = groups.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);
  const rows = slice.map((g) => [button(g.name, `onb:g:${g.id}`)]);
  const nav = [];
  if (current > 0) nav.push(button("←", `onb:grp:${sourceId}:${current - 1}`));
  nav.push(button(`${current + 1}/${pages}`, `onb:grp:${sourceId}:${current}`));
  if (current < pages - 1) nav.push(button("→", `onb:grp:${sourceId}:${current + 1}`));
  if (nav.length) rows.push(nav);
  await respond(ctx, {
    text: `<b>Выбери группу</b>${groups.length > PAGE_SIZE ? `\n${groups.length} групп` : ""}`,
    markup: keyboard(rows),
  });
}

export async function selectGroup(ctx: Ctx, group: GroupRow): Promise<void> {
  await updateUser(ctx.env, ctx.user.tg_id, {
    source_id: group.source_id,
    group_id: group.external_id,
    group_name: group.name,
    state: "ready",
    state_data: null,
  });
  ctx.user.source_id = group.source_id;
  ctx.user.group_id = group.external_id;
  ctx.user.group_name = group.name;
  await ensureWidgetToken(ctx.env, ctx.user);
  await respond(ctx, menuScreen(ctx.user, isAdmin(ctx.env, ctx.user.tg_id)));
  const source = await getSource(ctx.env, group.source_id);
  if (source) {
    ctx.waitUntil(
      syncSource(ctx.env, source).then(async () => {
        await ctx.tg.sendMessage(ctx.chatId, `Расписание для <b>${esc(group.name)}</b> загружено. Открой /today.`);
      }),
    );
  }
}

export async function resetOnboarding(ctx: Ctx): Promise<void> {
  await setState(ctx.env, ctx.user.tg_id, "ready", null);
  await chooseSource(ctx);
}

export function sourcesScreen(sources: { id: number; name: string; enabled: number }[]): Screen {
  const rows = sources.map((s) => [button(`${s.name}${s.enabled ? "" : " · выкл"}`, `a:src:${s.id}`)]);
  rows.push([button("Добавить источник", "a:add"), button("Назад", "m:admin")]);
  return { text: "<b>Источники</b>", markup: keyboard(rows) };
}
