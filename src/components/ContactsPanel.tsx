"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

import { formatDateTimeLabel } from "@/lib/dateFormat";
import type {
  AppSettings,
  ClientSettings,
  ContactImportPreview,
  ContactRecord,
} from "@/lib/types";
import { ArrowRightIcon, EditIcon, UploadIcon } from "./Icons";

interface ContactsPanelProps {
  contacts: ContactRecord[];
  settings: ClientSettings;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRefresh: () => Promise<void>;
  onAnnounce: (message: string, isError?: boolean) => void;
}

const SAMPLE_CONTACTS_CSV = [
  "Name,Phone 1 - Value",
  "Rahul Sharma,+919876543210",
  "Priya Nair,9876543211",
].join("\n");

export function ContactsPanel({
  contacts,
  settings,
  onSaveSettings,
  onRefresh,
  onAnnounce,
}: ContactsPanelProps) {
  const uploadHeadingId = useId();
  const googleHeadingId = useId();
  const manualFormHeadingId = useId();
  const editDialogTitleId = useId();

  const fileInputId = useId();
  const fileHintId = useId();
  const pasteAreaId = useId();
  const googleClientIdFieldId = useId();
  const googleSecretFieldId = useId();
  const googleRedirectFieldId = useId();
  const manualNameId = useId();
  const manualPhoneId = useId();
  const directorySearchId = useId();
  const previewSearchId = useId();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const editDialogRef = useRef<HTMLDialogElement>(null);

  const [browserOrigin, setBrowserOrigin] = useState("http://127.0.0.1:3000");

  // Upload / paste state
  const [pasteMode, setPasteMode] = useState(false);
  const [pastedText, setPastedText] = useState("");
  const [parsingImport, setParsingImport] = useState(false);

  // Import preview state (shared by CSV/vCard upload and Google Contacts preview)
  const [preview, setPreview] = useState<ContactImportPreview | null>(null);
  const [selectedPhones, setSelectedPhones] = useState<Set<string>>(new Set());
  const [previewFilter, setPreviewFilter] = useState("");
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [committingImport, setCommittingImport] = useState(false);

  // Google OAuth setup & sync state
  const [googleClientId, setGoogleClientId] = useState(settings.googleClientId);
  const [googleClientSecret, setGoogleClientSecret] = useState("");
  const [showGoogleSecret, setShowGoogleSecret] = useState(false);
  const [googleRedirectUri, setGoogleRedirectUri] = useState(
    settings.googleRedirectUri,
  );
  const [showGoogleConfig, setShowGoogleConfig] = useState(
    !settings.googleClientId || !settings.hasGoogleClientSecret,
  );
  const [savingGoogleConfig, setSavingGoogleConfig] = useState(false);
  const [fetchingGoogle, setFetchingGoogle] = useState(false);
  const [disconnectingGoogle, setDisconnectingGoogle] = useState(false);

  // Manual single contact form & directory filter/edit
  const [manualName, setManualName] = useState("");
  const [manualPhone, setManualPhone] = useState("");
  const [savingManual, setSavingManual] = useState(false);
  const [directoryQuery, setDirectoryQuery] = useState("");
  const [editingContact, setEditingContact] = useState<{
    id: number;
    name: string;
    phone: string;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  useEffect(() => {
    setBrowserOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    setGoogleClientId(settings.googleClientId);
    setGoogleRedirectUri(settings.googleRedirectUri);
  }, [settings.googleClientId, settings.googleRedirectUri]);

  useEffect(() => {
    const dialog = editDialogRef.current;
    if (!dialog) return;
    if (editingContact !== null && !dialog.open) {
      dialog.showModal();
    } else if (editingContact === null && dialog.open) {
      dialog.close();
    }
  }, [editingContact]);

  const effectiveRedirectUri =
    googleRedirectUri.trim() || `${browserOrigin}/api/google/callback`;

  const googleConfigured = Boolean(
    settings.googleClientId && settings.hasGoogleClientSecret,
  );

  const filteredPreviewItems = useMemo(() => {
    if (!preview) return [];
    const q = previewFilter.trim().toLowerCase();
    if (!q) return preview.ready;
    return preview.ready.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.phoneNormalized.toLowerCase().includes(q) ||
        item.rawPhone.toLowerCase().includes(q),
    );
  }, [preview, previewFilter]);

  const filteredContacts = useMemo(() => {
    const q = directoryQuery.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.phoneNormalized.toLowerCase().includes(q),
    );
  }, [contacts, directoryQuery]);

  function openPreview(nextPreview: ContactImportPreview) {
    setPreview(nextPreview);
    setPreviewFilter("");
    const initialSelected = new Set(
      nextPreview.ready
        .filter((item) => !item.alreadyExists)
        .map((item) => item.phoneNormalized),
    );
    // If every imported contact already exists, select all so user can still review/update cleanly
    if (initialSelected.size === 0) {
      for (const item of nextPreview.ready) {
        initialSelected.add(item.phoneNormalized);
      }
    }
    setSelectedPhones(initialSelected);
  }

  async function handleFileSelected(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    if (!file) return;

    setParsingImport(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("mode", "parse");

      const response = await fetch("/api/contacts/import", {
        method: "POST",
        body: formData,
      });
      const payload = (await response.json()) as {
        preview?: ContactImportPreview;
        error?: string;
      };
      if (!response.ok || !payload.preview) {
        throw new Error(payload.error ?? "Failed to read contact file.");
      }

      openPreview(payload.preview);
      onAnnounce(
        `Parsed ${payload.preview.ready.length} valid contact(s) from ${file.name}. Review and import below.`,
      );
    } catch (err) {
      onAnnounce(
        err instanceof Error ? err.message : "Failed to parse contact file.",
        true,
      );
    } finally {
      setParsingImport(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  async function handleParsePastedText(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    if (!pastedText.trim()) {
      onAnnounce("Paste CSV or vCard text first.", true);
      return;
    }

    setParsingImport(true);
    try {
      const response = await fetch("/api/contacts/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "parse",
          content: pastedText,
        }),
      });
      const payload = (await response.json()) as {
        preview?: ContactImportPreview;
        error?: string;
      };
      if (!response.ok || !payload.preview) {
        throw new Error(payload.error ?? "Could not parse pasted contacts.");
      }

      openPreview(payload.preview);
      onAnnounce(
        `Parsed ${payload.preview.ready.length} valid contact(s) from pasted list.`,
      );
    } catch (err) {
      onAnnounce(
        err instanceof Error ? err.message : "Failed to parse pasted text.",
        true,
      );
    } finally {
      setParsingImport(false);
    }
  }

  function handleDownloadSampleCsv() {
    const blob = new Blob([SAMPLE_CONTACTS_CSV], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "exptracker-sample-contacts.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleCommitPreview() {
    if (!preview) return;
    const chosen = preview.ready.filter((c) =>
      selectedPhones.has(c.phoneNormalized),
    );
    if (chosen.length === 0) {
      onAnnounce("Select at least one contact to import.", true);
      return;
    }

    setCommittingImport(true);
    try {
      const response = await fetch("/api/contacts/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "commit",
          overwriteExisting,
          markGoogleSynced: preview.format === "google",
          contacts: chosen.map((c) => ({
            name: c.name,
            phone: c.phoneNormalized,
          })),
        }),
      });
      const payload = (await response.json()) as {
        result?: {
          insertedCount: number;
          updatedCount: number;
          preservedCount: number;
          skippedCount: number;
        };
        error?: string;
      };
      if (!response.ok || !payload.result) {
        throw new Error(payload.error ?? "Contact import failed.");
      }

      const { insertedCount, updatedCount, preservedCount } = payload.result;
      setPreview(null);
      setPastedText("");
      await onRefresh();
      onAnnounce(
        `Imported contacts: ${insertedCount} added, ${updatedCount} renamed, ${preservedCount} unchanged.`,
      );
    } catch (err) {
      onAnnounce(
        err instanceof Error ? err.message : "Contact import failed.",
        true,
      );
    } finally {
      setCommittingImport(false);
    }
  }

  async function handleSaveGoogleConfig(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    if (!googleClientId.trim()) {
      onAnnounce("Enter your Google OAuth Client ID.", true);
      return;
    }

    setSavingGoogleConfig(true);
    try {
      await onSaveSettings({
        googleClientId: googleClientId.trim(),
        googleClientSecret: googleClientSecret.trim(),
        googleRedirectUri: googleRedirectUri.trim(),
      });
      setGoogleClientSecret("");
      setShowGoogleConfig(false);
    } finally {
      setSavingGoogleConfig(false);
    }
  }

  async function handleFetchGoogleContacts(mode: "preview" | "sync") {
    setFetchingGoogle(true);
    try {
      const response = await fetch("/api/google/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, overwriteExisting }),
      });
      const payload = (await response.json()) as {
        preview?: ContactImportPreview;
        result?: {
          insertedCount: number;
          updatedCount: number;
          preservedCount: number;
        };
        error?: string;
      };
      if (!response.ok || !payload.preview) {
        throw new Error(payload.error ?? "Failed to fetch Google Contacts.");
      }

      if (mode === "preview") {
        openPreview(payload.preview);
        onAnnounce(
          `Fetched ${payload.preview.ready.length} Google contact(s) with phone numbers. Select who to import below.`,
        );
      } else if (payload.result) {
        setPreview(null);
        await onRefresh();
        onAnnounce(
          `Synced Google Contacts: ${payload.result.insertedCount} added, ${payload.result.updatedCount} renamed, ${payload.result.preservedCount} unchanged.`,
        );
      }
    } catch (err) {
      onAnnounce(
        err instanceof Error ? err.message : "Google Contacts fetch failed.",
        true,
      );
    } finally {
      setFetchingGoogle(false);
    }
  }

  async function handleDisconnectGoogle() {
    setDisconnectingGoogle(true);
    try {
      const response = await fetch("/api/google/contacts", {
        method: "DELETE",
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error ?? "Failed to disconnect Google.");
      }
      setPreview((prev) => (prev?.format === "google" ? null : prev));
      await onRefresh();
      onAnnounce("Disconnected Google account from Exptracker.");
    } catch (err) {
      onAnnounce(
        err instanceof Error ? err.message : "Disconnect failed.",
        true,
      );
    } finally {
      setDisconnectingGoogle(false);
    }
  }

  async function handleCopyRedirectUri() {
    try {
      await navigator.clipboard.writeText(effectiveRedirectUri);
      onAnnounce(`Copied redirect URI: ${effectiveRedirectUri}`);
    } catch {
      onAnnounce(`Copy this redirect URI: ${effectiveRedirectUri}`);
    }
  }

  async function handleAddManualContact(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    if (!manualName.trim() || !manualPhone.trim()) {
      onAnnounce("Enter both name and phone number.", true);
      return;
    }

    setSavingManual(true);
    try {
      const response = await fetch("/api/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: manualName.trim(),
          phone: manualPhone.trim(),
        }),
      });
      const payload = (await response.json()) as {
        contact?: ContactRecord;
        error?: string;
      };
      if (!response.ok || !payload.contact) {
        throw new Error(payload.error ?? "Failed to save contact.");
      }

      setManualName("");
      setManualPhone("");
      await onRefresh();
      onAnnounce(
        `Saved contact "${payload.contact.name}" (${payload.contact.phone}).`,
      );
    } catch (err) {
      onAnnounce(
        err instanceof Error ? err.message : "Failed to save contact.",
        true,
      );
    } finally {
      setSavingManual(false);
    }
  }

  async function handleSaveEditedContact(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    if (!editingContact) return;

    setSavingEdit(true);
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
        contact?: ContactRecord;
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
      setSavingEdit(false);
    }
  }

  return (
    <div className="workbench-grid is-equal">
      <div className="form-stack">
        {/* Upload CSV / vCard file */}
        <section className="workbench-pane" aria-labelledby={uploadHeadingId}>
          <h2 id={uploadHeadingId} className="pane-title">
            Upload Contact List (.vcf or .csv)
          </h2>
          <p className="pane-subtitle">
            100% local &amp; instant — zero Google Cloud setup required. Supports
            Google Contacts CSV exports, Apple/Android vCard (<code>.vcf</code>),
            or a simple <code>Name,Phone</code> spreadsheet.
          </p>

          <div className="form-stack">
            <div className="field">
              <label htmlFor={fileInputId}>Choose Contacts File (.vcf, .csv)</label>
              <span id={fileHintId} className="field-hint">
                In Google Contacts: click <strong>Export</strong>, pick{" "}
                <strong>Google CSV</strong> or <strong>vCard</strong>, then
                upload here. Numbers default to{" "}
                <strong>{settings.defaultCountryCode}</strong> if no country code
                is included.
              </span>
              <div className="dropzone-box">
                <input
                  ref={fileInputRef}
                  id={fileInputId}
                  name="contactsFile"
                  type="file"
                  accept=".vcf,.vcard,.csv,.txt,text/vcard,text/csv"
                  aria-describedby={fileHintId}
                  disabled={parsingImport}
                  onChange={handleFileSelected}
                />
              </div>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                aria-expanded={pasteMode}
                onClick={() => setPasteMode((prev) => !prev)}
              >
                {pasteMode ? "Hide Paste Box" : "Or Paste CSV / vCard Text"}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleDownloadSampleCsv}
              >
                Download Sample CSV
              </button>
            </div>

            {pasteMode && (
              <form
                className="form-stack"
                onSubmit={handleParsePastedText}
                aria-label="Paste CSV or vCard Contacts"
              >
                <div className="field">
                  <label htmlFor={pasteAreaId}>Paste CSV or vCard Content</label>
                  <textarea
                    id={pasteAreaId}
                    name="pastedContacts"
                    className="textarea"
                    rows={5}
                    placeholder={"Rahul,+919876543210\nPriya,9876543211"}
                    value={pastedText}
                    onChange={(e) => setPastedText(e.target.value)}
                  />
                </div>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={parsingImport}
                >
                  <UploadIcon />
                  <span>
                    {parsingImport ? "Parsing..." : "Preview Pasted Contacts"}
                  </span>
                </button>
              </form>
            )}
          </div>
        </section>

        {/* Connect Google Account */}
        <section className="workbench-pane" aria-labelledby={googleHeadingId}>
          <div className="toolbar-row" style={{ marginBlockEnd: "0.5rem" }}>
            <div>
              <h2 id={googleHeadingId} className="pane-title">
                Connect Google Account (Google Contacts API)
              </h2>
              <p className="pane-subtitle" style={{ marginBlockEnd: 0 }}>
                Read-only OAuth 2.0 + Google People API sync straight into local
                SQLite.
              </p>
            </div>
            <span
              className={`tag ${
                settings.googleConnected ? "tag-paid" : "tag-iou"
              }`}
            >
              <span
                className={`status-dot ${
                  settings.googleConnected ? "is-filled" : "is-hollow"
                }`}
                aria-hidden="true"
              />
              <span>
                {settings.googleConnected ? "Google Connected" : "Not Connected"}
              </span>
            </span>
          </div>

          {settings.googleConnected ? (
            <div className="form-stack">
              <div className="status-banner" style={{ marginBlockEnd: 0 }}>
                Signed in as{" "}
                <strong>
                  {settings.googleConnectedEmail || "Google Account"}
                </strong>
                {settings.googleLastSyncedAt ? (
                  <span suppressHydrationWarning>
                    {` · Last synced: ${formatDateTimeLabel(settings.googleLastSyncedAt)}`}
                  </span>
                ) : null}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={fetchingGoogle}
                  onClick={() => handleFetchGoogleContacts("preview")}
                >
                  {fetchingGoogle
                    ? "Fetching from Google..."
                    : "Fetch & Review Google Contacts"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={fetchingGoogle}
                  onClick={() => handleFetchGoogleContacts("sync")}
                >
                  Sync All Now
                </button>
                <button
                  type="button"
                  className="btn btn-danger-outline btn-sm"
                  disabled={disconnectingGoogle}
                  onClick={handleDisconnectGoogle}
                >
                  {disconnectingGoogle ? "Disconnecting..." : "Disconnect"}
                </button>
              </div>
            </div>
          ) : googleConfigured ? (
            <div className="form-stack">
              <p className="field-hint" style={{ margin: 0 }}>
                Google OAuth credentials are saved. Authorize read-only access
                to your Google Contacts:
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                <a href="/api/google/auth" className="btn btn-primary">
                  <span>Connect Google Account</span>
                  <ArrowRightIcon />
                </a>
              </div>
            </div>
          ) : (
            <p className="field-hint">
              Because Exptracker runs privately on your own machine, add a
              personal Google Cloud OAuth Client ID &amp; Secret below (or via{" "}
              <code>GOOGLE_CLIENT_ID</code> / <code>GOOGLE_CLIENT_SECRET</code>{" "}
              env vars).
            </p>
          )}

          <div style={{ marginBlockStart: "0.9rem" }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-expanded={showGoogleConfig}
              onClick={() => setShowGoogleConfig((prev) => !prev)}
            >
              {showGoogleConfig
                ? "Hide Google OAuth Setup"
                : googleConfigured
                  ? "Edit Google OAuth Credentials"
                  : "Set Up Google OAuth Credentials"}
            </button>
          </div>

          {showGoogleConfig && (
            <form
              className="form-stack"
              style={{ marginBlockStart: "0.9rem" }}
              onSubmit={handleSaveGoogleConfig}
            >
              <fieldset>
                <legend>Google Cloud Console Setup</legend>
                <ol
                  style={{
                    margin: "0 0 0.75rem",
                    paddingInlineStart: "1.2rem",
                    fontSize: "0.85rem",
                    color: "var(--text-muted)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.3rem",
                  }}
                >
                  <li>
                    In Google Cloud Console, enable{" "}
                    <strong>Google People API</strong>.
                  </li>
                  <li>
                    Under <strong>OAuth consent screen</strong> (External,
                    Testing), add your Gmail under <strong>Test users</strong>.
                  </li>
                  <li>
                    Create an OAuth <strong>Web application</strong> Client ID
                    with this exact Authorized Redirect URI:
                  </li>
                </ol>

                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: "0.5rem",
                    marginBlockEnd: "0.85rem",
                  }}
                >
                  <code className="code-block" style={{ margin: 0, flex: 1 }}>
                    {effectiveRedirectUri}
                  </code>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleCopyRedirectUri}
                  >
                    Copy URI
                  </button>
                </div>

                <div className="form-stack">
                  <div className="field">
                    <label htmlFor={googleClientIdFieldId}>
                      Google Client ID
                    </label>
                    <input
                      id={googleClientIdFieldId}
                      name="googleClientId"
                      type="text"
                      className="input"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="1234567890-abc.apps.googleusercontent.com"
                      value={googleClientId}
                      onChange={(e) => setGoogleClientId(e.target.value)}
                      required
                    />
                  </div>

                  <div className="field">
                    <label htmlFor={googleSecretFieldId}>
                      Google Client Secret{" "}
                      {settings.hasGoogleClientSecret ? "(Saved)" : ""}
                    </label>
                    <div className="inline-secret-row">
                      <input
                        id={googleSecretFieldId}
                        name="googleClientSecret"
                        type={showGoogleSecret ? "text" : "password"}
                        className="input"
                        autoComplete="off"
                        placeholder={
                          settings.hasGoogleClientSecret
                            ? "Leave blank to keep saved secret"
                            : "GOCSPX-..."
                        }
                        value={googleClientSecret}
                        onChange={(e) => setGoogleClientSecret(e.target.value)}
                        required={!settings.hasGoogleClientSecret}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        aria-pressed={showGoogleSecret}
                        onClick={() => setShowGoogleSecret((prev) => !prev)}
                      >
                        {showGoogleSecret ? "Hide" : "Show"}
                      </button>
                    </div>
                  </div>

                  <div className="field">
                    <label htmlFor={googleRedirectFieldId}>
                      Redirect URI Override (optional)
                    </label>
                    <input
                      id={googleRedirectFieldId}
                      name="googleRedirectUri"
                      type="url"
                      className="input"
                      placeholder={effectiveRedirectUri}
                      value={googleRedirectUri}
                      onChange={(e) => setGoogleRedirectUri(e.target.value)}
                    />
                  </div>
                </div>
              </fieldset>

              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={savingGoogleConfig}
                >
                  {savingGoogleConfig
                    ? "Saving OAuth Settings..."
                    : "Save Google OAuth Config"}
                </button>
                {googleConfigured && !settings.googleConnected && (
                  <a href="/api/google/auth" className="btn btn-secondary">
                    <span>Connect Google Account</span>
                    <ArrowRightIcon />
                  </a>
                )}
              </div>
            </form>
          )}
        </section>

        {/* Preview & Import Selector */}
        {preview && (
          <section className="workbench-pane" aria-label="Contact Import Preview">
            <div className="toolbar-row" style={{ marginBlockEnd: "0.6rem" }}>
              <div>
                <h2 className="pane-title">
                  Review Contacts Before Importing ({preview.ready.length} valid)
                </h2>
                <p className="pane-subtitle" style={{ marginBlockEnd: 0 }}>
                  Source: <strong>{preview.format.toUpperCase()}</strong> ·{" "}
                  {preview.totalRowsRead} read ·{" "}
                  {preview.ready.filter((c) => !c.alreadyExists).length} new ·{" "}
                  {preview.skipped.length} skipped
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setPreview(null)}
              >
                Cancel
              </button>
            </div>

            {preview.ready.length === 0 ? (
              <p className="preview-error">
                No contacts with valid phone numbers were found in that{" "}
                {preview.format.toUpperCase()} import.
              </p>
            ) : (
              <div className="form-stack">
                <search>
                  <div className="field">
                    <label htmlFor={previewSearchId}>
                      Filter Imported Contacts
                    </label>
                    <input
                      id={previewSearchId}
                      type="search"
                      className="input"
                      placeholder="Filter by name or phone number..."
                      value={previewFilter}
                      onChange={(e) => setPreviewFilter(e.target.value)}
                    />
                  </div>
                </search>

                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: "0.5rem",
                  }}
                >
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      setSelectedPhones((prev) => {
                        const next = new Set(prev);
                        for (const item of filteredPreviewItems) {
                          next.add(item.phoneNormalized);
                        }
                        return next;
                      })
                    }
                  >
                    Select Visible ({filteredPreviewItems.length})
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      setSelectedPhones(
                        new Set(
                          preview.ready
                            .filter((item) => !item.alreadyExists)
                            .map((item) => item.phoneNormalized),
                        ),
                      )
                    }
                  >
                    Only New (
                    {preview.ready.filter((item) => !item.alreadyExists).length})
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setSelectedPhones(new Set())}
                  >
                    Clear Selection
                  </button>
                </div>

                <label className="checkbox-option">
                  <input
                    type="checkbox"
                    checked={overwriteExisting}
                    onChange={(e) => setOverwriteExisting(e.target.checked)}
                  />
                  Update saved contact names if phone number already exists in
                  Exptracker
                </label>

                <div className="preview-checklist">
                  {filteredPreviewItems.map((item) => {
                    const checked = selectedPhones.has(item.phoneNormalized);
                    return (
                      <label
                        key={item.phoneNormalized}
                        className="preview-item"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const isChecked = e.target.checked;
                            setSelectedPhones((prev) => {
                              const next = new Set(prev);
                              if (isChecked) {
                                next.add(item.phoneNormalized);
                              } else {
                                next.delete(item.phoneNormalized);
                              }
                              return next;
                            });
                          }}
                        />
                        <span className="preview-item-info">
                          <strong>{item.name}</strong>
                          <span className="share-phone">
                            {item.phoneNormalized}
                          </span>
                        </span>
                        {item.alreadyExists ? (
                          <span className="tag tag-iou">
                            Saved: {item.existingName}
                          </span>
                        ) : (
                          <span className="tag tag-paid">New</span>
                        )}
                      </label>
                    );
                  })}
                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={committingImport || selectedPhones.size === 0}
                  onClick={handleCommitPreview}
                >
                  {committingImport
                    ? "Importing Contacts..."
                    : `Import Selected Contacts (${selectedPhones.size})`}
                </button>
              </div>
            )}

            {preview.skipped.length > 0 && (
              <details style={{ marginBlockStart: "0.85rem" }}>
                <summary
                  style={{
                    cursor: "pointer",
                    fontSize: "0.85rem",
                    color: "var(--text-muted)",
                    fontWeight: 600,
                  }}
                >
                  View {preview.skipped.length} skipped contact(s) without valid
                  phone numbers
                </summary>
                <ul
                  style={{
                    margin: "0.5rem 0 0",
                    paddingInlineStart: "1.2rem",
                    fontSize: "0.82rem",
                    color: "var(--text-muted)",
                    maxBlockSize: "160px",
                    overflowY: "auto",
                  }}
                >
                  {preview.skipped.slice(0, 100).map((item, idx) => (
                    <li key={`${item.name}-${idx}`}>
                      <strong>{item.name}</strong>
                      {item.rawPhone ? ` (${item.rawPhone})` : ""}:{" "}
                      {item.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}
      </div>

      {/* Right Column: Add Single Contact & Saved Contacts Directory */}
      <div className="form-stack">
        <section className="workbench-pane" aria-labelledby={manualFormHeadingId}>
          <h2 id={manualFormHeadingId} className="pane-title">
            Add Single Contact
          </h2>
          <form
            className="form-stack"
            onSubmit={handleAddManualContact}
            aria-labelledby={manualFormHeadingId}
          >
            <div className="form-row-2">
              <div className="field">
                <label htmlFor={manualNameId}>Contact Name</label>
                <input
                  id={manualNameId}
                  name="contactName"
                  type="text"
                  className="input"
                  required
                  placeholder="e.g. Rahul"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor={manualPhoneId}>
                  Phone Number ({settings.defaultCountryCode})
                </label>
                <input
                  id={manualPhoneId}
                  name="contactPhone"
                  type="tel"
                  inputMode="tel"
                  className="input"
                  required
                  placeholder="e.g. 9876543210"
                  value={manualPhone}
                  onChange={(e) => setManualPhone(e.target.value)}
                />
              </div>
            </div>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={savingManual}
            >
              {savingManual ? "Saving..." : "Save Contact"}
            </button>
          </form>
        </section>

        <section className="workbench-pane" aria-label="Saved Contacts Directory">
          <div className="toolbar-row" style={{ marginBlockEnd: "0.75rem" }}>
            <h2 className="pane-title">
              Saved Contacts ({contacts.length})
            </h2>
          </div>

          <search>
            <div className="field" style={{ marginBlockEnd: "0.85rem" }}>
              <label htmlFor={directorySearchId}>Search Contacts</label>
              <input
                id={directorySearchId}
                type="search"
                className="input"
                placeholder="Search by name or phone..."
                value={directoryQuery}
                onChange={(e) => setDirectoryQuery(e.target.value)}
              />
            </div>
          </search>

          {filteredContacts.length === 0 ? (
            <p className="field-hint">
              {contacts.length === 0
                ? "No contacts saved yet. Upload a CSV/vCard file or connect your Google account on the left."
                : "No saved contacts match that search."}
            </p>
          ) : (
            <div
              className="table-wrap"
              style={{ maxBlockSize: "480px", overflowY: "auto" }}
            >
              <table className="table">
                <caption className="visually-hidden">
                  Saved Exptracker contacts with normalized phone numbers
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Phone</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredContacts.map((contact) => (
                    <tr key={contact.id}>
                      <td>
                        <strong>{contact.name}</strong>
                      </td>
                      <td>
                        <span className="share-phone">{contact.phone}</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() =>
                            setEditingContact({
                              id: contact.id,
                              name: contact.name,
                              phone: contact.phone,
                            })
                          }
                        >
                          <EditIcon />
                          <span>Edit</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <dialog
        ref={editDialogRef}
        aria-labelledby={editDialogTitleId}
        onCancel={(event) => {
          event.preventDefault();
          if (!savingEdit) setEditingContact(null);
        }}
      >
        {editingContact && (
          <div className="dialog-body">
            <h2 id={editDialogTitleId} className="dialog-title">
              Edit Contact Details
            </h2>
            <p className="pane-subtitle" style={{ marginBlockEnd: "0.9rem" }}>
              Updates the contact&apos;s name and WhatsApp number across all
              expenses and pending reminders.
            </p>
            <form className="form-stack" onSubmit={handleSaveEditedContact}>
              <div className="field">
                <label htmlFor="contacts-edit-name">Name</label>
                <input
                  id="contacts-edit-name"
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
                <label htmlFor="contacts-edit-phone">
                  Phone Number (with country code or 10 digits)
                </label>
                <input
                  id="contacts-edit-phone"
                  type="tel"
                  inputMode="tel"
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
                  disabled={savingEdit}
                  onClick={() => setEditingContact(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={savingEdit}
                >
                  {savingEdit ? "Saving..." : "Save Contact"}
                </button>
              </div>
            </form>
          </div>
        )}
      </dialog>
    </div>
  );
}
