import http from "node:http";
import { pathToFileURL } from "node:url";

import {
  claimDueWhatsAppReminders,
  getDb,
  getSettings,
  insertReminderLog,
  updateScheduledReminder,
} from "../../src/lib/db.ts";
import { getLocalNowDateTimeInput } from "../../src/lib/reminders.ts";
import type { ReminderMode, WhatsAppProviderType } from "../../src/lib/types.ts";
import { baileysManager } from "./baileysSession.ts";
import {
  isProviderConfigured,
  sendViaProvider,
  verifyProviderConnection,
} from "./providers.ts";

export interface DispatchItemInput {
  contactId?: number | null;
  recipientName: string;
  recipientPhone: string;
  totalOwedPaise: number;
  message: string;
  targetDate?: string;
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

function defaultModeForProvider(provider: WhatsAppProviderType): ReminderMode {
  if (provider === "baileys_qr") return "whatsapp_qr";
  if (provider === "meta_cloud") return "whatsapp_cloud";
  if (provider === "webhook") return "whatsapp_webhook";
  return "whatsapp_dry_run";
}

function isAuthorized(req: http.IncomingMessage): boolean {
  const secret = process.env.WHATSAPP_SERVICE_SECRET?.trim();
  if (!secret) return true;
  const auth = req.headers.authorization ?? "";
  return auth === `Bearer ${secret}`;
}

export async function dispatchBatch(items: DispatchItemInput[]) {
  const db = getDb();
  const settings = getSettings(db);
  const today = getLocalNowDateTimeInput().slice(0, 10);

  const results: Array<{
    contactId: number | null;
    recipientName: string;
    recipientPhone: string;
    status: "sent" | "failed";
    provider: string;
    externalMessageId?: string;
    error?: string;
  }> = [];

  for (const item of items) {
    try {
      const sent = await sendViaProvider(
        {
          recipientName: item.recipientName,
          recipientPhone: item.recipientPhone,
          message: item.message,
          totalOwedPaise: item.totalOwedPaise,
        },
        settings,
      );

      insertReminderLog(
        {
          targetDate: item.targetDate || today,
          contactId: item.contactId ?? null,
          recipientName: item.recipientName,
          recipientPhone: item.recipientPhone,
          totalOwedPaise: item.totalOwedPaise,
          messageText: item.message,
          mode: sent.mode,
          status: "sent",
          externalMessageId: sent.externalMessageId,
        },
        db,
      );

      results.push({
        contactId: item.contactId ?? null,
        recipientName: item.recipientName,
        recipientPhone: item.recipientPhone,
        status: "sent",
        provider: sent.provider,
        externalMessageId: sent.externalMessageId,
      });
    } catch (error) {
      const errorMsg =
        error instanceof Error ? error.message : "WhatsApp dispatch failed.";

      insertReminderLog(
        {
          targetDate: item.targetDate || today,
          contactId: item.contactId ?? null,
          recipientName: item.recipientName,
          recipientPhone: item.recipientPhone,
          totalOwedPaise: item.totalOwedPaise,
          messageText: item.message,
          mode: defaultModeForProvider(settings.whatsappProvider),
          status: "failed",
          errorMessage: errorMsg,
        },
        db,
      );

      results.push({
        contactId: item.contactId ?? null,
        recipientName: item.recipientName,
        recipientPhone: item.recipientPhone,
        status: "failed",
        provider: settings.whatsappProvider,
        error: errorMsg,
      });
    }
  }

  return results;
}

export async function dispatchDueScheduledReminders() {
  const db = getDb();
  const settings = getSettings(db);
  const nowStr = getLocalNowDateTimeInput();
  const due = claimDueWhatsAppReminders(nowStr, db);

  const processed: Array<{
    id: number;
    recipientName: string;
    status: "sent" | "failed";
    error?: string;
  }> = [];

  for (const item of due) {
    try {
      const sent = await sendViaProvider(
        {
          recipientName: item.recipientName,
          recipientPhone: item.recipientPhone,
          message: item.messageText,
          totalOwedPaise: item.totalOwedPaise,
        },
        settings,
      );

      updateScheduledReminder(item.id, { status: "sent" }, db);
      insertReminderLog(
        {
          targetDate: item.scheduledAt.slice(0, 10),
          contactId: item.contactId,
          recipientName: item.recipientName,
          recipientPhone: item.recipientPhone,
          totalOwedPaise: item.totalOwedPaise,
          messageText: item.messageText,
          mode: sent.mode,
          status: "sent",
          externalMessageId: sent.externalMessageId,
        },
        db,
      );

      processed.push({
        id: item.id,
        recipientName: item.recipientName,
        status: "sent",
      });
    } catch (error) {
      const errorMsg =
        error instanceof Error
          ? error.message
          : "Scheduled WhatsApp send failed.";

      updateScheduledReminder(
        item.id,
        { status: "failed", errorMessage: errorMsg },
        db,
      );
      insertReminderLog(
        {
          targetDate: item.scheduledAt.slice(0, 10),
          contactId: item.contactId,
          recipientName: item.recipientName,
          recipientPhone: item.recipientPhone,
          totalOwedPaise: item.totalOwedPaise,
          messageText: item.messageText,
          mode: defaultModeForProvider(settings.whatsappProvider),
          status: "failed",
          errorMessage: errorMsg,
        },
        db,
      );

      processed.push({
        id: item.id,
        recipientName: item.recipientName,
        status: "failed",
        error: errorMsg,
      });
    }
  }

  return processed;
}

export function createWhatsAppServer(): http.Server {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");

    if (req.method === "GET" && url.pathname === "/health") {
      try {
        const db = getDb();
        db.prepare("SELECT 1 AS ok").get();
        const settings = getSettings(db);
        const status = isProviderConfigured(settings);
        const qrSnap = baileysManager.getStatus();
        const connected =
          status.configured && settings.whatsappProvider !== "dry_run";
        sendJson(res, 200, {
          status: "ok",
          service: "whatsapp-service",
          database: "sqlite",
          provider: settings.whatsappProvider,
          configured: status.configured,
          connected,
          connectedPhone: qrSnap.connectedPhone,
          connectedName: qrSnap.connectedName,
          qrState: qrSnap.state,
          reason: status.reason ?? null,
          timestamp: new Date().toISOString(),
        });
      } catch (error) {
        sendJson(res, 500, {
          status: "error",
          error: error instanceof Error ? error.message : "Healthcheck failed",
        });
      }
      return;
    }

    if (!isAuthorized(req)) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }

    if (req.method === "GET" && url.pathname === "/qr/status") {
      sendJson(res, 200, baileysManager.getStatus());
      return;
    }

    if (req.method === "POST" && url.pathname === "/qr/start") {
      try {
        const body = await readJsonBody<{ restart?: boolean }>(req);
        const snap = await baileysManager.startSession({
          forceRestart: Boolean(body.restart),
        });
        sendJson(res, 200, snap);
      } catch (error) {
        sendJson(res, 500, {
          error:
            error instanceof Error
              ? error.message
              : "Failed to start WhatsApp QR session",
        });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/qr/logout") {
      try {
        const snap = await baileysManager.logout();
        sendJson(res, 200, snap);
      } catch (error) {
        sendJson(res, 500, {
          error:
            error instanceof Error
              ? error.message
              : "Failed to disconnect WhatsApp session",
        });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/send") {
      try {
        const body = await readJsonBody<{
          items?: DispatchItemInput[];
        }>(req);

        const items = Array.isArray(body.items) ? body.items : [];
        if (items.length === 0) {
          sendJson(res, 400, { error: "At least one recipient item is required." });
          return;
        }

        const results = await dispatchBatch(items);
        const sentCount = results.filter((r) => r.status === "sent").length;
        const failedCount = results.filter((r) => r.status === "failed").length;

        sendJson(res, failedCount > 0 && sentCount === 0 ? 502 : 200, {
          sentCount,
          failedCount,
          results,
        });
      } catch (error) {
        sendJson(res, 400, {
          error: error instanceof Error ? error.message : "Invalid send payload",
        });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/test") {
      try {
        const body = await readJsonBody<{
          recipientPhone?: string;
          recipientName?: string;
          message?: string;
        }>(req);
        const db = getDb();
        const settings = getSettings(db);
        const check = isProviderConfigured(settings);

        if (!check.configured) {
          sendJson(res, 400, {
            ok: false,
            provider: settings.whatsappProvider,
            error: check.reason ?? "Provider not configured",
          });
          return;
        }

        if (body.recipientPhone?.trim()) {
          const sent = await sendViaProvider(
            {
              recipientName: body.recipientName?.trim() || "Test Contact",
              recipientPhone: body.recipientPhone.trim(),
              message:
                body.message?.trim() ||
                "Exptracker headless WhatsApp test message.",
              totalOwedPaise: 0,
            },
            settings,
          );
          sendJson(res, 200, {
            ok: true,
            provider: sent.provider,
            externalMessageId: sent.externalMessageId,
            message: `Test message sent via ${sent.provider}.`,
          });
          return;
        }

        const verified = await verifyProviderConnection(settings);
        sendJson(res, 200, {
          ok: true,
          ...verified,
        });
      } catch (error) {
        sendJson(res, 502, {
          ok: false,
          error: error instanceof Error ? error.message : "Test failed",
        });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/dispatch-due") {
      try {
        const processed = await dispatchDueScheduledReminders();
        sendJson(res, 200, {
          processedCount: processed.length,
          processed,
        });
      } catch (error) {
        sendJson(res, 500, {
          error:
            error instanceof Error
              ? error.message
              : "Failed to dispatch due reminders",
        });
      }
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  });
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (isExecutedDirectly()) {
  const port = Number(process.env.WHATSAPP_SERVICE_PORT || 3001);
  const host = process.env.WHATSAPP_SERVICE_HOST?.trim() || "127.0.0.1";
  const pollIntervalMs = Number(process.env.WHATSAPP_POLL_INTERVAL_MS || 15_000);

  // Ensure DB schema & settings are initialized on startup, then restore saved QR session if present
  const db = getDb();
  const initialSettings = getSettings(db);
  if (initialSettings.whatsappProvider === "baileys_qr") {
    void baileysManager.restoreIfPaired().catch((err) => {
      console.error("[whatsapp-service] Failed to restore QR session:", err);
    });
  }

  const server = createWhatsAppServer();
  let ticking = false;

  const timer = setInterval(() => {
    if (ticking) return;
    ticking = true;
    void dispatchDueScheduledReminders()
      .then((processed) => {
        if (processed.length > 0) {
          console.log(
            `[whatsapp-service] Dispatched ${processed.length} scheduled reminder(s).`,
          );
        }
      })
      .catch((err) => {
        console.error("[whatsapp-service] Scheduler tick failed:", err);
      })
      .finally(() => {
        ticking = false;
      });
  }, pollIntervalMs);

  server.listen(port, host, () => {
    console.log(
      `[whatsapp-service] Listening on http://${host}:${port} (scheduler polling every ${pollIntervalMs}ms)`,
    );
  });

  const shutdown = () => {
    clearInterval(timer);
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
