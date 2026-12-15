import { NextResponse } from "next/server";

import {
  clearGoogleAuthSettings,
  getSettings,
  sanitizeSettingsForClient,
  updateSettings,
  upsertContactsBulk,
} from "@/lib/db";
import {
  fetchGoogleContactsPreview,
  getValidGoogleAccessToken,
  resolveGoogleRedirectUri,
  resolveRequestOrigin,
} from "@/lib/googleContacts";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const settings = getSettings();
  const origin = resolveRequestOrigin(request);
  return NextResponse.json({
    configured: Boolean(settings.googleClientId && settings.googleClientSecret),
    connected: Boolean(settings.googleRefreshToken || settings.googleAccessToken),
    connectedEmail: settings.googleConnectedEmail,
    lastSyncedAt: settings.googleLastSyncedAt,
    redirectUriSuggested: resolveGoogleRedirectUri(
      origin,
      settings.googleRedirectUri,
    ),
  });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      mode?: "preview" | "sync";
      overwriteExisting?: boolean;
    };
    const mode = body.mode === "sync" ? "sync" : "preview";
    const overwriteExisting = Boolean(body.overwriteExisting);

    const { accessToken, connectedEmail } = await getValidGoogleAccessToken();
    const preview = await fetchGoogleContactsPreview(accessToken);

    if (mode === "preview") {
      return NextResponse.json({
        connectedEmail,
        preview,
      });
    }

    const result = upsertContactsBulk(
      preview.ready.map((c) => ({
        name: c.name,
        phone: c.phoneNormalized,
      })),
      { overwriteExisting },
    );

    const lastSyncedAt = new Date().toISOString();
    updateSettings({ googleLastSyncedAt: lastSyncedAt });

    return NextResponse.json({
      connectedEmail,
      lastSyncedAt,
      preview,
      result,
      settings: sanitizeSettingsForClient(getSettings()),
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to fetch Google Contacts.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE() {
  try {
    const settings = getSettings();
    const tokenToRevoke =
      settings.googleRefreshToken || settings.googleAccessToken;
    if (tokenToRevoke) {
      fetch(
        `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tokenToRevoke)}`,
        { method: "POST" },
      ).catch(() => {});
    }

    const nextSettings = clearGoogleAuthSettings();
    return NextResponse.json({
      disconnected: true,
      settings: sanitizeSettingsForClient(nextSettings),
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to disconnect Google account.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
