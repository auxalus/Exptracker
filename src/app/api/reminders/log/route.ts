import { NextResponse } from "next/server";

import { insertReminderLog } from "@/lib/db";
import type { ReminderMode, ReminderStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      targetDate?: string;
      contactId?: number | null;
      recipientName?: string;
      recipientPhone?: string;
      totalOwedPaise?: number;
      messageText?: string;
      mode?: ReminderMode;
      status?: ReminderStatus;
    };

    const recipientName = body.recipientName?.trim() ?? "";
    const recipientPhone = body.recipientPhone?.trim() ?? "";
    const messageText = body.messageText?.trim() ?? "";
    const targetDate = body.targetDate?.trim() ?? "";

    if (!recipientName || !recipientPhone || !messageText || !targetDate) {
      return NextResponse.json(
        { error: "Missing required reminder log fields." },
        { status: 400 },
      );
    }

    const mode: ReminderMode =
      body.mode === "deep_link" || body.mode === "sms_uri"
        ? body.mode
        : "clipboard";
    const status: ReminderStatus =
      body.status === "sent" || body.status === "skipped"
        ? body.status
        : "copied";

    const log = insertReminderLog({
      targetDate,
      contactId: body.contactId ?? null,
      recipientName,
      recipientPhone,
      totalOwedPaise: Number(body.totalOwedPaise ?? 0),
      messageText,
      mode,
      status,
    });

    return NextResponse.json({ log }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to log reminder.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
