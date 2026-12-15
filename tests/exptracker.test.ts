import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { parseAmountToPaise } from "../src/lib/currency.ts";
import {
  createScheduledReminder,
  createTransaction,
  deleteTransaction,
  getDb,
  getSettings,
  insertReminderLog,
  listReminderLogs,
  listScheduledReminders,
  markContactSharesPaid,
  resetDbForTests,
  updateContact,
  updateScheduledReminder,
  updateSettings,
  updateSharePaidStatus,
} from "../src/lib/db.ts";
import { normalizePhoneNumber } from "../src/lib/phone.ts";
import { getRemindersSummary } from "../src/lib/reminders.ts";
import { computeTransactionShares } from "../src/lib/splits.ts";

function useTempDb(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exptracker-test-"));
  const dbPath = path.join(dir, "test.db");
  process.env.EXPTRACKER_DB_PATH = dbPath;
  resetDbForTests();
  return dir;
}

const tempDirs: string[] = [];

afterEach(() => {
  resetDbForTests();
  delete process.env.EXPTRACKER_DB_PATH;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("phone normalization", () => {
  it("normalizes 10-digit Indian numbers to +91", () => {
    assert.equal(normalizePhoneNumber("9876543210", "+91"), "+919876543210");
    assert.equal(
      normalizePhoneNumber("09876 543 210", "+91"),
      "+919876543210",
    );
  });

  it("preserves explicit international E.164 prefixes", () => {
    assert.equal(
      normalizePhoneNumber("+1 (415) 555-0199", "+91"),
      "+14155550199",
    );
  });

  it("rejects empty or invalid numbers", () => {
    assert.throws(() => normalizePhoneNumber("", "+91"));
    assert.throws(() => normalizePhoneNumber("123", "+91"));
  });
});

describe("split calculations", () => {
  it("splits equal bills without losing paise on remainders", () => {
    const res = computeTransactionShares({
      totalAmountPaise: 10000,
      section: "standard_split",
      splitMethod: "equal",
      includePayer: true,
      participants: [
        { name: "Rahul", phone: "9876543210" },
        { name: "Priya", phone: "9876543211" },
      ],
    });

    const sum =
      res.payerSharePaise +
      res.shares.reduce((acc, s) => acc + s.shareAmountPaise, 0);
    assert.equal(sum, 10000);
    assert.equal(res.payerSharePaise, 3334);
    assert.equal(res.shares[0].shareAmountPaise, 3333);
    assert.equal(res.shares[1].shareAmountPaise, 3333);
  });

  it("supports custom amounts and percentages", () => {
    const custom = computeTransactionShares({
      totalAmountPaise: parseAmountToPaise("1000"),
      section: "standard_split",
      splitMethod: "custom_amount",
      includePayer: true,
      participants: [
        { name: "Rahul", phone: "9876543210", customAmount: 350 },
        { name: "Priya", phone: "9876543211", customAmount: 250 },
      ],
    });
    assert.equal(custom.payerSharePaise, 40000);

    const pct = computeTransactionShares({
      totalAmountPaise: 10000,
      section: "standard_split",
      splitMethod: "percentage",
      includePayer: false,
      participants: [
        { name: "Rahul", phone: "9876543210", percentage: 60 },
        { name: "Priya", phone: "9876543211", percentage: 40 },
      ],
    });
    assert.equal(pct.payerSharePaise, 0);
    assert.equal(pct.shares[0].shareAmountPaise, 6000);
    assert.equal(pct.shares[1].shareAmountPaise, 4000);
  });

  it("enforces 0% payer share on Paid on Behalf IOUs", () => {
    const res = computeTransactionShares({
      totalAmountPaise: 55000,
      section: "paid_on_behalf",
      splitMethod: "equal",
      includePayer: true,
      participants: [{ name: "Rahul", phone: "9876543210" }],
    });
    assert.equal(res.includePayer, false);
    assert.equal(res.payerSharePaise, 0);
    assert.equal(res.shares[0].shareAmountPaise, 55000);
  });
});

describe("SQLite ledger, immediate/scheduled reminders & logs", () => {
  it("aggregates unpaid balances across both sections, supports Send Now and Date/Time scheduling, and updates on paid toggles", () => {
    const dir = useTempDb();
    tempDirs.push(dir);
    const db = getDb();

    const initialSettings = getSettings(db);
    assert.equal(initialSettings.currencyCode, "INR");
    assert.equal(initialSettings.defaultCountryCode, "+91");

    const updatedSettings = updateSettings({ userDisplayName: "Auxalus" }, db);
    assert.equal(updatedSettings.userDisplayName, "Auxalus");

    // Standard Split on Dec 15: ₹900 dinner across Me + Rahul + Priya = ₹300 each
    const tx1 = createTransaction(
      {
        description: "Team Lunch",
        totalAmountPaise: 90000,
        occurredAt: "2026-12-15T13:30",
        section: "standard_split",
        splitMethod: "equal",
        includePayer: true,
        participants: [
          { name: "Rahul", phone: "9876543210" },
          { name: "Priya", phone: "9876543211" },
        ],
      },
      db,
    );

    // Paid on Behalf on Dec 16: ₹250 cab covered 100% for Rahul
    const tx2 = createTransaction(
      {
        description: "Cab Ride",
        totalAmountPaise: 25000,
        occurredAt: "2026-12-16T00:15",
        section: "paid_on_behalf",
        splitMethod: "full_iou",
        includePayer: false,
        participants: [{ name: "Rahul", phone: "9876543210" }],
      },
      db,
    );

    // All unpaid balances across dates & sections
    const summaryAll = getRemindersSummary({}, db);
    assert.equal(summaryAll.contacts.length, 2);
    assert.equal(summaryAll.grandTotalPendingPaise, 85000);

    const rahulSummary = summaryAll.contacts.find((c) => c.name === "Rahul")!;
    assert.equal(rahulSummary.totalPendingPaise, 55000);
    assert.equal(rahulSummary.items.length, 2);
    assert.match(rahulSummary.draftMessage, /Team Lunch \(Split\) — ₹300\.00/);
    assert.match(
      rahulSummary.draftMessage,
      /Cab Ride \(Paid on behalf\) — ₹250\.00/,
    );
    assert.match(rahulSummary.draftMessage, /Total pending: ₹550\.00/);

    // Date-filtered summary works when explicitly chosen
    const summaryDec15 = getRemindersSummary({ filterDate: "2026-12-15" }, db);
    assert.equal(summaryDec15.grandTotalPendingPaise, 60000);

    // Schedule reminder for specific Date & Time
    const scheduled = createScheduledReminder(
      {
        contactId: rahulSummary.contactId,
        recipientName: rahulSummary.name,
        recipientPhone: rahulSummary.phone,
        totalOwedPaise: rahulSummary.totalPendingPaise,
        messageText: rahulSummary.draftMessage,
        scheduledAt: "2026-12-16T10:30",
      },
      db,
    );
    assert.equal(scheduled.status, "scheduled");
    assert.equal(scheduled.scheduledAt, "2026-12-16T10:30");
    assert.equal(listScheduledReminders(db).length, 1);

    const sentScheduled = updateScheduledReminder(
      scheduled.id,
      { status: "sent" },
      db,
    );
    assert.equal(sentScheduled.status, "sent");
    assert.ok(sentScheduled.sentAt);

    // Send Now / direct reminder logging
    const logEntry = insertReminderLog(
      {
        targetDate: "2026-12-16",
        contactId: rahulSummary.contactId,
        recipientName: rahulSummary.name,
        recipientPhone: rahulSummary.phone,
        totalOwedPaise: rahulSummary.totalPendingPaise,
        messageText: rahulSummary.draftMessage,
        mode: "deep_link",
        status: "sent",
      },
      db,
    );
    assert.equal(logEntry.status, "sent");
    assert.equal(listReminderLogs(10, db).length, 1);

    // Mark Priya's lunch share as Paid in real time
    const priyaShare = tx1.shares.find((s) => s.participantName === "Priya")!;
    updateSharePaidStatus(priyaShare.id, true, db);

    const summaryAfterToggle = getRemindersSummary({}, db);
    assert.equal(summaryAfterToggle.contacts.length, 1);
    assert.equal(summaryAfterToggle.grandTotalPendingPaise, 55000);

    // Settle all of Rahul's shares
    const settled = markContactSharesPaid(
      { contactId: rahulSummary.contactId },
      db,
    );
    assert.equal(settled, 2);

    const summarySettled = getRemindersSummary({}, db);
    assert.equal(summarySettled.contacts.length, 0);

    deleteTransaction(tx2.id, db);
  });

  it("updates contact name/phone across shares and pending reminders and rejects duplicate phones", () => {
    const dir = useTempDb();
    tempDirs.push(dir);
    const db = getDb();

    createTransaction(
      {
        description: "Lunch Meals",
        totalAmountPaise: 100000,
        occurredAt: "2026-12-16T12:00",
        section: "standard_split",
        splitMethod: "equal",
        includePayer: false,
        participants: [
          { name: "Rahul", phone: "9876543210" },
          { name: "Priya", phone: "9876543211" },
        ],
      },
      db,
    );

    const before = getRemindersSummary({}, db);
    const rahul = before.contacts.find((c) => c.name === "Rahul")!;
    assert.equal(rahul.phone, "+919876543210");

    createScheduledReminder(
      {
        contactId: rahul.contactId,
        recipientName: rahul.name,
        recipientPhone: rahul.phone,
        totalOwedPaise: rahul.totalPendingPaise,
        messageText: rahul.draftMessage,
        scheduledAt: "2026-12-16T18:00",
      },
      db,
    );

    assert.throws(
      () =>
        updateContact(
          rahul.contactId,
          { name: "Rahul", phone: "9876543211" },
          db,
        ),
      /already/i,
    );

    const updated = updateContact(
      rahul.contactId,
      { name: "Rahul Sharma", phone: "9876500000" },
      db,
    );
    assert.equal(updated.name, "Rahul Sharma");
    assert.equal(updated.phone, "+919876500000");

    const after = getRemindersSummary({}, db);
    const rahulAfter = after.contacts.find(
      (c) => c.contactId === rahul.contactId,
    )!;
    assert.equal(rahulAfter.name, "Rahul Sharma");
    assert.equal(rahulAfter.phone, "+919876500000");

    const scheduledAfter = listScheduledReminders(db);
    assert.equal(scheduledAfter.length, 1);
    assert.equal(scheduledAfter[0].recipientName, "Rahul Sharma");
    assert.equal(scheduledAfter[0].recipientPhone, "+919876500000");
  });
});
