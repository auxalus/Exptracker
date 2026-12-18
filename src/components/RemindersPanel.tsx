"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { formatPaise } from "@/lib/currency";
import { formatDateTimeLabel } from "@/lib/dateFormat";
import type {
  AppSettings,
  ContactReminderSummary,
  DeliveryChannel,
  ReminderLogRecord,
  ReminderMode,
  ReminderStatus,
  RemindersSummaryResponse,
  ScheduledReminderRecord,
} from "@/lib/types";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  ArrowRightIcon,
  CalendarIcon,
  CheckIcon,
  CopyIcon,
  EditIcon,
  SendIcon,
} from "./Icons";

export interface WhatsAppServiceStatus {
  reachable: boolean;
  serviceUrl?: string;
  provider?: string;
  configured?: boolean;
  connected?: boolean;
  connectedPhone?: string | null;
  connectedName?: string | null;
  reason?: string | null;
  error?: string;
}

interface RemindersPanelProps {
  summary: RemindersSummaryResponse;
  logs: ReminderLogRecord[];
  scheduled: ScheduledReminderRecord[];
  whatsappStatus: WhatsAppServiceStatus | null;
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

export function RemindersPanel({
  summary,
  logs,
  scheduled,
  whatsappStatus,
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
  const editContactTitleId = useId();
  const queueDialogRef = useRef<HTMLDialogElement>(null);
  const editContactDialogRef = useRef<HTMLDialogElement>(null);

  const [sendTiming, setSendTiming] = useState<"now" | "scheduled">("now");
  const [deliveryChannel, setDeliveryChannel] =
    useState<DeliveryChannel>("whatsapp");
  const [scheduledAt, setScheduledAt] = useState(defaultScheduleAt);
  const [nowMinute, setNowMinute] = useState(defaultScheduleAt);

  const [confirmWhatsAppTarget, setConfirmWhatsAppTarget] = useState<{
    contactIds?: number[];
    scheduledReminderId?: number;
    label: string;
  } | null>(null);

  const [editingContact, setEditingContact] = useState<{
    id: number;
    name: string;
    phone: string;
  } | null>(null);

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

  useEffect(() => {
    const dialog = editContactDialogRef.current;
    if (!dialog) return;

    if (editingContact !== null && !dialog.open) {
      dialog.showModal();
    } else if (editingContact === null && dialog.open) {
      dialog.close();
    }
  }, [editingContact]);

  const activeQueueItem =
    queueOpen && queueItems.length > 0
      ? queueItems[Math.min(queueIndex, queueItems.length - 1)]
      : null;

  const dueManualCount = useMemo(
    () =>
      scheduled.filter(
        (item) =>
          item.status === "scheduled" &&
          item.deliveryChannel === "manual" &&
          item.scheduledAt <= nowMinute,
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

  function openManualQueue(items: QueueItem[]) {
    if (items.length === 0) return;
    setQueueItems(items);
    setQueueIndex(0);
    setQueueOpen(true);
  }

  async function handleSaveEditedContact(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    if (!editingContact) return;

    setBusyKey(`edit-contact-${editingContact.id}`);
    try {
      const response = await fetch(`/api/contacts/${editingContact.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editingContact.name,
          phone: editingContact.phone,
        }),
      });
      const payload = (await response.json()) as {
        contact?: { name: string; phone: string };
        error?: string;
      };
      if (!response.ok || !payload.contact) {
        throw new Error(payload.error ?? "Failed to update contact.");
      }

      setEditingContact(null);
      await onRefresh();
      onAnnounce(
        `Updated contact "${payload.contact.name}" (${payload.contact.phone}).`,
      );
    } catch (err) {
      onAnnounce(
        err instanceof Error ? err.message : "Failed to update contact.",
        true,
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleConfirmedWhatsAppSend() {
    if (!confirmWhatsAppTarget) return;
    setBusyKey("whatsapp-send");
    try {
      const response = await fetch("/api/whatsapp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contactIds: confirmWhatsAppTarget.contactIds,
          scheduledReminderId: confirmWhatsAppTarget.scheduledReminderId,
          filterDate: summary.filterDate,
        }),
      });
      const payload = (await response.json()) as {
        sentCount?: number;
        failedCount?: number;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(payload.error ?? "Headless WhatsApp send failed.");
      }

      setConfirmWhatsAppTarget(null);
      await onRefresh();
      onAnnounce(
        `Dispatched ${payload.sentCount ?? 0} headless WhatsApp message(s) via ${
          whatsappStatus?.provider ?? settings.whatsappProvider
        }${
          payload.failedCount ? ` (${payload.failedCount} failed)` : ""
        }.`,
        (payload.failedCount ?? 0) > 0,
      );
    } catch (err) {
      await onRefresh();
      onAnnounce(
        err instanceof Error
          ? err.message
          : "Failed to dispatch via headless WhatsApp.",
        true,
      );
      setConfirmWhatsAppTarget(null);
    } finally {
      setBusyKey(null);
    }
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
          deliveryChannel,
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
        `Scheduled ${payload.scheduled.length} ${
          deliveryChannel === "whatsapp" ? "headless WhatsApp" : "manual"
        } reminder(s) for ${formatDateTimeLabel(scheduledAt)}.`,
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
    status: "sent" | "cancelled" | "scheduled",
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
          : status === "scheduled"
            ? "Scheduled reminder re-queued for retry."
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
      <div
        className={`status-banner ${
          whatsappStatus && (!whatsappStatus.reachable || !whatsappStatus.connected)
            ? "is-error"
            : ""
        }`}
        role="status"
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.75rem",
          marginBlockEnd: 0,
        }}
      >
        <div>
          {whatsappStatus?.reachable ? (
            whatsappStatus.connected ? (
              <>
                <strong>Headless WhatsApp Connected</strong> — Active provider:{" "}
                <code>
                  {whatsappStatus.provider ?? settings.whatsappProvider}
                </code>{" "}
                (ready for automatic Send Now &amp; scheduled dispatch)
              </>
            ) : (
              <>
                <strong>WhatsApp Not Connected</strong> —{" "}
                {whatsappStatus.provider === "dry_run"
                  ? "Currently in Dry-Run test mode. Connect Meta Cloud API or a Webhook Gateway to send live messages."
                  : whatsappStatus.reason ??
                    "Provider credentials are not configured yet."}
              </>
            )
          ) : (
            <>
              <strong>Headless WhatsApp Service Offline:</strong>{" "}
              {whatsappStatus?.error ??
                "Start whatsapp-service (npm run dev:all or Docker Compose) to send automatically without a browser."}
            </>
          )}
        </div>

        {(!whatsappStatus?.reachable || !whatsappStatus?.connected) && (
          <Link href="/whatsapp" className="btn btn-primary btn-sm">
            <span>Connect WhatsApp</span>
            <ArrowRightIcon />
          </Link>
        )}
      </div>

      {dueManualCount > 0 && (
        <div className="status-banner is-error" role="status" style={{ marginBlockEnd: 0 }}>
          You have {dueManualCount} manual scheduled reminder(s) due right now!
          Review them under Scheduled Reminders below.
        </div>
      )}

      <section className="workbench-pane" aria-label="Payment Reminder Controls">
        <div className="toolbar-row">
          <div>
            <h2 className="pane-title">
              Payment Reminders — Headless WhatsApp &amp; Google Messages
            </h2>
            <p className="pane-subtitle" style={{ marginBlockEnd: 0 }}>
              Aggregates unpaid balances across Standard Split and Paid on
              Behalf. Dispatch automatically via the headless{" "}
              <code>whatsapp-service</code> (<strong>Send Now</strong> or{" "}
              <strong>Schedule Date &amp; Time</strong>) or use manual Google
              Messages / SMS links.
            </p>
          </div>

          <div className="filter-group">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={summary.contacts.length === 0}
              onClick={handleCopyAllDigest}
            >
              <CopyIcon />
              <span>Copy All</span>
            </button>

            {sendTiming === "now" ? (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={summary.contacts.length === 0}
                  onClick={() =>
                    openManualQueue(summary.contacts.map(toQueueItem))
                  }
                >
                  Manual Messages Queue ({summary.contacts.length})
                </button>
                <button
                  type="button"
                  className="btn btn-paid"
                  disabled={
                    summary.contacts.length === 0 || busyKey === "whatsapp-send"
                  }
                  onClick={() =>
                    setConfirmWhatsAppTarget({
                      label: `all ${summary.contacts.length} unpaid contact(s)`,
                    })
                  }
                >
                  <SendIcon />
                  <span>Send WhatsApp Now ({summary.contacts.length})</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  summary.contacts.length === 0 || busyKey === "sched-all"
                }
                onClick={() => handleSchedule()}
              >
                <CalendarIcon />
                <span>
                  {busyKey === "sched-all"
                    ? "Scheduling..."
                    : `Schedule ${
                        deliveryChannel === "whatsapp" ? "WhatsApp" : "Manual"
                      } (${summary.contacts.length})`}
                </span>
              </button>
            )}
          </div>
        </div>

        <div
          className="toolbar-row"
          style={{
            paddingBlock: "0.75rem",
            borderBlock: "1px solid var(--border)",
            marginBlockEnd: "1rem",
          }}
        >
          <fieldset>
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
            <>
              <fieldset>
                <legend>Scheduled Channel</legend>
                <div className="radio-group" style={{ marginBlockStart: 0 }}>
                  <label className="radio-option">
                    <input
                      type="radio"
                      name="deliveryChannel"
                      checked={deliveryChannel === "whatsapp"}
                      onChange={() => setDeliveryChannel("whatsapp")}
                    />
                    Auto WhatsApp
                  </label>
                  <label className="radio-option">
                    <input
                      type="radio"
                      name="deliveryChannel"
                      checked={deliveryChannel === "manual"}
                      onChange={() => setDeliveryChannel("manual")}
                    />
                    Manual Queue
                  </label>
                </div>
              </fieldset>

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
            </>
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
                onChange={(e) => onChangeFilterDate(e.target.value || null)}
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
          <div className="empty-ledger">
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
                  <th scope="col">Drafted Message</th>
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
                                className={`tag ${
                                  item.section === "paid_on_behalf"
                                    ? "tag-iou"
                                    : "tag-split"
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
                            minInlineSize: "190px",
                          }}
                        >
                          <button
                            type="button"
                            className="btn btn-paid btn-sm"
                            onClick={() =>
                              setConfirmWhatsAppTarget({
                                contactIds: [contact.contactId],
                                label: `${contact.name} (${contact.phone})`,
                              })
                            }
                          >
                            <SendIcon />
                            <span>Send WhatsApp Now</span>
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
                            <CalendarIcon />
                            <span>
                              {busyKey === `sched-${contact.contactId}`
                                ? "Scheduling..."
                                : "Schedule Date/Time"}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleCopyMessage(queueItem)}
                          >
                            <CopyIcon />
                            <span>Copy Message</span>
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
                            onClick={() =>
                              setEditingContact({
                                id: contact.contactId,
                                name: contact.name,
                                phone: contact.phone,
                              })
                            }
                          >
                            <EditIcon />
                            <span>Edit Name / Phone</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => onSettleContact(contact.contactId)}
                          >
                            <CheckIcon />
                            <span>Mark All Paid</span>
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

      <section className="workbench-pane" aria-label="Scheduled Reminders">
        <h2 className="pane-title">
          Scheduled Reminders ({scheduled.length})
        </h2>
        <p className="pane-subtitle">
          Items set to <strong>Auto WhatsApp</strong> are dispatched
          automatically by <code>whatsapp-service</code> at the scheduled date
          &amp; time without any browser open.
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
                  <th scope="col">Channel</th>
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
                      <td data-label="Channel">
                        <span className="tag tag-split">
                          {item.deliveryChannel === "whatsapp"
                            ? "WhatsApp (Auto)"
                            : "Manual"}
                        </span>
                      </td>
                      <td data-label="Amount" className="tabular-num">
                        {formatPaise(
                          item.totalOwedPaise,
                          settings.currencyCode,
                          settings.currencySymbol,
                        )}
                      </td>
                      <td data-label="Status">
                        <span
                          className={`tag ${
                            item.status === "sent"
                              ? "tag-paid"
                              : item.status === "failed" || isDue
                                ? "tag-unpaid"
                                : item.status === "cancelled"
                                  ? "tag-split"
                                  : "tag-iou"
                          }`}
                        >
                          {isDue ? "Due Now" : item.status}
                        </span>
                        {item.errorMessage && (
                          <div className="field-hint">{item.errorMessage}</div>
                        )}
                      </td>
                      <td data-label="Actions">
                        {item.status === "scheduled" ||
                        item.status === "failed" ? (
                          <div
                            style={{
                              display: "flex",
                              flexWrap: "wrap",
                              gap: "0.4rem",
                            }}
                          >
                            {item.deliveryChannel === "whatsapp" ? (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() =>
                                  setConfirmWhatsAppTarget({
                                    scheduledReminderId: item.id,
                                    label: `${item.recipientName} (${item.recipientPhone})`,
                                  })
                                }
                              >
                                {item.status === "failed"
                                  ? "Retry WhatsApp"
                                  : "Send Now"}
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() =>
                                  openManualQueue([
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
                            )}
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
                          <span className="field-hint" suppressHydrationWarning>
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

      <section className="workbench-pane" aria-label="Reminder Delivery Logs">
        <h2 className="pane-title">Recent Reminder Logs</h2>
        <p className="pane-subtitle">
          Tracks headless WhatsApp dispatches, clipboard copies, Google Messages
          links, and SMS triggers in SQLite.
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
                        className={`tag ${
                          log.status === "sent"
                            ? "tag-paid"
                            : log.status === "failed"
                              ? "tag-unpaid"
                              : log.status === "skipped"
                                ? "tag-iou"
                                : "tag-split"
                        }`}
                      >
                        {log.status}
                      </span>
                      {log.externalMessageId && (
                        <div className="field-hint">
                          ID: {log.externalMessageId}
                        </div>
                      )}
                      {log.errorMessage && (
                        <div className="field-hint">{log.errorMessage}</div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmWhatsAppTarget !== null}
        title="Send via headless WhatsApp service?"
        description={
          confirmWhatsAppTarget
            ? `Dispatch itemized reminder message(s) to ${
                confirmWhatsAppTarget.label
              } using provider "${
                whatsappStatus?.provider ?? settings.whatsappProvider
              }"?`
            : ""
        }
        confirmLabel="Send WhatsApp"
        busy={busyKey === "whatsapp-send"}
        onConfirm={handleConfirmedWhatsAppSend}
        onCancel={() => setConfirmWhatsAppTarget(null)}
      />

      <dialog
        ref={editContactDialogRef}
        aria-labelledby={editContactTitleId}
        onCancel={(event) => {
          event.preventDefault();
          if (!busyKey) setEditingContact(null);
        }}
      >
        {editingContact && (
          <div className="dialog-body">
            <h2 id={editContactTitleId} className="dialog-title">
              Edit Contact Details
            </h2>
            <p className="pane-subtitle" style={{ marginBlockEnd: "0.9rem" }}>
              Updates the participant&apos;s name and WhatsApp number across
              all linked expenses and reminders.
            </p>
            <form className="form-stack" onSubmit={handleSaveEditedContact}>
              <div className="field">
                <label htmlFor="edit-contact-name">Name</label>
                <input
                  id="edit-contact-name"
                  className="input"
                  required
                  value={editingContact.name}
                  onChange={(e) =>
                    setEditingContact((prev) =>
                      prev ? { ...prev, name: e.target.value } : null,
                    )
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="edit-contact-phone">
                  Phone Number (with country code or 10 digits)
                </label>
                <input
                  id="edit-contact-phone"
                  type="tel"
                  className="input"
                  required
                  value={editingContact.phone}
                  onChange={(e) =>
                    setEditingContact((prev) =>
                      prev ? { ...prev, phone: e.target.value } : null,
                    )
                  }
                />
              </div>
              <div className="dialog-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busyKey !== null}
                  onClick={() => setEditingContact(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busyKey !== null}
                >
                  {busyKey?.startsWith("edit-contact-")
                    ? "Saving..."
                    : "Save Contact"}
                </button>
              </div>
            </form>
          </div>
        )}
      </dialog>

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
            <h2 id={queueTitleId} className="dialog-title">
              Manual Reminder ({queueIndex + 1} of {queueItems.length})
            </h2>
            <p className="pane-subtitle" style={{ marginBlockEnd: "0.75rem" }}>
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
