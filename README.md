# Exptracker

Personal expense-splitting web application with two distinct ledgers (**Standard Expense Splitter** and **Paid on Behalf 100% IOU Tracker**), local SQLite storage (`node:sqlite`), and a companion **headless browserless WhatsApp service** (`whatsapp-service/`) supporting **Send Now**, **Auto-Send when logging an expense**, and **Scheduled Date & Time** dispatch.

## Architecture

1. **Web App (`exptracker` — Next.js 16 on `127.0.0.1:3000`):**
   - Standard Split (`Equal`, `Custom Amounts`, `Percentages`) & Paid on Behalf (`100% IOU`)
   - Real-time Paid / Unpaid toggling per participant
   - Payment Reminders tab (**Send Now** or **Send at Date & Time**), plus manual Google Messages / `sms:` / clipboard links
   - **Contacts & Google Sync** tab: upload `.vcf` (vCard) or `.csv` contact lists locally, or connect your Google Account via OAuth 2.0 + Google People API (`contacts.readonly`)
2. **Companion Headless WhatsApp Service (`whatsapp-service/` on `127.0.0.1:3001`):**
   - Built strictly on Node.js 26 (`node:http`, `node:sqlite`, `fetch`, `@whiskeysockets/baileys`) with **zero browser dependencies**
   - **Pluggable Providers:**
     - `baileys_qr` (headless WhatsApp Web QR mirroring via `/whatsapp` screen)
     - `dry_run` (built-in safe testing)
     - `meta_cloud` (Official Meta WhatsApp Business Cloud API via `graph.facebook.com`)
     - `webhook` (Generic HTTP webhook gateway compatible with Evolution API, WAHA, n8n, or custom gateways)
   - Polls shared SQLite `scheduled_reminders` every 15 seconds and dispatches due WhatsApp messages automatically

## Local Run (Both Services)

```bash
npm install
npm run dev:all
```

- Exptracker UI: `http://127.0.0.1:3000`
- Headless WhatsApp Service: `http://127.0.0.1:3001/health`

## Docker / Cloud Run

```bash
docker compose up -d --build
```

Both `exptracker` and `whatsapp-service` share `./.data:/app/.data` so SQLite persistence (`exptracker.db`) stays synchronized across restarts.

## Tests & Build

```bash
npm run typecheck
npm test
npm run build
```
