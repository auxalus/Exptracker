import { formatPaise } from "../../src/lib/currency.ts";
import type { AppSettings, ReminderMode } from "../../src/lib/types.ts";
import { baileysManager } from "./baileysSession.ts";

export interface WhatsAppSendRequest {
  recipientName: string;
  recipientPhone: string;
  message: string;
  totalOwedPaise: number;
}

export interface WhatsAppSendResult {
  provider: AppSettings["whatsappProvider"];
  mode: ReminderMode;
  externalMessageId: string;
}

export interface WhatsAppVerifyResult {
  connected: boolean;
  provider: AppSettings["whatsappProvider"];
  message: string;
  displayPhoneNumber?: string;
  verifiedName?: string;
  accountStatus?: string;
}

export function isProviderConfigured(settings: AppSettings): {
  configured: boolean;
  reason?: string;
} {
  if (settings.whatsappProvider === "baileys_qr") {
    if (!baileysManager.isConnected()) {
      return {
        configured: false,
        reason: "WhatsApp QR code has not been scanned yet.",
      };
    }
    return { configured: true };
  }
  if (settings.whatsappProvider === "dry_run") {
    return { configured: true };
  }
  if (settings.whatsappProvider === "meta_cloud") {
    if (!settings.whatsappMetaPhoneNumberId) {
      return {
        configured: false,
        reason: "Meta Phone Number ID is missing.",
      };
    }
    if (!settings.whatsappMetaAccessToken) {
      return {
        configured: false,
        reason: "Meta Cloud API Access Token is missing.",
      };
    }
    return { configured: true };
  }
  if (settings.whatsappProvider === "webhook") {
    if (!settings.whatsappWebhookUrl) {
      return {
        configured: false,
        reason: "Webhook Gateway URL is missing.",
      };
    }
    return { configured: true };
  }
  return { configured: false, reason: "Unknown WhatsApp provider." };
}

export async function verifyProviderConnection(
  settings: AppSettings,
): Promise<WhatsAppVerifyResult> {
  if (settings.whatsappProvider === "baileys_qr") {
    const snap = baileysManager.getStatus();
    if (!snap.connected) {
      return {
        connected: false,
        provider: "baileys_qr",
        message:
          snap.lastError ??
          "WhatsApp QR session is not connected yet. Scan the QR code on /whatsapp.",
      };
    }
    return {
      connected: true,
      provider: "baileys_qr",
      displayPhoneNumber: snap.connectedPhone ?? undefined,
      verifiedName: snap.connectedName ?? undefined,
      accountStatus: "CONNECTED",
      message: `Connected to your WhatsApp account${
        snap.connectedPhone ? ` (${snap.connectedPhone})` : ""
      }.`,
    };
  }

  if (settings.whatsappProvider === "dry_run") {
    return {
      connected: false,
      provider: "dry_run",
      message:
        "Running in Dry-Run test mode. Connect WhatsApp QR, Meta Cloud API, or a Webhook Gateway to send live WhatsApp messages.",
    };
  }

  const check = isProviderConfigured(settings);
  if (!check.configured) {
    throw new Error(check.reason ?? "WhatsApp provider is not configured.");
  }

  if (settings.whatsappProvider === "meta_cloud") {
    const version = settings.whatsappMetaApiVersion || "v22.0";
    const endpoint = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(settings.whatsappMetaPhoneNumberId)}?fields=display_phone_number,verified_name,status`;

    const response = await fetch(endpoint, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${settings.whatsappMetaAccessToken}`,
      },
      signal: AbortSignal.timeout(15_000),
    });

    const data = (await response.json().catch(() => ({}))) as {
      display_phone_number?: string;
      verified_name?: string;
      status?: string;
      error?: { message?: string };
    };

    if (!response.ok) {
      throw new Error(
        data.error?.message ??
          `Meta Graph API verification failed with HTTP ${response.status}`,
      );
    }

    return {
      connected: true,
      provider: "meta_cloud",
      displayPhoneNumber: data.display_phone_number,
      verifiedName: data.verified_name,
      accountStatus: data.status,
      message: `Connected to Meta WhatsApp Cloud API${
        data.display_phone_number ? ` (${data.display_phone_number})` : ""
      }.`,
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(settings.whatsappWebhookUrl);
  } catch {
    throw new Error("Webhook URL is not a valid URL.");
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error("Webhook URL must start with http:// or https://.");
  }

  return {
    connected: true,
    provider: "webhook",
    message: `Connected to Webhook Gateway (${parsedUrl.host}). Send a test message below to verify end-to-end delivery.`,
  };
}

export async function sendViaProvider(
  req: WhatsAppSendRequest,
  settings: AppSettings,
): Promise<WhatsAppSendResult> {
  if (settings.whatsappProvider === "baileys_qr") {
    const externalMessageId = await baileysManager.sendText({
      recipientPhone: req.recipientPhone,
      message: req.message,
    });
    return {
      provider: "baileys_qr",
      mode: "whatsapp_qr",
      externalMessageId,
    };
  }
  if (settings.whatsappProvider === "meta_cloud") {
    return sendViaMetaCloud(req, settings);
  }
  if (settings.whatsappProvider === "webhook") {
    return sendViaWebhook(req, settings);
  }
  return sendViaDryRun(req);
}

async function sendViaDryRun(
  req: WhatsAppSendRequest,
): Promise<WhatsAppSendResult> {
  const id = `dry-run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  console.log(
    `[whatsapp-service:dry_run] To ${req.recipientName} (${req.recipientPhone}) [${id}]:\n${req.message}`,
  );
  return {
    provider: "dry_run",
    mode: "whatsapp_dry_run",
    externalMessageId: id,
  };
}

async function sendViaMetaCloud(
  req: WhatsAppSendRequest,
  settings: AppSettings,
): Promise<WhatsAppSendResult> {
  const { configured, reason } = isProviderConfigured(settings);
  if (!configured) {
    throw new Error(reason ?? "Meta WhatsApp Cloud API is not configured.");
  }

  const digitsOnlyPhone = req.recipientPhone.replace(/\D/g, "");
  const version = settings.whatsappMetaApiVersion || "v22.0";
  const endpoint = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(settings.whatsappMetaPhoneNumberId)}/messages`;

  const payload = settings.whatsappMetaTemplateName
    ? buildMetaTemplatePayload(digitsOnlyPhone, req, settings)
    : {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: digitsOnlyPhone,
        type: "text",
        text: {
          preview_url: false,
          body: req.message,
        },
      };

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${settings.whatsappMetaAccessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });

  const data = (await response.json().catch(() => ({}))) as {
    messages?: Array<{ id?: string }>;
    error?: { message?: string };
  };

  if (!response.ok) {
    throw new Error(
      data.error?.message ??
        `Meta WhatsApp API failed with HTTP ${response.status}`,
    );
  }

  return {
    provider: "meta_cloud",
    mode: "whatsapp_cloud",
    externalMessageId: data.messages?.[0]?.id ?? `meta-${Date.now()}`,
  };
}

function buildMetaTemplatePayload(
  digitsOnlyPhone: string,
  req: WhatsAppSendRequest,
  settings: AppSettings,
) {
  const templateName = settings.whatsappMetaTemplateName.trim();
  const languageCode = settings.whatsappMetaTemplateLang.trim() || "en_US";

  if (templateName === "hello_world") {
    return {
      messaging_product: "whatsapp",
      to: digitsOnlyPhone,
      type: "template",
      template: {
        name: templateName,
        language: { code: languageCode },
      },
    };
  }

  const formattedAmount = formatPaise(
    req.totalOwedPaise,
    settings.currencyCode,
    settings.currencySymbol,
  );
  const singleLineSummary = req.message
    .replace(/\s*\n+\s*/g, " | ")
    .slice(0, 900);

  return {
    messaging_product: "whatsapp",
    to: digitsOnlyPhone,
    type: "template",
    template: {
      name: templateName,
      language: { code: languageCode },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: req.recipientName },
            { type: "text", text: formattedAmount },
            { type: "text", text: singleLineSummary },
          ],
        },
      ],
    },
  };
}

async function sendViaWebhook(
  req: WhatsAppSendRequest,
  settings: AppSettings,
): Promise<WhatsAppSendResult> {
  const { configured, reason } = isProviderConfigured(settings);
  if (!configured) {
    throw new Error(reason ?? "WhatsApp Webhook Gateway is not configured.");
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (settings.whatsappWebhookAuthValue) {
    const headerName = settings.whatsappWebhookAuthHeader || "Authorization";
    headers[headerName] = settings.whatsappWebhookAuthValue;
  }

  const response = await fetch(settings.whatsappWebhookUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      phone: req.recipientPhone,
      phoneDigits: req.recipientPhone.replace(/\D/g, ""),
      recipientName: req.recipientName,
      message: req.message,
      totalOwedPaise: req.totalOwedPaise,
      source: "exptracker",
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const rawText = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    // Non-JSON text body on 2xx
  }

  if (!response.ok) {
    const errMsg =
      typeof parsed.error === "string"
        ? parsed.error
        : typeof parsed.message === "string"
          ? parsed.message
          : rawText || `Webhook failed with HTTP ${response.status}`;
    throw new Error(errMsg);
  }

  const extId =
    (typeof parsed.id === "string" && parsed.id) ||
    (typeof parsed.messageId === "string" && parsed.messageId) ||
    (typeof parsed.sid === "string" && parsed.sid) ||
    `webhook-${Date.now()}`;

  return {
    provider: "webhook",
    mode: "whatsapp_webhook",
    externalMessageId: extId,
  };
}
