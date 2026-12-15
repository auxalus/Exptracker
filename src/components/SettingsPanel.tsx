"use client";

import { useState } from "react";

import type { AppSettings, ContactRecord } from "@/lib/types";

interface SettingsPanelProps {
  settings: AppSettings;
  contacts: ContactRecord[];
  onSaveSettings: (next: Partial<AppSettings>) => Promise<void>;
}

const CURRENCY_PRESETS = [
  { code: "INR", symbol: "₹", country: "+91", label: "INR (₹) / India (+91)" },
  { code: "USD", symbol: "$", country: "+1", label: "USD ($) / US & CA (+1)" },
  { code: "GBP", symbol: "£", country: "+44", label: "GBP (£) / UK (+44)" },
  { code: "EUR", symbol: "€", country: "+49", label: "EUR (€) / EU (+49)" },
];

export function SettingsPanel({
  settings,
  contacts,
  onSaveSettings,
}: SettingsPanelProps) {
  const [currencyCode, setCurrencyCode] = useState(settings.currencyCode);
  const [currencySymbol, setCurrencySymbol] = useState(settings.currencySymbol);
  const [defaultCountryCode, setDefaultCountryCode] = useState(
    settings.defaultCountryCode,
  );
  const [userDisplayName, setUserDisplayName] = useState(
    settings.userDisplayName,
  );
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await onSaveSettings({
        currencyCode,
        currencySymbol,
        defaultCountryCode,
        userDisplayName,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="split-workspace">
      <section className="card" aria-label="Application Settings">
        <h2 className="card-title">Settings &amp; Regional Defaults</h2>
        <p className="card-subtitle">
          Stored locally in SQLite inside the persistent <code>.data/</code>{" "}
          volume. Applies to new splits and phone normalization.
        </p>

        <form className="form-stack" onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="preset-region">Quick Region Preset</label>
            <select
              id="preset-region"
              className="select"
              value={currencyCode}
              onChange={(e) => {
                const preset = CURRENCY_PRESETS.find(
                  (p) => p.code === e.target.value,
                );
                if (preset) {
                  setCurrencyCode(preset.code);
                  setCurrencySymbol(preset.symbol);
                  setDefaultCountryCode(preset.country);
                }
              }}
            >
              {CURRENCY_PRESETS.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label htmlFor="set-currency-symbol">Currency Symbol</label>
              <input
                id="set-currency-symbol"
                className="input"
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="set-country-code">Default Country Code</label>
              <input
                id="set-country-code"
                className="input"
                value={defaultCountryCode}
                onChange={(e) => setDefaultCountryCode(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="set-display-name">Your Display Name</label>
            <input
              id="set-display-name"
              className="input"
              value={userDisplayName}
              onChange={(e) => setUserDisplayName(e.target.value)}
            />
          </div>

          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Saving settings..." : "Save Settings"}
          </button>
        </form>
      </section>

      <div className="form-stack">
        <section className="card" aria-label="Docker and Cloud Deployment">
          <h2 className="card-title">
            Docker &amp; Cloud Deployment (No Browser Automation)
          </h2>
          <p className="card-subtitle">
            Exptracker runs as a single self-contained Next.js + SQLite server
            with zero headless browser dependencies or remote debugging flags.
          </p>

          <div className="field-hint">
            1. Run locally or on any cloud VM with Docker Compose:
          </div>
          <pre className="code-block">docker compose up -d --build</pre>

          <div className="field-hint">
            2. Persistent SQLite database volume mount &amp; health endpoint:
          </div>
          <pre className="code-block">
            EXPTRACKER_DB_PATH=/app/.data/exptracker.db{"\n"}GET /api/health
          </pre>

          <div className="field-hint">
            3. Google Messages Workflow:
          </div>
          <p className="field-hint" style={{ marginBlockStart: "0.25rem" }}>
            Open the <strong>Payment Reminders &amp; Messages</strong> tab,
            choose <strong>Send Now</strong> or schedule a{" "}
            <strong>Date &amp; Time</strong>, copy the phone number and
            pre-formatted itemized message, and paste directly into your active{" "}
            <code>messages.google.com/web</code> browser tab (or tap{" "}
            <strong>Open SMS App</strong> on mobile/Continuity).
          </p>
        </section>

        <section className="card" aria-label="Saved Contacts Directory">
          <h2 className="card-title">Saved Contacts ({contacts.length})</h2>
          <p className="card-subtitle">
            Automatically built as you log transactions; deduplicated by
            normalized phone number.
          </p>

          {contacts.length === 0 ? (
            <p className="field-hint">
              No contacts saved yet. Add a participant when logging an expense.
            </p>
          ) : (
            <ul
              style={{
                margin: 0,
                padding: 0,
                listStyle: "none",
                display: "flex",
                flexDirection: "column",
                gap: "0.45rem",
              }}
              role="list"
            >
              {contacts.map((c) => (
                <li key={c.id} className="share-row">
                  <span className="share-name">{c.name}</span>
                  <span className="share-phone">{c.phone}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
