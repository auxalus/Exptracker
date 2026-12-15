import { NextResponse } from "next/server";

import { listContacts, upsertContact } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const contacts = listContacts();
    return NextResponse.json({ contacts });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to list contacts.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { name?: string; phone?: string };
    const contact = upsertContact({
      name: body.name ?? "",
      phone: body.phone ?? "",
    });
    return NextResponse.json({ contact }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to save contact.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
