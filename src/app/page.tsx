import { ExptrackerApp, type TabId } from "@/components/ExptrackerApp";
import {
  getSettings,
  listContacts,
  listReminderLogs,
  listScheduledReminders,
  listTransactions,
  sanitizeSettingsForClient,
} from "@/lib/db";
import {
  getLocalNowDateTimeInput,
  getLocalTodayDateString,
  getRemindersSummary,
} from "@/lib/reminders";

export const dynamic = "force-dynamic";

const VALID_TABS = new Set<TabId>([
  "standard_split",
  "paid_on_behalf",
  "reminders",
  "contacts",
  "settings",
]);

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const resolvedSearchParams = await searchParams;
  const rawTab =
    typeof resolvedSearchParams.tab === "string"
      ? resolvedSearchParams.tab
      : "";
  const initialTab: TabId = VALID_TABS.has(rawTab as TabId)
    ? (rawTab as TabId)
    : "standard_split";
  const rawTheme =
    typeof resolvedSearchParams.theme === "string"
      ? resolvedSearchParams.theme
      : "";
  const initialTheme =
    rawTheme === "light" || rawTheme === "dark" || rawTheme === "system"
      ? rawTheme
      : undefined;

  const googleStatus =
    typeof resolvedSearchParams.google === "string"
      ? resolvedSearchParams.google
      : "";
  const googleError =
    typeof resolvedSearchParams.google_error === "string"
      ? resolvedSearchParams.google_error
      : "";

  const settings = sanitizeSettingsForClient(getSettings());
  let initialStatusBanner: { text: string; isError: boolean } | null = null;
  if (googleError) {
    initialStatusBanner = { text: googleError, isError: true };
  } else if (googleStatus === "connected") {
    initialStatusBanner = {
      text: `Google account connected${
        settings.googleConnectedEmail
          ? ` (${settings.googleConnectedEmail})`
          : ""
      }. Click "Fetch & Review Google Contacts" or "Sync All Now" below.`,
      isError: false,
    };
  }

  const todayDate = getLocalTodayDateString();
  const nowDateTime = getLocalNowDateTimeInput();
  const transactions = listTransactions();
  const contacts = listContacts();
  const remindersSummary = getRemindersSummary();
  const reminderLogs = listReminderLogs(30);
  const scheduledReminders = listScheduledReminders();

  return (
    <ExptrackerApp
      initialTransactions={transactions}
      initialContacts={contacts}
      initialRemindersSummary={remindersSummary}
      initialReminderLogs={reminderLogs}
      initialScheduledReminders={scheduledReminders}
      initialSettings={settings}
      initialTodayDate={todayDate}
      initialNowDateTime={nowDateTime}
      initialTab={initialTab}
      initialTheme={initialTheme}
      initialStatusBanner={initialStatusBanner}
    />
  );
}
