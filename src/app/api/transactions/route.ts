import { NextResponse } from "next/server";

import { formatPaise, parseAmountToPaise } from "@/lib/currency";
import { createTransaction, getSettings, listTransactions } from "@/lib/db";
import type { SplitParticipantInput } from "@/lib/splits";
import type { SplitMethod, TransactionSection } from "@/lib/types";
import { callWhatsAppService } from "@/lib/whatsappClient";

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
      sendWhatsAppNow?: boolean;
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

    let whatsappDispatch: {
      sentCount: number;
      failedCount: number;
      error?: string;
    } | null = null;

    if (body.sendWhatsAppNow) {
      const settings = getSettings();
      const tag =
        transaction.section === "paid_on_behalf"
          ? "Paid on behalf (100% IOU)"
          : "Shared Split";
      const totalFormatted = formatPaise(
        transaction.totalAmountPaise,
        settings.currencyCode,
        settings.currencySymbol,
      );

      try {
        const res = await callWhatsAppService<{
          sentCount?: number;
          failedCount?: number;
          error?: string;
          results?: Array<{ error?: string }>;
        }>("/send", {
          method: "POST",
          body: JSON.stringify({
            items: transaction.shares.map((share) => {
              const firstName =
                share.participantName.trim().split(/\s+/)[0] || "there";
              const shareFormatted = formatPaise(
                share.shareAmountPaise,
                settings.currencyCode,
                settings.currencySymbol,
              );
              const message = [
                `Hi ${firstName}, new Exptracker entry logged:`,
                `• ${transaction.description} (${tag})`,
                `• Total bill: ${totalFormatted}`,
                `• Your share: ${shareFormatted}`,
                "Please settle when convenient. Thanks!",
              ].join("\n");

              return {
                contactId: share.contactId,
                recipientName: share.participantName,
                recipientPhone: share.participantPhone,
                totalOwedPaise: share.shareAmountPaise,
                message,
                targetDate: transaction.occurredDate,
              };
            }),
          }),
        });

        const detailedError =
          res.data.error ?? res.data.results?.find((r) => r.error)?.error;

        whatsappDispatch = {
          sentCount: res.data.sentCount ?? 0,
          failedCount: res.data.failedCount ?? 0,
          error: detailedError,
        };
      } catch (err) {
        whatsappDispatch = {
          sentCount: 0,
          failedCount: transaction.shares.length,
          error:
            err instanceof Error
              ? err.message
              : "WhatsApp service call failed.",
        };
      }
    }

    return NextResponse.json(
      { transaction, whatsappDispatch },
      { status: 201 },
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create transaction.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
