import { NextResponse } from "next/server";

import { deleteTransaction } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const txId = Number(id);
    if (!Number.isInteger(txId) || txId <= 0) {
      return NextResponse.json(
        { error: "Invalid transaction ID." },
        { status: 400 },
      );
    }

    deleteTransaction(txId);
    return NextResponse.json({ deleted: true, id: txId });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to delete transaction.";
    return NextResponse.json({ error: message }, { status: 404 });
  }
}
