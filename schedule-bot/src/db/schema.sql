-- Схема D1 для бота расписания и виджета.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  tg_id INTEGER PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'new',
  state_data TEXT,
  offer_accepted_at INTEGER,
  captcha_passed_at INTEGER,
  source_id INTEGER,
  group_id TEXT,
  group_name TEXT,
  notify_enabled INTEGER NOT NULL DEFAULT 1,
  quiet_start INTEGER NOT NULL DEFAULT 1320,
  quiet_end INTEGER NOT NULL DEFAULT 480,
  evening_summary INTEGER NOT NULL DEFAULT 1,
  theme TEXT NOT NULL DEFAULT 'auto',
  accent TEXT NOT NULL DEFAULT 'blue',
  widget_token TEXT UNIQUE,
  widget_token_at INTEGER,
  subscription_until INTEGER NOT NULL DEFAULT 0,
  subscription_canceled INTEGER NOT NULL DEFAULT 0,
  last_charge_id TEXT,
  balance INTEGER NOT NULL DEFAULT 0,
  banned INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  last_seen INTEGER,
  last_summary_date TEXT,
  pending_summary_date TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_source ON users(source_id, group_id);
CREATE INDEX IF NOT EXISTS idx_users_sub ON users(subscription_until);

CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  stars INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  until INTEGER NOT NULL,
  charge_id TEXT,
  subscription_expiration INTEGER,
  canceled_at INTEGER,
  refunded_at INTEGER,
  meta TEXT
);

CREATE INDEX IF NOT EXISTS idx_subs_user ON subscriptions(user_id, status);

CREATE TABLE IF NOT EXISTS payments (
  charge_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  is_recurring INTEGER NOT NULL DEFAULT 0,
  is_first_recurring INTEGER NOT NULL DEFAULT 0,
  subscription_expiration INTEGER,
  invoice_payload TEXT,
  created_at INTEGER NOT NULL,
  refunded_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);

CREATE TABLE IF NOT EXISTS balance_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  admin_id INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ledger_user ON balance_ledger(user_id);

CREATE TABLE IF NOT EXISTS action_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  target_id INTEGER,
  meta TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS error_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  message TEXT NOT NULL,
  meta TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  model TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  stars_cost INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  parser TEXT NOT NULL DEFAULT 'auto',
  config TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_parsed_at INTEGER,
  last_ok_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id INTEGER NOT NULL,
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,
  url TEXT,
  lessons_seen INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  UNIQUE(source_id, external_id)
);

CREATE TABLE IF NOT EXISTS schedule_days (
  source_id INTEGER NOT NULL,
  group_id TEXT NOT NULL,
  date TEXT NOT NULL,
  lessons TEXT NOT NULL,
  note TEXT,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (source_id, group_id, date)
);

CREATE INDEX IF NOT EXISTS idx_days_date ON schedule_days(date);

CREATE TABLE IF NOT EXISTS broadcast_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  admin_id INTEGER NOT NULL,
  cursor_id INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS widget_requests (
  token TEXT NOT NULL,
  minute INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (token, minute)
);
