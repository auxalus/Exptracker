"use client";

import { useState } from "react";

import { formatPaise } from "@/lib/currency";
import type {
  AppSettings,
  TransactionRecord,
  TransactionSection,
} from "@/lib/types";
import { ConfirmDialog } from "./ConfirmDialog";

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

function formatDateTimeDisplay(isoLocal: string): string {
  const parsed = new Date(isoLocal);
  if (Number.isNaN(parsed.getTime())) return isoLocal;
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(parsed);
}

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
      : "Standard Expense Splits";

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
    <section className="card" aria-label={sectionTitle}>
      <div className="toolbar-row">
        <div>
          <h2 className="card-title">{sectionTitle}</h2>
          <p className="card-subtitle" style={{ marginBlockEnd: 0 }}>
            Toggle each person&apos;s payment status in real time. Unpaid items
            roll into your Payment Reminders tab.
          </p>
        </div>

        <div className="filter-group">
          <label htmlFor={`date-scope-${section}`} className="visually-hidden">
            Date filter
          </label>
          <select
            id={`date-scope-${section}`}
            className="select"
            style={{ minInlineSize: "130px", minBlockSize: "38px" }}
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
            style={{ minInlineSize: "130px", minBlockSize: "38px" }}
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
        <div
          style={{
            padding: "2rem 1rem",
            textAlign: "center",
            borderRadius: "0.75rem",
            border: "1px dashed var(--border)",
            color: "var(--text-muted)",
          }}
        >
          No transactions match the current filter in this section yet.
        </div>
      ) : (
        <div className="tx-list">
          {sectionTransactions.map((tx) => {
            const unpaidPaise = tx.shares
              .filter((s) => !s.isPaid)
              .reduce((sum, s) => sum + s.shareAmountPaise, 0);

            return (
              <article key={tx.id} className="tx-card">
                <div className="tx-card-header">
                  <div>
                    <h3 className="tx-title">{tx.description}</h3>
                    <div className="tx-meta">
                      <span
                        className={`badge ${
                          tx.section === "paid_on_behalf"
                            ? "badge-iou"
                            : "badge-split"
                        }`}
                      >
                        {tx.section === "paid_on_behalf"
                          ? "Paid on Behalf"
                          : "Standard Split"}
                      </span>
                      <span>
                        {SPLIT_METHOD_LABELS[tx.splitMethod] ?? tx.splitMethod}
                      </span>
                      <span>•</span>
                      <time dateTime={tx.occurredAt}>
                        {formatDateTimeDisplay(tx.occurredAt)}
                      </time>
                      {tx.notes && (
                        <>
                          <span>•</span>
                          <span>{tx.notes}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="tx-amount-block">
                    <div className="tx-total">
                      {formatPaise(
                        tx.totalAmountPaise,
                        settings.currencyCode,
                        settings.currencySymbol,
                      )}
                    </div>
                    <div className="tx-payer-share">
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
                          className={`badge ${
                            share.isPaid ? "badge-paid" : "badge-unpaid"
                          }`}
                        >
                          {share.isPaid ? "Paid" : "Unpaid"}
                        </span>

                        <button
                          type="button"
                          className={`btn btn-sm ${
                            share.isPaid ? "btn-secondary" : "btn-primary"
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
                          {busyShareId === share.id
                            ? "Updating..."
                            : share.isPaid
                              ? "Undo Paid"
                              : "Mark Paid"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBlockStart: "0.75rem",
                    fontSize: "0.85rem",
                    color: "var(--text-muted)",
                  }}
                >
                  <span>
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
                    className="btn btn-secondary btn-sm"
                    onClick={() => setPendingDeleteTx(tx)}
                  >
                    Delete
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
