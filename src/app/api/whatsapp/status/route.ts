import { NextResponse } from "next/server";

import {
  callWhatsAppService,
  getWhatsAppServiceUrl,
} from "@/lib/whatsappClient";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const res = await callWhatsAppService<{
      status: string;
      provider: string;
      configured: boolean;
      reason: string | null;
      timestamp: string;
    }>("/health");

    return NextResponse.json({
      reachable: res.ok,
      serviceUrl: getWhatsAppServiceUrl(),
      ...res.data,
    });
  } catch (error) {
    return NextResponse.json({
      reachable: false,
      serviceUrl: getWhatsAppServiceUrl(),
      status: "offline",
      configured: false,
      error:
        error instanceof Error
          ? error.message
          : "WhatsApp service unreachable.",
    });
  }
}
