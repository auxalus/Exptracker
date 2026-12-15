"use client";

import { useEffect, useId, useRef, useState } from "react";

import { formatPaise } from "@/lib/currency";
import type {
  AppSettings,
  EodContactSummary,
  EodSummaryResponse,
  ReminderLogRecord,
  ReminderMode,
  ReminderStatus,
} from "@/lib/types";

interface EodPanelProps {
  summary: EodSummaryResponse;
  logs: ReminderLogRecord[];
  settings: AppSettings;
  onChangeScope: (
    targetDate: string,
    includePreviousUnpaid: boolean,
  ) => Promise<void>;
  onSettleContact: (contactId: number) => Promise<void>;
  onRefresh: () => Promise<void>;
  onAnnounce: (message: string, isError?: boolean) => void;
}

const GOOGLE_MESSAGES_NEW_URL =
  "https://messages.google.com/web/conversations/new";

function buildSmsUri(phone: string, body: string): string {
  return `sms:${encodeURIComponent(phone)}?body=${encodeURIComponent(body)}`;
}

export function EodPanel({
  summary,
  logs,
  settings,
  onChangeScope,
  onSettleContact,
  onRefresh,
  onAnnounce,
}: EodPanelProps) {
  const tableCaptionId = useId();
  const logsCaptionId = useId();
  const queueTitleId = useId();
  const queueDialogRef = useRef<HTMLDialogElement>(null);

  const [queueOpen, setQueueOpen] = useState(false);
  const [queueIndex, setQueueIndex] = useState(0);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    const dialog = queueDialogRef.current;
    if (!dialog) return;

    if (queueOpen && !dialog.open) {
      dialog.showModal();
    } else if (!queueOpen && dialog.open) {
      dialog.close();
    }
  }, [queueOpen]);

  const activeQueueContact =
    queueOpen && summary.contacts.length > 0
      ? summary.contacts[Math.min(queueIndex, summary.contacts.length - 1)]
      : null;

  async function recordReminderLog(
    contact: EodContactSummary,
    mode: ReminderMode,
    status: ReminderStatus,
  ) {
    await fetch("/api/eod/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetDate: summary.targetDate,
        contactId: contact.contactId,
        recipientName: contact.name,
        recipientPhone: contact.phone,
        totalOwedPaise: contact.totalPendingPaise,
        messageText: contact.draftMessage,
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

  async function handleCopyPhone(contact: EodContactSummary) {
    const ok = await copyText(contact.phone);
    onAnnounce(
      ok
        ? `Copied phone number ${contact.phone} for ${contact.name}.`
        : `Clipboard blocked — copy ${contact.phone} manually.`,
      !ok,
    );
  }

  async function handleCopyMessage(contact: EodContactSummary) {
    const ok = await copyText(contact.draftMessage);
    if (ok) {
      await recordReminderLog(contact, "clipboard", "copied");
      await onRefresh();
    }
    onAnnounce(
      ok
        ? `Copied itemized message for ${contact.name} to clipboard.`
        : `Clipboard blocked — copy the preview text manually for ${contact.name}.`,
      !ok,
    );
  }

  async function handleOpenGoogleMessages(contact: EodContactSummary) {
    const ok = await copyText(contact.draftMessage);
    window.open(GOOGLE_MESSAGES_NEW_URL, "_blank", "noopener,noreferrer");
    await recordReminderLog(contact, "deep_link", ok ? "copied" : "sent");
    await onRefresh();
    onAnnounce(
      ok
        ? `Copied message for ${contact.name} (${contact.phone}) and opened Google Messages for Web.`
        : `Opened Google Messages for Web. Copy the message for ${contact.name} (${contact.phone}) from the preview.`,
    );
  }

  async function handleCopyAllDigest() {
    if (summary.contacts.length === 0) return;
    const combined = summary.contacts
      .map(
        (c) =>
          `=== ${c.name} (${c.phone}) ===\n${c.draftMessage}`,
      )
      .join("\n\n");
    const ok = await copyText(combined);
    onAnnounce(
      ok
        ? `Copied all ${summary.contacts.length} EOD reminder messages to clipboard.`
        : "Clipboard blocked — copy individual messages below.",
      !ok,
    );
  }

  async function handleQueueAdvance(
    contact: EodContactSummary,
    status: "sent" | "skipped",
  ) {
    setBusyKey(`queue-${contact.contactId}`);
    try {
      await recordReminderLog(contact, "deep_link", status);
      await onRefresh();
      if (queueIndex + 1 >= summary.contacts.length) {
        setQueueOpen(false);
        setQueueIndex(0);
        onAnnounce(
          `Finished EOD reminder queue for ${summary.contacts.length} contact(s).`,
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
      <section className="card" aria-label="End-of-Day Summary Controls">
        <div className="toolbar-row">
          <div>
            <h2 className="card-title">
              End-of-Day Unpaid Aggregation &amp; Google Messages Workflow
            </h2>
            <p className="card-subtitle" style={{ marginBlockEnd: 0 }}>
              Aggregates unpaid balances across Standard Split and Paid on
              Behalf per contact. Runs 100% browser-automation-free via one-click
              clipboard copy, Google Messages Web links, and{" "}
              <code>sms:</code> deep-links.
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

            <button
              type="button"
              className="btn btn-primary"
              disabled={summary.contacts.length === 0}
              onClick={() => {
                setQueueIndex(0);
                setQueueOpen(true);
              }}
            >
              Send EOD Reminders ({summary.contacts.length})
            </button>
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
          <div className="filter-group">
            <div className="field">
              <label htmlFor="eod-date-input">Summary Date</label>
              <input
                id="eod-date-input"
                type="date"
                className="input"
                style={{ minBlockSize: "40px" }}
                value={summary.targetDate}
                onChange={(e) =>
                  onChangeScope(e.target.value, summary.includePreviousUnpaid)
                }
              />
            </div>

            <label
              className="checkbox-option"
              style={{ alignSelf: "flex-end", paddingInlineStart: "0.5rem" }}
            >
              <input
                type="checkbox"
                checked={summary.includePreviousUnpaid}
                onChange={(e) =>
                  onChangeScope(summary.targetDate, e.target.checked)
                }
              />
              Include earlier unpaid days up to {summary.targetDate}
            </label>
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
            All caught up! Nobody has unpaid balances for{" "}
            {summary.includePreviousUnpaid
              ? `up to ${summary.targetDate}`
              : summary.targetDate}
            .
          </div>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={tableCaptionId}
            className="table-wrapper"
          >
            <table className="data-table responsive-eod-table">
              <caption id={tableCaptionId}>
                Unpaid EOD Balances ({summary.contacts.length} contact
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
                {summary.contacts.map((contact) => (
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
                          minInlineSize: "175px",
                        }}
                      >
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleCopyPhone(contact)}
                        >
                          Copy Phone
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleCopyMessage(contact)}
                        >
                          Copy Message
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleOpenGoogleMessages(contact)}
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
                              contact,
                              "sms_uri",
                              "sent",
                            ).then(onRefresh);
                          }}
                        >
                          Open SMS App
                        </a>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => onSettleContact(contact.contactId)}
                        >
                          Mark All Paid
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card" aria-label="Reminder Delivery Logs">
        <h2 className="card-title">Recent EOD Reminder Logs</h2>
        <p className="card-subtitle">
          Tracks copied messages, Google Messages Web deep-links, and marked-sent
          reminders in SQLite.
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
            <table className="data-table responsive-eod-table">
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
        {activeQueueContact && (
          <div className="dialog-body">
            <h1 id={queueTitleId} className="dialog-title">
              Send EOD Reminder ({queueIndex + 1} of {summary.contacts.length})
            </h1>
            <p className="card-subtitle" style={{ marginBlockEnd: "0.75rem" }}>
              <strong>{activeQueueContact.name}</strong> (
              {activeQueueContact.phone}) owes{" "}
              <strong>
                {formatPaise(
                  activeQueueContact.totalPendingPaise,
                  settings.currencyCode,
                  settings.currencySymbol,
                )}
              </strong>
              .
            </p>

            <pre className="message-preview" style={{ marginBlockEnd: "1rem" }}>
              {activeQueueContact.draftMessage}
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
                onClick={() => handleCopyPhone(activeQueueContact)}
              >
                1. Copy Phone
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => handleOpenGoogleMessages(activeQueueContact)}
              >
                2. Copy Message &amp; Open Google Messages
              </button>
              <a
                className="btn btn-secondary btn-sm"
                href={buildSmsUri(
                  activeQueueContact.phone,
                  activeQueueContact.draftMessage,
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
                onClick={() =>
                  handleQueueAdvance(activeQueueContact, "skipped")
                }
              >
                Skip
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busyKey !== null}
                onClick={() => handleQueueAdvance(activeQueueContact, "sent")}
              >
                {queueIndex + 1 >= summary.contacts.length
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
