export type TransactionSection = "standard_split" | "paid_on_behalf";

export type SplitMethod = "equal" | "custom_amount" | "percentage" | "full_iou";

export type ReminderMode =
  | "clipboard"
  | "deep_link"
  | "sms_uri"
  | "whatsapp_qr"
  | "whatsapp_cloud"
  | "whatsapp_webhook"
  | "whatsapp_dry_run";

export type ReminderStatus = "copied" | "sent" | "failed" | "skipped";

export type ScheduledReminderStatus =
  | "scheduled"
  | "processing"
  | "sent"
  | "failed"
  | "cancelled";

export type DeliveryChannel = "whatsapp" | "manual";

export type WhatsAppProviderType =
  | "baileys_qr"
  | "meta_cloud"
  | "webhook"
  | "dry_run";

export interface ContactRecord {
  id: number;
  name: string;
  phone: string;
  phoneNormalized: string;
  createdAt: string;
}

export interface TransactionShareRecord {
  id: number;
  transactionId: number;
  contactId: number;
  participantName: string;
  participantPhone: string;
  shareAmountPaise: number;
  sharePercentBps: number | null;
  isPaid: boolean;
  paidAt: string | null;
}

export interface TransactionRecord {
  id: number;
  description: string;
  totalAmountPaise: number;
  occurredAt: string;
  occurredDate: string;
  section: TransactionSection;
  splitMethod: SplitMethod;
  includePayer: boolean;
  payerSharePaise: number;
  notes: string;
  createdAt: string;
  shares: TransactionShareRecord[];
}

export interface AppSettings {
  currencyCode: string;
  currencySymbol: string;
  defaultCountryCode: string;
  userDisplayName: string;
  whatsappProvider: WhatsAppProviderType;
  whatsappMetaPhoneNumberId: string;
  whatsappMetaApiVersion: string;
  whatsappMetaAccessToken: string;
  whatsappMetaTemplateName: string;
  whatsappMetaTemplateLang: string;
  whatsappWebhookUrl: string;
  whatsappWebhookAuthHeader: string;
  whatsappWebhookAuthValue: string;
  googleClientId: string;
  googleClientSecret: string;
  googleRedirectUri: string;
  googleConnectedEmail: string;
  googleAccessToken: string;
  googleRefreshToken: string;
  googleTokenExpiresAt: string;
  googleLastSyncedAt: string;
}

export type ClientSettings = Omit<
  AppSettings,
  | "whatsappMetaAccessToken"
  | "whatsappWebhookAuthValue"
  | "googleClientSecret"
  | "googleAccessToken"
  | "googleRefreshToken"
> & {
  whatsappMetaAccessToken: string;
  whatsappWebhookAuthValue: string;
  googleClientSecret: string;
  googleAccessToken: string;
  googleRefreshToken: string;
  hasMetaAccessToken: boolean;
  hasWebhookAuthValue: boolean;
  hasGoogleClientSecret: boolean;
  googleConnected: boolean;
};

export interface ParsedContactCandidate {
  name: string;
  phoneNormalized: string;
  rawPhone: string;
  source: "csv" | "vcf" | "google";
  alreadyExists: boolean;
  existingName: string | null;
}

export interface SkippedContactEntry {
  name: string;
  rawPhone: string;
  reason: string;
}

export interface ContactImportPreview {
  format: "csv" | "vcf" | "google";
  totalRowsRead: number;
  ready: ParsedContactCandidate[];
  skipped: SkippedContactEntry[];
}

export interface ReminderItemSummary {
  shareId: number;
  transactionId: number;
  description: string;
  occurredAt: string;
  section: TransactionSection;
  amountPaise: number;
}

export interface ContactReminderSummary {
  contactId: number;
  name: string;
  phone: string;
  totalPendingPaise: number;
  items: ReminderItemSummary[];
  draftMessage: string;
}

export interface RemindersSummaryResponse {
  filterDate: string | null;
  grandTotalPendingPaise: number;
  contacts: ContactReminderSummary[];
}

export interface ReminderLogRecord {
  id: number;
  targetDate: string;
  contactId: number | null;
  recipientName: string;
  recipientPhone: string;
  totalOwedPaise: number;
  messageText: string;
  mode: ReminderMode;
  status: ReminderStatus;
  externalMessageId: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface ScheduledReminderRecord {
  id: number;
  contactId: number | null;
  recipientName: string;
  recipientPhone: string;
  totalOwedPaise: number;
  messageText: string;
  scheduledAt: string;
  deliveryChannel: DeliveryChannel;
  status: ScheduledReminderStatus;
  errorMessage: string | null;
  sentAt: string | null;
  createdAt: string;
}
