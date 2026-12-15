import { NextResponse } from "next/server";

import {
  getSettings,
  sanitizeSettingsForClient,
  updateSettings,
} from "@/lib/db";
import type { AppSettings } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({
      settings: sanitizeSettingsForClient(getSettings()),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load settings.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const body = (await request.json()) as Partial<AppSettings>;
    const settings = updateSettings(body);
    return NextResponse.json({
      settings: sanitizeSettingsForClient(settings),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to update settings.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
