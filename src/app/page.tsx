import { ExptrackerApp } from "@/components/ExptrackerApp";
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

export default function HomePage() {
  const todayDate = getLocalTodayDateString();
  const nowDateTime = getLocalNowDateTimeInput();
  const transactions = listTransactions();
  const contacts = listContacts();
  const settings = sanitizeSettingsForClient(getSettings());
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
    />
  );
}
