PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  phone_normalized TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  description TEXT NOT NULL,
  total_amount_paise INTEGER NOT NULL CHECK (total_amount_paise > 0),
  occurred_at TEXT NOT NULL,
  occurred_date TEXT NOT NULL,
  section TEXT NOT NULL CHECK (section IN ('standard_split', 'paid_on_behalf')),
  split_method TEXT NOT NULL CHECK (split_method IN ('equal', 'custom_amount', 'percentage', 'full_iou')),
  include_payer INTEGER NOT NULL DEFAULT 1 CHECK (include_payer IN (0, 1)),
  payer_share_paise INTEGER NOT NULL DEFAULT 0 CHECK (payer_share_paise >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS transaction_shares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE RESTRICT,
  participant_name TEXT NOT NULL,
  participant_phone TEXT NOT NULL,
  share_amount_paise INTEGER NOT NULL CHECK (share_amount_paise > 0),
  share_percent_bps INTEGER,
  is_paid INTEGER NOT NULL DEFAULT 0 CHECK (is_paid IN (0, 1)),
  paid_at TEXT,
  UNIQUE (transaction_id, contact_id)
);

CREATE INDEX IF NOT EXISTS idx_transactions_occurred_date
  ON transactions(occurred_date DESC, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_section
  ON transactions(section);

CREATE INDEX IF NOT EXISTS idx_shares_unpaid
  ON transaction_shares(is_paid, contact_id);

CREATE TABLE IF NOT EXISTS reminder_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_date TEXT NOT NULL,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
  recipient_name TEXT NOT NULL,
  recipient_phone TEXT NOT NULL,
  total_owed_paise INTEGER NOT NULL,
  message_text TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('clipboard', 'deep_link', 'sms_uri', 'whatsapp_qr', 'whatsapp_cloud', 'whatsapp_webhook', 'whatsapp_dry_run')),
  status TEXT NOT NULL CHECK (status IN ('copied', 'sent', 'failed', 'skipped')),
  external_message_id TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS scheduled_reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
  recipient_name TEXT NOT NULL,
  recipient_phone TEXT NOT NULL,
  total_owed_paise INTEGER NOT NULL,
  message_text TEXT NOT NULL,
  scheduled_at TEXT NOT NULL,
  delivery_channel TEXT NOT NULL DEFAULT 'whatsapp' CHECK (delivery_channel IN ('whatsapp', 'manual')),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'processing', 'sent', 'failed', 'cancelled')),
  error_message TEXT,
  sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_scheduled_reminders_status
  ON scheduled_reminders(status, scheduled_at ASC);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
