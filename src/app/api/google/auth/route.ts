import { NextResponse } from "next/server";

import { getSettings } from "@/lib/db";
import {
  buildGoogleAuthUrl,
  createPkcePair,
  resolveGoogleRedirectUri,
  resolveRequestOrigin,
} from "@/lib/googleContacts";

export const dynamic = "force-dynamic";

export const GOOGLE_OAUTH_COOKIE = "exptracker_google_oauth";

export async function GET(request: Request) {
  const origin = resolveRequestOrigin(request);
  const settings = getSettings();

  if (!settings.googleClientId || !settings.googleClientSecret) {
    const fallbackUrl = new URL("/", origin);
    fallbackUrl.searchParams.set("tab", "contacts");
    fallbackUrl.searchParams.set(
      "google_error",
      "Configure your Google OAuth Client ID and Client Secret first.",
    );
    return NextResponse.redirect(fallbackUrl);
  }

  const redirectUri = resolveGoogleRedirectUri(
    origin,
    settings.googleRedirectUri,
  );
  const { state, codeVerifier, codeChallenge } = createPkcePair();
  const authUrl = buildGoogleAuthUrl({
    clientId: settings.googleClientId,
    redirectUri,
    state,
    codeChallenge,
  });

  const cookiePayload = JSON.stringify({
    state,
    codeVerifier,
    redirectUri,
    returnOrigin: origin,
  });

  const response = NextResponse.redirect(authUrl);
  response.cookies.set(GOOGLE_OAUTH_COOKIE, cookiePayload, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 600,
    secure: origin.startsWith("https://"),
  });
  return response;
}
