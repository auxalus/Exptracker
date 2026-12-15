export function getWhatsAppServiceUrl(): string {
  return (
    process.env.WHATSAPP_SERVICE_URL?.trim().replace(/\/+$/, "") ||
    "http://127.0.0.1:3001"
  );
}

export async function callWhatsAppService<T>(
  path: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; data: T }> {
  const baseUrl = getWhatsAppServiceUrl();
  const secret = process.env.WHATSAPP_SERVICE_SECRET?.trim();
  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type") && init?.body) {
    headers.set("Content-Type", "application/json");
  }
  if (secret) {
    headers.set("Authorization", `Bearer ${secret}`);
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : "Connection refused";
    throw new Error(
      `Headless WhatsApp service is unreachable at ${baseUrl} (${reason}). Start whatsapp-service first.`,
    );
  }

  const data = (await response.json().catch(() => ({}))) as T;
  return { ok: response.ok, status: response.status, data };
}
