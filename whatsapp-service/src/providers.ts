import { formatPaise } from "../../src/lib/currency.ts";
import type { AppSettings, ReminderMode } from "../../src/lib/types.ts";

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

export function isProviderConfigured(settings: AppSettings): {
  configured: boolean;
  reason?: string;
} {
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

export async function sendViaProvider(
  req: WhatsAppSendRequest,
  settings: AppSettings,
): Promise<WhatsAppSendResult> {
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

  // Meta's built-in hello_world test template takes no parameters.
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
  const singleLineSummary = req.message.replace(/\s*\n+\s*/g, " | ").slice(0, 900);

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
    // Non-JSON text body from custom gateway is acceptable on 2xx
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
