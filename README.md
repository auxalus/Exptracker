# Exptracker

Personal expense-splitting web application with two distinct ledgers (**Standard Expense Splitter** and **Paid on Behalf 100% IOU Tracker**), local SQLite storage (`node:sqlite`), and a zero-automation Google Messages reminder workflow (**Send Now** or **Schedule for Date & Time**) built to run cleanly on your machine, in Docker, or in the cloud.

## Tech Stack

- **Frontend & API:** Next.js 16 (App Router, React 19, TypeScript, `output: "standalone"`)
- **Database:** Built-in Node.js SQLite (`node:sqlite` `DatabaseSync`) stored in `.data/exptracker.db` (zero native C++ build dependencies)
- **Google Messages Reminder Workflow:** 100% browser-automation-free — supports **Send Now** (guided queue with 1-click clipboard copy, `messages.google.com/web/conversations/new` links, and `sms:` links) and **Send at Date & Time** (persisted SQLite schedule queue with due alerts), plus delivery audit logs

## Local Run

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000).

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
