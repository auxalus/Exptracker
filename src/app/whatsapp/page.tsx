import { WhatsAppConnectScreen } from "@/components/WhatsAppConnectScreen";
import type { WhatsAppServiceStatus } from "@/components/RemindersPanel";
import { getSettings, sanitizeSettingsForClient } from "@/lib/db";
import {
  callWhatsAppService,
  getWhatsAppServiceUrl,
} from "@/lib/whatsappClient";

export const dynamic = "force-dynamic";

async function loadInitialStatus(): Promise<WhatsAppServiceStatus> {
  try {
    const res = await callWhatsAppService<{
      status: string;
      provider: string;
      configured: boolean;
      connected: boolean;
      connectedPhone: string | null;
      connectedName: string | null;
      reason: string | null;
    }>("/health");
    return {
      reachable: res.ok,
      serviceUrl: getWhatsAppServiceUrl(),
      ...res.data,
    };
  } catch (error) {
    return {
      reachable: false,
      serviceUrl: getWhatsAppServiceUrl(),
      configured: false,
      connected: false,
      error:
        error instanceof Error
          ? error.message
          : "WhatsApp service unreachable.",
    };
  }
}

export default async function ConnectWhatsAppPage() {
  const settings = sanitizeSettingsForClient(getSettings());
  const status = await loadInitialStatus();

  return (
    <WhatsAppConnectScreen
      initialSettings={settings}
      initialStatus={status}
    />
  );
}
