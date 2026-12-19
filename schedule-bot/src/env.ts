export interface Env {
  DB: D1Database;
  BOT_TOKEN: string;
  ADMIN_TG_ID: string;
  WEBHOOK_SECRET: string;
  TZ_NAME: string;
  WIDGET_PRICE: string;
  WIDGET_DAYS: string;
  BOT_USERNAME: string;
  PUBLIC_BASE_URL: string;
}

export type Family = "small" | "medium" | "large" | "accessoryInline" | "accessoryCircular" | "accessoryRectangular";

export interface Lesson {
  start: string;
  end: string;
  subject: string;
  room?: string;
  teacher?: string;
  kind?: string;
  group?: string;
}

export interface DaySchedule {
  date: string;
  lessons: Lesson[];
  note?: string;
}

export interface ParsedGroup {
  externalId: string;
  name: string;
  url?: string;
}

export interface ParseResult {
  type: "week" | "day" | "month";
  days: DaySchedule[];
  groups: ParsedGroup[];
  warnings: string[];
}

export interface UserRow {
  tg_id: number;
  username: string | null;
  first_name: string | null;
  created_at: number;
  updated_at: number;
  state: string;
  state_data: string | null;
  offer_accepted_at: number | null;
  captcha_passed_at: number | null;
  source_id: number | null;
  group_id: string | null;
  group_name: string | null;
  notify_enabled: number;
  quiet_start: number;
  quiet_end: number;
  evening_summary: number;
  theme: string;
  accent: string;
  widget_token: string | null;
  widget_token_at: number | null;
  subscription_until: number;
  subscription_canceled: number;
  last_charge_id: string | null;
  balance: number;
  banned: number;
  deleted: number;
  last_seen: number | null;
  last_summary_date: string | null;
  pending_summary_date: string | null;
}

export interface SourceRow {
  id: number;
  name: string;
  url: string;
  parser: string;
  config: string | null;
  enabled: number;
  last_parsed_at: number | null;
  last_ok_at: number | null;
  last_error: string | null;
  created_at: number;
}

export interface GroupRow {
  id: number;
  source_id: number;
  external_id: string;
  name: string;
  url: string | null;
  lessons_seen: number;
  updated_at: number;
}
