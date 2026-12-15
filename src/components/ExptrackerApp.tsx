"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

import { formatPaise } from "@/lib/currency";
import type {
  AppSettings,
  ContactRecord,
  ReminderLogRecord,
  RemindersSummaryResponse,
  ScheduledReminderRecord,
  TransactionRecord,
} from "@/lib/types";
import { RemindersPanel } from "./RemindersPanel";
import { SettingsPanel } from "./SettingsPanel";
import { TransactionForm } from "./TransactionForm";
import { TransactionList } from "./TransactionList";

type TabId = "standard_split" | "paid_on_behalf" | "reminders" | "settings";

interface ExptrackerAppProps {
  initialTransactions: TransactionRecord[];
  initialContacts: ContactRecord[];
  initialRemindersSummary: RemindersSummaryResponse;
  initialReminderLogs: ReminderLogRecord[];
  initialScheduledReminders: ScheduledReminderRecord[];
  initialSettings: AppSettings;
  initialTodayDate: string;
  initialNowDateTime: string;
}

const TAB_DEFS: Array<{ id: TabId; label: string; titlePrefix: string }> = [
  {
    id: "standard_split",
    label: "Standard Expense Splitter",
    titlePrefix: "Standard Splits",
  },
  {
    id: "paid_on_behalf",
    label: "Paid on Behalf (IOU)",
    titlePrefix: "Paid on Behalf IOUs",
  },
  {
    id: "reminders",
    label: "Payment Reminders & Messages",
    titlePrefix: "Payment Reminders",
  },
  {
    id: "settings",
    label: "Settings & Docker",
    titlePrefix: "Settings",
  },
];

export function ExptrackerApp({
  initialTransactions,
  initialContacts,
  initialRemindersSummary,
  initialReminderLogs,
  initialScheduledReminders,
  initialSettings,
  initialTodayDate,
  initialNowDateTime,
}: ExptrackerAppProps) {
  const tabBaseId = useId();
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    standard_split: null,
    paid_on_behalf: null,
    reminders: null,
    settings: null,
  });

  const [activeTab, setActiveTab] = useState<TabId>("standard_split");
  const [transactions, setTransactions] =
    useState<TransactionRecord[]>(initialTransactions);
  const [contacts, setContacts] = useState<ContactRecord[]>(initialContacts);
  const [remindersSummary, setRemindersSummary] =
    useState<RemindersSummaryResponse>(initialRemindersSummary);
  const [reminderLogs, setReminderLogs] =
    useState<ReminderLogRecord[]>(initialReminderLogs);
  const [scheduledReminders, setScheduledReminders] = useState<
    ScheduledReminderRecord[]
  >(initialScheduledReminders);
  const [settings, setSettings] = useState<AppSettings>(initialSettings);
  const [statusBanner, setStatusBanner] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);
  const [themePref, setThemePref] = useState<"system" | "light" | "dark">(
    "system",
  );

  // Sync SPA page title with active tab
  useEffect(() => {
    const def = TAB_DEFS.find((t) => t.id === activeTab);
    if (def) {
      document.title = `${def.titlePrefix} | Exptracker`;
    }
  }, [activeTab]);

  // Apply explicit dark/light override on <html>
  useEffect(() => {
    if (themePref === "system") {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = themePref;
    }
  }, [themePref]);

  const metrics = useMemo(() => {
    let standardUnpaidPaise = 0;
    let iouUnpaidPaise = 0;
    let standardUnpaidCount = 0;
    let iouUnpaidCount = 0;

    for (const tx of transactions) {
      for (const share of tx.shares) {
        if (!share.isPaid) {
          if (tx.section === "standard_split") {
            standardUnpaidPaise += share.shareAmountPaise;
            standardUnpaidCount += 1;
          } else {
            iouUnpaidPaise += share.shareAmountPaise;
            iouUnpaidCount += 1;
          }
        }
      }
    }

    const activeScheduledCount = scheduledReminders.filter(
      (s) => s.status === "scheduled",
    ).length;

    return {
      standardUnpaidPaise,
      iouUnpaidPaise,
      totalUnpaidPaise: standardUnpaidPaise + iouUnpaidPaise,
      standardUnpaidCount,
      iouUnpaidCount,
      activeScheduledCount,
    };
  }, [transactions, scheduledReminders]);

  function announce(text: string, isError = false) {
    setStatusBanner({ text, isError });
  }

  async function refreshAll(filterDate = remindersSummary.filterDate) {
    const query = filterDate
      ? `?date=${encodeURIComponent(filterDate)}`
      : "";
    const [txRes, contactsRes, remindersRes] = await Promise.all([
      fetch("/api/transactions", { cache: "no-store" }),
      fetch("/api/contacts", { cache: "no-store" }),
      fetch(`/api/reminders${query}`, { cache: "no-store" }),
    ]);

    if (txRes.ok) {
      const data = (await txRes.json()) as { transactions: TransactionRecord[] };
      setTransactions(data.transactions);
    }
    if (contactsRes.ok) {
      const data = (await contactsRes.json()) as { contacts: ContactRecord[] };
      setContacts(data.contacts);
    }
    if (remindersRes.ok) {
      const data = (await remindersRes.json()) as {
        summary: RemindersSummaryResponse;
        logs: ReminderLogRecord[];
        scheduled: ScheduledReminderRecord[];
      };
      setRemindersSummary(data.summary);
      setReminderLogs(data.logs);
      setScheduledReminders(data.scheduled);
    }
  }

  async function handleTransactionCreated(tx: TransactionRecord) {
    setTransactions((prev) => [tx, ...prev]);
    await refreshAll();
  }

  async function handleToggleSharePaid(shareId: number, nextIsPaid: boolean) {
    const response = await fetch(`/api/shares/${shareId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isPaid: nextIsPaid }),
    });
    const payload = (await response.json()) as { error?: string };
    if (!response.ok) {
      announce(payload.error ?? "Failed to update payment status.", true);
      return;
    }

    await refreshAll();
    announce(
      nextIsPaid
        ? "Marked participant share as paid."
        : "Marked participant share as unpaid.",
    );
  }

  async function handleDeleteTransaction(transactionId: number) {
    const response = await fetch(`/api/transactions/${transactionId}`, {
      method: "DELETE",
    });
    if (!response.ok) {
      const payload = (await response.json()) as { error?: string };
      announce(payload.error ?? "Failed to delete transaction.", true);
      return;
    }

    await refreshAll();
    announce("Transaction deleted.");
  }

  async function handleChangeFilterDate(filterDate: string | null) {
    await refreshAll(filterDate);
  }

  async function handleSettleContact(contactId: number) {
    const response = await fetch(`/api/contacts/${contactId}/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filterDate: remindersSummary.filterDate,
      }),
    });
    const payload = (await response.json()) as {
      settledCount?: number;
      error?: string;
    };

    if (!response.ok) {
      announce(payload.error ?? "Failed to settle contact balances.", true);
      return;
    }

    await refreshAll();
    announce(`Marked ${payload.settledCount ?? 0} share(s) as paid.`);
  }

  async function handleSaveSettings(patch: Partial<AppSettings>) {
    const response = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const payload = (await response.json()) as {
      settings?: AppSettings;
      error?: string;
    };
    if (!response.ok || !payload.settings) {
      announce(payload.error ?? "Failed to update settings.", true);
      return;
    }

    setSettings(payload.settings);
    await refreshAll();
    announce("Settings saved to local SQLite database.");
  }

  function handleTabKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % TAB_DEFS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + TAB_DEFS.length) % TAB_DEFS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = TAB_DEFS.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const targetTab = TAB_DEFS[nextIndex].id;
      setActiveTab(targetTab);
      tabRefs.current[targetTab]?.focus();
    }
  }

  function cycleTheme() {
    setThemePref((prev) =>
      prev === "system" ? "dark" : prev === "dark" ? "light" : "system",
    );
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-block">
          <div className="brand-mark" aria-hidden="true">
            {settings.currencySymbol}
          </div>
          <div>
            <h1 className="brand-title">Exptracker</h1>
            <p className="brand-subtitle">
              Daily expense splits, Paid-on-Behalf IOUs &amp; Google Messages
              reminders
            </p>
          </div>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={cycleTheme}
          >
            Theme: {themePref}
          </button>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setActiveTab("reminders")}
          >
            Send or Schedule Reminders ({remindersSummary.contacts.length})
          </button>
        </div>
      </header>

      <main id="main-content" tabIndex={-1}>
        <section className="kpi-grid" aria-label="Pending Balances Overview">
          <div className="kpi-card">
            <p className="kpi-label">Total Pending (All Sections)</p>
            <p className="kpi-value">
              {formatPaise(
                metrics.totalUnpaidPaise,
                settings.currencyCode,
                settings.currencySymbol,
              )}
            </p>
            <p className="kpi-note">Across all unpaid shares</p>
          </div>

          <div className="kpi-card">
            <p className="kpi-label">Standard Split Unpaid</p>
            <p className="kpi-value">
              {formatPaise(
                metrics.standardUnpaidPaise,
                settings.currencyCode,
                settings.currencySymbol,
              )}
            </p>
            <p className="kpi-note">
              {metrics.standardUnpaidCount} open share(s)
            </p>
          </div>

          <div className="kpi-card">
            <p className="kpi-label">Paid on Behalf (100% IOUs)</p>
            <p className="kpi-value">
              {formatPaise(
                metrics.iouUnpaidPaise,
                settings.currencyCode,
                settings.currencySymbol,
              )}
            </p>
            <p className="kpi-note">{metrics.iouUnpaidCount} open IOU(s)</p>
          </div>

          <div className="kpi-card">
            <p className="kpi-label">Reminders &amp; Scheduled</p>
            <p className="kpi-value">
              {remindersSummary.contacts.length} contact(s)
            </p>
            <p className="kpi-note">
              {metrics.activeScheduledCount} scheduled •{" "}
              {formatPaise(
                remindersSummary.grandTotalPendingPaise,
                settings.currencyCode,
                settings.currencySymbol,
              )}
            </p>
          </div>
        </section>

        <div
          aria-live="polite"
          aria-atomic="true"
          role="status"
          className={
            statusBanner
              ? `status-toast ${statusBanner.isError ? "is-error" : ""}`
              : "visually-hidden"
          }
        >
          {statusBanner ? statusBanner.text : ""}
        </div>

        <div
          className="tablist"
          role="tablist"
          aria-label="Exptracker Sections"
        >
          {TAB_DEFS.map((tab, index) => {
            const isSelected = activeTab === tab.id;
            const badgeCount =
              tab.id === "standard_split"
                ? metrics.standardUnpaidCount
                : tab.id === "paid_on_behalf"
                  ? metrics.iouUnpaidCount
                  : tab.id === "reminders"
                    ? remindersSummary.contacts.length
                    : null;

            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                id={`${tabBaseId}-tab-${tab.id}`}
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={isSelected}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
              >
                <span>{tab.label}</span>
                {badgeCount !== null && (
                  <span className="tab-badge">{badgeCount}</span>
                )}
              </button>
            );
          })}
        </div>

        <div
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-standard_split`}
          hidden={activeTab !== "standard_split"}
        >
          {activeTab === "standard_split" && (
            <div className="split-workspace">
              <TransactionForm
                defaultSection="standard_split"
                defaultOccurredAt={initialNowDateTime}
                settings={settings}
                contacts={contacts}
                onCreated={handleTransactionCreated}
                onAnnounce={announce}
              />
              <TransactionList
                section="standard_split"
                transactions={transactions}
                todayDate={initialTodayDate}
                settings={settings}
                onToggleSharePaid={handleToggleSharePaid}
                onDeleteTransaction={handleDeleteTransaction}
              />
            </div>
          )}
        </div>

        <div
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-paid_on_behalf`}
          hidden={activeTab !== "paid_on_behalf"}
        >
          {activeTab === "paid_on_behalf" && (
            <div className="split-workspace">
              <TransactionForm
                defaultSection="paid_on_behalf"
                defaultOccurredAt={initialNowDateTime}
                settings={settings}
                contacts={contacts}
                onCreated={handleTransactionCreated}
                onAnnounce={announce}
              />
              <TransactionList
                section="paid_on_behalf"
                transactions={transactions}
                todayDate={initialTodayDate}
                settings={settings}
                onToggleSharePaid={handleToggleSharePaid}
                onDeleteTransaction={handleDeleteTransaction}
              />
            </div>
          )}
        </div>

        <div
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-reminders`}
          hidden={activeTab !== "reminders"}
        >
          {activeTab === "reminders" && (
            <RemindersPanel
              summary={remindersSummary}
              logs={reminderLogs}
              scheduled={scheduledReminders}
              defaultScheduleAt={initialNowDateTime}
              settings={settings}
              onChangeFilterDate={handleChangeFilterDate}
              onSettleContact={handleSettleContact}
              onRefresh={() => refreshAll()}
              onAnnounce={announce}
            />
          )}
        </div>

        <div
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-settings`}
          hidden={activeTab !== "settings"}
        >
          {activeTab === "settings" && (
            <SettingsPanel
              settings={settings}
              contacts={contacts}
              onSaveSettings={handleSaveSettings}
            />
          )}
        </div>
      </main>
    </div>
  );
}
