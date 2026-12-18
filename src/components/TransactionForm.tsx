"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { formatPaise, parseAmountToPaise } from "@/lib/currency";
import { computeTransactionShares } from "@/lib/splits";
import type {
  AppSettings,
  ContactRecord,
  SplitMethod,
  TransactionRecord,
  TransactionSection,
} from "@/lib/types";
import { ArrowRightIcon, PlusIcon, TrashIcon } from "./Icons";

interface ParticipantDraft {
  uid: string;
  name: string;
  phone: string;
  customAmount: string;
  percentage: string;
}

interface TransactionFormProps {
  defaultSection: TransactionSection;
  defaultOccurredAt: string;
  settings: AppSettings;
  contacts: ContactRecord[];
  whatsappConnected?: boolean;
  onCreated: (tx: TransactionRecord) => void;
  onOpenContactsTab?: () => void;
  onAnnounce: (message: string, isError?: boolean) => void;
}

function makeEmptyParticipant(uid: string): ParticipantDraft {
  return {
    uid,
    name: "",
    phone: "",
    customAmount: "",
    percentage: "",
  };
}

export function TransactionForm({
  defaultSection,
  defaultOccurredAt,
  settings,
  contacts,
  whatsappConnected = false,
  onCreated,
  onOpenContactsTab,
  onAnnounce,
}: TransactionFormProps) {
  const formHeadingId = useId();
  const baseFieldId = useId();
  const contactsDatalistId = useId();
  const contactSearchId = useId();
  const phoneHintId = useId();
  const nextParticipantSeqRef = useRef(1);
  const descriptionId = `${baseFieldId}-description`;
  const amountId = `${baseFieldId}-amount`;
  const datetimeId = `${baseFieldId}-datetime`;
  const notesId = `${baseFieldId}-notes`;
  const descriptionInputRef = useRef<HTMLInputElement>(null);
  const amountInputRef = useRef<HTMLInputElement>(null);

  const [section, setSection] = useState<TransactionSection>(defaultSection);
  const [description, setDescription] = useState("");
  const [totalAmount, setTotalAmount] = useState("");
  const [occurredAt, setOccurredAt] = useState(defaultOccurredAt);
  const [splitMethod, setSplitMethod] = useState<SplitMethod>("equal");
  const [includePayer, setIncludePayer] = useState(true);
  const [notes, setNotes] = useState("");
  const [sendWhatsAppNow, setSendWhatsAppNow] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [contactSearch, setContactSearch] = useState("");
  const [participants, setParticipants] = useState<ParticipantDraft[]>(() => [
    makeEmptyParticipant(`${baseFieldId}-p-0`),
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const quickPickContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    const list = q
      ? contacts.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.phone.toLowerCase().includes(q),
        )
      : contacts;
    return list.slice(0, 8);
  }, [contacts, contactSearch]);

  useEffect(() => {
    setSection(defaultSection);
    setFormError(null);
    if (defaultSection === "paid_on_behalf") {
      setIncludePayer(false);
    } else {
      setIncludePayer(true);
    }
  }, [defaultSection]);

  const effectiveIncludePayer =
    section === "paid_on_behalf" ? false : includePayer;

  const livePreview = useMemo(() => {
    try {
      const totalAmountPaise = parseAmountToPaise(totalAmount);
      const validParticipants = participants.filter(
        (p) => p.name.trim() || p.phone.trim(),
      );
      if (validParticipants.length === 0) {
        return { error: null, result: null };
      }

      const result = computeTransactionShares({
        totalAmountPaise,
        section,
        splitMethod,
        includePayer: effectiveIncludePayer,
        participants: validParticipants.map((p) => ({
          name: p.name.trim() || "Participant",
          phone: p.phone.trim() || "0000000000",
          customAmount:
            splitMethod === "custom_amount" && p.customAmount.trim() !== ""
              ? Number(p.customAmount)
              : undefined,
          percentage:
            splitMethod === "percentage" && p.percentage.trim() !== ""
              ? Number(p.percentage)
              : undefined,
        })),
      });
      return { error: null, result };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : null,
        result: null,
      };
    }
  }, [totalAmount, participants, section, splitMethod, effectiveIncludePayer]);

  function nextUid() {
    const seq = nextParticipantSeqRef.current;
    nextParticipantSeqRef.current += 1;
    return `${baseFieldId}-p-${seq}`;
  }

  function addParticipantRow() {
    setParticipants((prev) => [...prev, makeEmptyParticipant(nextUid())]);
  }

  function removeParticipantRow(uid: string) {
    setParticipants((prev) =>
      prev.length > 1 ? prev.filter((p) => p.uid !== uid) : prev,
    );
  }

  function updateParticipant(
    uid: string,
    patch: Partial<ParticipantDraft>,
  ) {
    setFormError(null);
    setParticipants((prev) =>
      prev.map((item) => {
        if (item.uid !== uid) return item;
        const next = { ...item, ...patch };
        if (patch.name !== undefined && !patch.phone) {
          const match = contacts.find(
            (c) => c.name.toLowerCase() === patch.name?.trim().toLowerCase(),
          );
          if (match) {
            next.phone = match.phone;
          }
        }
        return next;
      }),
    );
  }

  function quickAddSavedContact(contact: ContactRecord) {
    setFormError(null);
    setParticipants((prev) => {
      const alreadyPresent = prev.some(
        (p) =>
          p.phone.replace(/\D/g, "").slice(-10) ===
          contact.phoneNormalized.replace(/\D/g, "").slice(-10),
      );
      if (alreadyPresent) return prev;

      const emptyIndex = prev.findIndex(
        (p) => !p.name.trim() && !p.phone.trim(),
      );
      if (emptyIndex !== -1) {
        return prev.map((p, idx) =>
          idx === emptyIndex
            ? { ...p, name: contact.name, phone: contact.phone }
            : p,
        );
      }

      return [
        ...prev,
        {
          ...makeEmptyParticipant(nextUid()),
          name: contact.name,
          phone: contact.phone,
        },
      ];
    });
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    if (!description.trim()) {
      setFormError("Please enter a transaction description.");
      descriptionInputRef.current?.focus();
      return;
    }

    let parsedTotalPaise: number;
    try {
      parsedTotalPaise = parseAmountToPaise(totalAmount);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Enter a valid total amount.",
      );
      amountInputRef.current?.focus();
      return;
    }

    const filledParticipants = participants.filter(
      (p) => p.name.trim() || p.phone.trim(),
    );
    if (filledParticipants.length === 0) {
      setFormError("Add at least one participant with name and phone number.");
      return;
    }

    for (const participant of filledParticipants) {
      if (!participant.name.trim() || !participant.phone.trim()) {
        setFormError(
          "Every participant needs both a name and a phone number for reminders.",
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          description: description.trim(),
          totalAmount: parsedTotalPaise / 100,
          occurredAt,
          section,
          splitMethod,
          includePayer: effectiveIncludePayer,
          notes: notes.trim(),
          participants: filledParticipants.map((p) => ({
            name: p.name.trim(),
            phone: p.phone.trim(),
            customAmount:
              splitMethod === "custom_amount"
                ? Number(p.customAmount)
                : undefined,
            percentage:
              splitMethod === "percentage" ? Number(p.percentage) : undefined,
          })),
          sendWhatsAppNow,
        }),
      });

      const payload = (await response.json()) as {
        transaction?: TransactionRecord;
        whatsappDispatch?: {
          sentCount: number;
          failedCount: number;
          error?: string;
        } | null;
        error?: string;
      };

      if (!response.ok || !payload.transaction) {
        throw new Error(payload.error ?? "Could not save transaction.");
      }

      onCreated(payload.transaction);

      const amountLabel = formatPaise(
        payload.transaction.totalAmountPaise,
        settings.currencyCode,
        settings.currencySymbol,
      );
      if (payload.whatsappDispatch) {
        if (
          payload.whatsappDispatch.error &&
          payload.whatsappDispatch.sentCount === 0
        ) {
          onAnnounce(
            `Logged "${payload.transaction.description}" (${amountLabel}), but WhatsApp dispatch failed: ${payload.whatsappDispatch.error}`,
            true,
          );
        } else {
          onAnnounce(
            `Logged "${payload.transaction.description}" (${amountLabel}) and sent ${payload.whatsappDispatch.sentCount} headless WhatsApp message(s)${
              payload.whatsappDispatch.failedCount > 0
                ? ` (${payload.whatsappDispatch.failedCount} failed)`
                : ""
            }.`,
            payload.whatsappDispatch.failedCount > 0,
          );
        }
      } else {
        onAnnounce(
          `Logged "${payload.transaction.description}" (${amountLabel}).`,
        );
      }

      setDescription("");
      setTotalAmount("");
      setNotes("");
      setShowNotes(false);
      setSendWhatsAppNow(false);
      setParticipants([makeEmptyParticipant(nextUid())]);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to save transaction.";
      setFormError(msg);
      onAnnounce(msg, true);
    } finally {
      setSubmitting(false);
    }
  }

  const previewSplitPct = useMemo(() => {
    if (!livePreview.result) return { payer: 0, owed: 0 };
    const total =
      livePreview.result.payerSharePaise +
      livePreview.result.shares.reduce((s, item) => s + item.shareAmountPaise, 0);
    if (total <= 0) return { payer: 0, owed: 0 };
    const payer = Math.round((livePreview.result.payerSharePaise / total) * 100);
    return { payer, owed: 100 - payer };
  }, [livePreview.result]);

  return (
    <section
      className="workbench-pane is-sticky"
      aria-labelledby={formHeadingId}
    >
      <h2 id={formHeadingId} className="pane-title">
        {section === "paid_on_behalf"
          ? "Log Paid on Behalf (100% IOU)"
          : "Log Shared Expense"}
      </h2>
      <p className="pane-subtitle">
        {section === "paid_on_behalf"
          ? "Your share stays 0 — friends owe 100%."
          : "Split by equal share, exact amounts, or percentages."}
      </p>

      <form
        className="form-stack"
        onSubmit={handleSubmit}
        aria-labelledby={formHeadingId}
        noValidate
      >
        <fieldset>
          <legend>Transaction Section</legend>
          <div className="segmented-control">
            <label
              className={`segmented-option ${
                section === "standard_split" ? "is-active-split" : ""
              }`}
            >
              <input
                type="radio"
                name="section"
                value="standard_split"
                checked={section === "standard_split"}
                onChange={() => {
                  setSection("standard_split");
                  setIncludePayer(true);
                  setFormError(null);
                }}
              />
              <span>Standard Split</span>
            </label>
            <label
              className={`segmented-option ${
                section === "paid_on_behalf" ? "is-active-iou" : ""
              }`}
            >
              <input
                type="radio"
                name="section"
                value="paid_on_behalf"
                checked={section === "paid_on_behalf"}
                onChange={() => {
                  setSection("paid_on_behalf");
                  setIncludePayer(false);
                  setFormError(null);
                }}
              />
              <span>Paid on Behalf IOU</span>
            </label>
          </div>
        </fieldset>

        <div className="field">
          <label htmlFor={descriptionId}>Transaction Description</label>
          <input
            ref={descriptionInputRef}
            id={descriptionId}
            name="description"
            type="text"
            className="input"
            required
            enterKeyHint="next"
            placeholder={
              section === "paid_on_behalf"
                ? "e.g. Uber cab booked for Rahul"
                : "e.g. Team dinner at Truffles"
            }
            value={description}
            onChange={(e) => {
              setFormError(null);
              setDescription(e.target.value);
            }}
          />
        </div>

        <div className="form-row-2 is-amount-date">
          <div className="field">
            <label htmlFor={amountId}>
              Total ({settings.currencySymbol})
            </label>
            <input
              ref={amountInputRef}
              id={amountId}
              name="totalAmount"
              type="text"
              inputMode="decimal"
              className="input tabular-num"
              required
              enterKeyHint="next"
              placeholder="600.00"
              value={totalAmount}
              onChange={(e) => {
                setFormError(null);
                setTotalAmount(e.target.value);
              }}
            />
          </div>

          <div className="field">
            <label htmlFor={datetimeId}>Date &amp; Time</label>
            <input
              id={datetimeId}
              name="occurredAt"
              type="datetime-local"
              className="input tabular-num"
              required
              value={occurredAt}
              onChange={(e) => {
                setFormError(null);
                setOccurredAt(e.target.value);
              }}
            />
          </div>
        </div>

        <fieldset>
          <legend>
            {section === "paid_on_behalf"
              ? "Covered Share Distribution"
              : "Split Method"}
          </legend>
          <div className="radio-group">
            <label className="radio-option">
              <input
                type="radio"
                name="splitMethod"
                value="equal"
                checked={splitMethod === "equal"}
                onChange={() => setSplitMethod("equal")}
              />
              Equal
            </label>
            <label className="radio-option">
              <input
                type="radio"
                name="splitMethod"
                value="custom_amount"
                checked={splitMethod === "custom_amount"}
                onChange={() => setSplitMethod("custom_amount")}
              />
              Amounts ({settings.currencySymbol})
            </label>
            <label className="radio-option">
              <input
                type="radio"
                name="splitMethod"
                value="percentage"
                checked={splitMethod === "percentage"}
                onChange={() => setSplitMethod("percentage")}
              />
              Percent (%)
            </label>
          </div>

          {section === "standard_split" ? (
            <label
              className="checkbox-option"
              style={{ marginBlockStart: "0.2rem" }}
            >
              <input
                type="checkbox"
                checked={includePayer}
                onChange={(e) => setIncludePayer(e.target.checked)}
              />
              Include me ({settings.userDisplayName}) in split
            </label>
          ) : (
            <p className="field-hint" style={{ margin: "0.2rem 0 0" }}>
              Your share stays{" "}
              {formatPaise(0, settings.currencyCode, settings.currencySymbol)}{" "}
              (100% owed by participants).
            </p>
          )}
        </fieldset>

        <div className="field">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "0.5rem",
            }}
          >
            <span style={{ fontSize: "0.875rem", fontWeight: 700 }}>
              Participants
            </span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
              {onOpenContactsTab && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={onOpenContactsTab}
                >
                  <span>Contacts</span>
                  <ArrowRightIcon />
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={addParticipantRow}
              >
                <PlusIcon />
                <span>Add Row</span>
              </button>
            </div>
          </div>

          <span id={phoneHintId} className="visually-hidden">
            10-digit phone numbers default to {settings.defaultCountryCode}.
          </span>

          {contacts.length > 0 && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.45rem",
                marginBlock: "0.35rem",
              }}
            >
              {contacts.length > 8 && (
                <div>
                  <label
                    htmlFor={contactSearchId}
                    className="visually-hidden"
                  >
                    Filter saved contacts
                  </label>
                  <input
                    id={contactSearchId}
                    type="search"
                    className="input"
                    placeholder={`Search ${contacts.length} saved contacts...`}
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                  />
                </div>
              )}
              <div
                className="quick-pick-strip"
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "0.4rem",
                }}
                aria-label="Quick-add saved contacts"
              >
                {quickPickContacts.map((contact) => (
                  <button
                    key={contact.id}
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => quickAddSavedContact(contact)}
                  >
                    <PlusIcon />
                    <span>{contact.name}</span>
                  </button>
                ))}
                {contacts.length > 8 && quickPickContacts.length === 0 && (
                  <span className="field-hint">
                    No saved contacts match &ldquo;{contactSearch}&rdquo;.
                  </span>
                )}
              </div>
            </div>
          )}

          <datalist id={contactsDatalistId}>
            {contacts.map((c) => (
              <option key={c.id} value={c.name}>
                {c.phone}
              </option>
            ))}
          </datalist>

          <div className="participant-list">
            {participants.map((participant, idx) => {
              const showSplitField =
                splitMethod === "custom_amount" || splitMethod === "percentage";

              return (
                <div
                  key={participant.uid}
                  className={`participant-row ${
                    showSplitField ? "has-split-input" : ""
                  }`}
                >
                  <div className="field">
                    <label htmlFor={`p-name-${participant.uid}`}>
                      Name #{idx + 1}
                    </label>
                    <input
                      id={`p-name-${participant.uid}`}
                      type="text"
                      className="input"
                      list={contactsDatalistId}
                      placeholder="Rahul"
                      value={participant.name}
                      onChange={(e) =>
                        updateParticipant(participant.uid, {
                          name: e.target.value,
                        })
                      }
                    />
                  </div>

                  <div className="field">
                    <label htmlFor={`p-phone-${participant.uid}`}>
                      Phone ({settings.defaultCountryCode}) #{idx + 1}
                    </label>
                    <input
                      id={`p-phone-${participant.uid}`}
                      type="tel"
                      inputMode="tel"
                      className="input mono-data"
                      aria-describedby={phoneHintId}
                      placeholder="9876543210"
                      value={participant.phone}
                      onChange={(e) =>
                        updateParticipant(participant.uid, {
                          phone: e.target.value,
                        })
                      }
                    />
                  </div>

                  {splitMethod === "custom_amount" && (
                    <div className="field">
                      <label htmlFor={`p-amt-${participant.uid}`}>
                        Share ({settings.currencySymbol})
                      </label>
                      <input
                        id={`p-amt-${participant.uid}`}
                        type="text"
                        inputMode="decimal"
                        className="input tabular-num"
                        placeholder="0.00"
                        value={participant.customAmount}
                        onChange={(e) =>
                          updateParticipant(participant.uid, {
                            customAmount: e.target.value,
                          })
                        }
                      />
                    </div>
                  )}

                  {splitMethod === "percentage" && (
                    <div className="field">
                      <label htmlFor={`p-pct-${participant.uid}`}>
                        Share (%)
                      </label>
                      <input
                        id={`p-pct-${participant.uid}`}
                        type="text"
                        inputMode="decimal"
                        className="input tabular-num"
                        placeholder="50"
                        value={participant.percentage}
                        onChange={(e) =>
                          updateParticipant(participant.uid, {
                            percentage: e.target.value,
                          })
                        }
                      />
                    </div>
                  )}

                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={participants.length === 1}
                    aria-label={`Remove participant ${
                      participant.name.trim() || `#${idx + 1}`
                    }`}
                    onClick={() => removeParticipantRow(participant.uid)}
                  >
                    <TrashIcon />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {showNotes && (
          <div className="field">
            <label htmlFor={notesId}>Notes (optional)</label>
            <input
              id={notesId}
              type="text"
              className="input"
              placeholder="Optional context included for reference"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        )}

        {livePreview.result && (
          <div className="preview-box" aria-label="Live split preview">
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "baseline",
                gap: "0.5rem",
              }}
            >
              <strong>Live Clearing Preview</strong>
              <span className="tabular-num">
                Your share:{" "}
                {formatPaise(
                  livePreview.result.payerSharePaise,
                  settings.currencyCode,
                  settings.currencySymbol,
                )}
              </span>
            </div>
            <div className="ratio-bar" aria-hidden="true">
              <span
                className="ratio-segment-split"
                style={{ inlineSize: `${previewSplitPct.payer}%` }}
              />
              <span
                className="ratio-segment-iou"
                style={{ inlineSize: `${previewSplitPct.owed}%` }}
              />
            </div>
            <ul
              style={{
                margin: "0.55rem 0 0",
                paddingInlineStart: "1.15rem",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {livePreview.result.shares.map((share, idx) => (
                <li key={`${share.name}-${idx}`}>
                  {share.name}:{" "}
                  <strong>
                    {formatPaise(
                      share.shareAmountPaise,
                      settings.currencyCode,
                      settings.currencySymbol,
                    )}
                  </strong>
                </li>
              ))}
            </ul>
          </div>
        )}

        {livePreview.error &&
          totalAmount.trim() !== "" &&
          participants.some((p) => p.name.trim() || p.phone.trim()) && (
            <div className="preview-error">{livePreview.error}</div>
          )}

        {formError && (
          <div className="preview-error" role="alert">
            {formError}
          </div>
        )}

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.45rem",
          }}
        >
          <label className="checkbox-option">
            <input
              type="checkbox"
              checked={sendWhatsAppNow}
              onChange={(e) => setSendWhatsAppNow(e.target.checked)}
            />
            Send WhatsApp now ({settings.whatsappProvider})
          </label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-expanded={showNotes}
              onClick={() => setShowNotes((prev) => !prev)}
            >
              <PlusIcon />
              <span>{showNotes ? "Hide Note" : "Add Note"}</span>
            </button>
            {!whatsappConnected && (
              <Link href="/whatsapp" className="btn btn-secondary btn-sm">
                <span>Connect WhatsApp</span>
                <ArrowRightIcon />
              </Link>
            )}
          </div>
        </div>

        <button
          type="submit"
          className="btn btn-primary"
          disabled={submitting}
        >
          {submitting
            ? "Saving transaction..."
            : section === "paid_on_behalf"
              ? "Log Paid on Behalf IOU"
              : "Save Split Expense"}
        </button>
      </form>
    </section>
  );
}
