import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import {
  createScheduledReminder,
  getDb,
  listReminderLogs,
  listScheduledReminders,
  resetDbForTests,
  updateSettings,
} from "../src/lib/db.ts";
import { createWhatsAppServer } from "../whatsapp-service/src/server.ts";

const tempDirs: string[] = [];
const openServers: http.Server[] = [];

function useTempDb(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exptracker-wa-test-"));
  const dbPath = path.join(dir, "wa.db");
  process.env.EXPTRACKER_DB_PATH = dbPath;
  resetDbForTests();
  tempDirs.push(dir);
  return dir;
}

async function listenServer(server: http.Server): Promise<string> {
  openServers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  while (openServers.length > 0) {
    const srv = openServers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  resetDbForTests();
  delete process.env.EXPTRACKER_DB_PATH;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("headless whatsapp-service", () => {
  it("defaults to baileys_qr disconnected state and reports /qr/status", async () => {
    useTempDb();
    getDb();

    const waUrl = await listenServer(createWhatsAppServer());

    const healthRes = await fetch(`${waUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      status: string;
      provider: string;
      configured: boolean;
      connected: boolean;
      qrState: string;
    };
    assert.equal(health.status, "ok");
    assert.equal(health.provider, "baileys_qr");
    assert.equal(health.configured, false);
    assert.equal(health.connected, false);
    assert.equal(health.qrState, "disconnected");

    const qrRes = await fetch(`${waUrl}/qr/status`);
    assert.equal(qrRes.status, 200);
    const qrSnap = (await qrRes.json()) as {
      state: string;
      connected: boolean;
      qrDataUrl: string | null;
    };
    assert.equal(qrSnap.state, "disconnected");
    assert.equal(qrSnap.connected, false);
    assert.equal(qrSnap.qrDataUrl, null);
  });

  it("reports health and sends messages via dry_run provider", async () => {
    useTempDb();
    const db = getDb();
    updateSettings({ whatsappProvider: "dry_run" }, db);

    const waUrl = await listenServer(createWhatsAppServer());

    const healthRes = await fetch(`${waUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      status: string;
      provider: string;
      configured: boolean;
      connected: boolean;
    };
    assert.equal(health.status, "ok");
    assert.equal(health.provider, "dry_run");
    assert.equal(health.configured, true);
    assert.equal(health.connected, false);

    const verifyDryRes = await fetch(`${waUrl}/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(verifyDryRes.status, 200);
    const verifyDryData = (await verifyDryRes.json()) as {
      connected: boolean;
      provider: string;
    };
    assert.equal(verifyDryData.connected, false);
    assert.equal(verifyDryData.provider, "dry_run");

    const sendRes = await fetch(`${waUrl}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          {
            recipientName: "Rahul",
            recipientPhone: "+919876543210",
            totalOwedPaise: 30000,
            message: "Hi Rahul, pending ₹300.00",
          },
        ],
      }),
    });
    assert.equal(sendRes.status, 200);
    const sendData = (await sendRes.json()) as {
      sentCount: number;
      failedCount: number;
      results: Array<{ status: string; provider: string }>;
    };
    assert.equal(sendData.sentCount, 1);
    assert.equal(sendData.failedCount, 0);
    assert.equal(sendData.results[0].provider, "dry_run");

    const logs = listReminderLogs(10);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].mode, "whatsapp_dry_run");
    assert.equal(logs[0].status, "sent");
  });

  it("dispatches messages to a generic HTTP webhook gateway with auth header", async () => {
    useTempDb();
    const db = getDb();

    const received: Array<{
      headers: http.IncomingHttpHeaders;
      body: Record<string, unknown>;
    }> = [];

    const mockGateway = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      received.push({
        headers: req.headers,
        body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<
          string,
          unknown
        >,
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "gw-msg-42" }));
    });
    const gatewayUrl = await listenServer(mockGateway);

    updateSettings(
      {
        whatsappProvider: "webhook",
        whatsappWebhookUrl: gatewayUrl,
        whatsappWebhookAuthHeader: "x-api-key",
        whatsappWebhookAuthValue: "secret-123",
      },
      db,
    );

    const waUrl = await listenServer(createWhatsAppServer());

    const healthWebhookRes = await fetch(`${waUrl}/health`);
    const healthWebhook = (await healthWebhookRes.json()) as {
      connected: boolean;
      provider: string;
    };
    assert.equal(healthWebhook.connected, true);
    assert.equal(healthWebhook.provider, "webhook");

    const verifyWebhookRes = await fetch(`${waUrl}/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(verifyWebhookRes.status, 200);
    const verifyWebhook = (await verifyWebhookRes.json()) as {
      connected: boolean;
    };
    assert.equal(verifyWebhook.connected, true);

    const sendRes = await fetch(`${waUrl}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          {
            recipientName: "Priya",
            recipientPhone: "+919876543211",
            totalOwedPaise: 45000,
            message: "Hi Priya, pending ₹450.00",
          },
        ],
      }),
    });

    assert.equal(sendRes.status, 200);
    assert.equal(received.length, 1);
    assert.equal(received[0].headers["x-api-key"], "secret-123");
    assert.equal(received[0].body.phone, "+919876543211");
    assert.equal(received[0].body.phoneDigits, "919876543211");

    const logs = listReminderLogs(10, db);
    assert.equal(logs[0].mode, "whatsapp_webhook");
    assert.equal(logs[0].externalMessageId, "gw-msg-42");
  });

  it("claims and dispatches due scheduled WhatsApp reminders while keeping future ones scheduled", async () => {
    useTempDb();
    const db = getDb();
    updateSettings({ whatsappProvider: "dry_run" }, db);

    const dueItem = createScheduledReminder(
      {
        contactId: null,
        recipientName: "Rahul",
        recipientPhone: "+919876543210",
        totalOwedPaise: 20000,
        messageText: "Due reminder",
        scheduledAt: "2020-01-01T09:00",
        deliveryChannel: "whatsapp",
      },
      db,
    );

    const futureItem = createScheduledReminder(
      {
        contactId: null,
        recipientName: "Priya",
        recipientPhone: "+919876543211",
        totalOwedPaise: 15000,
        messageText: "Future reminder",
        scheduledAt: "2099-12-31T23:59",
        deliveryChannel: "whatsapp",
      },
      db,
    );

    const waUrl = await listenServer(createWhatsAppServer());
    const dispatchRes = await fetch(`${waUrl}/dispatch-due`, {
      method: "POST",
    });
    assert.equal(dispatchRes.status, 200);
    const dispatchData = (await dispatchRes.json()) as {
      processedCount: number;
    };
    assert.equal(dispatchData.processedCount, 1);

    const scheduled = listScheduledReminders(db);
    const updatedDue = scheduled.find((s) => s.id === dueItem.id)!;
    const untouchedFuture = scheduled.find((s) => s.id === futureItem.id)!;

    assert.equal(updatedDue.status, "sent");
    assert.equal(untouchedFuture.status, "scheduled");
  });
});
