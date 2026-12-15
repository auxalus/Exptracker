"use client";

import Link from "next/link";
import { useState } from "react";

import type {
  AppSettings,
  ClientSettings,
  ContactRecord,
  WhatsAppProviderType,
} from "@/lib/types";
import type { WhatsAppServiceStatus } from "./RemindersPanel";

export type { ClientSettings };

interface SettingsPanelProps {
  settings: ClientSettings;
  contacts: ContactRecord[];
  whatsappStatus: WhatsAppServiceStatus | null;
  onSaveSettings: (next: Partial<AppSettings>) => Promise<void>;
  onRefreshWhatsAppStatus: () => Promise<void>;
  onOpenContactsTab?: () => void;
  onAnnounce: (message: string, isError?: boolean) => void;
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
  whatsappStatus,
  onSaveSettings,
  onRefreshWhatsAppStatus,
  onOpenContactsTab,
  onAnnounce,
}: SettingsPanelProps) {
  const [currencyCode, setCurrencyCode] = useState(settings.currencyCode);
  const [currencySymbol, setCurrencySymbol] = useState(settings.currencySymbol);
  const [defaultCountryCode, setDefaultCountryCode] = useState(
    settings.defaultCountryCode,
  );
  const [userDisplayName, setUserDisplayName] = useState(
    settings.userDisplayName,
  );

  const [whatsappProvider, setWhatsappProvider] =
    useState<WhatsAppProviderType>(settings.whatsappProvider);
  const [metaPhoneId, setMetaPhoneId] = useState(
    settings.whatsappMetaPhoneNumberId,
  );
  const [metaApiVersion, setMetaApiVersion] = useState(
    settings.whatsappMetaApiVersion,
  );
  const [metaAccessToken, setMetaAccessToken] = useState("");
  const [metaTemplateName, setMetaTemplateName] = useState(
    settings.whatsappMetaTemplateName,
  );
  const [metaTemplateLang, setMetaTemplateLang] = useState(
    settings.whatsappMetaTemplateLang,
  );

  const [webhookUrl, setWebhookUrl] = useState(settings.whatsappWebhookUrl);
  const [webhookAuthHeader, setWebhookAuthHeader] = useState(
    settings.whatsappWebhookAuthHeader,
  );
  const [webhookAuthValue, setWebhookAuthValue] = useState("");

  const [testPhone, setTestPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await onSaveSettings({
        currencyCode,
        currencySymbol,
        defaultCountryCode,
        userDisplayName,
        whatsappProvider,
        whatsappMetaPhoneNumberId: metaPhoneId,
        whatsappMetaApiVersion: metaApiVersion,
        whatsappMetaAccessToken: metaAccessToken,
        whatsappMetaTemplateName: metaTemplateName,
        whatsappMetaTemplateLang: metaTemplateLang,
        whatsappWebhookUrl: webhookUrl,
        whatsappWebhookAuthHeader: webhookAuthHeader,
        whatsappWebhookAuthValue: webhookAuthValue,
      });
      setMetaAccessToken("");
      setWebhookAuthValue("");
      await onRefreshWhatsAppStatus();
    } finally {
      setSaving(false);
    }
  }

  async function handleTestWhatsApp() {
    setTesting(true);
    try {
      const response = await fetch("/api/whatsapp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientPhone: testPhone.trim() || undefined,
        }),
      });
      const payload = (await response.json()) as {
        message?: string;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(payload.error ?? "WhatsApp service test failed.");
      }
      await onRefreshWhatsAppStatus();
      onAnnounce(payload.message ?? "WhatsApp service test succeeded.");
    } catch (err) {
      onAnnounce(
        err instanceof Error ? err.message : "WhatsApp test failed.",
        true,
      );
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="split-workspace">
      <section className="card" aria-label="Settings and WhatsApp Provider">
        <h2 className="card-title">
          Regional Defaults &amp; Headless WhatsApp Service
        </h2>
        <p className="card-subtitle">
          Stored in shared SQLite (<code>.data/exptracker.db</code>) or
          overridden via environment variables in Docker Compose.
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

          <fieldset>
            <legend>Pluggable Headless WhatsApp Provider</legend>
            <div className="radio-group">
              <label className="radio-option">
                <input
                  type="radio"
                  name="waProvider"
                  checked={whatsappProvider === "baileys_qr"}
                  onChange={() => setWhatsappProvider("baileys_qr")}
                />
                Personal WhatsApp (QR Mirror)
              </label>
              <label className="radio-option">
                <input
                  type="radio"
                  name="waProvider"
                  checked={whatsappProvider === "dry_run"}
                  onChange={() => setWhatsappProvider("dry_run")}
                />
                Dry-Run (Safe Test)
              </label>
              <label className="radio-option">
                <input
                  type="radio"
                  name="waProvider"
                  checked={whatsappProvider === "meta_cloud"}
                  onChange={() => setWhatsappProvider("meta_cloud")}
                />
                Meta Cloud API (Official)
              </label>
              <label className="radio-option">
                <input
                  type="radio"
                  name="waProvider"
                  checked={whatsappProvider === "webhook"}
                  onChange={() => setWhatsappProvider("webhook")}
                />
                Generic Webhook Gateway
              </label>
            </div>
          </fieldset>

          {whatsappProvider === "meta_cloud" && (
            <div className="form-stack">
              <div className="form-row-2">
                <div className="field">
                  <label htmlFor="meta-phone-id">Meta Phone Number ID</label>
                  <input
                    id="meta-phone-id"
                    className="input"
                    placeholder="e.g. 123456789012345"
                    value={metaPhoneId}
                    onChange={(e) => setMetaPhoneId(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="meta-api-ver">Graph API Version</label>
                  <input
                    id="meta-api-ver"
                    className="input"
                    value={metaApiVersion}
                    onChange={(e) => setMetaApiVersion(e.target.value)}
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="meta-access-token">
                  Meta Permanent / System Access Token{" "}
                  {settings.hasMetaAccessToken ? "(Saved)" : ""}
                </label>
                <input
                  id="meta-access-token"
                  type="password"
                  className="input"
                  placeholder={
                    settings.hasMetaAccessToken
                      ? "Leave blank to keep existing saved token"
                      : "Paste Meta Graph API bearer token"
                  }
                  value={metaAccessToken}
                  onChange={(e) => setMetaAccessToken(e.target.value)}
                />
              </div>

              <div className="form-row-2">
                <div className="field">
                  <label htmlFor="meta-tpl-name">
                    Template Name (optional)
                  </label>
                  <input
                    id="meta-tpl-name"
                    className="input"
                    placeholder="Blank = free-form text (24h window)"
                    value={metaTemplateName}
                    onChange={(e) => setMetaTemplateName(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="meta-tpl-lang">Template Language</label>
                  <input
                    id="meta-tpl-lang"
                    className="input"
                    value={metaTemplateLang}
                    onChange={(e) => setMetaTemplateLang(e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}

          {whatsappProvider === "webhook" && (
            <div className="form-stack">
              <div className="field">
                <label htmlFor="webhook-url">Gateway Webhook URL</label>
                <input
                  id="webhook-url"
                  type="url"
                  className="input"
                  placeholder="https://your-gateway.example.com/send-whatsapp"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                />
              </div>

              <div className="form-row-2">
                <div className="field">
                  <label htmlFor="webhook-auth-header">Auth Header Name</label>
                  <input
                    id="webhook-auth-header"
                    className="input"
                    placeholder="Authorization or apikey"
                    value={webhookAuthHeader}
                    onChange={(e) => setWebhookAuthHeader(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="webhook-auth-val">
                    Auth Header Value{" "}
                    {settings.hasWebhookAuthValue ? "(Saved)" : ""}
                  </label>
                  <input
                    id="webhook-auth-val"
                    type="password"
                    className="input"
                    placeholder={
                      settings.hasWebhookAuthValue
                        ? "Leave blank to keep saved secret"
                        : "Bearer <token> or API key"
                    }
                    value={webhookAuthValue}
                    onChange={(e) => setWebhookAuthValue(e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}

          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Saving settings..." : "Save Settings"}
          </button>
        </form>
      </section>

      <div className="form-stack">
        <section className="card" aria-label="WhatsApp Service Diagnostics">
          <h2 className="card-title">
            Companion WhatsApp Service Status
          </h2>
          <p className="card-subtitle">
            Runs alongside Exptracker on port <code>3001</code> (shared Docker
            network in Compose) with a 15-second scheduled reminder dispatcher.
          </p>

          <div
            className={`status-toast ${
              whatsappStatus && !whatsappStatus.reachable ? "is-error" : ""
            }`}
          >
            {whatsappStatus?.reachable
              ? `Online (${whatsappStatus.serviceUrl}) — Provider: ${whatsappStatus.provider}`
              : whatsappStatus?.error ?? "Offline"}
          </div>

          <div className="form-stack">
            <div className="field">
              <label htmlFor="wa-test-phone">
                Test Recipient Phone (optional)
              </label>
              <input
                id="wa-test-phone"
                type="tel"
                className="input"
                placeholder="Leave blank to test service config only, or enter +91..."
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={testing}
                onClick={handleTestWhatsApp}
              >
                {testing ? "Testing..." : "Test WhatsApp Service"}
              </button>
              <Link href="/whatsapp" className="btn btn-primary">
                Open Connect WhatsApp Screen →
              </Link>
            </div>
          </div>
        </section>

        <section className="card" aria-label="Docker Compose Architecture">
          <h2 className="card-title">
            Docker Compose (Exptracker + Headless WhatsApp)
          </h2>
          <pre className="code-block">
            docker compose up -d --build{"\n"}
            # Local dev (both services on localhost):{"\n"}
            npm run dev:all
          </pre>
        </section>

        <section className="card" aria-label="Saved Contacts Directory">
          <div className="toolbar-row" style={{ marginBlockEnd: "0.75rem" }}>
            <h2 className="card-title">Saved Contacts ({contacts.length})</h2>
            {onOpenContactsTab && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onOpenContactsTab}
              >
                Import / Google Sync →
              </button>
            )}
          </div>
          {contacts.length === 0 ? (
            <p className="field-hint">
              No contacts saved yet. Upload a CSV/vCard file or connect Google in
              the Contacts tab.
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
