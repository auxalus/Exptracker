import { NextResponse } from "next/server";

import { markContactSharesPaid } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const contactId = Number(id);
    if (!Number.isInteger(contactId) || contactId <= 0) {
      return NextResponse.json(
        { error: "Invalid contact ID." },
        { status: 400 },
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      targetDate?: string;
      includePrevious?: boolean;
    };

    const settledCount = markContactSharesPaid({
      contactId,
      targetDate: body.targetDate,
      includePrevious: body.includePrevious,
    });

    return NextResponse.json({ settledCount, contactId });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to settle contact shares.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
