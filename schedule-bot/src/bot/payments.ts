import type { Env, UserRow } from "../env";
import { first, logAction, logError, run, updateUser } from "../lib/db";
import { esc, type Telegram, type PreCheckoutQuery, type SuccessfulPayment, type TgMessage } from "../lib/telegram";
import { formatUntil, nowSec } from "../lib/time";
import { ensureWidgetToken, say, type Ctx } from "./common";
import { loaderLine, subscriptionActive, widgetLoaderScreen, widgetScreen } from "./ui";

const SUB_PERIOD = 2592000;

function price(env: Env): number {
  return Number(env.WIDGET_PRICE || "100");
}

function days(env: Env): number {
  return Number(env.WIDGET_DAYS || "30");
}

export async function buySubscription(ctx: Ctx): Promise<void> {
  const { env, user, tg } = ctx;
  try {
    const link = await tg.createInvoiceLink({
      title: "Виджет расписания",
      description: `Доступ к виджету на ${days(env)} дней. Продлевается автоматически, отменить можно в любой момент.`,
      payload: `sub:${user.tg_id}:${nowSec()}`,
      provider_token: "",
      currency: "XTR",
      prices: [{ label: `Виджет на ${days(env)} дней`, amount: price(env) }],
      subscription_period: SUB_PERIOD,
    });
    await ctx.tg.answerCallback(ctx.callbackId || "", "Счёт готов");
    await say(ctx, `<b>Подписка на виджет</b>\n\n${price(env)} ⭐ в месяц. Продление автоматическое, отключить можно в разделе «Виджет».`, {
      reply_markup: {
        inline_keyboard: [
          [{ text: `Оплатить ${price(env)} ⭐`, url: link }],
          [{ text: "Виджет", callback_data: "m:widget" }],
        ],
      },
    });
  } catch (error) {
    await logError(env, "buySubscription", error instanceof Error ? error.message : String(error));
    await ctx.tg.answerCallback(ctx.callbackId || "", "Не удалось создать счёт. Попробуй позже.", true);
  }
}

export async function buyOnce(ctx: Ctx): Promise<void> {
  const { env, user, tg } = ctx;
  try {
    const link = await tg.createInvoiceLink({
      title: "Виджет расписания · 30 дней",
      description: "Разовая покупка доступа к виджету на 30 дней без автопродления.",
      payload: `once:${user.tg_id}:${nowSec()}`,
      provider_token: "",
      currency: "XTR",
      prices: [{ label: "Доступ на 30 дней", amount: price(env) }],
    });
    await ctx.tg.answerCallback(ctx.callbackId || "", "Счёт готов");
    await say(ctx, `<b>Разовый доступ</b>\n\n${price(env)} ⭐ за ${days(env)} дней. Автопродления нет.`, {
      reply_markup: {
        inline_keyboard: [
          [{ text: `Оплатить ${price(env)} ⭐`, url: link }],
          [{ text: "Виджет", callback_data: "m:widget" }],
        ],
      },
    });
  } catch (error) {
    await logError(env, "buyOnce", error instanceof Error ? error.message : String(error));
    await ctx.tg.answerCallback(ctx.callbackId || "", "Не удалось создать счёт. Попробуй позже.", true);
  }
}

export async function payFromBalance(ctx: Ctx): Promise<void> {
  const { env, user } = ctx;
  const cost = price(env);
  if (user.balance < cost) {
    await ctx.tg.answerCallback(ctx.callbackId || "", "На балансе недостаточно ⭐", true);
    return;
  }
  const ts = nowSec();
  const until = Math.max(user.subscription_until, ts) + days(env) * 86400;
  await updateUser(env, user.tg_id, {
    balance: user.balance - cost,
    subscription_until: until,
    subscription_canceled: 0,
  });
  await run(
    env,
    "INSERT INTO subscriptions (user_id, kind, status, stars, started_at, until) VALUES (?, 'balance', 'active', ?, ?, ?)",
    user.tg_id,
    cost,
    ts,
    until,
  );
  await run(
    env,
    "INSERT INTO balance_ledger (user_id, delta, reason, created_at) VALUES (?, ?, 'widget_purchase', ?)",
    user.tg_id,
    -cost,
    ts,
  );
  user.balance -= cost;
  user.subscription_until = until;
  user.subscription_canceled = 0;
  await ctx.tg.answerCallback(ctx.callbackId || "", "Оплачено с баланса");
  await say(ctx, `Оплачено с баланса: <b>${cost} ⭐</b>.\nВиджет активен до <b>${formatUntil(until, env.TZ_NAME)}</b>.`);
  await sendLoader(ctx);
}

export async function cancelSubscription(ctx: Ctx): Promise<void> {
  const { env, user, tg } = ctx;
  if (!user.last_charge_id) {
    await ctx.tg.answerCallback(ctx.callbackId || "", "Нет активного платежа", true);
    return;
  }
  try {
    await tg.call("editUserStarSubscription", {
      user_id: user.tg_id,
      telegram_payment_charge_id: user.last_charge_id,
      is_canceled: true,
    });
    await updateUser(env, user.tg_id, { subscription_canceled: 1 });
    user.subscription_canceled = 1;
    await run(
      env,
      "UPDATE subscriptions SET canceled_at = ? WHERE user_id = ? AND status = 'active' AND charge_id = ?",
      nowSec(),
      user.tg_id,
      user.last_charge_id,
    );
    await ctx.tg.answerCallback(ctx.callbackId || "", "Продление отключено");
    await say(
      ctx,
      `Автопродление отключено. Доступ сохранится до <b>${formatUntil(user.subscription_until, env.TZ_NAME)}</b>.`,
    );
    await respondWidget(ctx);
  } catch (error) {
    await logError(env, "cancelSubscription", error instanceof Error ? error.message : String(error));
    await ctx.tg.answerCallback(ctx.callbackId || "", "Telegram не дал отменить подписку. Напиши в поддержку.", true);
  }
}

async function respondWidget(ctx: Ctx): Promise<void> {
  const screen = widgetScreen(ctx.env, ctx.user);
  await say(ctx, screen.text, screen.markup ? { reply_markup: screen.markup } : {});
}

export async function sendLoader(ctx: Ctx): Promise<void> {
  const user = ctx.user;
  const token = user.widget_token || (await ensureWidgetToken(ctx.env, user));
  await say(
    ctx,
    `<b>Лоадер для Scriptable</b>\n\n` +
      `1. Установи Scriptable из App Store.\n` +
      `2. Нажми на строку ниже — она скопируется.\n` +
      `3. В Scriptable: <b>+</b> → Script, вставь лоадер и запусти. Затем добавь виджет на экран.\n\n` +
      `<code>${esc(loaderLine(ctx.env, token))}</code>\n\n` +
      `Необязательно: автоматизация «Время суток» в «Командах» для обновления без открытия приложения.`,
  );
}

export async function handlePreCheckout(env: Env, tg: Telegram, query: PreCheckoutQuery): Promise<void> {
  const payload = query.invoice_payload || "";
  const [kind, userId] = payload.split(":");
  const valid =
    (kind === "sub" || kind === "once") &&
    Number(userId) === query.from.id &&
    query.currency === "XTR" &&
    query.total_amount === price(env);
  if (!valid) {
    await tg.call("answerPreCheckoutQuery", {
      pre_checkout_query_id: query.id,
      ok: false,
      error_message: "Счёт устарел. Создай новый в разделе «Виджет».",
    });
    return;
  }
  await tg.call("answerPreCheckoutQuery", { pre_checkout_query_id: query.id, ok: true });
}

export async function handleSuccessfulPayment(env: Env, tg: Telegram, message: TgMessage): Promise<void> {
  const payment = message.successful_payment as SuccessfulPayment | undefined;
  if (!payment) return;
  const userId = message.from?.id || message.chat.id;
  const [kind] = payment.invoice_payload.split(":");
  if (payment.currency !== "XTR" || payment.total_amount !== price(env)) {
    await logError(env, "payment", "неожиданная сумма", { payment });
    return;
  }
  const existing = await first(env, "SELECT charge_id FROM payments WHERE charge_id = ?", payment.telegram_payment_charge_id);
  if (existing) return;

  const ts = nowSec();
  const user = await first<UserRow>(env, "SELECT * FROM users WHERE tg_id = ?", userId);
  if (!user) {
    await logError(env, "payment", "платёж от неизвестного пользователя", { userId });
    return;
  }

  const base = Math.max(user.subscription_until, ts);
  const until =
    payment.subscription_expiration_date ||
    (kind === "sub" ? base + SUB_PERIOD : base + days(env) * 86400);

  await run(
    env,
    `INSERT INTO payments (charge_id, user_id, amount, currency, is_recurring, is_first_recurring, subscription_expiration, invoice_payload, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    payment.telegram_payment_charge_id,
    userId,
    payment.total_amount,
    payment.currency,
    payment.is_recurring ? 1 : 0,
    payment.is_first_recurring ? 1 : 0,
    payment.subscription_expiration_date || null,
    payment.invoice_payload,
    ts,
  );
  await run(
    env,
    `INSERT INTO subscriptions (user_id, kind, status, stars, started_at, until, charge_id, subscription_expiration)
     VALUES (?, ?, 'active', ?, ?, ?, ?, ?)`,
    userId,
    kind === "sub" ? "stars_sub" : "stars_once",
    payment.total_amount,
    ts,
    until,
    payment.telegram_payment_charge_id,
    payment.subscription_expiration_date || null,
  );
  await updateUser(env, userId, {
    subscription_until: until,
    subscription_canceled: 0,
    last_charge_id: payment.telegram_payment_charge_id,
  });
  await logAction(env, userId, "payment", userId, {
    amount: payment.total_amount,
    kind,
    until,
    recurring: !!payment.is_recurring,
  });

  await tg.sendMessage(
    message.chat.id,
    `<b>Оплата получена</b>\n\n${payment.total_amount} ⭐\nВиджет активен до <b>${formatUntil(until, env.TZ_NAME)}</b>.`,
  );
  const token = user.widget_token || (await ensureWidgetToken(env, user));
  await tg.sendMessage(
    message.chat.id,
    `<b>Лоадер для Scriptable</b>\n\n` +
      `1. Установи Scriptable из App Store.\n` +
      `2. Нажми на строку ниже — она скопируется.\n` +
      `3. В Scriptable: <b>+</b> → Script, вставь лоадер и запусти. Затем добавь виджет на экран.\n\n` +
      `<code>${esc(loaderLine(env, token))}</code>`,
  );
}

export async function refundLatestPayment(env: Env, tg: Telegram, userId: number): Promise<{ ok: boolean; message: string }> {
  const payment = await first<{ charge_id: string; amount: number; refunded_at: number | null }>(
    env,
    "SELECT charge_id, amount, refunded_at FROM payments WHERE user_id = ? AND refunded_at IS NULL ORDER BY created_at DESC LIMIT 1",
    userId,
  );
  if (!payment) return { ok: false, message: "Нет платежей для возврата" };
  try {
    await tg.call("refundStarPayment", { user_id: userId, telegram_payment_charge_id: payment.charge_id });
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
  await run(env, "UPDATE payments SET refunded_at = ? WHERE charge_id = ?", nowSec(), payment.charge_id);
  await run(
    env,
    "UPDATE subscriptions SET status = 'refunded', refunded_at = ?, until = ? WHERE charge_id = ?",
    nowSec(),
    nowSec(),
    payment.charge_id,
  );
  await updateUser(env, userId, { subscription_until: 0, subscription_canceled: 1 });
  await logAction(env, Number(env.ADMIN_TG_ID), "refund", userId, { amount: payment.amount });
  return { ok: true, message: `Возврат ${payment.amount} ⭐ выполнен` };
}

export function isWidgetActive(user: UserRow): boolean {
  return subscriptionActive(user);
}
