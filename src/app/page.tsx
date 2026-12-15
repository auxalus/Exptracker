import { ExptrackerApp } from "@/components/ExptrackerApp";
import {
  getSettings,
  listContacts,
  listReminderLogs,
  listTransactions,
} from "@/lib/db";
import {
  getEodSummary,
  getLocalNowDateTimeInput,
  getLocalTodayDateString,
} from "@/lib/eod";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const todayDate = getLocalTodayDateString();
  const nowDateTime = getLocalNowDateTimeInput();
  const transactions = listTransactions();
  const contacts = listContacts();
  const settings = getSettings();
  const eodSummary = getEodSummary({ targetDate: todayDate });
  const reminderLogs = listReminderLogs(30);

  return (
    <ExptrackerApp
      initialTransactions={transactions}
      initialContacts={contacts}
      initialEodSummary={eodSummary}
      initialReminderLogs={reminderLogs}
      initialSettings={settings}
      initialTodayDate={todayDate}
      initialNowDateTime={nowDateTime}
    />
  );
}
