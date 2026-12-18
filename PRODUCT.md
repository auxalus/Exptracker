# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary user:** Solo personal expense tracker logging shared bills and IOUs immediately after paying, typically on a phone right after settling a restaurant check, cab ride, or group purchase, and checking balances on desktop when reconciling.

## Product Purpose

Track who owes money across two separate ledgers — shared splits (**Standard Expense Splitter**) and 100% covered favors (**Paid on Behalf IOUs**) — manage contact lists effortlessly, and trigger payment reminders immediately or at a scheduled date and time without browser remote debugging.

## Positioning

A self-hosted personal ledger + headless WhatsApp QR dispatcher (`127.0.0.1` or Docker Compose) that pairs multi-method splitting (`Equal`, `Custom Amounts`, `Percentages`), 100% IOUs, contact import (CSV/vCard and Google Contacts OAuth), and background WhatsApp dispatch using only local SQLite and WebSocket QR mirroring.

## Operating Context

- **Primary scene:** Quick mobile entry right after paying a bill (varying ambient light — bright daytime outdoors, warm evening cafés, dim late-night cabs), paired with a desktop dual-pane workbench (fast bill entry on the left, live ledger on the right).
- **Localhost / Docker execution:** Next.js 16 frontend/API on port `3000` paired with a headless Node WhatsApp companion service on port `3001` sharing `.data/exptracker.db`.
- **Currency & Locale:** Defaults to INR (`₹`) and `+91` phone normalization, configurable in Settings.

## Capabilities and Constraints

- **Preserve all workflows:** `Standard Expense Splitter`, `Paid on Behalf (IOU)`, `Reminders & WhatsApp` (Send Now, Scheduled Date & Time, Contact editing, manual Google Messages / `sms:` / clipboard links), `Contacts & Google Sync` (`.vcf` / `.csv` upload, paste, Google OAuth 2.0 + People API preview & sync, contact directory + edit dialog), `Settings & WhatsApp Service`, and `/whatsapp` QR linking page.
- **Confirmed constraints:** No browser automation or remote debugging (`Playwright`/`Puppeteer`); no EOD batch concept (only Send Now and Send at Date & Time); bind only on loopback in local dev.
- **UI preference:** Keep plain personal-tool copy; responsive dual-pane workbench on desktop (`log bill fast on the left, live ledger on the right`) adapting cleanly to mobile quick-logging.

## Brand Commitments

- Name: **Exptracker**.
- Keep straightforward, practical personal-tool voice without hype, gamification, or fake financial claims.

## Evidence on Hand

- Live SQLite schema and API endpoints under `src/lib/` and `src/app/api/`.
- Paired headless Baileys QR session support and provider verification via `/api/whatsapp/*`.
- No photography or marketing illustrations shipped; data-driven UI with SVG iconography only.

## Product Principles

- **Immediate entry:** Logging a split or IOU right after paying must stay fast on mobile and one click away on desktop.
- **Clear separation:** Shared expenses (`Standard Split`) and 100% favors (`Paid on Behalf`) stay unmistakably distinct across totals, badges, and reminder itemizations.
- **Direct action:** Every unpaid contact row and transaction share supports live payment toggling, contact correction, and instant or scheduled reminder dispatch.
- **Privacy & local truth:** Balances, logs, WhatsApp keys, and Google OAuth tokens live strictly in local `.data/`.
