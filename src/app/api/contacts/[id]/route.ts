import { NextResponse } from "next/server";

import { updateContact } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function PATCH(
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

    const body = (await request.json()) as { name?: string; phone?: string };
    const contact = updateContact(contactId, {
      name: body.name ?? "",
      phone: body.phone ?? "",
    });

    return NextResponse.json({ contact });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to update contact.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
