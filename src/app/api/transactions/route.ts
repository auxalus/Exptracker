import { NextResponse } from "next/server";

import { parseAmountToPaise } from "@/lib/currency";
import { createTransaction, listTransactions } from "@/lib/db";
import type { SplitParticipantInput } from "@/lib/splits";
import type { SplitMethod, TransactionSection } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const section = searchParams.get("section") as TransactionSection | null;
    const date = searchParams.get("date") ?? undefined;
    const status = (searchParams.get("status") ?? "all") as
      | "all"
      | "paid"
      | "unpaid";

    const transactions = listTransactions({
      section:
        section === "standard_split" || section === "paid_on_behalf"
          ? section
          : undefined,
      date: date || undefined,
      status,
    });

    return NextResponse.json({ transactions });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to fetch transactions.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      description?: string;
      totalAmount?: string | number;
      occurredAt?: string;
      section?: TransactionSection;
      splitMethod?: SplitMethod;
      includePayer?: boolean;
      notes?: string;
      participants?: SplitParticipantInput[];
    };

    if (body.totalAmount === undefined || body.totalAmount === null) {
      return NextResponse.json(
        { error: "Total amount is required." },
        { status: 400 },
      );
    }

    const totalAmountPaise = parseAmountToPaise(body.totalAmount);
    const section: TransactionSection =
      body.section === "paid_on_behalf" ? "paid_on_behalf" : "standard_split";
    const splitMethod: SplitMethod = body.splitMethod ?? "equal";
    const includePayer =
      section === "paid_on_behalf" ? false : body.includePayer !== false;

    const transaction = createTransaction({
      description: body.description ?? "",
      totalAmountPaise,
      occurredAt: body.occurredAt ?? "",
      section,
      splitMethod,
      includePayer,
      notes: body.notes ?? "",
      participants: Array.isArray(body.participants) ? body.participants : [],
    });

    return NextResponse.json({ transaction }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create transaction.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
