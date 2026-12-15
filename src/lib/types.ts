export type TransactionSection = "standard_split" | "paid_on_behalf";

export type SplitMethod = "equal" | "custom_amount" | "percentage" | "full_iou";

export type ReminderMode = "clipboard" | "deep_link" | "sms_uri";

export type ReminderStatus = "copied" | "sent" | "skipped";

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
}

export interface EodItemSummary {
  shareId: number;
  transactionId: number;
  description: string;
  occurredAt: string;
  section: TransactionSection;
  amountPaise: number;
}

export interface EodContactSummary {
  contactId: number;
  name: string;
  phone: string;
  totalPendingPaise: number;
  items: EodItemSummary[];
  draftMessage: string;
}

export interface EodSummaryResponse {
  targetDate: string;
  includePreviousUnpaid: boolean;
  grandTotalPendingPaise: number;
  contacts: EodContactSummary[];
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
  createdAt: string;
}
