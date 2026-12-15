import type { DatabaseSync } from "node:sqlite";

import { formatPaise } from "./currency.ts";
import { getDb, getSettings } from "./db.ts";
import type {
  ContactReminderSummary,
  ReminderItemSummary,
  RemindersSummaryResponse,
  TransactionSection,
} from "./types.ts";

/**
 * Returns today's calendar date in local wall-clock time (YYYY-MM-DD).
 */
export function getLocalTodayDateString(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getLocalNowDateTimeInput(now = new Date()): string {
  const date = getLocalTodayDateString(now);
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  return `${date}T${hours}:${minutes}`;
}

function formatReadableDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (!year || !month || !day) return isoDate;
  const date = new Date(year, month - 1, day);
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

/**
 * Formats an itemized payment reminder message for Google Messages.
 */
export function formatReminderMessage(params: {
  recipientName: string;
  filterDate: string | null;
  items: ReminderItemSummary[];
  totalPendingPaise: number;
  currencyCode: string;
  currencySymbol: string;
}): string {
  const firstName = params.recipientName.trim().split(/\s+/)[0] || "there";
  const scopeText = params.filterDate
    ? `for ${formatReadableDate(params.filterDate)}`
    : "across pending expenses";

  const lines = params.items.map((item) => {
    const tag =
      item.section === "paid_on_behalf" ? "Paid on behalf" : "Split";
    const amount = formatPaise(
      item.amountPaise,
      params.currencyCode,
      params.currencySymbol,
    );
    return `• ${item.description} (${tag}) — ${amount}`;
  });

  const totalFormatted = formatPaise(
    params.totalPendingPaise,
    params.currencyCode,
    params.currencySymbol,
  );

  return [
    `Hi ${firstName}, here's your Exptracker balance summary ${scopeText}:`,
    "",
    ...lines,
    "",
    `Total pending: ${totalFormatted}`,
    "Please settle when convenient. Thanks!",
  ].join("\n");
}

/**
 * Aggregates unpaid shares per contact across both Standard Split and Paid on Behalf sections.
 * When filterDate is null/empty, includes all unpaid balances regardless of date.
 */
export function getRemindersSummary(
  options?: {
    filterDate?: string | null;
    contactIds?: number[];
  },
  db: DatabaseSync = getDb(),
): RemindersSummaryResponse {
  const filterDate = options?.filterDate?.trim() || null;
  const settings = getSettings(db);

  const query = filterDate
    ? `SELECT
         ts.id AS share_id,
         ts.transaction_id,
         ts.contact_id,
         c.name AS contact_name,
         c.phone AS contact_phone,
         ts.share_amount_paise,
         t.description,
         t.occurred_at,
         t.section
       FROM transaction_shares ts
       INNER JOIN transactions t ON t.id = ts.transaction_id
       INNER JOIN contacts c ON c.id = ts.contact_id
       WHERE ts.is_paid = 0 AND t.occurred_date = ?
       ORDER BY c.name COLLATE NOCASE ASC, t.occurred_at ASC, ts.id ASC`
    : `SELECT
         ts.id AS share_id,
         ts.transaction_id,
         ts.contact_id,
         c.name AS contact_name,
         c.phone AS contact_phone,
         ts.share_amount_paise,
         t.description,
         t.occurred_at,
         t.section
       FROM transaction_shares ts
       INNER JOIN transactions t ON t.id = ts.transaction_id
       INNER JOIN contacts c ON c.id = ts.contact_id
       WHERE ts.is_paid = 0
       ORDER BY c.name COLLATE NOCASE ASC, t.occurred_at ASC, ts.id ASC`;

  const rows = (filterDate
    ? db.prepare(query).all(filterDate)
    : db.prepare(query).all()) as Array<{
    share_id: number;
    transaction_id: number;
    contact_id: number;
    contact_name: string;
    contact_phone: string;
    share_amount_paise: number;
    description: string;
    occurred_at: string;
    section: TransactionSection;
  }>;

  const filterSet =
    options?.contactIds && options.contactIds.length > 0
      ? new Set(options.contactIds)
      : null;

  const grouped = new Map<
    number,
    {
      contactId: number;
      name: string;
      phone: string;
      totalPendingPaise: number;
      items: ReminderItemSummary[];
    }
  >();

  for (const row of rows) {
    const contactId = Number(row.contact_id);
    if (filterSet && !filterSet.has(contactId)) continue;

    let entry = grouped.get(contactId);
    if (!entry) {
      entry = {
        contactId,
        name: row.contact_name,
        phone: row.contact_phone,
        totalPendingPaise: 0,
        items: [],
      };
      grouped.set(contactId, entry);
    }

    const amountPaise = Number(row.share_amount_paise);
    entry.totalPendingPaise += amountPaise;
    entry.items.push({
      shareId: Number(row.share_id),
      transactionId: Number(row.transaction_id),
      description: row.description,
      occurredAt: row.occurred_at,
      section: row.section,
      amountPaise,
    });
  }

  const contacts: ContactReminderSummary[] = Array.from(grouped.values()).map(
    (entry) => ({
      contactId: entry.contactId,
      name: entry.name,
      phone: entry.phone,
      totalPendingPaise: entry.totalPendingPaise,
      items: entry.items,
      draftMessage: formatReminderMessage({
        recipientName: entry.name,
        filterDate,
        items: entry.items,
        totalPendingPaise: entry.totalPendingPaise,
        currencyCode: settings.currencyCode,
        currencySymbol: settings.currencySymbol,
      }),
    }),
  );

  const grandTotalPendingPaise = contacts.reduce(
    (sum, c) => sum + c.totalPendingPaise,
    0,
  );

  return {
    filterDate,
    grandTotalPendingPaise,
    contacts,
  };
}
