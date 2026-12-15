import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { normalizePhoneNumber } from "./phone.ts";
import { computeTransactionShares, type SplitParticipantInput } from "./splits.ts";
import type {
  AppSettings,
  ContactRecord,
  ReminderLogRecord,
  ReminderMode,
  ReminderStatus,
  SplitMethod,
  TransactionRecord,
  TransactionSection,
  TransactionShareRecord,
} from "./types.ts";

const DEFAULT_SETTINGS: AppSettings = {
  currencyCode: "INR",
  currencySymbol: "₹",
  defaultCountryCode: "+91",
  userDisplayName: "Me",
};

const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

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
  mode TEXT NOT NULL CHECK (mode IN ('clipboard', 'deep_link', 'sms_uri')),
  status TEXT NOT NULL CHECK (status IN ('copied', 'sent', 'skipped')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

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

function seedDefaultSettings(db: DatabaseSync): void {
  const stmt = db.prepare(
    "INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)",
  );
  stmt.run("currency_code", DEFAULT_SETTINGS.currencyCode);
  stmt.run("currency_symbol", DEFAULT_SETTINGS.currencySymbol);
  stmt.run("default_country_code", DEFAULT_SETTINGS.defaultCountryCode);
  stmt.run("user_display_name", DEFAULT_SETTINGS.userDisplayName);
}

export function getSettings(db = getDb()): AppSettings {
  const rows = db
    .prepare("SELECT key, value FROM app_settings")
    .all() as Array<{ key: string; value: string }>;

  const map = new Map(rows.map((row) => [row.key, row.value]));
  return {
    currencyCode: map.get("currency_code") ?? DEFAULT_SETTINGS.currencyCode,
    currencySymbol:
      map.get("currency_symbol") ?? DEFAULT_SETTINGS.currencySymbol,
    defaultCountryCode:
      map.get("default_country_code") ?? DEFAULT_SETTINGS.defaultCountryCode,
    userDisplayName:
      map.get("user_display_name") ?? DEFAULT_SETTINGS.userDisplayName,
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

  return getSettings(db);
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
  params: { contactId: number; targetDate?: string; includePrevious?: boolean },
  db = getDb(),
): number {
  const paidAt = new Date().toISOString();

  if (!params.targetDate || params.includePrevious) {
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
    .run(paidAt, params.contactId, params.targetDate);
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
         status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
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
    createdAt: String(row.created_at),
  };
}
