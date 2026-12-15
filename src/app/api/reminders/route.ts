import { NextResponse } from "next/server";

import { listReminderLogs, listScheduledReminders } from "@/lib/db";
import { getRemindersSummary } from "@/lib/reminders";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const filterDate = searchParams.get("date") || null;

    const summary = getRemindersSummary({ filterDate });
    const logs = listReminderLogs(30);
    const scheduled = listScheduledReminders();

    return NextResponse.json({ summary, logs, scheduled });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load reminders.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
