import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { normalizePhoneNumber } from "./phone.ts";
import { computeTransactionShares, type SplitParticipantInput } from "./splits.ts";
import type {
  AppSettings,
  ClientSettings,
  ContactRecord,
  DeliveryChannel,
  ReminderLogRecord,
  ReminderMode,
  ReminderStatus,
  ScheduledReminderRecord,
  ScheduledReminderStatus,
  SplitMethod,
  TransactionRecord,
  TransactionSection,
  TransactionShareRecord,
  WhatsAppProviderType,
} from "./types.ts";

const DEFAULT_SETTINGS: AppSettings = {
  currencyCode: "INR",
  currencySymbol: "₹",
  defaultCountryCode: "+91",
  userDisplayName: "Me",
  whatsappProvider: "baileys_qr",
  whatsappMetaPhoneNumberId: "",
  whatsappMetaApiVersion: "v22.0",
  whatsappMetaAccessToken: "",
  whatsappMetaTemplateName: "",
  whatsappMetaTemplateLang: "en_US",
  whatsappWebhookUrl: "",
  whatsappWebhookAuthHeader: "Authorization",
  whatsappWebhookAuthValue: "",
  googleClientId: "",
  googleClientSecret: "",
  googleRedirectUri: "",
  googleConnectedEmail: "",
  googleAccessToken: "",
  googleRefreshToken: "",
  googleTokenExpiresAt: "",
  googleLastSyncedAt: "",
};

const SCHEMA_SQL = `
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
`;

const globalForDb = globalThis as unknown as {
  __exptrackerDb?: DatabaseSync;
  __exptrackerDbPath?: string;
};

export function resolveDatabasePath(): string {
  const envPath = process.env.EXPTRACKER_DB_PATH?.trim();
  if (envPath) return envPath;
  return path.join(process.cwd(), ".data", "exptracker.db");
}

export function getDb(): DatabaseSync {
  const targetPath = resolveDatabasePath();
  if (
    globalForDb.__exptrackerDb &&
    globalForDb.__exptrackerDbPath === targetPath
  ) {
    return globalForDb.__exptrackerDb;
  }

  if (globalForDb.__exptrackerDb) {
    globalForDb.__exptrackerDb.close();
  }

  if (targetPath !== ":memory:") {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec(SCHEMA_SQL);
  migrateSchemaIfNeeded(db);
  seedDefaultSettings(db);

  globalForDb.__exptrackerDb = db;
  globalForDb.__exptrackerDbPath = targetPath;
  return db;
}

export function resetDbForTests(): void {
  if (globalForDb.__exptrackerDb) {
    globalForDb.__exptrackerDb.close();
    globalForDb.__exptrackerDb = undefined;
    globalForDb.__exptrackerDbPath = undefined;
  }
}

function migrateSchemaIfNeeded(db: DatabaseSync): void {
  const needsLogsMigration = () => {
    const t = db
      .prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'reminder_logs'",
      )
      .get() as { sql?: string } | undefined;
    return Boolean(
      t?.sql &&
        (!t.sql.includes("whatsapp_qr") ||
          !t.sql.includes("whatsapp_cloud") ||
          !t.sql.includes("external_message_id")),
    );
  };

  if (needsLogsMigration()) {
    db.exec("BEGIN IMMEDIATE");
    try {
      if (needsLogsMigration()) {
        const cols = (
          db.prepare("PRAGMA table_info(reminder_logs)").all() as Array<{
            name: string;
          }>
        ).map((c) => c.name);
        const hasExt = cols.includes("external_message_id");
        const hasErr = cols.includes("error_message");

        db.exec(`
          CREATE TABLE reminder_logs_new (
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
          INSERT INTO reminder_logs_new (
            id, target_date, contact_id, recipient_name, recipient_phone,
            total_owed_paise, message_text, mode, status,
            external_message_id, error_message, created_at
          )
          SELECT
            id, target_date, contact_id, recipient_name, recipient_phone,
            total_owed_paise, message_text, mode, status,
            ${hasExt ? "external_message_id" : "NULL"},
            ${hasErr ? "error_message" : "NULL"},
            created_at
          FROM reminder_logs;
          DROP TABLE reminder_logs;
          ALTER TABLE reminder_logs_new RENAME TO reminder_logs;
        `);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const needsSchedMigration = () => {
    const t = db
      .prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'scheduled_reminders'",
      )
      .get() as { sql?: string } | undefined;
    return Boolean(
      t?.sql &&
        (!t.sql.includes("delivery_channel") ||
          !t.sql.includes("'processing'") ||
          !t.sql.includes("'failed'")),
    );
  };

  if (needsSchedMigration()) {
    db.exec("BEGIN IMMEDIATE");
    try {
      if (needsSchedMigration()) {
        db.exec(`
          CREATE TABLE scheduled_reminders_new (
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
          INSERT INTO scheduled_reminders_new (
            id, contact_id, recipient_name, recipient_phone,
            total_owed_paise, message_text, scheduled_at, status, sent_at, created_at
          )
          SELECT
            id, contact_id, recipient_name, recipient_phone,
            total_owed_paise, message_text, scheduled_at, status, sent_at, created_at
          FROM scheduled_reminders;
          DROP TABLE scheduled_reminders;
          ALTER TABLE scheduled_reminders_new RENAME TO scheduled_reminders;
          CREATE INDEX IF NOT EXISTS idx_scheduled_reminders_status
            ON scheduled_reminders(status, scheduled_at ASC);
        `);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}

function seedDefaultSettings(db: DatabaseSync): void {
  const stmt = db.prepare(
    "INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)",
  );
  stmt.run("currency_code", DEFAULT_SETTINGS.currencyCode);
  stmt.run("currency_symbol", DEFAULT_SETTINGS.currencySymbol);
  stmt.run("default_country_code", DEFAULT_SETTINGS.defaultCountryCode);
  stmt.run("user_display_name", DEFAULT_SETTINGS.userDisplayName);
  stmt.run("whatsapp_provider", DEFAULT_SETTINGS.whatsappProvider);
  stmt.run(
    "whatsapp_meta_phone_number_id",
    DEFAULT_SETTINGS.whatsappMetaPhoneNumberId,
  );
  stmt.run("whatsapp_meta_api_version", DEFAULT_SETTINGS.whatsappMetaApiVersion);
  stmt.run(
    "whatsapp_meta_access_token",
    DEFAULT_SETTINGS.whatsappMetaAccessToken,
  );
  stmt.run(
    "whatsapp_meta_template_name",
    DEFAULT_SETTINGS.whatsappMetaTemplateName,
  );
  stmt.run(
    "whatsapp_meta_template_lang",
    DEFAULT_SETTINGS.whatsappMetaTemplateLang,
  );
  stmt.run("whatsapp_webhook_url", DEFAULT_SETTINGS.whatsappWebhookUrl);
  stmt.run(
    "whatsapp_webhook_auth_header",
    DEFAULT_SETTINGS.whatsappWebhookAuthHeader,
  );
  stmt.run(
    "whatsapp_webhook_auth_value",
    DEFAULT_SETTINGS.whatsappWebhookAuthValue,
  );
  stmt.run("google_client_id", DEFAULT_SETTINGS.googleClientId);
  stmt.run("google_client_secret", DEFAULT_SETTINGS.googleClientSecret);
  stmt.run("google_redirect_uri", DEFAULT_SETTINGS.googleRedirectUri);
  stmt.run("google_connected_email", DEFAULT_SETTINGS.googleConnectedEmail);
  stmt.run("google_access_token", DEFAULT_SETTINGS.googleAccessToken);
  stmt.run("google_refresh_token", DEFAULT_SETTINGS.googleRefreshToken);
  stmt.run("google_token_expires_at", DEFAULT_SETTINGS.googleTokenExpiresAt);
  stmt.run("google_last_synced_at", DEFAULT_SETTINGS.googleLastSyncedAt);
}

export function getSettings(db = getDb()): AppSettings {
  const rows = db
    .prepare("SELECT key, value FROM app_settings")
    .all() as Array<{ key: string; value: string }>;

  const map = new Map(rows.map((row) => [row.key, row.value]));
  const rawProvider =
    process.env.WHATSAPP_PROVIDER?.trim() ||
    map.get("whatsapp_provider") ||
    DEFAULT_SETTINGS.whatsappProvider;

  const whatsappProvider: WhatsAppProviderType =
    rawProvider === "baileys_qr" ||
    rawProvider === "meta_cloud" ||
    rawProvider === "webhook" ||
    rawProvider === "dry_run"
      ? rawProvider
      : "baileys_qr";

  return {
    currencyCode: map.get("currency_code") ?? DEFAULT_SETTINGS.currencyCode,
    currencySymbol:
      map.get("currency_symbol") ?? DEFAULT_SETTINGS.currencySymbol,
    defaultCountryCode:
      map.get("default_country_code") ?? DEFAULT_SETTINGS.defaultCountryCode,
    userDisplayName:
      map.get("user_display_name") ?? DEFAULT_SETTINGS.userDisplayName,
    whatsappProvider,
    whatsappMetaPhoneNumberId:
      process.env.WHATSAPP_META_PHONE_NUMBER_ID?.trim() ||
      map.get("whatsapp_meta_phone_number_id") ||
      DEFAULT_SETTINGS.whatsappMetaPhoneNumberId,
    whatsappMetaApiVersion:
      process.env.WHATSAPP_META_API_VERSION?.trim() ||
      map.get("whatsapp_meta_api_version") ||
      DEFAULT_SETTINGS.whatsappMetaApiVersion,
    whatsappMetaAccessToken:
      process.env.WHATSAPP_META_ACCESS_TOKEN?.trim() ||
      map.get("whatsapp_meta_access_token") ||
      DEFAULT_SETTINGS.whatsappMetaAccessToken,
    whatsappMetaTemplateName:
      process.env.WHATSAPP_META_TEMPLATE_NAME?.trim() ||
      map.get("whatsapp_meta_template_name") ||
      DEFAULT_SETTINGS.whatsappMetaTemplateName,
    whatsappMetaTemplateLang:
      process.env.WHATSAPP_META_TEMPLATE_LANG?.trim() ||
      map.get("whatsapp_meta_template_lang") ||
      DEFAULT_SETTINGS.whatsappMetaTemplateLang,
    whatsappWebhookUrl:
      process.env.WHATSAPP_WEBHOOK_URL?.trim() ||
      map.get("whatsapp_webhook_url") ||
      DEFAULT_SETTINGS.whatsappWebhookUrl,
    whatsappWebhookAuthHeader:
      process.env.WHATSAPP_WEBHOOK_AUTH_HEADER?.trim() ||
      map.get("whatsapp_webhook_auth_header") ||
      DEFAULT_SETTINGS.whatsappWebhookAuthHeader,
    whatsappWebhookAuthValue:
      process.env.WHATSAPP_WEBHOOK_AUTH_VALUE?.trim() ||
      map.get("whatsapp_webhook_auth_value") ||
      DEFAULT_SETTINGS.whatsappWebhookAuthValue,
    googleClientId:
      process.env.GOOGLE_CLIENT_ID?.trim() ||
      map.get("google_client_id") ||
      DEFAULT_SETTINGS.googleClientId,
    googleClientSecret:
      process.env.GOOGLE_CLIENT_SECRET?.trim() ||
      map.get("google_client_secret") ||
      DEFAULT_SETTINGS.googleClientSecret,
    googleRedirectUri:
      process.env.GOOGLE_REDIRECT_URI?.trim() ||
      map.get("google_redirect_uri") ||
      DEFAULT_SETTINGS.googleRedirectUri,
    googleConnectedEmail:
      map.get("google_connected_email") ?? DEFAULT_SETTINGS.googleConnectedEmail,
    googleAccessToken:
      map.get("google_access_token") ?? DEFAULT_SETTINGS.googleAccessToken,
    googleRefreshToken:
      map.get("google_refresh_token") ?? DEFAULT_SETTINGS.googleRefreshToken,
    googleTokenExpiresAt:
      map.get("google_token_expires_at") ??
      DEFAULT_SETTINGS.googleTokenExpiresAt,
    googleLastSyncedAt:
      map.get("google_last_synced_at") ?? DEFAULT_SETTINGS.googleLastSyncedAt,
  };
}

export function sanitizeSettingsForClient(
  settings: AppSettings,
): ClientSettings {
  return {
    ...settings,
    whatsappMetaAccessToken: "",
    whatsappWebhookAuthValue: "",
    googleClientSecret: "",
    googleAccessToken: "",
    googleRefreshToken: "",
    hasMetaAccessToken: Boolean(settings.whatsappMetaAccessToken),
    hasWebhookAuthValue: Boolean(settings.whatsappWebhookAuthValue),
    hasGoogleClientSecret: Boolean(settings.googleClientSecret),
    googleConnected: Boolean(
      settings.googleRefreshToken || settings.googleAccessToken,
    ),
  };
}

export function updateSettings(
  patch: Partial<AppSettings>,
  db = getDb(),
): AppSettings {
  const stmt = db.prepare(
    "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );

  if (patch.currencyCode !== undefined) {
    stmt.run("currency_code", patch.currencyCode.trim().toUpperCase());
  }
  if (patch.currencySymbol !== undefined) {
    stmt.run("currency_symbol", patch.currencySymbol.trim() || "₹");
  }
  if (patch.defaultCountryCode !== undefined) {
    const trimmed = patch.defaultCountryCode.trim();
    const formatted = trimmed.startsWith("+")
      ? trimmed
      : `+${trimmed.replace(/\D/g, "")}`;
    stmt.run("default_country_code", formatted);
  }
  if (patch.userDisplayName !== undefined) {
    stmt.run("user_display_name", patch.userDisplayName.trim() || "Me");
  }
  if (patch.whatsappProvider !== undefined) {
    const provider: WhatsAppProviderType =
      patch.whatsappProvider === "baileys_qr" ||
      patch.whatsappProvider === "meta_cloud" ||
      patch.whatsappProvider === "webhook" ||
      patch.whatsappProvider === "dry_run"
        ? patch.whatsappProvider
        : "baileys_qr";
    stmt.run("whatsapp_provider", provider);
  }
  if (patch.whatsappMetaPhoneNumberId !== undefined) {
    stmt.run(
      "whatsapp_meta_phone_number_id",
      patch.whatsappMetaPhoneNumberId.trim(),
    );
  }
  if (patch.whatsappMetaApiVersion !== undefined) {
    stmt.run(
      "whatsapp_meta_api_version",
      patch.whatsappMetaApiVersion.trim() || "v22.0",
    );
  }
  if (
    patch.whatsappMetaAccessToken !== undefined &&
    patch.whatsappMetaAccessToken.trim() !== ""
  ) {
    stmt.run(
      "whatsapp_meta_access_token",
      patch.whatsappMetaAccessToken.trim(),
    );
  }
  if (patch.whatsappMetaTemplateName !== undefined) {
    stmt.run(
      "whatsapp_meta_template_name",
      patch.whatsappMetaTemplateName.trim(),
    );
  }
  if (patch.whatsappMetaTemplateLang !== undefined) {
    stmt.run(
      "whatsapp_meta_template_lang",
      patch.whatsappMetaTemplateLang.trim() || "en_US",
    );
  }
  if (patch.whatsappWebhookUrl !== undefined) {
    stmt.run("whatsapp_webhook_url", patch.whatsappWebhookUrl.trim());
  }
  if (patch.whatsappWebhookAuthHeader !== undefined) {
    stmt.run(
      "whatsapp_webhook_auth_header",
      patch.whatsappWebhookAuthHeader.trim() || "Authorization",
    );
  }
  if (
    patch.whatsappWebhookAuthValue !== undefined &&
    patch.whatsappWebhookAuthValue.trim() !== ""
  ) {
    stmt.run(
      "whatsapp_webhook_auth_value",
      patch.whatsappWebhookAuthValue.trim(),
    );
  }
  if (patch.googleClientId !== undefined) {
    stmt.run("google_client_id", patch.googleClientId.trim());
  }
  if (
    patch.googleClientSecret !== undefined &&
    patch.googleClientSecret.trim() !== ""
  ) {
    stmt.run("google_client_secret", patch.googleClientSecret.trim());
  }
  if (patch.googleRedirectUri !== undefined) {
    stmt.run("google_redirect_uri", patch.googleRedirectUri.trim());
  }
  if (patch.googleConnectedEmail !== undefined) {
    stmt.run("google_connected_email", patch.googleConnectedEmail.trim());
  }
  if (patch.googleAccessToken !== undefined) {
    stmt.run("google_access_token", patch.googleAccessToken.trim());
  }
  if (patch.googleRefreshToken !== undefined) {
    stmt.run("google_refresh_token", patch.googleRefreshToken.trim());
  }
  if (patch.googleTokenExpiresAt !== undefined) {
    stmt.run("google_token_expires_at", patch.googleTokenExpiresAt.trim());
  }
  if (patch.googleLastSyncedAt !== undefined) {
    stmt.run("google_last_synced_at", patch.googleLastSyncedAt.trim());
  }

  return getSettings(db);
}

export function clearGoogleAuthSettings(db = getDb()): AppSettings {
  return updateSettings(
    {
      googleConnectedEmail: "",
      googleAccessToken: "",
      googleRefreshToken: "",
      googleTokenExpiresAt: "",
      googleLastSyncedAt: "",
    },
    db,
  );
}

export function listContacts(db = getDb()): ContactRecord[] {
  const rows = db
    .prepare(
      "SELECT id, name, phone, phone_normalized, created_at FROM contacts ORDER BY name COLLATE NOCASE ASC",
    )
    .all() as Array<{
    id: number;
    name: string;
    phone: string;
    phone_normalized: string;
    created_at: string;
  }>;

  return rows.map((row) => ({
    id: Number(row.id),
    name: row.name,
    phone: row.phone,
    phoneNormalized: row.phone_normalized,
    createdAt: row.created_at,
  }));
}

export function upsertContact(
  params: { name: string; phone: string },
  db = getDb(),
): ContactRecord {
  const name = params.name.trim();
  if (!name) {
    throw new Error("Participant name is required.");
  }

  const settings = getSettings(db);
  const normalized = normalizePhoneNumber(
    params.phone,
    settings.defaultCountryCode,
  );

  db.prepare(
    `INSERT INTO contacts (name, phone, phone_normalized)
     VALUES (?, ?, ?)
     ON CONFLICT(phone_normalized) DO UPDATE SET
       name = excluded.name,
       phone = excluded.phone`,
  ).run(name, normalized, normalized);

  const row = db
    .prepare(
      "SELECT id, name, phone, phone_normalized, created_at FROM contacts WHERE phone_normalized = ?",
    )
    .get(normalized) as {
    id: number;
    name: string;
    phone: string;
    phone_normalized: string;
    created_at: string;
  };

  return {
    id: Number(row.id),
    name: row.name,
    phone: row.phone,
    phoneNormalized: row.phone_normalized,
    createdAt: row.created_at,
  };
}

export interface BulkContactImportResult {
  insertedCount: number;
  updatedCount: number;
  preservedCount: number;
  skippedCount: number;
  contacts: ContactRecord[];
}

export function upsertContactsBulk(
  entries: Array<{ name: string; phone: string }>,
  options: { overwriteExisting?: boolean } = {},
  db = getDb(),
): BulkContactImportResult {
  const settings = getSettings(db);
  const overwriteExisting = Boolean(options.overwriteExisting);
  let insertedCount = 0;
  let updatedCount = 0;
  let preservedCount = 0;
  let skippedCount = 0;

  const findStmt = db.prepare(
    "SELECT id, name FROM contacts WHERE phone_normalized = ?",
  );
  const insertStmt = db.prepare(
    "INSERT INTO contacts (name, phone, phone_normalized) VALUES (?, ?, ?)",
  );
  const updateStmt = db.prepare(
    "UPDATE contacts SET name = ?, phone = ? WHERE id = ?",
  );

  db.exec("BEGIN IMMEDIATE");
  try {
    for (const entry of entries) {
      const cleanName = entry.name.trim();
      if (!cleanName) {
        skippedCount += 1;
        continue;
      }

      let normalized: string;
      try {
        normalized = normalizePhoneNumber(
          entry.phone,
          settings.defaultCountryCode,
        );
      } catch {
        skippedCount += 1;
        continue;
      }

      const existing = findStmt.get(normalized) as
        | { id: number; name: string }
        | undefined;
      if (!existing) {
        insertStmt.run(cleanName, normalized, normalized);
        insertedCount += 1;
      } else if (overwriteExisting && existing.name !== cleanName) {
        updateStmt.run(cleanName, normalized, existing.id);
        updatedCount += 1;
      } else {
        preservedCount += 1;
      }
    }

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return {
    insertedCount,
    updatedCount,
    preservedCount,
    skippedCount,
    contacts: listContacts(db),
  };
}

export function updateContact(
  contactId: number,
  params: { name: string; phone: string },
  db = getDb(),
): ContactRecord {
  const name = params.name.trim();
  if (!name) {
    throw new Error("Contact name is required.");
  }

  const existing = db
    .prepare("SELECT id FROM contacts WHERE id = ?")
    .get(contactId) as { id: number } | undefined;
  if (!existing) {
    throw new Error(`Contact #${contactId} not found.`);
  }

  const settings = getSettings(db);
  const normalized = normalizePhoneNumber(
    params.phone,
    settings.defaultCountryCode,
  );

  const duplicate = db
    .prepare("SELECT id FROM contacts WHERE phone_normalized = ? AND id != ?")
    .get(normalized, contactId) as { id: number } | undefined;
  if (duplicate) {
    throw new Error(
      `Another contact already uses phone number ${normalized}.`,
    );
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "UPDATE contacts SET name = ?, phone = ?, phone_normalized = ? WHERE id = ?",
    ).run(name, normalized, normalized, contactId);

    db.prepare(
      "UPDATE transaction_shares SET participant_name = ?, participant_phone = ? WHERE contact_id = ?",
    ).run(name, normalized, contactId);

    db.prepare(
      "UPDATE scheduled_reminders SET recipient_name = ?, recipient_phone = ? WHERE contact_id = ? AND status IN ('scheduled', 'failed')",
    ).run(name, normalized, contactId);

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const updated = db
    .prepare(
      "SELECT id, name, phone, phone_normalized, created_at FROM contacts WHERE id = ?",
    )
    .get(contactId) as {
    id: number;
    name: string;
    phone: string;
    phone_normalized: string;
    created_at: string;
  };

  return {
    id: Number(updated.id),
    name: updated.name,
    phone: updated.phone,
    phoneNormalized: updated.phone_normalized,
    createdAt: updated.created_at,
  };
}

export interface CreateTransactionInput {
  description: string;
  totalAmountPaise: number;
  occurredAt: string;
  section: TransactionSection;
  splitMethod: SplitMethod;
  includePayer: boolean;
  notes?: string;
  participants: SplitParticipantInput[];
}

export function createTransaction(
  input: CreateTransactionInput,
  db = getDb(),
): TransactionRecord {
  const description = input.description.trim();
  if (!description) {
    throw new Error("Transaction description is required.");
  }

  const occurredAt = input.occurredAt.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(occurredAt)) {
    throw new Error(
      "Valid local date and time (YYYY-MM-DDTHH:mm) is required.",
    );
  }
  const occurredDate = occurredAt.slice(0, 10);

  const computed = computeTransactionShares({
    totalAmountPaise: input.totalAmountPaise,
    section: input.section,
    splitMethod: input.splitMethod,
    includePayer: input.includePayer,
    participants: input.participants,
  });

  const settings = getSettings(db);
  const normalizedPhones = new Set<string>();
  const resolvedParticipants = computed.shares.map((share) => {
    const normalized = normalizePhoneNumber(
      share.phone,
      settings.defaultCountryCode,
    );
    if (normalizedPhones.has(normalized)) {
      throw new Error(
        `Duplicate participant phone number (${normalized}) in the same transaction.`,
      );
    }
    normalizedPhones.add(normalized);
    return { ...share, normalizedPhone: normalized };
  });

  db.exec("BEGIN IMMEDIATE");
  try {
    const txResult = db
      .prepare(
        `INSERT INTO transactions (
           description,
           total_amount_paise,
           occurred_at,
           occurred_date,
           section,
           split_method,
           include_payer,
           payer_share_paise,
           notes
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        description,
        computed.totalAmountPaise,
        occurredAt,
        occurredDate,
        input.section,
        input.section === "paid_on_behalf" && input.splitMethod === "equal"
          ? "full_iou"
          : input.splitMethod,
        computed.includePayer ? 1 : 0,
        computed.payerSharePaise,
        (input.notes ?? "").trim(),
      );

    const transactionId = Number(txResult.lastInsertRowid);

    const insertShareStmt = db.prepare(
      `INSERT INTO transaction_shares (
         transaction_id,
         contact_id,
         participant_name,
         participant_phone,
         share_amount_paise,
         share_percent_bps,
         is_paid,
         paid_at
       ) VALUES (?, ?, ?, ?, ?, ?, 0, NULL)`,
    );

    for (const participant of resolvedParticipants) {
      const contact = upsertContact(
        { name: participant.name, phone: participant.normalizedPhone },
        db,
      );
      insertShareStmt.run(
        transactionId,
        contact.id,
        contact.name,
        contact.phone,
        participant.shareAmountPaise,
        participant.sharePercentBps,
      );
    }

    db.exec("COMMIT");
    return getTransactionById(transactionId, db)!;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function getTransactionById(
  transactionId: number,
  db = getDb(),
): TransactionRecord | null {
  const row = db
    .prepare("SELECT * FROM transactions WHERE id = ?")
    .get(transactionId) as Record<string, unknown> | undefined;

  if (!row) return null;
  const shares = getSharesByTransactionIds([transactionId], db);
  return mapTransactionRow(row, shares.get(transactionId) ?? []);
}

export function listTransactions(
  filters?: {
    section?: TransactionSection;
    date?: string;
    status?: "all" | "paid" | "unpaid";
  },
  db = getDb(),
): TransactionRecord[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filters?.section) {
    conditions.push("section = ?");
    params.push(filters.section);
  }
  if (filters?.date) {
    conditions.push("occurred_date = ?");
    params.push(filters.date);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const rows = db
    .prepare(
      `SELECT * FROM transactions ${whereClause} ORDER BY occurred_at DESC, id DESC`,
    )
    .all(...params) as Array<Record<string, unknown>>;

  const ids = rows.map((row) => Number(row.id));
  const sharesByTx = getSharesByTransactionIds(ids, db);

  let mapped = rows.map((row) =>
    mapTransactionRow(row, sharesByTx.get(Number(row.id)) ?? []),
  );

  if (filters?.status === "unpaid") {
    mapped = mapped.filter((tx) => tx.shares.some((share) => !share.isPaid));
  } else if (filters?.status === "paid") {
    mapped = mapped.filter((tx) => tx.shares.every((share) => share.isPaid));
  }

  return mapped;
}

export function updateSharePaidStatus(
  shareId: number,
  isPaid: boolean,
  db = getDb(),
): TransactionShareRecord {
  const paidAt = isPaid ? new Date().toISOString() : null;
  const result = db
    .prepare(
      "UPDATE transaction_shares SET is_paid = ?, paid_at = ? WHERE id = ?",
    )
    .run(isPaid ? 1 : 0, paidAt, shareId);

  if (result.changes === 0) {
    throw new Error(`Share #${shareId} not found.`);
  }

  const row = db
    .prepare("SELECT * FROM transaction_shares WHERE id = ?")
    .get(shareId) as Record<string, unknown>;

  return mapShareRow(row);
}

export function markContactSharesPaid(
  params: { contactId: number; filterDate?: string | null },
  db = getDb(),
): number {
  const paidAt = new Date().toISOString();

  if (!params.filterDate) {
    const res = db
      .prepare(
        "UPDATE transaction_shares SET is_paid = 1, paid_at = ? WHERE contact_id = ? AND is_paid = 0",
      )
      .run(paidAt, params.contactId);
    return Number(res.changes);
  }

  const res = db
    .prepare(
      `UPDATE transaction_shares
       SET is_paid = 1, paid_at = ?
       WHERE contact_id = ?
         AND is_paid = 0
         AND transaction_id IN (SELECT id FROM transactions WHERE occurred_date = ?)`,
    )
    .run(paidAt, params.contactId, params.filterDate);
  return Number(res.changes);
}

export function deleteTransaction(transactionId: number, db = getDb()): void {
  const result = db
    .prepare("DELETE FROM transactions WHERE id = ?")
    .run(transactionId);
  if (result.changes === 0) {
    throw new Error(`Transaction #${transactionId} not found.`);
  }
}

export function insertReminderLog(
  entry: {
    targetDate: string;
    contactId: number | null;
    recipientName: string;
    recipientPhone: string;
    totalOwedPaise: number;
    messageText: string;
    mode: ReminderMode;
    status: ReminderStatus;
    externalMessageId?: string | null;
    errorMessage?: string | null;
  },
  db = getDb(),
): ReminderLogRecord {
  const res = db
    .prepare(
      `INSERT INTO reminder_logs (
         target_date,
         contact_id,
         recipient_name,
         recipient_phone,
         total_owed_paise,
         message_text,
         mode,
         status,
         external_message_id,
         error_message
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      entry.targetDate,
      entry.contactId,
      entry.recipientName,
      entry.recipientPhone,
      entry.totalOwedPaise,
      entry.messageText,
      entry.mode,
      entry.status,
      entry.externalMessageId ?? null,
      entry.errorMessage ?? null,
    );

  const row = db
    .prepare("SELECT * FROM reminder_logs WHERE id = ?")
    .get(Number(res.lastInsertRowid)) as Record<string, unknown>;

  return mapReminderLogRow(row);
}

export function listReminderLogs(limit = 30, db = getDb()): ReminderLogRecord[] {
  const rows = db
    .prepare("SELECT * FROM reminder_logs ORDER BY id DESC LIMIT ?")
    .all(limit) as Array<Record<string, unknown>>;

  return rows.map(mapReminderLogRow);
}

export function createScheduledReminder(
  entry: {
    contactId: number | null;
    recipientName: string;
    recipientPhone: string;
    totalOwedPaise: number;
    messageText: string;
    scheduledAt: string;
    deliveryChannel?: DeliveryChannel;
  },
  db = getDb(),
): ScheduledReminderRecord {
  const scheduledAt = entry.scheduledAt.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(scheduledAt)) {
    throw new Error(
      "Valid schedule date and time (YYYY-MM-DDTHH:mm) is required.",
    );
  }

  const channel: DeliveryChannel =
    entry.deliveryChannel === "manual" ? "manual" : "whatsapp";

  const res = db
    .prepare(
      `INSERT INTO scheduled_reminders (
         contact_id,
         recipient_name,
         recipient_phone,
         total_owed_paise,
         message_text,
         scheduled_at,
         delivery_channel,
         status,
         error_message,
         sent_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled', NULL, NULL)`,
    )
    .run(
      entry.contactId,
      entry.recipientName.trim(),
      entry.recipientPhone.trim(),
      entry.totalOwedPaise,
      entry.messageText.trim(),
      scheduledAt,
      channel,
    );

  const row = db
    .prepare("SELECT * FROM scheduled_reminders WHERE id = ?")
    .get(Number(res.lastInsertRowid)) as Record<string, unknown>;

  return mapScheduledReminderRow(row);
}

export function listScheduledReminders(
  db = getDb(),
): ScheduledReminderRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM scheduled_reminders
       ORDER BY
         CASE status
           WHEN 'processing' THEN 0
           WHEN 'scheduled' THEN 1
           WHEN 'failed' THEN 2
           WHEN 'sent' THEN 3
           ELSE 4
         END ASC,
         scheduled_at ASC,
         id DESC
       LIMIT 50`,
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map(mapScheduledReminderRow);
}

export function claimDueWhatsAppReminders(
  currentLocalDateTime: string,
  db = getDb(),
): ScheduledReminderRecord[] {
  db.exec("BEGIN IMMEDIATE");
  try {
    const dueRows = db
      .prepare(
        `SELECT * FROM scheduled_reminders
         WHERE delivery_channel = 'whatsapp'
           AND status = 'scheduled'
           AND scheduled_at <= ?
         ORDER BY scheduled_at ASC, id ASC`,
      )
      .all(currentLocalDateTime) as Array<Record<string, unknown>>;

    if (dueRows.length === 0) {
      db.exec("COMMIT");
      return [];
    }

    const markProcessing = db.prepare(
      "UPDATE scheduled_reminders SET status = 'processing', error_message = NULL WHERE id = ? AND status = 'scheduled'",
    );

    const claimed: ScheduledReminderRecord[] = [];
    for (const row of dueRows) {
      const id = Number(row.id);
      const res = markProcessing.run(id);
      if (res.changes > 0) {
        claimed.push(mapScheduledReminderRow({ ...row, status: "processing" }));
      }
    }

    db.exec("COMMIT");
    return claimed;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function updateScheduledReminder(
  id: number,
  patch: {
    status?: ScheduledReminderStatus;
    scheduledAt?: string;
    deliveryChannel?: DeliveryChannel;
    errorMessage?: string | null;
  },
  db = getDb(),
): ScheduledReminderRecord {
  const existing = db
    .prepare("SELECT * FROM scheduled_reminders WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;

  if (!existing) {
    throw new Error(`Scheduled reminder #${id} not found.`);
  }

  const nextStatus =
    patch.status ?? (existing.status as ScheduledReminderStatus);
  const nextScheduledAt = patch.scheduledAt
    ? patch.scheduledAt.trim()
    : String(existing.scheduled_at);
  const nextChannel =
    patch.deliveryChannel ?? (existing.delivery_channel as DeliveryChannel);

  if (
    patch.scheduledAt &&
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(nextScheduledAt)
  ) {
    throw new Error(
      "Valid schedule date and time (YYYY-MM-DDTHH:mm) is required.",
    );
  }

  const sentAt =
    nextStatus === "sent"
      ? new Date().toISOString()
      : (existing.sent_at as string | null);

  const errorMessage =
    patch.errorMessage !== undefined
      ? patch.errorMessage
      : nextStatus === "sent" || nextStatus === "scheduled"
        ? null
        : (existing.error_message as string | null);

  db.prepare(
    `UPDATE scheduled_reminders
     SET status = ?, scheduled_at = ?, delivery_channel = ?, error_message = ?, sent_at = ?
     WHERE id = ?`,
  ).run(nextStatus, nextScheduledAt, nextChannel, errorMessage, sentAt, id);

  const updated = db
    .prepare("SELECT * FROM scheduled_reminders WHERE id = ?")
    .get(id) as Record<string, unknown>;

  return mapScheduledReminderRow(updated);
}

function getSharesByTransactionIds(
  transactionIds: number[],
  db: DatabaseSync,
): Map<number, TransactionShareRecord[]> {
  const result = new Map<number, TransactionShareRecord[]>();
  if (transactionIds.length === 0) return result;

  const placeholders = transactionIds.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT * FROM transaction_shares
       WHERE transaction_id IN (${placeholders})
       ORDER BY id ASC`,
    )
    .all(...transactionIds) as Array<Record<string, unknown>>;

  for (const row of rows) {
    const share = mapShareRow(row);
    const list = result.get(share.transactionId) ?? [];
    list.push(share);
    result.set(share.transactionId, list);
  }
  return result;
}

function mapTransactionRow(
  row: Record<string, unknown>,
  shares: TransactionShareRecord[],
): TransactionRecord {
  return {
    id: Number(row.id),
    description: String(row.description),
    totalAmountPaise: Number(row.total_amount_paise),
    occurredAt: String(row.occurred_at),
    occurredDate: String(row.occurred_date),
    section: row.section as TransactionSection,
    splitMethod: row.split_method as SplitMethod,
    includePayer: Number(row.include_payer) === 1,
    payerSharePaise: Number(row.payer_share_paise),
    notes: String(row.notes ?? ""),
    createdAt: String(row.created_at),
    shares,
  };
}

function mapShareRow(row: Record<string, unknown>): TransactionShareRecord {
  return {
    id: Number(row.id),
    transactionId: Number(row.transaction_id),
    contactId: Number(row.contact_id),
    participantName: String(row.participant_name),
    participantPhone: String(row.participant_phone),
    shareAmountPaise: Number(row.share_amount_paise),
    sharePercentBps:
      row.share_percent_bps === null || row.share_percent_bps === undefined
        ? null
        : Number(row.share_percent_bps),
    isPaid: Number(row.is_paid) === 1,
    paidAt: row.paid_at ? String(row.paid_at) : null,
  };
}

function mapReminderLogRow(row: Record<string, unknown>): ReminderLogRecord {
  return {
    id: Number(row.id),
    targetDate: String(row.target_date),
    contactId: row.contact_id === null ? null : Number(row.contact_id),
    recipientName: String(row.recipient_name),
    recipientPhone: String(row.recipient_phone),
    totalOwedPaise: Number(row.total_owed_paise),
    messageText: String(row.message_text),
    mode: row.mode as ReminderMode,
    status: row.status as ReminderStatus,
    externalMessageId: row.external_message_id
      ? String(row.external_message_id)
      : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdAt: String(row.created_at),
  };
}

function mapScheduledReminderRow(
  row: Record<string, unknown>,
): ScheduledReminderRecord {
  return {
    id: Number(row.id),
    contactId: row.contact_id === null ? null : Number(row.contact_id),
    recipientName: String(row.recipient_name),
    recipientPhone: String(row.recipient_phone),
    totalOwedPaise: Number(row.total_owed_paise),
    messageText: String(row.message_text),
    scheduledAt: String(row.scheduled_at),
    deliveryChannel: (row.delivery_channel as DeliveryChannel) ?? "whatsapp",
    status: row.status as ScheduledReminderStatus,
    errorMessage: row.error_message ? String(row.error_message) : null,
    sentAt: row.sent_at ? String(row.sent_at) : null,
    createdAt: String(row.created_at),
  };
}
