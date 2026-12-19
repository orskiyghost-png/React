import type { Env, UserRow } from "./env";
import { ensureUser, getGroup, getSource, logError, run, updateUser } from "./lib/db";
import { Telegram, type TgMessage, type TgUpdate } from "./lib/telegram";
import { addDays, todayKey } from "./lib/time";
import { runJobs } from "./jobs";
import {
  adminEntry,
  deleteConfirm,
  deleteUser,
  handleAdminCallback,
  handleAdminText,
  userCard,
} from "./bot/admin";
import { isAdmin, respond, say, type Ctx } from "./bot/common";
import {
  chooseGroup,
  chooseSource,
  handleCaptcha,
  handleOfferAccept,
  pickSource,
  resetOnboarding,
  selectGroup,
  startFlow,
} from "./bot/onboarding";
import {
  buyOnce,
  buySubscription,
  cancelSubscription,
  handlePreCheckout,
  handleSuccessfulPayment,
  payFromBalance,
  sendLoader,
} from "./bot/payments";
import {
  ACCENTS,
  THEMES,
  QUIET_PRESETS,
  dayScreen,
  loaderLine,
  menuScreen,
  settingsScreen,
  subscriptionActive,
  weekScreen,
  widgetLoaderScreen,
  widgetScreen,
} from "./bot/ui";
import { baseUrl } from "./bot/ui";
import { mockPage } from "./mock";
import { widgetPayload } from "./widget/data";
import WIDGET_SOURCE from "./widget/scriptable.widget.js";

export default {
  async fetch(request: Request, env: Env, executionCtx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (request.method === "POST" && path === `/tg/${env.WEBHOOK_SECRET}`) {
        const headerSecret = request.headers.get("x-telegram-bot-api-secret-token");
        if (headerSecret && headerSecret !== env.WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
        const update = (await request.json()) as TgUpdate;
        const tg = new Telegram(env.BOT_TOKEN);
        const waitUntil = (promise: Promise<unknown>) => {
          executionCtx.waitUntil(Promise.resolve(promise).catch((e) => logError(env, "waitUntil", String(e))));
        };
        await handleUpdate(env, tg, update, waitUntil);
        return new Response("ok");
      }
      if (request.method === "GET" && path.startsWith("/w/")) {
        const file = path.slice(3);
        const m = /^([a-f0-9]{24,64})\.(json|js)$/.exec(file);
        if (!m) return new Response("not found", { status: 404 });
        const token = m[1];
        if (m[2] === "js") {
          const exists = await env.DB.prepare(
            "SELECT tg_id FROM users WHERE widget_token = ? AND deleted = 0 AND banned = 0",
          )
            .bind(token)
            .first();
          if (!exists) return new Response("// invalid token", { status: 404, headers: { "content-type": "application/javascript; charset=utf-8" } });
          return new Response(renderWidgetScript(env, token), {
            headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" },
          });
        }
        const payload = await widgetPayload(env, token);
        return json(payload.body, payload.status, payload.cacheControl);
      }
      if (request.method === "GET" && path === "/offer") {
        return html(offerPage(env));
      }
      if (request.method === "GET" && path.startsWith("/mock/")) {
        const kind = path.slice(6).replace(/\.html$/, "");
        const page = mockPage(kind, env);
        if (!page) return new Response("not found", { status: 404 });
        return html(page);
      }
      if (request.method === "GET" && (path === "/" || path === "/health")) {
        return json({ ok: true, service: "schedule-widget-bot" });
      }
      return new Response("not found", { status: 404 });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await logError(env, `${request.method} ${path}`, message);
      return new Response("internal error", { status: 500 });
    }
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runJobs(env).catch(async (error) => {
        await logError(env, "scheduled", error instanceof Error ? error.message : String(error));
      }),
    );
  },
};

function json(body: unknown, status = 200, cacheControl = "no-store"): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": cacheControl },
  });
}

function html(body: string): Response {
  return new Response(body, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
}

export function renderWidgetScript(env: Env, token: string): string {
  const base = baseUrl(env);
  const bot = env.BOT_USERNAME ? `https://t.me/${env.BOT_USERNAME}` : base;
  return WIDGET_SOURCE.replace(/__TOKEN__/g, token).replace(/__BASE__/g, base).replace(/__BOT_URL__/g, bot);
}

interface BotCtx extends Ctx {}

async function makeCtx(
  env: Env,
  tg: Telegram,
  user: UserRow,
  update: TgUpdate,
  waitUntil: (p: Promise<unknown>) => void,
): Promise<BotCtx> {
  const cb = update.callback_query;
  const msg = update.message || update.edited_message;
  return {
    env,
    tg,
    user,
    update,
    chatId: msg?.chat.id ?? cb?.message?.chat.id ?? user.tg_id,
    fromId: msg?.from?.id ?? cb?.from.id ?? user.tg_id,
    callbackId: cb?.id,
    messageId: cb?.message?.message_id,
    waitUntil,
  };
}

export async function handleUpdate(
  env: Env,
  tg: Telegram,
  update: TgUpdate,
  waitUntil: (p: Promise<unknown>) => void,
): Promise<void> {
  try {
    if (update.pre_checkout_query) {
      await handlePreCheckout(env, tg, update.pre_checkout_query);
      return;
    }
    const msg = update.message || update.edited_message;
    if (msg?.successful_payment) {
      await handleSuccessfulPayment(env, tg, msg);
      return;
    }
    if (!msg && !update.callback_query) return;

    const from = update.callback_query?.from || msg?.from;
    if (!from) return;
    if (update.edited_message && !update.callback_query) return;
    const user = await ensureUser(env, from.id, from.username ?? null, from.first_name ?? null);
    const ctx = await makeCtx(env, tg, user, update, waitUntil);
    if (ctx.chatId !== ctx.fromId) return;

    if (user.banned) {
      if (update.callback_query) await tg.answerCallback(update.callback_query.id, "Доступ заблокирован", true);
      else await say(ctx, "Доступ к боту заблокирован.");
      return;
    }

    if (update.callback_query) {
      await tg.answerCallback(update.callback_query.id);
      await handleCallback(ctx, update.callback_query.data || "");
      return;
    }
    if (msg?.text) await handleText(ctx, msg);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await logError(env, "handleUpdate", message, { update: update.update_id });
    try {
      const chatId = update.message?.chat.id || update.callback_query?.message?.chat.id || update.callback_query?.from.id;
      if (chatId) await tg.sendMessage(chatId, "Что-то пошло не так. Попробуй ещё раз или /start.");
    } catch {
      // ничего не делаем.
    }
  }
}

async function handleText(ctx: BotCtx, msg: TgMessage): Promise<void> {
  const text = (msg.text || "").trim();
  if (ctx.user.state.startsWith("admin_")) {
    if (isAdmin(ctx.env, ctx.user.tg_id)) {
      const handled = await handleAdminText(ctx, text);
      if (handled) return;
    }
  }
  const command = /^\/([a-z_]+)(?:@\w+)?/i.exec(text)?.[1]?.toLowerCase();
  switch (command) {
    case "start":
      await startFlow(ctx);
      return;
    case "terms":
      await say(ctx, `Оферта: ${baseUrl(ctx.env)}/offer`);
      return;
    case "support":
    case "help":
      await say(ctx, "Поддержка: напиши администратору бота. По платежам — /paysupport.");
      return;
    case "paysupport":
      await say(ctx, "Платежи в Telegram Stars. Возврат или вопрос по списанию — напиши администратору бота, приложив дату и сумму.");
      return;
    case "admin":
      await adminEntry(ctx);
      return;
    case "delete_me":
      await respond(ctx, {
        text: "<b>Удалить данные?</b>\n\nБудут удалены настройки, подписка, баланс и токен виджета. Это необратимо.",
        markup: {
          inline_keyboard: [
            [{ text: "Да, удалить", callback_data: "del:yes" }],
            [{ text: "Отмена", callback_data: "m:menu" }],
          ],
        },
      });
      return;
  }

  if (!ctx.user.offer_accepted_at || !ctx.user.captcha_passed_at || !ctx.user.group_id) {
    await startFlow(ctx);
    return;
  }
  if (command === "today") {
    await respond(ctx, await dayScreen(ctx.env, ctx.user, todayKey(ctx.env.TZ_NAME)));
    return;
  }
  if (command === "tomorrow") {
    await respond(ctx, await dayScreen(ctx.env, ctx.user, addDays(todayKey(ctx.env.TZ_NAME), 1)));
    return;
  }
  if (command === "week") {
    await respond(ctx, await weekScreen(ctx.env, ctx.user));
    return;
  }
  if (command === "settings") {
    await respond(ctx, settingsScreen(ctx.user));
    return;
  }
  if (command === "widget") {
    await respond(ctx, widgetScreen(ctx.env, ctx.user));
    return;
  }
  await respond(ctx, menuScreen(ctx.user, isAdmin(ctx.env, ctx.user.tg_id)));
}

async function handleCallback(ctx: BotCtx, data: string): Promise<void> {
  if (data.startsWith("del:yes")) {
    await run(ctx.env, "DELETE FROM users WHERE tg_id = ?", ctx.user.tg_id);
    await run(ctx.env, "DELETE FROM subscriptions WHERE user_id = ?", ctx.user.tg_id);
    await run(ctx.env, "DELETE FROM payments WHERE user_id = ?", ctx.user.tg_id);
    await run(ctx.env, "DELETE FROM balance_ledger WHERE user_id = ?", ctx.user.tg_id);
    await ctx.tg.editMessageText(ctx.chatId, ctx.messageId as number, "Данные удалены. /start — начать заново.");
    return;
  }
  if (data.startsWith("a:")) {
    await handleAdminCallback(ctx, data.slice(2));
    return;
  }
  if (data.startsWith("onb:")) {
    await handleOnboardingCallback(ctx, data.slice(4));
    return;
  }
  if (data.startsWith("m:")) {
    await handleMenuCallback(ctx, data.slice(2));
    return;
  }
  if (data.startsWith("st:")) {
    await handleSettingsCallback(ctx, data.slice(3));
    return;
  }
  if (data.startsWith("w:")) {
    await handleWidgetCallback(ctx, data.slice(2));
    return;
  }
}

async function handleMenuCallback(ctx: BotCtx, action: string): Promise<void> {
  const user = ctx.user;
  if (!user.offer_accepted_at || !user.captcha_passed_at || !user.group_id) {
    await startFlow(ctx);
    return;
  }
  const today = todayKey(ctx.env.TZ_NAME);
  switch (action) {
    case "menu":
      await respond(ctx, menuScreen(user, isAdmin(ctx.env, user.tg_id)));
      return;
    case "today":
      await respond(ctx, await dayScreen(ctx.env, user, today));
      return;
    case "tomorrow":
      await respond(ctx, await dayScreen(ctx.env, user, addDays(today, 1)));
      return;
    case "week":
      await respond(ctx, await weekScreen(ctx.env, user));
      return;
    case "settings":
      await respond(ctx, settingsScreen(user));
      return;
    case "widget":
      await respond(ctx, widgetScreen(ctx.env, user));
      return;
    case "admin":
      await adminEntry(ctx);
      return;
    default:
      await respond(ctx, menuScreen(user, isAdmin(ctx.env, user.tg_id)));
  }
}

async function handleOnboardingCallback(ctx: BotCtx, action: string): Promise<void> {
  const [kind, ...rest] = action.split(":");
  if (kind === "accept") {
    await handleOfferAccept(ctx);
    return;
  }
  if (kind === "cap") {
    await handleCaptcha(ctx, Number(rest[0]));
    return;
  }
  if (kind === "src") {
    await pickSource(ctx, Number(rest[0]));
    return;
  }
  if (kind === "grp") {
    await chooseGroup(ctx, Number(rest[0]), Number(rest[1]) || 0);
    return;
  }
  if (kind === "g") {
    const group = await getGroup(ctx.env, Number(rest[0]));
    if (!group) {
      await say(ctx, "Группа не найдена. Выбери заново.");
      await chooseSource(ctx);
      return;
    }
    await selectGroup(ctx, group);
    return;
  }
  if (kind === "restart") {
    if (!ctx.user.offer_accepted_at || !ctx.user.captcha_passed_at) {
      await startFlow(ctx);
    } else {
      await resetOnboarding(ctx);
    }
    return;
  }
}

async function handleSettingsCallback(ctx: BotCtx, action: string): Promise<void> {
  const user = ctx.user;
  if (action === "n") {
    user.notify_enabled = user.notify_enabled ? 0 : 1;
    await updateUser(ctx.env, user.tg_id, { notify_enabled: user.notify_enabled });
  } else if (action === "s") {
    user.evening_summary = user.evening_summary ? 0 : 1;
    await updateUser(ctx.env, user.tg_id, { evening_summary: user.evening_summary });
  } else if (action === "q") {
    const idx = QUIET_PRESETS.findIndex((p) => p.start === user.quiet_start && p.end === user.quiet_end);
    const next = QUIET_PRESETS[(idx + 1) % QUIET_PRESETS.length];
    user.quiet_start = next.start;
    user.quiet_end = next.end;
    await updateUser(ctx.env, user.tg_id, { quiet_start: next.start, quiet_end: next.end });
  } else if (action === "t") {
    const idx = THEMES.findIndex((t) => t.id === user.theme);
    const next = THEMES[(idx + 1) % THEMES.length];
    user.theme = next.id;
    await updateUser(ctx.env, user.tg_id, { theme: next.id });
  } else if (action === "a") {
    const idx = ACCENTS.findIndex((a) => a.id === user.accent);
    const next = ACCENTS[(idx + 1) % ACCENTS.length];
    user.accent = next.id;
    await updateUser(ctx.env, user.tg_id, { accent: next.id });
  }
  await respond(ctx, settingsScreen(user));
}

async function handleWidgetCallback(ctx: BotCtx, action: string): Promise<void> {
  const user = ctx.user;
  switch (action) {
    case "buy":
      await buySubscription(ctx);
      return;
    case "once":
      await buyOnce(ctx);
      return;
    case "bal":
      await payFromBalance(ctx);
      return;
    case "cancel":
      await cancelSubscription(ctx);
      return;
    case "loader":
      if (!subscriptionActive(user)) {
        await respond(ctx, widgetScreen(ctx.env, user));
        return;
      }
      await ensureToken(ctx);
      await ctx.tg.editMessageText(ctx.chatId, ctx.messageId as number, widgetLoaderScreen(ctx.env, user).text, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: [[{ text: "Повторить инструкцию", callback_data: "w:instr" }], [{ text: "Виджет", callback_data: "m:widget" }]] },
      });
      return;
    case "instr":
      await ensureToken(ctx);
      await say(ctx, widgetLoaderScreen(ctx.env, user).text, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: [[{ text: "Виджет", callback_data: "m:widget" }]] },
      });
      return;
    default:
      await respond(ctx, widgetScreen(ctx.env, user));
  }
}

async function ensureToken(ctx: BotCtx): Promise<void> {
  if (ctx.user.widget_token) return;
  const token = crypto.getRandomValues(new Uint8Array(24));
  ctx.user.widget_token = [...token].map((b) => b.toString(16).padStart(2, "0")).join("");
  await updateUser(ctx.env, ctx.user.tg_id, { widget_token: ctx.user.widget_token, widget_token_at: Math.floor(Date.now() / 1000) });
}

function offerPage(env: Env): string {
  const price = env.WIDGET_PRICE || "100";
  const bot = env.BOT_USERNAME ? `https://t.me/${env.BOT_USERNAME}` : baseUrl(env);
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Оферта · Расписание</title>
<style>
  :root { color-scheme: light dark; --bg:#f7f8fa; --fg:#111418; --muted:#68707c; --card:#fff; --line:#e6e9ee; --accent:#2f6bff; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0e1116; --fg:#f2f5f9; --muted:#9aa4b2; --card:#161b22; --line:#242b35; --accent:#6d9bff; } }
  body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.6 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,sans-serif; }
  main { max-width:640px; margin:0 auto; padding:40px 20px 64px; }
  h1 { font-size:28px; line-height:1.2; letter-spacing:-.02em; margin:0 0 8px; }
  h2 { font-size:18px; margin:32px 0 8px; letter-spacing:-.01em; }
  p, li { color:var(--fg); }
  .muted { color:var(--muted); }
  .card { background:var(--card); border:1px solid var(--line); border-radius:16px; padding:20px; margin-top:24px; }
  a { color:var(--accent); }
  ul { padding-left:20px; }
</style></head><body><main>
<h1>Оферта на сервис «Расписание»</h1>
<p class="muted">Редакция от 19 декабря 2026 года</p>
<div class="card">
<h2>1. Что делает бот</h2>
<p>Бот присылает уведомления об изменениях расписания занятий, вечернюю сводку и по запросу показывает расписание. Уведомления бесплатны.</p>
<h2>2. Виджет для iPhone</h2>
<p>Доступ к виджету Scriptable стоит ${price} ⭐ в месяц (30 дней) и продлевается автоматически. Отключить продление можно в разделе «Виджет» в боте. Также доступна разовая покупка на 30 дней и оплата с внутреннего баланса.</p>
<h2>3. Платежи и возвраты</h2>
<p>Оплата проходит в Telegram Stars. Возврат средств возможен по обращению в поддержку бота. Вопросы по списаниям — через /paysupport в боте.</p>
<h2>4. Данные</h2>
<p>Бот хранит Telegram ID, имя пользователя, выбранную группу, настройки, подписку и баланс. Команда /delete_me удаляет эти данные. Токен виджета отзывается командой перевыпуска.</p>
<h2>5. Ограничения</h2>
<p>Расписание берётся из открытых источников и может содержать ошибки. Сервис предоставляется «как есть». Доступ может быть заблокирован при злоупотреблении.</p>
<h2>6. Поддержка</h2>
<p>Связь с администратором — в боте через /support. <a href="${bot}">Открыть бота</a>.</p>
</div>
</main></body></html>`;
}
