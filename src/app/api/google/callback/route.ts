import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { getSettings, updateSettings } from "@/lib/db";
import {
  exchangeGoogleCode,
  fetchGoogleUserEmail,
  resolveRequestOrigin,
  safeTimingEqual,
} from "@/lib/googleContacts";
import { GOOGLE_OAUTH_COOKIE } from "../auth/route";

export const dynamic = "force-dynamic";

interface StoredOAuthCookie {
  state?: string;
  codeVerifier?: string;
  redirectUri?: string;
  returnOrigin?: string;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const fallbackOrigin = resolveRequestOrigin(request);
  const cookieStore = await cookies();
  const rawCookie = cookieStore.get(GOOGLE_OAUTH_COOKIE)?.value;

  let stored: StoredOAuthCookie = {};
  if (rawCookie) {
    try {
      stored = JSON.parse(rawCookie) as StoredOAuthCookie;
    } catch {
      stored = {};
    }
  }

  const returnOrigin = stored.returnOrigin || fallbackOrigin;

  function redirectWithError(message: string) {
    const target = new URL("/", returnOrigin);
    target.searchParams.set("tab", "contacts");
    target.searchParams.set("google_error", message);
    const response = NextResponse.redirect(target);
    response.cookies.delete(GOOGLE_OAUTH_COOKIE);
    return response;
  }

  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    const desc =
      url.searchParams.get("error_description") ||
      (oauthError === "access_denied"
        ? "Google sign-in was cancelled."
        : oauthError);
    return redirectWithError(desc);
  }

  const code = url.searchParams.get("code") ?? "";
  const state = url.searchParams.get("state") ?? "";

  if (
    !code ||
    !state ||
    !stored.state ||
    !stored.codeVerifier ||
    !stored.redirectUri ||
    !safeTimingEqual(state, stored.state)
  ) {
    return redirectWithError(
      "Google OAuth verification failed or expired. Try connecting again.",
    );
  }

  const settings = getSettings();
  if (!settings.googleClientId || !settings.googleClientSecret) {
    return redirectWithError("Google OAuth client credentials are missing.");
  }

  try {
    const tokens = await exchangeGoogleCode({
      clientId: settings.googleClientId,
      clientSecret: settings.googleClientSecret,
      code,
      codeVerifier: stored.codeVerifier,
      redirectUri: stored.redirectUri,
    });

    const email = await fetchGoogleUserEmail(tokens.accessToken);
    updateSettings({
      googleAccessToken: tokens.accessToken,
      ...(tokens.refreshToken
        ? { googleRefreshToken: tokens.refreshToken }
        : {}),
      googleTokenExpiresAt: tokens.expiresAtIso,
      ...(email ? { googleConnectedEmail: email } : {}),
    });

    const target = new URL("/", returnOrigin);
    target.searchParams.set("tab", "contacts");
    target.searchParams.set("google", "connected");
    const response = NextResponse.redirect(target);
    response.cookies.delete(GOOGLE_OAUTH_COOKIE);
    return response;
  } catch (error) {
    return redirectWithError(
      error instanceof Error
        ? error.message
        : "Failed to finish Google OAuth sign-in.",
    );
  }
}
