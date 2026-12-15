import { NextResponse } from "next/server";

import { insertReminderLog, updateScheduledReminder } from "@/lib/db";
import type { ReminderMode, ScheduledReminderStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const scheduleId = Number(id);
    if (!Number.isInteger(scheduleId) || scheduleId <= 0) {
      return NextResponse.json(
        { error: "Invalid scheduled reminder ID." },
        { status: 400 },
      );
    }

    const body = (await request.json()) as {
      status?: ScheduledReminderStatus;
      scheduledAt?: string;
      logMode?: ReminderMode;
    };

    const updated = updateScheduledReminder(scheduleId, {
      status: body.status,
      scheduledAt: body.scheduledAt,
    });

    if (body.status === "sent") {
      insertReminderLog({
        targetDate: updated.scheduledAt.slice(0, 10),
        contactId: updated.contactId,
        recipientName: updated.recipientName,
        recipientPhone: updated.recipientPhone,
        totalOwedPaise: updated.totalOwedPaise,
        messageText: updated.messageText,
        mode: body.logMode ?? "deep_link",
        status: "sent",
      });
    }

    return NextResponse.json({ reminder: updated });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to update scheduled reminder.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
