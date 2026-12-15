import crypto from "node:crypto";

import {
  prepareContactImport,
  type RawImportedContact,
} from "./contactImport.ts";
import { getSettings, listContacts, updateSettings } from "./db.ts";
import type { ContactImportPreview, SkippedContactEntry } from "./types.ts";

export const GOOGLE_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/contacts.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
].join(" ");

export interface GooglePersonConnection {
  resourceName?: string;
  names?: Array<{
    displayName?: string;
    givenName?: string;
    familyName?: string;
    metadata?: { primary?: boolean };
  }>;
  phoneNumbers?: Array<{
    value?: string;
    canonicalForm?: string;
    type?: string;
    metadata?: { primary?: boolean };
  }>;
  organizations?: Array<{
    name?: string;
  }>;
}

export function createPkcePair(): {
  state: string;
  codeVerifier: string;
  codeChallenge: string;
} {
  const state = crypto.randomBytes(24).toString("base64url");
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  return { state, codeVerifier, codeChallenge };
}

export function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function resolveRequestOrigin(request: Request): string {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host")?.trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const url = new URL(request.url);
  const proto = forwardedProto || url.protocol.replace(":", "") || "http";
  if (host) {
    return `${proto}://${host}`;
  }
  return url.origin;
}

export function resolveGoogleRedirectUri(
  requestOrigin: string,
  configuredRedirectUri?: string,
): string {
  const custom = configuredRedirectUri?.trim();
  if (custom) {
    return custom;
  }
  const cleanOrigin = requestOrigin.replace(/\/+$/, "");
  return `${cleanOrigin}/api/google/callback`;
}

export function buildGoogleAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", params.clientId);
  authUrl.searchParams.set("redirect_uri", params.redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", GOOGLE_OAUTH_SCOPES);
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("include_granted_scopes", "true");
  authUrl.searchParams.set("state", params.state);
  authUrl.searchParams.set("code_challenge", params.codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  return authUrl.toString();
}

export interface GoogleTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

export async function exchangeGoogleCode(params: {
  clientId: string;
  clientSecret: string;
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<{
  accessToken: string;
  refreshToken: string | null;
  expiresAtIso: string;
}> {
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: "authorization_code",
    code_verifier: params.codeVerifier,
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    cache: "no-store",
  });

  const payload = (await res.json()) as GoogleTokenResponse;
  if (!res.ok || !payload.access_token) {
    throw new Error(
      payload.error_description ||
        payload.error ||
        `Google OAuth token exchange failed (${res.status}).`,
    );
  }

  const expiresInMs = Math.max(60, Number(payload.expires_in ?? 3600)) * 1000;
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? null,
    expiresAtIso: new Date(Date.now() + expiresInMs).toISOString(),
  };
}

export async function fetchGoogleUserEmail(accessToken: string): Promise<string> {
  try {
    const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
    if (!res.ok) return "";
    const payload = (await res.json()) as { email?: string };
    return payload.email?.trim() ?? "";
  } catch {
    return "";
  }
}

export async function getValidGoogleAccessToken(
  settings = getSettings(),
): Promise<{
  accessToken: string;
  connectedEmail: string;
}> {
  if (!settings.googleClientId || !settings.googleClientSecret) {
    throw new Error(
      "Google OAuth Client ID and Client Secret are not configured.",
    );
  }
  if (!settings.googleAccessToken && !settings.googleRefreshToken) {
    throw new Error("Google account is not connected yet.");
  }

  const expiresMs = settings.googleTokenExpiresAt
    ? Date.parse(settings.googleTokenExpiresAt)
    : 0;
  if (
    settings.googleAccessToken &&
    Number.isFinite(expiresMs) &&
    expiresMs > Date.now() + 60_000
  ) {
    return {
      accessToken: settings.googleAccessToken,
      connectedEmail: settings.googleConnectedEmail,
    };
  }

  if (!settings.googleRefreshToken) {
    throw new Error(
      "Google access token expired and no refresh token is saved. Click Connect Google Account again.",
    );
  }

  const body = new URLSearchParams({
    client_id: settings.googleClientId,
    client_secret: settings.googleClientSecret,
    refresh_token: settings.googleRefreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    cache: "no-store",
  });

  const payload = (await res.json()) as GoogleTokenResponse;
  if (!res.ok || !payload.access_token) {
    throw new Error(
      payload.error_description ||
        payload.error ||
        "Google token refresh failed. Reconnect your Google account.",
    );
  }

  const expiresInMs = Math.max(60, Number(payload.expires_in ?? 3600)) * 1000;
  const expiresAtIso = new Date(Date.now() + expiresInMs).toISOString();
  updateSettings({
    googleAccessToken: payload.access_token,
    googleTokenExpiresAt: expiresAtIso,
  });

  return {
    accessToken: payload.access_token,
    connectedEmail: settings.googleConnectedEmail,
  };
}

export function extractRawContactsFromGoogleConnections(
  connections: GooglePersonConnection[],
): {
  entries: RawImportedContact[];
  skipped: SkippedContactEntry[];
} {
  const entries: RawImportedContact[] = [];
  const skipped: SkippedContactEntry[] = [];

  for (const person of connections) {
    const primaryName = person.names?.find((n) => n.metadata?.primary);
    const firstNameObj = primaryName ?? person.names?.[0];
    const displayName =
      firstNameObj?.displayName?.trim() ||
      [firstNameObj?.givenName, firstNameObj?.familyName]
        .filter(Boolean)
        .join(" ")
        .trim() ||
      person.organizations?.[0]?.name?.trim() ||
      "Unnamed Contact";

    const phoneItems = person.phoneNumbers ?? [];
    const seenPhones = new Set<string>();
    let foundPhoneForPerson = false;

    for (const item of phoneItems) {
      const rawPhone = (item.canonicalForm || item.value || "").trim();
      if (!rawPhone || seenPhones.has(rawPhone)) continue;
      seenPhones.add(rawPhone);
      foundPhoneForPerson = true;
      entries.push({
        name: displayName,
        rawPhone,
      });
    }

    if (!foundPhoneForPerson) {
      skipped.push({
        name: displayName,
        rawPhone: "",
        reason: "No phone number saved in Google Contacts.",
      });
    }
  }

  return { entries, skipped };
}

interface GooglePeopleConnectionsResponse {
  connections?: GooglePersonConnection[];
  nextPageToken?: string;
  error?: { message?: string; status?: string };
}

export async function fetchGoogleContactsPreview(
  accessToken: string,
): Promise<ContactImportPreview> {
  const allConnections: GooglePersonConnection[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  do {
    const url = new URL(
      "https://people.googleapis.com/v1/people/me/connections",
    );
    url.searchParams.set("personFields", "names,phoneNumbers,organizations");
    url.searchParams.set("pageSize", "1000");
    url.searchParams.set("sortOrder", "FIRST_NAME_ASCENDING");
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });

    const payload = (await res.json()) as GooglePeopleConnectionsResponse;
    if (!res.ok) {
      throw new Error(
        payload.error?.message ||
          `Google People API request failed (${res.status}). Ensure Google People API is enabled in your Google Cloud project.`,
      );
    }

    if (Array.isArray(payload.connections)) {
      allConnections.push(...payload.connections);
    }
    pageToken = payload.nextPageToken;
    pages += 1;
  } while (pageToken && pages < 20);

  const settings = getSettings();
  const existingContacts = listContacts();
  const { entries, skipped } =
    extractRawContactsFromGoogleConnections(allConnections);

  return prepareContactImport(entries, {
    format: "google",
    totalRowsRead: allConnections.length,
    defaultCountryCode: settings.defaultCountryCode,
    existingContacts,
    initialSkipped: skipped,
  });
}
