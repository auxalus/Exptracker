import { NextResponse } from "next/server";

import { updateSharePaidStatus } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const shareId = Number(id);
    if (!Number.isInteger(shareId) || shareId <= 0) {
      return NextResponse.json({ error: "Invalid share ID." }, { status: 400 });
    }

    const body = (await request.json()) as { isPaid?: boolean };
    if (typeof body.isPaid !== "boolean") {
      return NextResponse.json(
        { error: "Boolean field 'isPaid' is required." },
        { status: 400 },
      );
    }

    const share = updateSharePaidStatus(shareId, body.isPaid);
    return NextResponse.json({ share });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to update share status.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
