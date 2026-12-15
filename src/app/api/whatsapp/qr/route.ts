import { NextResponse } from "next/server";

import { callWhatsAppService } from "@/lib/whatsappClient";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const res = await callWhatsAppService<Record<string, unknown>>("/qr/status");
    return NextResponse.json(res.data, { status: res.status });
  } catch (error) {
    return NextResponse.json(
      {
        state: "disconnected",
        connected: false,
        qrDataUrl: null,
        error:
          error instanceof Error
            ? error.message
            : "WhatsApp service unreachable.",
      },
      { status: 502 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      action?: "start" | "restart" | "logout";
    };

    const targetPath =
      body.action === "logout" ? "/qr/logout" : "/qr/start";

    const res = await callWhatsAppService<Record<string, unknown>>(targetPath, {
      method: "POST",
      body: JSON.stringify({ restart: body.action === "restart" }),
    });
    return NextResponse.json(res.data, { status: res.status });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to control WhatsApp QR session.",
      },
      { status: 502 },
    );
  }
}
