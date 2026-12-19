export interface TgUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}

export interface TgChat {
  id: number;
  type: string;
}

export interface TgMessage {
  message_id: number;
  from?: TgUser;
  chat: TgChat;
  date: number;
  text?: string;
  successful_payment?: SuccessfulPayment;
}

export interface SuccessfulPayment {
  currency: string;
  total_amount: number;
  invoice_payload: string;
  subscription_expiration_date?: number;
  is_recurring?: boolean;
  is_first_recurring?: boolean;
  telegram_payment_charge_id: string;
  provider_payment_charge_id?: string;
}

export interface CallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
}

export interface PreCheckoutQuery {
  id: string;
  from: TgUser;
  currency: string;
  total_amount: number;
  invoice_payload: string;
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  edited_message?: TgMessage;
  callback_query?: CallbackQuery;
  pre_checkout_query?: PreCheckoutQuery;
}

export interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface ReplyMarkup {
  inline_keyboard: InlineButton[][];
}

const API = "https://api.telegram.org";

export class Telegram {
  constructor(
    private token: string,
    private baseUrl = API,
  ) {}

  async call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const url = `${this.baseUrl}/bot${this.token}/${method}`;
    let lastError = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok: boolean; result?: T; description?: string; parameters?: { retry_after?: number } }
        | null;
      if (data?.ok) return data.result as T;
      lastError = data?.description || `HTTP ${res.status}`;
      if (data?.parameters?.retry_after) {
        await sleep(Math.min(5, data.parameters.retry_after) * 1000);
        continue;
      }
      if (res.status >= 500) {
        await sleep(400 * (attempt + 1));
        continue;
      }
      break;
    }
    throw new Error(`Telegram ${method}: ${lastError}`);
  }

  sendMessage(chatId: number, text: string, extra: Record<string, unknown> = {}) {
    return this.call<TgMessage>("sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...extra,
    });
  }

  editMessageText(chatId: number, messageId: number, text: string, extra: Record<string, unknown> = {}) {
    return this.call("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...extra,
    });
  }

  async answerCallback(id: string, text?: string, showAlert = false) {
    if (!id) return;
    try {
      await this.call("answerCallbackQuery", { callback_query_id: id, text, show_alert: showAlert });
    } catch {
      // повторный ответ или устаревший callback не должен ронять обработчик.
    }
  }

  createInvoiceLink(params: Record<string, unknown>) {
    return this.call<string>("createInvoiceLink", params);
  }

  setWebhook(url: string, secret: string) {
    return this.call("setWebhook", {
      url,
      secret_token: secret,
      allowed_updates: ["message", "callback_query", "pre_checkout_query"],
      drop_pending_updates: true,
    });
  }

  setMyCommands(commands: { command: string; description: string }[]) {
    return this.call("setMyCommands", { commands });
  }

  getMe() {
    return this.call<TgUser>("getMe");
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function button(text: string, data: string): InlineButton {
  return { text, callback_data: data };
}

export function urlButton(text: string, url: string): InlineButton {
  return { text, url };
}

export function keyboard(rows: InlineButton[][]): ReplyMarkup {
  return { inline_keyboard: rows };
}
