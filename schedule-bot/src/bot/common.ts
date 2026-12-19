import type { Env, UserRow } from "../env";
import { updateUser } from "../lib/db";
import { Telegram, type TgUpdate } from "../lib/telegram";
import type { Screen } from "./ui";

export interface Ctx {
  env: Env;
  tg: Telegram;
  user: UserRow;
  update: TgUpdate;
  chatId: number;
  fromId: number;
  callbackId?: string;
  messageId?: number;
  waitUntil: (promise: Promise<unknown>) => void;
}

export function isAdmin(env: Env, tgId: number): boolean {
  return String(tgId) === String(env.ADMIN_TG_ID);
}

export async function respond(ctx: Ctx, screen: Screen): Promise<void> {
  const extra = screen.markup ? { reply_markup: screen.markup } : {};
  if (ctx.callbackId && ctx.messageId) {
    try {
      await ctx.tg.editMessageText(ctx.chatId, ctx.messageId, screen.text, extra);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("message is not modified")) return;
    }
  }
  await ctx.tg.sendMessage(ctx.chatId, screen.text, extra);
}

export async function say(ctx: Ctx, text: string, extra: Record<string, unknown> = {}): Promise<void> {
  await ctx.tg.sendMessage(ctx.chatId, text, extra);
}

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function ensureWidgetToken(env: Env, user: UserRow): Promise<string> {
  if (user.widget_token) return user.widget_token;
  const token = randomToken();
  await updateUser(env, user.tg_id, { widget_token: token, widget_token_at: Math.floor(Date.now() / 1000) });
  user.widget_token = token;
  return token;
}

export function isActiveSubscription(user: UserRow): boolean {
  return user.subscription_until > Math.floor(Date.now() / 1000);
}

export function humanNumber(n: number): string {
  return new Intl.NumberFormat("ru-RU").format(n);
}

export function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}
