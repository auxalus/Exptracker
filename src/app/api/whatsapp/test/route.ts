import { NextResponse } from "next/server";

import { callWhatsAppService } from "@/lib/whatsappClient";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      recipientPhone?: string;
      recipientName?: string;
      message?: string;
    };

    const res = await callWhatsAppService<{
      ok?: boolean;
      connected?: boolean;
      provider?: string;
      externalMessageId?: string;
      displayPhoneNumber?: string;
      verifiedName?: string;
      accountStatus?: string;
      message?: string;
      error?: string;
    }>("/test", {
      method: "POST",
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: res.data.error ?? "WhatsApp verification failed." },
        { status: res.status },
      );
    }

    return NextResponse.json(res.data);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "WhatsApp verification failed.",
      },
      { status: 502 },
    );
  }
}
