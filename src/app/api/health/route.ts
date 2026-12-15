import { NextResponse } from "next/server";

import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = getDb();
    db.prepare("SELECT 1 AS ok").get();
    return NextResponse.json({
      status: "ok",
      database: "sqlite",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Database check failed";
    return NextResponse.json(
      { status: "error", error: message },
      { status: 500 },
    );
  }
}
