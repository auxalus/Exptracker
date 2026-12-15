import { NextResponse } from "next/server";

import {
  listScheduledReminders,
  updateScheduledReminder,
} from "@/lib/db";
import { getRemindersSummary } from "@/lib/reminders";
import { callWhatsAppService } from "@/lib/whatsappClient";

export const dynamic = "force-dynamic";

interface DispatchResultPayload {
  sentCount?: number;
  failedCount?: number;
  results?: Array<{
    contactId: number | null;
    recipientName: string;
    recipientPhone: string;
    status: "sent" | "failed";
    provider: string;
    externalMessageId?: string;
    error?: string;
  }>;
  error?: string;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      contactIds?: number[];
      filterDate?: string | null;
      scheduledReminderId?: number;
    };

    if (body.scheduledReminderId) {
      const target = listScheduledReminders().find(
        (item) => item.id === body.scheduledReminderId,
      );
      if (!target) {
        return NextResponse.json(
          { error: `Scheduled reminder #${body.scheduledReminderId} not found.` },
          { status: 404 },
        );
      }

      const res = await callWhatsAppService<DispatchResultPayload>("/send", {
        method: "POST",
        body: JSON.stringify({
          items: [
            {
              contactId: target.contactId,
              recipientName: target.recipientName,
              recipientPhone: target.recipientPhone,
              totalOwedPaise: target.totalOwedPaise,
              message: target.messageText,
              targetDate: target.scheduledAt.slice(0, 10),
            },
          ],
        }),
      });

      const first = res.data.results?.[0];
      if (!res.ok || first?.status === "failed") {
        const errMsg =
          first?.error ?? res.data.error ?? "WhatsApp send failed.";
        updateScheduledReminder(target.id, {
          status: "failed",
          errorMessage: errMsg,
        });
        return NextResponse.json(
          { error: errMsg, results: res.data.results ?? [] },
          { status: 502 },
        );
      }

      updateScheduledReminder(target.id, { status: "sent" });
      return NextResponse.json(res.data);
    }

    const summary = getRemindersSummary({
      filterDate: body.filterDate ?? null,
      contactIds:
        Array.isArray(body.contactIds) && body.contactIds.length > 0
          ? body.contactIds
          : undefined,
    });

    if (summary.contacts.length === 0) {
      return NextResponse.json(
        { error: "No unpaid balances found to send via WhatsApp." },
        { status: 400 },
      );
    }

    const res = await callWhatsAppService<DispatchResultPayload>("/send", {
      method: "POST",
      body: JSON.stringify({
        items: summary.contacts.map((contact) => ({
          contactId: contact.contactId,
          recipientName: contact.name,
          recipientPhone: contact.phone,
          totalOwedPaise: contact.totalPendingPaise,
          message: contact.draftMessage,
        })),
      }),
    });

    if (!res.ok && (res.data.sentCount ?? 0) === 0) {
      const detailedError =
        res.data.error ??
        res.data.results?.find((r) => r.error)?.error ??
        "WhatsApp dispatch failed.";
      return NextResponse.json(
        {
          error: detailedError,
          results: res.data.results ?? [],
        },
        { status: res.status || 502 },
      );
    }

    return NextResponse.json(res.data);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to send WhatsApp reminders.",
      },
      { status: 502 },
    );
  }
}
