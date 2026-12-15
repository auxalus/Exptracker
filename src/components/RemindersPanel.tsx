"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

import { formatPaise } from "@/lib/currency";
import type {
  AppSettings,
  ContactReminderSummary,
  ReminderLogRecord,
  ReminderMode,
  ReminderStatus,
  RemindersSummaryResponse,
  ScheduledReminderRecord,
} from "@/lib/types";

interface RemindersPanelProps {
  summary: RemindersSummaryResponse;
  logs: ReminderLogRecord[];
  scheduled: ScheduledReminderRecord[];
  defaultScheduleAt: string;
  settings: AppSettings;
  onChangeFilterDate: (filterDate: string | null) => Promise<void>;
  onSettleContact: (contactId: number) => Promise<void>;
  onRefresh: () => Promise<void>;
  onAnnounce: (message: string, isError?: boolean) => void;
}

interface QueueItem {
  contactId: number | null;
  name: string;
  phone: string;
  totalPendingPaise: number;
  draftMessage: string;
  scheduledReminderId?: number;
}

const GOOGLE_MESSAGES_NEW_URL =
  "https://messages.google.com/web/conversations/new";

function buildSmsUri(phone: string, body: string): string {
  return `sms:${encodeURIComponent(phone)}?body=${encodeURIComponent(body)}`;
}

function getCurrentLocalDateTimeMinute(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${d}T${hh}:${mm}`;
}

function formatDateTimeLabel(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(parsed);
}

export function RemindersPanel({
  summary,
  logs,
  scheduled,
  defaultScheduleAt,
  settings,
  onChangeFilterDate,
  onSettleContact,
  onRefresh,
  onAnnounce,
}: RemindersPanelProps) {
  const tableCaptionId = useId();
  const scheduledCaptionId = useId();
  const logsCaptionId = useId();
  const queueTitleId = useId();
  const queueDialogRef = useRef<HTMLDialogElement>(null);

  const [sendTiming, setSendTiming] = useState<"now" | "scheduled">("now");
  const [scheduledAt, setScheduledAt] = useState(defaultScheduleAt);
  const [nowMinute, setNowMinute] = useState(defaultScheduleAt);

  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [queueOpen, setQueueOpen] = useState(false);
  const [queueIndex, setQueueIndex] = useState(0);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    setNowMinute(getCurrentLocalDateTimeMinute());
    const timer = setInterval(() => {
      setNowMinute(getCurrentLocalDateTimeMinute());
    }, 15_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const dialog = queueDialogRef.current;
    if (!dialog) return;

    if (queueOpen && !dialog.open) {
      dialog.showModal();
    } else if (!queueOpen && dialog.open) {
      dialog.close();
    }
  }, [queueOpen]);

  const activeQueueItem =
    queueOpen && queueItems.length > 0
      ? queueItems[Math.min(queueIndex, queueItems.length - 1)]
      : null;

  const dueScheduledCount = useMemo(
    () =>
      scheduled.filter(
        (item) => item.status === "scheduled" && item.scheduledAt <= nowMinute,
      ).length,
    [scheduled, nowMinute],
  );

  async function recordReminderLog(
    item: QueueItem,
    mode: ReminderMode,
    status: ReminderStatus,
  ) {
    await fetch("/api/reminders/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetDate: getCurrentLocalDateTimeMinute().slice(0, 10),
        contactId: item.contactId,
        recipientName: item.name,
        recipientPhone: item.phone,
        totalOwedPaise: item.totalPendingPaise,
        messageText: item.draftMessage,
        mode,
        status,
      }),
    });
  }

  async function copyText(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  function toQueueItem(contact: ContactReminderSummary): QueueItem {
    return {
      contactId: contact.contactId,
      name: contact.name,
      phone: contact.phone,
      totalPendingPaise: contact.totalPendingPaise,
      draftMessage: contact.draftMessage,
    };
  }

  function openQueue(items: QueueItem[]) {
    if (items.length === 0) return;
    setQueueItems(items);
    setQueueIndex(0);
    setQueueOpen(true);
  }

  async function handleCopyPhone(item: QueueItem) {
    const ok = await copyText(item.phone);
    onAnnounce(
      ok
        ? `Copied phone number ${item.phone} for ${item.name}.`
        : `Clipboard blocked — copy ${item.phone} manually.`,
      !ok,
    );
  }

  async function handleCopyMessage(item: QueueItem) {
    const ok = await copyText(item.draftMessage);
    if (ok) {
      await recordReminderLog(item, "clipboard", "copied");
      await onRefresh();
    }
    onAnnounce(
      ok
        ? `Copied itemized message for ${item.name} to clipboard.`
        : `Clipboard blocked — copy the preview text manually for ${item.name}.`,
      !ok,
    );
  }

  async function handleOpenGoogleMessages(item: QueueItem) {
    const ok = await copyText(item.draftMessage);
    window.open(GOOGLE_MESSAGES_NEW_URL, "_blank", "noopener,noreferrer");
    await recordReminderLog(item, "deep_link", ok ? "copied" : "sent");
    await onRefresh();
    onAnnounce(
      ok
        ? `Copied message for ${item.name} (${item.phone}) and opened Google Messages for Web.`
        : `Opened Google Messages for Web. Copy the message for ${item.name} (${item.phone}) from the preview.`,
    );
  }

  async function handleCopyAllDigest() {
    if (summary.contacts.length === 0) return;
    const combined = summary.contacts
      .map((c) => `=== ${c.name} (${c.phone}) ===\n${c.draftMessage}`)
      .join("\n\n");
    const ok = await copyText(combined);
    onAnnounce(
      ok
        ? `Copied all ${summary.contacts.length} reminder messages to clipboard.`
        : "Clipboard blocked — copy individual messages below.",
      !ok,
    );
  }

  async function handleSchedule(contactIds?: number[]) {
    if (!scheduledAt.trim()) {
      onAnnounce("Select a date and time to schedule the reminder.", true);
      return;
    }

    setBusyKey(contactIds ? `sched-${contactIds.join(",")}` : "sched-all");
    try {
      const response = await fetch("/api/reminders/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scheduledAt,
          contactIds,
          filterDate: summary.filterDate,
        }),
      });
      const payload = (await response.json()) as {
        scheduled?: ScheduledReminderRecord[];
        error?: string;
      };
      if (!response.ok || !payload.scheduled) {
        throw new Error(payload.error ?? "Failed to schedule reminder.");
      }

      await onRefresh();
      onAnnounce(
        `Scheduled ${payload.scheduled.length} reminder(s) for ${formatDateTimeLabel(
          scheduledAt,
        )}.`,
      );
    } catch (err) {
      onAnnounce(
        err instanceof Error ? err.message : "Failed to schedule reminders.",
        true,
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUpdateScheduledStatus(
    id: number,
    status: "sent" | "cancelled",
  ) {
    setBusyKey(`sched-upd-${id}`);
    try {
      const response = await fetch(`/api/reminders/schedule/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!response.ok) {
        const payload = (await response.json()) as { error?: string };
        throw new Error(payload.error ?? "Failed to update scheduled reminder.");
      }
      await onRefresh();
      onAnnounce(
        status === "sent"
          ? "Scheduled reminder marked as sent."
          : "Scheduled reminder cancelled.",
      );
    } catch (err) {
      onAnnounce(
        err instanceof Error ? err.message : "Failed to update reminder.",
        true,
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleQueueAdvance(
    item: QueueItem,
    status: "sent" | "skipped",
  ) {
    setBusyKey(`queue-${item.contactId ?? item.phone}`);
    try {
      if (item.scheduledReminderId && status === "sent") {
        await fetch(`/api/reminders/schedule/${item.scheduledReminderId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "sent", logMode: "deep_link" }),
        });
      } else {
        await recordReminderLog(item, "deep_link", status);
      }

      await onRefresh();
      if (queueIndex + 1 >= queueItems.length) {
        setQueueOpen(false);
        setQueueIndex(0);
        onAnnounce(
          `Finished reminder queue for ${queueItems.length} contact(s).`,
        );
      } else {
        setQueueIndex((prev) => prev + 1);
      }
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="form-stack">
      {dueScheduledCount > 0 && (
        <div className="status-toast is-error" role="status">
          You have {dueScheduledCount} scheduled reminder(s) due right now!
          Review them under Scheduled Reminders below and click Send Now.
        </div>
      )}

      <section className="card" aria-label="Payment Reminder Controls">
        <div className="toolbar-row">
          <div>
            <h2 className="card-title">
              Payment Reminders &amp; Google Messages
            </h2>
            <p className="card-subtitle" style={{ marginBlockEnd: 0 }}>
              Aggregates unpaid balances per person across Standard Split and
              Paid on Behalf. Choose to <strong>Send Now</strong> or{" "}
              <strong>Schedule for a Date &amp; Time</strong>.
            </p>
          </div>

          <div className="header-actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={summary.contacts.length === 0}
              onClick={handleCopyAllDigest}
            >
              Copy All Messages
            </button>

            {sendTiming === "now" ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={summary.contacts.length === 0}
                onClick={() => openQueue(summary.contacts.map(toQueueItem))}
              >
                Send Now ({summary.contacts.length})
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  summary.contacts.length === 0 || busyKey === "sched-all"
                }
                onClick={() => handleSchedule()}
              >
                {busyKey === "sched-all"
                  ? "Scheduling..."
                  : `Schedule Send (${summary.contacts.length})`}
              </button>
            )}
          </div>
        </div>

        <div
          className="toolbar-row"
          style={{
            padding: "0.85rem",
            borderRadius: "0.75rem",
            background: "var(--surface-subtle)",
            border: "1px solid var(--border)",
            marginBlockEnd: "1rem",
          }}
        >
          <fieldset style={{ padding: "0.45rem 0.75rem" }}>
            <legend>Delivery Timing</legend>
            <div className="radio-group" style={{ marginBlockStart: 0 }}>
              <label className="radio-option">
                <input
                  type="radio"
                  name="sendTiming"
                  checked={sendTiming === "now"}
                  onChange={() => setSendTiming("now")}
                />
                Send Now
              </label>
              <label className="radio-option">
                <input
                  type="radio"
                  name="sendTiming"
                  checked={sendTiming === "scheduled"}
                  onChange={() => setSendTiming("scheduled")}
                />
                Send at Date &amp; Time
              </label>
            </div>
          </fieldset>

          {sendTiming === "scheduled" && (
            <div className="field" style={{ minInlineSize: "230px" }}>
              <label htmlFor="schedule-datetime-input">
                Send Date &amp; Time
              </label>
              <input
                id="schedule-datetime-input"
                type="datetime-local"
                className="input"
                style={{ minBlockSize: "40px" }}
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
              />
            </div>
          )}

          <div className="field" style={{ minInlineSize: "190px" }}>
            <label htmlFor="reminder-date-filter">
              Filter Expenses by Date (optional)
            </label>
            <div style={{ display: "flex", gap: "0.4rem" }}>
              <input
                id="reminder-date-filter"
                type="date"
                className="input"
                style={{ minBlockSize: "40px" }}
                value={summary.filterDate ?? ""}
                onChange={(e) =>
                  onChangeFilterDate(e.target.value || null)
                }
              />
              {summary.filterDate && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onChangeFilterDate(null)}
                >
                  All
                </button>
              )}
            </div>
          </div>
        </div>

        {summary.contacts.length === 0 ? (
          <div
            style={{
              padding: "2rem 1rem",
              textAlign: "center",
              borderRadius: "0.75rem",
              border: "1px dashed var(--border)",
              color: "var(--text-muted)",
            }}
          >
            All caught up! Nobody has unpaid balances
            {summary.filterDate ? ` on ${summary.filterDate}` : ""}.
          </div>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={tableCaptionId}
            className="table-wrapper"
          >
            <table className="data-table responsive-table">
              <caption id={tableCaptionId}>
                Unpaid Balances ({summary.contacts.length} contact
                {summary.contacts.length === 1 ? "" : "s"} — Grand Total:{" "}
                {formatPaise(
                  summary.grandTotalPendingPaise,
                  settings.currencyCode,
                  settings.currencySymbol,
                )}
                )
              </caption>
              <thead>
                <tr>
                  <th scope="col">Contact</th>
                  <th scope="col">Unpaid Items</th>
                  <th scope="col">Total Pending</th>
                  <th scope="col">Drafted Google Message</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {summary.contacts.map((contact) => {
                  const queueItem = toQueueItem(contact);
                  return (
                    <tr key={contact.contactId}>
                      <th scope="row">
                        <div>{contact.name}</div>
                        <div className="share-phone">{contact.phone}</div>
                      </th>
                      <td data-label="Unpaid Items">
                        <ul
                          style={{
                            margin: 0,
                            paddingInlineStart: "1.1rem",
                            display: "flex",
                            flexDirection: "column",
                            gap: "0.25rem",
                          }}
                        >
                          {contact.items.map((item) => (
                            <li key={item.shareId}>
                              <strong>{item.description}</strong>{" "}
                              <span
                                className={`badge ${
                                  item.section === "paid_on_behalf"
                                    ? "badge-iou"
                                    : "badge-split"
                                }`}
                              >
                                {item.section === "paid_on_behalf"
                                  ? "Paid on behalf"
                                  : "Split"}
                              </span>{" "}
                              —{" "}
                              {formatPaise(
                                item.amountPaise,
                                settings.currencyCode,
                                settings.currencySymbol,
                              )}
                            </li>
                          ))}
                        </ul>
                      </td>
                      <td
                        data-label="Total Pending"
                        style={{
                          fontWeight: 750,
                          fontVariantNumeric: "tabular-nums",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {formatPaise(
                          contact.totalPendingPaise,
                          settings.currencyCode,
                          settings.currencySymbol,
                        )}
                      </td>
                      <td data-label="Drafted Message">
                        <pre className="message-preview">
                          {contact.draftMessage}
                        </pre>
                      </td>
                      <td data-label="Actions">
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: "0.45rem",
                            minInlineSize: "180px",
                          }}
                        >
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => openQueue([queueItem])}
                          >
                            Send Now
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={
                              busyKey === `sched-${contact.contactId}`
                            }
                            onClick={() => {
                              setSendTiming("scheduled");
                              void handleSchedule([contact.contactId]);
                            }}
                          >
                            {busyKey === `sched-${contact.contactId}`
                              ? "Scheduling..."
                              : "Schedule Date/Time"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleCopyPhone(queueItem)}
                          >
                            Copy Phone
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleCopyMessage(queueItem)}
                          >
                            Copy Message
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleOpenGoogleMessages(queueItem)}
                          >
                            Open Google Messages
                          </button>
                          <a
                            className="btn btn-secondary btn-sm"
                            href={buildSmsUri(
                              contact.phone,
                              contact.draftMessage,
                            )}
                            onClick={() => {
                              void recordReminderLog(
                                queueItem,
                                "sms_uri",
                                "sent",
                              ).then(onRefresh);
                            }}
                          >
                            Open SMS App
                          </a>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => onSettleContact(contact.contactId)}
                          >
                            Mark All Paid
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card" aria-label="Scheduled Reminders">
        <h2 className="card-title">
          Scheduled Reminders ({scheduled.length})
        </h2>
        <p className="card-subtitle">
          Saved in SQLite for your chosen date &amp; time. Reminders highlight as{" "}
          <strong>Due Now</strong> once their scheduled time arrives.
        </p>

        {scheduled.length === 0 ? (
          <p className="field-hint">
            No reminders scheduled yet. Switch Timing to{" "}
            <strong>Send at Date &amp; Time</strong> above or click{" "}
            <strong>Schedule Date/Time</strong> on a contact.
          </p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={scheduledCaptionId}
            className="table-wrapper"
          >
            <table className="data-table responsive-table">
              <caption id={scheduledCaptionId}>
                Scheduled reminder queue
              </caption>
              <thead>
                <tr>
                  <th scope="col">Recipient</th>
                  <th scope="col">Scheduled For</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {scheduled.map((item) => {
                  const isDue =
                    item.status === "scheduled" && item.scheduledAt <= nowMinute;
                  return (
                    <tr key={item.id}>
                      <th scope="row">
                        <div>{item.recipientName}</div>
                        <div className="share-phone">{item.recipientPhone}</div>
                      </th>
                      <td data-label="Scheduled For">
                        <time dateTime={item.scheduledAt}>
                          {formatDateTimeLabel(item.scheduledAt)}
                        </time>
                      </td>
                      <td data-label="Amount">
                        {formatPaise(
                          item.totalOwedPaise,
                          settings.currencyCode,
                          settings.currencySymbol,
                        )}
                      </td>
                      <td data-label="Status">
                        <span
                          className={`badge ${
                            item.status === "sent"
                              ? "badge-paid"
                              : item.status === "cancelled"
                                ? "badge-split"
                                : isDue
                                  ? "badge-unpaid"
                                  : "badge-iou"
                          }`}
                        >
                          {isDue ? "Due Now" : item.status}
                        </span>
                      </td>
                      <td data-label="Actions">
                        {item.status === "scheduled" ? (
                          <div
                            style={{
                              display: "flex",
                              flexWrap: "wrap",
                              gap: "0.4rem",
                            }}
                          >
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() =>
                                openQueue([
                                  {
                                    contactId: item.contactId,
                                    name: item.recipientName,
                                    phone: item.recipientPhone,
                                    totalPendingPaise: item.totalOwedPaise,
                                    draftMessage: item.messageText,
                                    scheduledReminderId: item.id,
                                  },
                                ])
                              }
                            >
                              Send Now
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busyKey === `sched-upd-${item.id}`}
                              onClick={() =>
                                handleUpdateScheduledStatus(
                                  item.id,
                                  "cancelled",
                                )
                              }
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <span className="field-hint">
                            {item.sentAt
                              ? `Sent ${formatDateTimeLabel(item.sentAt)}`
                              : "Closed"}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card" aria-label="Reminder Delivery Logs">
        <h2 className="card-title">Recent Reminder Logs</h2>
        <p className="card-subtitle">
          Tracks copied messages, Google Messages Web deep-links, SMS triggers,
          and sent reminders in SQLite.
        </p>

        {logs.length === 0 ? (
          <p className="field-hint">No reminder actions logged yet.</p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={logsCaptionId}
            className="table-wrapper"
          >
            <table className="data-table responsive-table">
              <caption id={logsCaptionId}>Recent reminder history</caption>
              <thead>
                <tr>
                  <th scope="col">Recipient</th>
                  <th scope="col">Date</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Method</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id}>
                    <th scope="row">
                      {log.recipientName}{" "}
                      <span className="share-phone">({log.recipientPhone})</span>
                    </th>
                    <td data-label="Date">{log.targetDate}</td>
                    <td data-label="Amount">
                      {formatPaise(
                        log.totalOwedPaise,
                        settings.currencyCode,
                        settings.currencySymbol,
                      )}
                    </td>
                    <td data-label="Method">{log.mode}</td>
                    <td data-label="Status">
                      <span
                        className={`badge ${
                          log.status === "sent"
                            ? "badge-paid"
                            : log.status === "skipped"
                              ? "badge-iou"
                              : "badge-split"
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <dialog
        ref={queueDialogRef}
        aria-labelledby={queueTitleId}
        onCancel={(event) => {
          event.preventDefault();
          setQueueOpen(false);
        }}
      >
        {activeQueueItem && (
          <div className="dialog-body">
            <h1 id={queueTitleId} className="dialog-title">
              Send Reminder ({queueIndex + 1} of {queueItems.length})
            </h1>
            <p className="card-subtitle" style={{ marginBlockEnd: "0.75rem" }}>
              <strong>{activeQueueItem.name}</strong> ({activeQueueItem.phone})
              owes{" "}
              <strong>
                {formatPaise(
                  activeQueueItem.totalPendingPaise,
                  settings.currencyCode,
                  settings.currencySymbol,
                )}
              </strong>
              .
            </p>

            <pre className="message-preview" style={{ marginBlockEnd: "1rem" }}>
              {activeQueueItem.draftMessage}
            </pre>

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "0.5rem",
                marginBlockEnd: "1rem",
              }}
            >
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => handleCopyPhone(activeQueueItem)}
              >
                1. Copy Phone
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => handleOpenGoogleMessages(activeQueueItem)}
              >
                2. Copy Message &amp; Open Google Messages
              </button>
              <a
                className="btn btn-secondary btn-sm"
                href={buildSmsUri(
                  activeQueueItem.phone,
                  activeQueueItem.draftMessage,
                )}
              >
                Open SMS App
              </a>
            </div>

            <div className="dialog-actions">
              <button
                type="button"
                className="btn btn-secondary"
                autoFocus
                onClick={() => setQueueOpen(false)}
              >
                Close
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busyKey !== null}
                onClick={() => handleQueueAdvance(activeQueueItem, "skipped")}
              >
                Skip
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busyKey !== null}
                onClick={() => handleQueueAdvance(activeQueueItem, "sent")}
              >
                {queueIndex + 1 >= queueItems.length
                  ? "3. Mark Sent & Finish"
                  : "3. Mark Sent & Next"}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
