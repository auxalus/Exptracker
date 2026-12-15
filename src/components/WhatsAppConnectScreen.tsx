"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import type { WhatsAppProviderType } from "@/lib/types";
import type { WhatsAppServiceStatus } from "./RemindersPanel";
import type { ClientSettings } from "./SettingsPanel";

interface WhatsAppConnectScreenProps {
  initialSettings: ClientSettings;
  initialStatus: WhatsAppServiceStatus;
}

interface QrSnapshot {
  state: "disconnected" | "connecting" | "qr_ready" | "connected";
  connected: boolean;
  qrDataUrl: string | null;
  qrGeneratedAt: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  hasSavedSession?: boolean;
  lastError: string | null;
}

interface VerifyResponse {
  ok?: boolean;
  connected?: boolean;
  provider?: string;
  displayPhoneNumber?: string;
  verifiedName?: string;
  accountStatus?: string;
  externalMessageId?: string;
  message?: string;
  error?: string;
}

export function WhatsAppConnectScreen({
  initialSettings,
  initialStatus,
}: WhatsAppConnectScreenProps) {
  const [settings, setSettings] = useState<ClientSettings>(initialSettings);
  const [status, setStatus] = useState<WhatsAppServiceStatus>(initialStatus);
  const [provider, setProvider] = useState<WhatsAppProviderType>(
    initialSettings.whatsappProvider,
  );

  const [qrSnap, setQrSnap] = useState<QrSnapshot>({
    state: initialStatus.connected ? "connected" : "disconnected",
    connected: Boolean(initialStatus.connected),
    qrDataUrl: null,
    qrGeneratedAt: null,
    connectedPhone: initialStatus.connectedPhone ?? null,
    connectedName: initialStatus.connectedName ?? null,
    lastError: null,
  });

  const [metaPhoneId, setMetaPhoneId] = useState(
    initialSettings.whatsappMetaPhoneNumberId,
  );
  const [metaApiVersion, setMetaApiVersion] = useState(
    initialSettings.whatsappMetaApiVersion,
  );
  const [metaAccessToken, setMetaAccessToken] = useState("");
  const [metaTemplateName, setMetaTemplateName] = useState(
    initialSettings.whatsappMetaTemplateName,
  );
  const [metaTemplateLang, setMetaTemplateLang] = useState(
    initialSettings.whatsappMetaTemplateLang,
  );

  const [webhookUrl, setWebhookUrl] = useState(
    initialSettings.whatsappWebhookUrl,
  );
  const [webhookAuthHeader, setWebhookAuthHeader] = useState(
    initialSettings.whatsappWebhookAuthHeader,
  );
  const [webhookAuthValue, setWebhookAuthValue] = useState("");

  const [testPhone, setTestPhone] = useState("");
  const [testMessage, setTestMessage] = useState(
    "Hello from Exptracker! Your mirrored WhatsApp service is connected.",
  );

  const [checking, setChecking] = useState(false);
  const [qrActionBusy, setQrActionBusy] = useState(false);
  const [savingAndVerifying, setSavingAndVerifying] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [banner, setBanner] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  useEffect(() => {
    document.title = "Connect WhatsApp (QR) | Exptracker";
  }, []);

  async function refreshStatus() {
    setChecking(true);
    try {
      const [statusRes, qrRes] = await Promise.all([
        fetch("/api/whatsapp/status", { cache: "no-store" }),
        fetch("/api/whatsapp/qr", { cache: "no-store" }),
      ]);
      if (statusRes.ok) {
        const data = (await statusRes.json()) as WhatsAppServiceStatus;
        setStatus(data);
      }
      if (qrRes.ok) {
        const qrData = (await qrRes.json()) as QrSnapshot;
        setQrSnap(qrData);
      }
    } finally {
      setChecking(false);
    }
  }

  async function triggerQrAction(action: "start" | "restart" | "logout") {
    setQrActionBusy(true);
    setBanner(null);
    try {
      // Ensure active provider is set to baileys_qr when starting QR pairing
      if (action !== "logout" && settings.whatsappProvider !== "baileys_qr") {
        const saveRes = await fetch("/api/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ whatsappProvider: "baileys_qr" }),
        });
        if (saveRes.ok) {
          const saveData = (await saveRes.json()) as {
            settings: ClientSettings;
          };
          setSettings(saveData.settings);
        }
      }

      const res = await fetch("/api/whatsapp/qr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json()) as QrSnapshot & { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to update WhatsApp QR session.");
      }
      setQrSnap(data);
      await refreshStatus();

      if (action === "logout") {
        setBanner({
          text: "WhatsApp device unlinked and local session cleared.",
          isError: false,
        });
      }
    } catch (err) {
      setBanner({
        text: err instanceof Error ? err.message : "QR action failed.",
        isError: true,
      });
    } finally {
      setQrActionBusy(false);
    }
  }

  // On initial mount, if provider is baileys_qr and service is reachable & disconnected, auto-request QR
  useEffect(() => {
    if (
      provider === "baileys_qr" &&
      initialStatus.reachable &&
      !initialStatus.connected
    ) {
      void triggerQrAction("start");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Poll /api/whatsapp/qr while QR pairing or connecting is active
  useEffect(() => {
    if (
      provider !== "baileys_qr" ||
      !status.reachable ||
      (qrSnap.state !== "connecting" && qrSnap.state !== "qr_ready")
    ) {
      return;
    }

    const timer = setInterval(() => {
      void (async () => {
        try {
          const res = await fetch("/api/whatsapp/qr", { cache: "no-store" });
          if (!res.ok) return;
          const nextSnap = (await res.json()) as QrSnapshot;
          setQrSnap(nextSnap);
          if (nextSnap.connected) {
            await refreshStatus();
            setBanner({
              text: `WhatsApp connected! Mirrored ${
                nextSnap.connectedPhone ?? "your device"
              }.`,
              isError: false,
            });
          }
        } catch {
          // Ignore transient polling error
        }
      })();
    }, 2000);

    return () => clearInterval(timer);
  }, [provider, status.reachable, qrSnap.state]);

  async function handleSaveProvider(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingAndVerifying(true);
    setBanner(null);

    try {
      const saveRes = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          whatsappProvider: provider,
          whatsappMetaPhoneNumberId: metaPhoneId,
          whatsappMetaApiVersion: metaApiVersion,
          whatsappMetaAccessToken: metaAccessToken,
          whatsappMetaTemplateName: metaTemplateName,
          whatsappMetaTemplateLang: metaTemplateLang,
          whatsappWebhookUrl: webhookUrl,
          whatsappWebhookAuthHeader: webhookAuthHeader,
          whatsappWebhookAuthValue: webhookAuthValue,
        }),
      });
      const saveData = (await saveRes.json()) as {
        settings?: ClientSettings;
        error?: string;
      };
      if (!saveRes.ok || !saveData.settings) {
        throw new Error(saveData.error ?? "Failed to save WhatsApp settings.");
      }

      setSettings(saveData.settings);
      setMetaAccessToken("");
      setWebhookAuthValue("");

      if (provider === "baileys_qr") {
        await triggerQrAction("start");
        return;
      }

      const verifyRes = await fetch("/api/whatsapp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const verifyData = (await verifyRes.json()) as VerifyResponse;
      await refreshStatus();

      if (!verifyRes.ok) {
        throw new Error(verifyData.error ?? "WhatsApp verification failed.");
      }

      setBanner({
        text:
          verifyData.message ??
          "WhatsApp settings saved and verified successfully.",
        isError: !verifyData.connected && provider !== "dry_run",
      });
    } catch (err) {
      setBanner({
        text:
          err instanceof Error
            ? err.message
            : "Could not configure WhatsApp provider.",
        isError: true,
      });
    } finally {
      setSavingAndVerifying(false);
    }
  }

  async function handleSendTestMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!testPhone.trim()) {
      setBanner({
        text: "Enter a recipient phone number to send a test message.",
        isError: true,
      });
      return;
    }

    setSendingTest(true);
    setBanner(null);
    try {
      const res = await fetch("/api/whatsapp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientPhone: testPhone.trim(),
          recipientName: "Test Contact",
          message: testMessage.trim(),
        }),
      });
      const data = (await res.json()) as VerifyResponse;
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to send test message.");
      }
      setBanner({
        text: `${data.message ?? "Test message sent!"}${
          data.externalMessageId ? ` (ID: ${data.externalMessageId})` : ""
        }`,
        isError: false,
      });
    } catch (err) {
      setBanner({
        text: err instanceof Error ? err.message : "Test message failed.",
        isError: true,
      });
    } finally {
      setSendingTest(false);
    }
  }

  const isLiveConnected = Boolean(status.reachable && status.connected);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-block">
          <div className="brand-mark" aria-hidden="true">
            WA
          </div>
          <div>
            <h1 className="brand-title">Connect WhatsApp</h1>
            <p className="brand-subtitle">
              Mirror your personal WhatsApp via QR code (browserless) or
              connect an official gateway
            </p>
          </div>
        </div>

        <div className="header-actions">
          <Link href="/" className="btn btn-secondary">
            ← Back to Exptracker
          </Link>
        </div>
      </header>

      <main id="main-content" tabIndex={-1}>
        <div
          aria-live="polite"
          aria-atomic="true"
          role="status"
          className={
            banner
              ? `status-toast ${banner.isError ? "is-error" : ""}`
              : "visually-hidden"
          }
        >
          {banner ? banner.text : ""}
        </div>

        <section className="card" style={{ marginBlockEnd: "1.5rem" }}>
          <div className="toolbar-row" style={{ marginBlockEnd: 0 }}>
            <div>
              <h2 className="card-title">
                Connection Status:{" "}
                <span
                  className={`badge ${
                    isLiveConnected ? "badge-paid" : "badge-unpaid"
                  }`}
                >
                  {isLiveConnected
                    ? `Connected (${status.provider})`
                    : !status.reachable
                      ? "Service Offline"
                      : "Not Connected"}
                </span>
              </h2>
              <p className="card-subtitle" style={{ marginBlockEnd: 0 }}>
                {!status.reachable
                  ? status.error ??
                    "The companion whatsapp-service process/container is not running."
                  : isLiveConnected
                    ? `Active account: ${
                        qrSnap.connectedPhone ??
                        status.connectedPhone ??
                        "Connected"
                      }${
                        qrSnap.connectedName ?? status.connectedName
                          ? ` (${qrSnap.connectedName ?? status.connectedName})`
                          : ""
                      }`
                    : qrSnap.lastError ??
                      status.reason ??
                      "Scan the QR code below with WhatsApp on your phone to mirror your account."}
              </p>
            </div>

            <button
              type="button"
              className="btn btn-secondary"
              disabled={checking}
              onClick={refreshStatus}
            >
              {checking ? "Checking..." : "Re-check Status"}
            </button>
          </div>

          {!status.reachable && (
            <div style={{ marginBlockStart: "1rem" }}>
              <div className="field-hint">
                Start both services locally or with Docker Compose:
              </div>
              <pre className="code-block">
                npm run dev:all{"\n"}# or in Docker:{"\n"}docker compose up -d
                --build
              </pre>
            </div>
          )}
        </section>

        <div className="split-workspace">
          <section className="card" aria-label="WhatsApp Connection Setup">
            <h2 className="card-title">
              Step 1: Link Your WhatsApp Account
            </h2>
            <p className="card-subtitle">
              Runs 100% headlessly inside <code>whatsapp-service</code> (no
              browser or remote debugging).
            </p>

            <form className="form-stack" onSubmit={handleSaveProvider}>
              <fieldset>
                <legend>Connection Method</legend>
                <div className="radio-group">
                  <label className="radio-option">
                    <input
                      type="radio"
                      name="connectProvider"
                      checked={provider === "baileys_qr"}
                      onChange={() => setProvider("baileys_qr")}
                    />
                    Personal WhatsApp (QR Code)
                  </label>
                  <label className="radio-option">
                    <input
                      type="radio"
                      name="connectProvider"
                      checked={provider === "meta_cloud"}
                      onChange={() => setProvider("meta_cloud")}
                    />
                    Meta Cloud API
                  </label>
                  <label className="radio-option">
                    <input
                      type="radio"
                      name="connectProvider"
                      checked={provider === "webhook"}
                      onChange={() => setProvider("webhook")}
                    />
                    Webhook Gateway
                  </label>
                  <label className="radio-option">
                    <input
                      type="radio"
                      name="connectProvider"
                      checked={provider === "dry_run"}
                      onChange={() => setProvider("dry_run")}
                    />
                    Dry-Run
                  </label>
                </div>
              </fieldset>

              {provider === "baileys_qr" && (
                <div className="form-stack">
                  {qrSnap.connected ? (
                    <div className="preview-box">
                      <strong>WhatsApp Mirrored &amp; Ready!</strong>
                      <p style={{ margin: "0.35rem 0 0" }}>
                        Linked as{" "}
                        <strong>
                          {qrSnap.connectedPhone ?? "WhatsApp User"}
                        </strong>
                        {qrSnap.connectedName
                          ? ` (${qrSnap.connectedName})`
                          : ""}
                        . Session keys persist in{" "}
                        <code>.data/whatsapp-auth/</code> across restarts.
                      </p>
                      <div style={{ marginBlockStart: "0.75rem" }}>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={qrActionBusy}
                          onClick={() => triggerQrAction("logout")}
                        >
                          {qrActionBusy
                            ? "Disconnecting..."
                            : "Unlink / Disconnect Device"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="preview-box">
                        <strong>How to Mirror Your WhatsApp:</strong>
                        <ol
                          style={{
                            margin: "0.4rem 0 0",
                            paddingInlineStart: "1.2rem",
                          }}
                        >
                          <li>
                            Open <strong>WhatsApp</strong> on your phone.
                          </li>
                          <li>
                            Go to <strong>Settings → Linked Devices</strong>{" "}
                            (or <strong>⋮ Menu → Linked Devices</strong>).
                          </li>
                          <li>
                            Tap <strong>Link a Device</strong> and scan the QR
                            code below.
                          </li>
                        </ol>
                      </div>

                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "center",
                          gap: "0.75rem",
                          padding: "1.25rem",
                          borderRadius: "0.9rem",
                          border: "1px solid var(--border)",
                          background: "var(--surface-subtle)",
                        }}
                      >
                        {qrSnap.qrDataUrl ? (
                          <div
                            style={{
                              background: "#ffffff",
                              padding: "14px",
                              borderRadius: "14px",
                              border: "1px solid #cbd5e1",
                            }}
                          >
                            {/* Base64 PNG QR generated by local whatsapp-service */}
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={qrSnap.qrDataUrl}
                              alt="WhatsApp Linked Devices QR code"
                              width={260}
                              height={260}
                              style={{ display: "block" }}
                            />
                          </div>
                        ) : (
                          <div
                            style={{
                              inlineSize: "260px",
                              blockSize: "260px",
                              display: "grid",
                              placeItems: "center",
                              textAlign: "center",
                              padding: "1rem",
                              borderRadius: "12px",
                              border: "1px dashed var(--border-strong)",
                              color: "var(--text-muted)",
                            }}
                          >
                            {qrActionBusy || qrSnap.state === "connecting"
                              ? "Connecting to WhatsApp & generating QR code..."
                              : !status.reachable
                                ? "Start whatsapp-service to generate QR code."
                                : "Click Generate QR Code to pair."}
                          </div>
                        )}

                        <div
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            gap: "0.5rem",
                          }}
                        >
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={qrActionBusy || !status.reachable}
                            onClick={() =>
                              triggerQrAction(
                                qrSnap.qrDataUrl ? "restart" : "start",
                              )
                            }
                          >
                            {qrActionBusy
                              ? "Generating..."
                              : qrSnap.qrDataUrl
                                ? "Refresh QR Code"
                                : "Generate QR Code"}
                          </button>

                          {qrSnap.hasSavedSession && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={qrActionBusy}
                              onClick={() => triggerQrAction("logout")}
                            >
                              Reset Saved Session
                            </button>
                          )}
                        </div>
                      </div>

                      <p className="field-hint" style={{ margin: 0 }}>
                        Note: Personal QR mirroring uses the Baileys multi-device
                        WebSocket protocol (unofficial). Use strictly for
                        personal reminders to contacts you know.
                      </p>
                    </>
                  )}
                </div>
              )}

              {provider === "meta_cloud" && (
                <>
                  <div className="form-row-2">
                    <div className="field">
                      <label htmlFor="cw-meta-phone">Phone Number ID</label>
                      <input
                        id="cw-meta-phone"
                        className="input"
                        required
                        placeholder="e.g. 123456789012345"
                        value={metaPhoneId}
                        onChange={(e) => setMetaPhoneId(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="cw-meta-ver">Graph API Version</label>
                      <input
                        id="cw-meta-ver"
                        className="input"
                        value={metaApiVersion}
                        onChange={(e) => setMetaApiVersion(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="field">
                    <label htmlFor="cw-meta-token">
                      Meta Access Token{" "}
                      {settings.hasMetaAccessToken ? "(Saved)" : ""}
                    </label>
                    <input
                      id="cw-meta-token"
                      type="password"
                      className="input"
                      required={!settings.hasMetaAccessToken}
                      placeholder={
                        settings.hasMetaAccessToken
                          ? "Leave blank to keep existing saved token"
                          : "Paste Meta Bearer Access Token"
                      }
                      value={metaAccessToken}
                      onChange={(e) => setMetaAccessToken(e.target.value)}
                    />
                  </div>

                  <div className="form-row-2">
                    <div className="field">
                      <label htmlFor="cw-meta-tpl">
                        Template Name (optional)
                      </label>
                      <input
                        id="cw-meta-tpl"
                        className="input"
                        placeholder="Leave blank for free-form text"
                        value={metaTemplateName}
                        onChange={(e) => setMetaTemplateName(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="cw-meta-lang">Template Language</label>
                      <input
                        id="cw-meta-lang"
                        className="input"
                        value={metaTemplateLang}
                        onChange={(e) => setMetaTemplateLang(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              )}

              {provider === "webhook" && (
                <>
                  <div className="field">
                    <label htmlFor="cw-wh-url">Webhook Endpoint URL</label>
                    <input
                      id="cw-wh-url"
                      type="url"
                      className="input"
                      required
                      placeholder="https://gateway.example.com/send"
                      value={webhookUrl}
                      onChange={(e) => setWebhookUrl(e.target.value)}
                    />
                  </div>

                  <div className="form-row-2">
                    <div className="field">
                      <label htmlFor="cw-wh-hdr">Auth Header Name</label>
                      <input
                        id="cw-wh-hdr"
                        className="input"
                        value={webhookAuthHeader}
                        onChange={(e) => setWebhookAuthHeader(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="cw-wh-val">
                        Auth Secret / Token{" "}
                        {settings.hasWebhookAuthValue ? "(Saved)" : ""}
                      </label>
                      <input
                        id="cw-wh-val"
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
                </>
              )}

              {provider === "dry_run" && (
                <div className="preview-box">
                  Dry-Run mode simulates WhatsApp sends in SQLite &amp; server
                  logs without sending external messages.
                </div>
              )}

              {provider !== "baileys_qr" && (
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={savingAndVerifying || !status.reachable}
                >
                  {savingAndVerifying
                    ? "Saving & Verifying..."
                    : "Save & Verify Provider"}
                </button>
              )}

              {provider === "baileys_qr" &&
                settings.whatsappProvider !== "baileys_qr" && (
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={savingAndVerifying || !status.reachable}
                  >
                    Switch Active Provider to QR Mirror
                  </button>
                )}
            </form>
          </section>

          <section className="card" aria-label="Send Live Test Message">
            <h2 className="card-title">Step 2: Send a Test Message</h2>
            <p className="card-subtitle">
              Once connected above, send a test WhatsApp message to verify
              delivery before heading back to log expenses.
            </p>

            <form className="form-stack" onSubmit={handleSendTestMessage}>
              <div className="field">
                <label htmlFor="cw-test-phone">
                  Recipient WhatsApp Number
                </label>
                <input
                  id="cw-test-phone"
                  type="tel"
                  className="input"
                  required
                  placeholder={`e.g. ${settings.defaultCountryCode}9876543210`}
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="cw-test-msg">Test Message</label>
                <textarea
                  id="cw-test-msg"
                  className="input"
                  rows={4}
                  style={{ minBlockSize: "100px", resize: "vertical" }}
                  value={testMessage}
                  onChange={(e) => setTestMessage(e.target.value)}
                />
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                disabled={sendingTest || !status.reachable || !isLiveConnected}
              >
                {sendingTest ? "Sending Test..." : "Send Test WhatsApp Message"}
              </button>
            </form>

            <div style={{ marginBlockStart: "1.5rem" }}>
              <Link href="/" className="btn btn-secondary">
                Done — Return to Expense Tracker →
              </Link>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
