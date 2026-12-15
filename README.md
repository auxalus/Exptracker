# Exptracker

Personal expense-splitting web application with two distinct ledgers (**Standard Expense Splitter** and **Paid on Behalf 100% IOU Tracker**), local SQLite storage (`node:sqlite`), and a zero-automation End-of-Day Google Messages workflow (clipboard copy, `messages.google.com/web` deep-links, and `sms:` links) built to run cleanly on your machine, in Docker, or in the cloud.

## Tech Stack

- **Frontend & API:** Next.js 16 (App Router, React 19, TypeScript, `output: "standalone"`)
- **Database:** Built-in Node.js SQLite (`node:sqlite` `DatabaseSync`) stored in `.data/exptracker.db` (zero native C++ build dependencies)
- **EOD Google Messages Workflow:** 100% browser-automation-free — Guided EOD Queue dialog with 1-click clipboard copy (phone & itemized message), `messages.google.com/web/conversations/new` quick-open links, `sms:` deep-links, and SQLite reminder history logs

## Local Run

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Docker / Cloud Run

Run on this machine or any cloud server with Docker Compose (persists SQLite data in `./.data`):

```bash
docker compose up -d --build
```

Healthcheck endpoint: `GET /api/health`

## Verification

```bash
npm run typecheck
npm test
npm run build
```
