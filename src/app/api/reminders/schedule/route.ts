import { NextResponse } from "next/server";

import { createScheduledReminder, listScheduledReminders } from "@/lib/db";
import {
  getLocalNowDateTimeInput,
  getRemindersSummary,
} from "@/lib/reminders";
import type { DeliveryChannel } from "@/lib/types";
import { callWhatsAppService } from "@/lib/whatsappClient";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const scheduled = listScheduledReminders();
    return NextResponse.json({ scheduled });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to load scheduled reminders.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      scheduledAt?: string;
      contactIds?: number[];
      filterDate?: string | null;
      deliveryChannel?: DeliveryChannel;
    };

    const scheduledAt = body.scheduledAt?.trim() ?? "";
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(scheduledAt)) {
      return NextResponse.json(
        { error: "Please select a valid schedule date and time." },
        { status: 400 },
      );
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
        { error: "No unpaid balances found to schedule." },
        { status: 400 },
      );
    }

    const deliveryChannel: DeliveryChannel =
      body.deliveryChannel === "manual" ? "manual" : "whatsapp";

    const created = summary.contacts.map((contact) =>
      createScheduledReminder({
        contactId: contact.contactId,
        recipientName: contact.name,
        recipientPhone: contact.phone,
        totalOwedPaise: contact.totalPendingPaise,
        messageText: contact.draftMessage,
        scheduledAt,
        deliveryChannel,
      }),
    );

    // If scheduled for right now or earlier via headless WhatsApp, trigger dispatch immediately
    if (
      deliveryChannel === "whatsapp" &&
      scheduledAt <= getLocalNowDateTimeInput()
    ) {
      await callWhatsAppService("/dispatch-due", { method: "POST" }).catch(
        () => {},
      );
    }

    return NextResponse.json({ scheduled: created }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to schedule reminders.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
