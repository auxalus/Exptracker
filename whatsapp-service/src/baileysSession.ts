import fs from "node:fs";
import path from "node:path";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from "@whiskeysockets/baileys";
import type { Boom } from "@hapi/boom";
import pino from "pino";
import QRCode from "qrcode";

import { resolveDatabasePath } from "../../src/lib/db.ts";

export type QrConnectionState =
  | "disconnected"
  | "connecting"
  | "qr_ready"
  | "connected";

export interface QrSessionSnapshot {
  state: QrConnectionState;
  connected: boolean;
  qrDataUrl: string | null;
  qrGeneratedAt: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  hasSavedSession: boolean;
  lastError: string | null;
}

export function resolveBaileysAuthDir(): string {
  const custom = process.env.WHATSAPP_AUTH_DIR?.trim();
  if (custom) return custom;

  const dbPath = resolveDatabasePath();
  if (dbPath === ":memory:") {
    return path.join(process.cwd(), ".data", "whatsapp-auth");
  }
  return path.join(path.dirname(dbPath), "whatsapp-auth");
}

function formatPhoneFromJid(jid: string | undefined): string | null {
  if (!jid) return null;
  const userPart = jid.split("@")[0]?.split(":")[0] ?? "";
  const digits = userPart.replace(/\D/g, "");
  return digits ? `+${digits}` : null;
}

class BaileysSessionManager {
  private sock: WASocket | null = null;
  private state: QrConnectionState = "disconnected";
  private qrDataUrl: string | null = null;
  private qrGeneratedAt: string | null = null;
  private connectedPhone: string | null = null;
  private connectedName: string | null = null;
  private lastError: string | null = null;
  private pairingTimeout: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private generationSeq = 0;

  hasSavedSession(): boolean {
    const credsFile = path.join(resolveBaileysAuthDir(), "creds.json");
    return fs.existsSync(credsFile);
  }

  isConnected(): boolean {
    return this.state === "connected" && this.sock !== null;
  }

  getStatus(): QrSessionSnapshot {
    return {
      state: this.state,
      connected: this.isConnected(),
      qrDataUrl: this.qrDataUrl,
      qrGeneratedAt: this.qrGeneratedAt,
      connectedPhone: this.connectedPhone,
      connectedName: this.connectedName,
      hasSavedSession: this.hasSavedSession(),
      lastError: this.lastError,
    };
  }

  async restoreIfPaired(): Promise<void> {
    if (this.hasSavedSession()) {
      await this.startSession({ forceRestart: false });
    }
  }

  async startSession(options?: {
    forceRestart?: boolean;
  }): Promise<QrSessionSnapshot> {
    const forceRestart = Boolean(options?.forceRestart);

    if (!forceRestart) {
      if (
        this.sock &&
        (this.state === "connected" ||
          this.state === "connecting" ||
          this.state === "qr_ready")
      ) {
        return this.getStatus();
      }
    } else {
      await this.teardownSocket();
    }

    this.clearTimers();
    this.lastError = null;
    this.qrDataUrl = null;
    this.qrGeneratedAt = null;
    this.state = "connecting";
    const myGen = ++this.generationSeq;

    const authDir = resolveBaileysAuthDir();
    fs.mkdirSync(authDir, { recursive: true });

    const { state: authState, saveCreds } = await useMultiFileAuthState(authDir);

    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    if (myGen !== this.generationSeq) {
      return this.getStatus();
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: authState,
      logger: pino({ level: "silent" }),
      browser: Browsers.macOS("Exptracker"),
      printQRInTerminal: false,
    });

    this.sock = sock;

    if (!this.hasSavedSession()) {
      this.pairingTimeout = setTimeout(() => {
        if (this.state !== "connected" && myGen === this.generationSeq) {
          this.lastError =
            "QR code expired before scanning. Click Refresh QR Code to generate a new one.";
          this.qrDataUrl = null;
          this.qrGeneratedAt = null;
          this.state = "disconnected";
          void this.teardownSocket();
        }
      }, 120_000);
    }

    sock.ev.on("creds.update", () => {
      void saveCreds().catch((err) => {
        console.error("[baileys] Failed to save credentials:", err);
      });
    });

    sock.ev.on("connection.update", async (update) => {
      if (myGen !== this.generationSeq) return;

      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          this.qrDataUrl = await QRCode.toDataURL(qr, {
            width: 280,
            margin: 2,
          });
          this.qrGeneratedAt = new Date().toISOString();
          this.state = "qr_ready";
          this.lastError = null;
        } catch (err) {
          this.lastError =
            err instanceof Error ? err.message : "Failed to render QR code.";
        }
      }

      if (connection === "open") {
        this.clearTimers();
        this.reconnectAttempts = 0;
        this.qrDataUrl = null;
        this.qrGeneratedAt = null;
        this.state = "connected";
        this.lastError = null;
        this.connectedPhone = formatPhoneFromJid(sock.user?.id);
        this.connectedName = sock.user?.name ?? null;
        console.log(
          `[baileys] Connected to WhatsApp (${this.connectedPhone ?? "linked device"})`,
        );
      } else if (connection === "close") {
        const statusCode = (lastDisconnect?.error as Boom | undefined)?.output
          ?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;
        const isReplaced = statusCode === DisconnectReason.connectionReplaced;
        const isRestartRequired =
          statusCode === DisconnectReason.restartRequired;

        this.sock = null;

        if (isLoggedOut) {
          this.clearTimers();
          this.wipeAuthDir();
          this.state = "disconnected";
          this.qrDataUrl = null;
          this.connectedPhone = null;
          this.connectedName = null;
          this.lastError =
            "WhatsApp device was logged out. Scan a new QR code to reconnect.";
          return;
        }

        if (isReplaced) {
          this.clearTimers();
          this.state = "disconnected";
          this.qrDataUrl = null;
          this.lastError =
            "WhatsApp session was replaced by another client. Click Reconnect to pair again.";
          return;
        }

        // After QR scan, WhatsApp always triggers stream restart (515) to finish pairing.
        if (isRestartRequired || this.hasSavedSession()) {
          if (this.reconnectAttempts >= 6) {
            this.clearTimers();
            this.state = "disconnected";
            this.lastError =
              "Lost connection to WhatsApp after multiple retries. Click Reconnect.";
            return;
          }

          const delayMs = isRestartRequired
            ? 800
            : Math.min(1000 * 2 ** this.reconnectAttempts, 10_000);
          this.reconnectAttempts += 1;
          this.state = "connecting";
          this.reconnectTimer = setTimeout(() => {
            if (myGen === this.generationSeq) {
              void this.startSession({ forceRestart: false });
            }
          }, delayMs);
          return;
        }

        this.state = "disconnected";
        this.qrDataUrl = null;
        this.lastError =
          (lastDisconnect?.error as Error | undefined)?.message ??
          "Connection closed before pairing completed.";
      }
    });

    // Wait briefly so initial QR (or open) is often ready immediately on first HTTP response
    await this.waitUntilQrOrOpen(1800);
    return this.getStatus();
  }

  async logout(): Promise<QrSessionSnapshot> {
    this.generationSeq += 1;
    this.clearTimers();

    const activeSock = this.sock;
    this.sock = null;

    if (activeSock) {
      await activeSock.logout().catch(() => {});
      await activeSock.end(undefined).catch(() => {});
    }

    this.wipeAuthDir();
    this.state = "disconnected";
    this.qrDataUrl = null;
    this.qrGeneratedAt = null;
    this.connectedPhone = null;
    this.connectedName = null;
    this.lastError = null;
    this.reconnectAttempts = 0;

    return this.getStatus();
  }

  async sendText(params: {
    recipientPhone: string;
    message: string;
  }): Promise<string> {
    if (!this.sock || this.state !== "connected") {
      throw new Error(
        "WhatsApp QR session is not connected. Open Connect WhatsApp (/whatsapp) and scan the QR code first.",
      );
    }

    const digits = params.recipientPhone.replace(/\D/g, "");
    if (!digits) {
      throw new Error(`Invalid WhatsApp phone number: ${params.recipientPhone}`);
    }

    let targetJid = `${digits}@s.whatsapp.net`;
    const lookup = await this.sock.onWhatsApp(digits);
    if (Array.isArray(lookup)) {
      const match = lookup[0];
      if (!match || !match.exists) {
        throw new Error(
          `Phone number ${params.recipientPhone} is not registered on WhatsApp. Check or edit the contact's number.`,
        );
      }
      targetJid = match.jid;
    }

    const sent = await this.sock.sendMessage(targetJid, {
      text: params.message,
    });

    return sent?.key?.id ?? `wa-qr-${Date.now()}`;
  }

  private async waitUntilQrOrOpen(maxWaitMs: number): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      if (
        this.state === "qr_ready" ||
        this.state === "connected" ||
        this.state === "disconnected"
      ) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  private async teardownSocket(): Promise<void> {
    this.clearTimers();
    const activeSock = this.sock;
    this.sock = null;
    if (activeSock) {
      await activeSock.end(undefined).catch(() => {});
    }
  }

  private wipeAuthDir(): void {
    const authDir = resolveBaileysAuthDir();
    fs.rmSync(authDir, { recursive: true, force: true });
  }

  private clearTimers(): void {
    if (this.pairingTimeout) {
      clearTimeout(this.pairingTimeout);
      this.pairingTimeout = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

export const baileysManager = new BaileysSessionManager();
