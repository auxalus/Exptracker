"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { formatPaise } from "@/lib/currency";
import type {
  AppSettings,
  ClientSettings,
  ContactRecord,
  ReminderLogRecord,
  RemindersSummaryResponse,
  ScheduledReminderRecord,
  TransactionRecord,
} from "@/lib/types";
import { ContactsPanel } from "./ContactsPanel";
import {
  ArrowRightIcon,
  CloseIcon,
  MessageIcon,
  ThemeIcon,
} from "./Icons";
import {
  RemindersPanel,
  type WhatsAppServiceStatus,
} from "./RemindersPanel";
import { SettingsPanel } from "./SettingsPanel";
import { TransactionForm } from "./TransactionForm";
import { TransactionList } from "./TransactionList";

export type TabId =
  | "standard_split"
  | "paid_on_behalf"
  | "reminders"
  | "contacts"
  | "settings";

interface ExptrackerAppProps {
  initialTransactions: TransactionRecord[];
  initialContacts: ContactRecord[];
  initialRemindersSummary: RemindersSummaryResponse;
  initialReminderLogs: ReminderLogRecord[];
  initialScheduledReminders: ScheduledReminderRecord[];
  initialSettings: ClientSettings;
  initialTodayDate: string;
  initialNowDateTime: string;
  initialTab?: TabId;
  initialTheme?: "system" | "light" | "dark";
  initialStatusBanner?: { text: string; isError: boolean } | null;
}

const TAB_DEFS: Array<{ id: TabId; label: string; titlePrefix: string }> = [
  {
    id: "standard_split",
    label: "Standard Split",
    titlePrefix: "Standard Splits",
  },
  {
    id: "paid_on_behalf",
    label: "Paid on Behalf",
    titlePrefix: "Paid on Behalf IOUs",
  },
  {
    id: "reminders",
    label: "Reminders & WhatsApp",
    titlePrefix: "Reminders & WhatsApp",
  },
  {
    id: "contacts",
    label: "Contacts",
    titlePrefix: "Contacts & Sync",
  },
  {
    id: "settings",
    label: "Settings",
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
  initialTab = "standard_split",
  initialTheme,
  initialStatusBanner = null,
}: ExptrackerAppProps) {
  const tabBaseId = useId();
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    standard_split: null,
    paid_on_behalf: null,
    reminders: null,
    contacts: null,
    settings: null,
  });

  const [activeTab, setActiveTab] = useState<TabId>(initialTab);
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
  const [settings, setSettings] = useState<ClientSettings>(initialSettings);
  const [whatsappStatus, setWhatsappStatus] =
    useState<WhatsAppServiceStatus | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    text: string;
    isError: boolean;
  } | null>(initialStatusBanner);
  const [themePref, setThemePref] = useState<"system" | "light" | "dark">(
    initialTheme ?? "system",
  );

  useEffect(() => {
    if (initialTheme) return;
    try {
      const saved = window.localStorage.getItem("exptracker-theme");
      if (saved === "light" || saved === "dark" || saved === "system") {
        setThemePref(saved);
      }
    } catch {
      // Ignore storage access restrictions
    }
  }, [initialTheme]);

  useEffect(() => {
    const def = TAB_DEFS.find((t) => t.id === activeTab);
    if (def) {
      document.title = `${def.titlePrefix} | Exptracker`;
    }
    tabRefs.current[activeTab]?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [activeTab]);

  useEffect(() => {
    if (themePref === "system") {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = themePref;
    }
  }, [themePref]);

  async function refreshWhatsAppStatus() {
    try {
      const res = await fetch("/api/whatsapp/status", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as WhatsAppServiceStatus;
        setWhatsappStatus(data);
      }
    } catch {
      setWhatsappStatus({ reachable: false, error: "Unable to check status." });
    }
  }

  useEffect(() => {
    void refreshWhatsAppStatus();
    if (window.location.search.includes("google")) {
      window.history.replaceState({}, "", "/");
    }
  }, []);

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

    const totalUnpaidPaise = standardUnpaidPaise + iouUnpaidPaise;
    const splitPct =
      totalUnpaidPaise > 0
        ? Math.round((standardUnpaidPaise / totalUnpaidPaise) * 100)
        : 0;
    const iouPct = totalUnpaidPaise > 0 ? 100 - splitPct : 0;

    const activeScheduledCount = scheduledReminders.filter(
      (s) => s.status === "scheduled" || s.status === "processing",
    ).length;

    return {
      standardUnpaidPaise,
      iouUnpaidPaise,
      totalUnpaidPaise,
      splitPct,
      iouPct,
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
    const [txRes, contactsRes, remindersRes, settingsRes] = await Promise.all([
      fetch("/api/transactions", { cache: "no-store" }),
      fetch("/api/contacts", { cache: "no-store" }),
      fetch(`/api/reminders${query}`, { cache: "no-store" }),
      fetch("/api/settings", { cache: "no-store" }),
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
    if (settingsRes.ok) {
      const data = (await settingsRes.json()) as { settings: ClientSettings };
      setSettings(data.settings);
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
      settings?: ClientSettings;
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
    setThemePref((prev) => {
      const next =
        prev === "system" ? "dark" : prev === "dark" ? "light" : "system";
      try {
        window.localStorage.setItem("exptracker-theme", next);
      } catch {
        // Ignore storage access restrictions
      }
      return next;
    });
  }

  const isWhatsAppLive = Boolean(
    whatsappStatus?.reachable && whatsappStatus?.connected,
  );

  return (
    <div>
      <header className="shell-header">
        <div className="shell-inner">
          <div className="shell-top-bar">
            <div className="brand-block">
              <div className="brand-mark" aria-hidden="true">
                {settings.currencySymbol}
              </div>
              <div>
                <h1 className="brand-title">Exptracker</h1>
                <p className="brand-subtitle">
                  Shared splits, 100% IOUs &amp; headless WhatsApp clearing
                </p>
              </div>
            </div>

            <div className="shell-actions">
              <button
                type="button"
                className="shell-btn"
                onClick={cycleTheme}
                aria-label={`Switch theme, current: ${themePref}`}
              >
                <ThemeIcon />
                <span>{themePref}</span>
              </button>

              <Link
                href="/whatsapp"
                className={`shell-btn ${
                  isWhatsAppLive ? "is-live" : "is-attention"
                }`}
              >
                <span
                  className={`status-dot ${
                    isWhatsAppLive ? "is-filled" : "is-hollow"
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {isWhatsAppLive ? "WA: Live" : "Connect WA"}
                </span>
              </Link>

              <button
                type="button"
                className="shell-btn is-hide-mobile"
                onClick={() => setActiveTab("reminders")}
              >
                <MessageIcon />
                <span>
                  Reminders ({remindersSummary.contacts.length})
                </span>
              </button>
            </div>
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
                      : tab.id === "contacts"
                        ? contacts.length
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
                  onClick={() => {
                    setActiveTab(tab.id);
                    if (tab.id === "reminders" || tab.id === "settings") {
                      void refreshWhatsAppStatus();
                    }
                  }}
                  onKeyDown={(e) => handleTabKeyDown(e, index)}
                >
                  <span>{tab.label}</span>
                  {badgeCount !== null && (
                    <span className="tab-count">{badgeCount}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <section
        className="clearing-strip"
        aria-label="Pending Balances Overview"
      >
        <div className="clearing-strip-grid">
          <div className="clearing-cell">
            <p className="clearing-label">Total Pending</p>
            <p className="clearing-value">
              {formatPaise(
                metrics.totalUnpaidPaise,
                settings.currencyCode,
                settings.currencySymbol,
              )}
            </p>
            <div
              className="ratio-bar"
              role="img"
              aria-label={
                metrics.totalUnpaidPaise > 0
                  ? `${metrics.splitPct}% Standard Split, ${metrics.iouPct}% Paid on Behalf IOU`
                  : "All balances settled"
              }
            >
              <span
                className="ratio-segment-split"
                style={{ inlineSize: `${metrics.splitPct}%` }}
              />
              <span
                className="ratio-segment-iou"
                style={{ inlineSize: `${metrics.iouPct}%` }}
              />
            </div>
            <p className="clearing-note">
              {metrics.totalUnpaidPaise > 0
                ? `${metrics.splitPct}% split · ${metrics.iouPct}% IOU`
                : "All balances settled"}
            </p>
          </div>

          <div className="clearing-cell">
            <p className="clearing-label">
              <span className="clearing-swatch is-split" aria-hidden="true" />
              Standard Split
            </p>
            <p className="clearing-value">
              {formatPaise(
                metrics.standardUnpaidPaise,
                settings.currencyCode,
                settings.currencySymbol,
              )}
            </p>
            <p className="clearing-note">
              {metrics.standardUnpaidCount} open share(s)
            </p>
          </div>

          <div className="clearing-cell">
            <p className="clearing-label">
              <span className="clearing-swatch is-iou" aria-hidden="true" />
              Paid on Behalf IOU
            </p>
            <p className="clearing-value is-iou">
              {formatPaise(
                metrics.iouUnpaidPaise,
                settings.currencyCode,
                settings.currencySymbol,
              )}
            </p>
            <p className="clearing-note">{metrics.iouUnpaidCount} open IOU(s)</p>
          </div>

          <div className="clearing-cell">
            <p className="clearing-label">WhatsApp &amp; Queue</p>
            <p className="clearing-value">
              {!whatsappStatus?.reachable
                ? "Offline"
                : whatsappStatus.connected
                  ? "Connected"
                  : "Unpaired"}
            </p>
            <p className="clearing-note">
              {metrics.activeScheduledCount} scheduled ·{" "}
              {whatsappStatus?.provider ?? settings.whatsappProvider}
            </p>
          </div>
        </div>
      </section>

      <main id="main-content" className="workspace-shell" tabIndex={-1}>
        {whatsappStatus !== null &&
          (!whatsappStatus.reachable || !whatsappStatus.connected) && (
            <div
              className={`status-banner ${
                !whatsappStatus.reachable ? "is-error" : ""
              }`}
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.75rem",
              }}
            >
              <div>
                <strong>
                  {!whatsappStatus.reachable
                    ? "WhatsApp Service is Offline."
                    : "WhatsApp is Not Connected Yet."}
                </strong>{" "}
                {!whatsappStatus.reachable
                  ? "Start whatsapp-service or open the pairing screen for instructions."
                  : whatsappStatus.provider === "dry_run"
                    ? "Currently in Dry-Run mode — scan your WhatsApp QR or connect a gateway to send live messages."
                    : whatsappStatus.reason ??
                      "Configure your WhatsApp provider credentials to start sending."}
              </div>
              <Link href="/whatsapp" className="btn btn-primary btn-sm">
                <span>Connect WhatsApp</span>
                <ArrowRightIcon />
              </Link>
            </div>
          )}

        <div
          aria-live="polite"
          aria-atomic="true"
          role="status"
          className={
            statusBanner
              ? `status-banner ${statusBanner.isError ? "is-error" : ""}`
              : "visually-hidden"
          }
        >
          {statusBanner ? statusBanner.text : ""}
        </div>

        {statusBanner && (
          <div
            className={`floating-toast ${
              statusBanner.isError ? "is-error" : ""
            }`}
          >
            <span>{statusBanner.text}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-label="Dismiss notification"
              onClick={() => setStatusBanner(null)}
            >
              <CloseIcon />
              <span>Dismiss</span>
            </button>
          </div>
        )}

        <div
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-standard_split`}
          hidden={activeTab !== "standard_split"}
        >
          {activeTab === "standard_split" && (
            <div className="workbench-grid">
              <TransactionForm
                defaultSection="standard_split"
                defaultOccurredAt={initialNowDateTime}
                settings={settings}
                contacts={contacts}
                whatsappConnected={isWhatsAppLive}
                onCreated={handleTransactionCreated}
                onOpenContactsTab={() => setActiveTab("contacts")}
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
            <div className="workbench-grid">
              <TransactionForm
                defaultSection="paid_on_behalf"
                defaultOccurredAt={initialNowDateTime}
                settings={settings}
                contacts={contacts}
                whatsappConnected={isWhatsAppLive}
                onCreated={handleTransactionCreated}
                onOpenContactsTab={() => setActiveTab("contacts")}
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
              whatsappStatus={whatsappStatus}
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
          aria-labelledby={`${tabBaseId}-tab-contacts`}
          hidden={activeTab !== "contacts"}
        >
          {activeTab === "contacts" && (
            <ContactsPanel
              contacts={contacts}
              settings={settings}
              onSaveSettings={handleSaveSettings}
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
              whatsappStatus={whatsappStatus}
              onSaveSettings={handleSaveSettings}
              onRefreshWhatsAppStatus={refreshWhatsAppStatus}
              onOpenContactsTab={() => setActiveTab("contacts")}
              onAnnounce={announce}
            />
          )}
        </div>
      </main>
    </div>
  );
}
