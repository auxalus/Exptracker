"use client";

import { useState } from "react";

import { formatPaise } from "@/lib/currency";
import { formatDateTimeLabel } from "@/lib/dateFormat";
import type {
  AppSettings,
  TransactionRecord,
  TransactionSection,
} from "@/lib/types";
import { ConfirmDialog } from "./ConfirmDialog";
import { CheckIcon, TrashIcon } from "./Icons";

interface TransactionListProps {
  section: TransactionSection;
  transactions: TransactionRecord[];
  todayDate: string;
  settings: AppSettings;
  onToggleSharePaid: (shareId: number, nextIsPaid: boolean) => Promise<void>;
  onDeleteTransaction: (transactionId: number) => Promise<void>;
}

const SPLIT_METHOD_LABELS: Record<string, string> = {
  equal: "Equal Split",
  custom_amount: "Custom Amounts",
  percentage: "Percentage Split",
  full_iou: "100% Covered IOU",
};

export function TransactionList({
  section,
  transactions,
  todayDate,
  settings,
  onToggleSharePaid,
  onDeleteTransaction,
}: TransactionListProps) {
  const [statusFilter, setStatusFilter] = useState<"all" | "unpaid" | "paid">(
    "all",
  );
  const [dateScope, setDateScope] = useState<"today" | "all">("all");
  const [busyShareId, setBusyShareId] = useState<number | null>(null);
  const [pendingDeleteTx, setPendingDeleteTx] =
    useState<TransactionRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const sectionTransactions = transactions.filter((tx) => {
    if (tx.section !== section) return false;
    if (dateScope === "today" && tx.occurredDate !== todayDate) return false;
    if (statusFilter === "unpaid") {
      return tx.shares.some((share) => !share.isPaid);
    }
    if (statusFilter === "paid") {
      return tx.shares.every((share) => share.isPaid);
    }
    return true;
  });

  const sectionTitle =
    section === "paid_on_behalf"
      ? "Paid on Behalf Ledger (IOUs)"
      : "Standard Clearing Ledger";

  async function handleToggle(shareId: number, nextIsPaid: boolean) {
    setBusyShareId(shareId);
    try {
      await onToggleSharePaid(shareId, nextIsPaid);
    } finally {
      setBusyShareId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!pendingDeleteTx) return;
    setDeleting(true);
    try {
      await onDeleteTransaction(pendingDeleteTx.id);
      setPendingDeleteTx(null);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section className="workbench-pane" aria-label={sectionTitle}>
      <div className="toolbar-row">
        <div>
          <h2 className="pane-title">{sectionTitle}</h2>
          <p className="pane-subtitle" style={{ marginBlockEnd: 0 }}>
            Toggle each person&apos;s settlement in real time. Unpaid shares
            flow into Reminders &amp; WhatsApp.
          </p>
        </div>

        <div className="filter-group">
          <label htmlFor={`date-scope-${section}`} className="visually-hidden">
            Date filter
          </label>
          <select
            id={`date-scope-${section}`}
            className="select"
            style={{ minInlineSize: "130px", minBlockSize: "40px" }}
            value={dateScope}
            onChange={(e) => setDateScope(e.target.value as "today" | "all")}
          >
            <option value="all">All dates</option>
            <option value="today">Today ({todayDate})</option>
          </select>

          <label
            htmlFor={`status-filter-${section}`}
            className="visually-hidden"
          >
            Payment status filter
          </label>
          <select
            id={`status-filter-${section}`}
            className="select"
            style={{ minInlineSize: "130px", minBlockSize: "40px" }}
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as "all" | "unpaid" | "paid")
            }
          >
            <option value="all">All statuses</option>
            <option value="unpaid">Unpaid only</option>
            <option value="paid">Settled only</option>
          </select>
        </div>
      </div>

      {sectionTransactions.length === 0 ? (
        <div className="empty-ledger">
          No entries match this filter yet. Add an expense or switch date/status
          filters above.
        </div>
      ) : (
        <div className="ledger-list">
          {sectionTransactions.map((tx) => {
            const totalParticipantsPaise = tx.shares.reduce(
              (sum, s) => sum + s.shareAmountPaise,
              0,
            );
            const paidPaise = tx.shares
              .filter((s) => s.isPaid)
              .reduce((sum, s) => sum + s.shareAmountPaise, 0);
            const unpaidPaise = totalParticipantsPaise - paidPaise;
            const settledPct =
              totalParticipantsPaise > 0
                ? Math.round((paidPaise / totalParticipantsPaise) * 100)
                : 100;

            return (
              <article key={tx.id} className="ledger-entry">
                <div className="ledger-entry-header">
                  <div>
                    <h3 className="ledger-entry-title">{tx.description}</h3>
                    <div className="ledger-entry-meta">
                      <span
                        className={`tag ${
                          tx.section === "paid_on_behalf"
                            ? "tag-iou"
                            : "tag-split"
                        }`}
                      >
                        <span className="status-dot is-filled" />
                        <span>
                          {tx.section === "paid_on_behalf"
                            ? "Paid on Behalf"
                            : "Standard Split"}
                        </span>
                      </span>
                      <span>
                        {SPLIT_METHOD_LABELS[tx.splitMethod] ?? tx.splitMethod}
                      </span>
                      <span>·</span>
                      <time dateTime={tx.occurredAt}>
                        {formatDateTimeLabel(tx.occurredAt, {
                          includeYear: false,
                        })}
                      </time>
                      {tx.notes && (
                        <>
                          <span>·</span>
                          <span>{tx.notes}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="ledger-entry-amount">
                    <div className="ledger-total">
                      {formatPaise(
                        tx.totalAmountPaise,
                        settings.currencyCode,
                        settings.currencySymbol,
                      )}
                    </div>
                    <div className="ledger-payer-note">
                      {tx.section === "paid_on_behalf"
                        ? "You owe ₹0.00 (100% owed)"
                        : `Your share: ${formatPaise(
                            tx.payerSharePaise,
                            settings.currencyCode,
                            settings.currencySymbol,
                          )}`}
                    </div>
                  </div>
                </div>

                <div
                  className="ratio-bar"
                  style={{ blockSize: "4px", marginBlockStart: "0.6rem" }}
                  aria-label={`${settledPct}% of participants paid`}
                >
                  <span
                    className="ratio-segment-paid"
                    style={{ inlineSize: `${settledPct}%` }}
                  />
                </div>

                <div className="share-rows">
                  {tx.shares.map((share) => (
                    <div key={share.id} className="share-row">
                      <div className="share-person">
                        <span className="share-name">
                          {share.participantName}
                        </span>
                        <span className="share-phone">
                          {share.participantPhone}
                        </span>
                      </div>

                      <div className="share-actions">
                        <span className="share-amount">
                          {formatPaise(
                            share.shareAmountPaise,
                            settings.currencyCode,
                            settings.currencySymbol,
                          )}
                        </span>

                        <span
                          className={`tag ${
                            share.isPaid ? "tag-paid" : "tag-unpaid"
                          }`}
                        >
                          <span
                            className={`status-dot ${
                              share.isPaid ? "is-filled" : "is-hollow"
                            }`}
                          />
                          <span>{share.isPaid ? "Paid" : "Unpaid"}</span>
                        </span>

                        <button
                          type="button"
                          className={`btn btn-sm ${
                            share.isPaid ? "btn-secondary" : "btn-paid"
                          }`}
                          aria-pressed={share.isPaid}
                          aria-label={
                            share.isPaid
                              ? `Mark ${share.participantName} as unpaid for ${tx.description}`
                              : `Mark ${share.participantName} as paid for ${tx.description}`
                          }
                          disabled={busyShareId === share.id}
                          onClick={() => handleToggle(share.id, !share.isPaid)}
                        >
                          {!share.isPaid && <CheckIcon />}
                          <span>
                            {busyShareId === share.id
                              ? "Updating..."
                              : share.isPaid
                                ? "Undo Paid"
                                : "Mark Paid"}
                          </span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="ledger-entry-footer">
                  <span className="tabular-num">
                    {unpaidPaise > 0
                      ? `Pending collection: ${formatPaise(
                          unpaidPaise,
                          settings.currencyCode,
                          settings.currencySymbol,
                        )}`
                      : "All participants settled"}
                  </span>
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm"
                    onClick={() => setPendingDeleteTx(tx)}
                  >
                    <TrashIcon />
                    <span>Delete</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={pendingDeleteTx !== null}
        title="Delete this transaction?"
        description={
          pendingDeleteTx
            ? `Remove "${pendingDeleteTx.description}" (${formatPaise(
                pendingDeleteTx.totalAmountPaise,
                settings.currencyCode,
                settings.currencySymbol,
              )}) and all associated participant shares?`
            : ""
        }
        confirmLabel="Delete Transaction"
        confirmVariant="danger"
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDeleteTx(null)}
      />
    </section>
  );
}
