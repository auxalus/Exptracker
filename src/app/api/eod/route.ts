import { NextResponse } from "next/server";

import { listReminderLogs } from "@/lib/db";
import { getEodSummary, getLocalTodayDateString } from "@/lib/eod";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const targetDate = searchParams.get("date") ?? getLocalTodayDateString();
    const includePreviousUnpaid =
      searchParams.get("includePrevious") === "true";

    const summary = getEodSummary({
      targetDate,
      includePreviousUnpaid,
    });
    const logs = listReminderLogs(30);

    return NextResponse.json({ summary, logs });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load EOD summary.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
