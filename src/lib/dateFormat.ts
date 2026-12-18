const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DATE_TIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;

function formatClockParts(
  year: number,
  monthIndex: number,
  day: number,
  hour24: number,
  minute: number,
  includeYear: boolean,
): string {
  const monthLabel = SHORT_MONTHS[monthIndex] ?? "";
  const period = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 || 12;
  const minutePadded = String(minute).padStart(2, "0");
  const datePart = includeYear
    ? `${day} ${monthLabel} ${year}`
    : `${day} ${monthLabel}`;
  return `${datePart}, ${hour12}:${minutePadded} ${period}`;
}

/**
 * Formats an ISO calendar date (`YYYY-MM-DD`) deterministically across SSR and browsers.
 */
export function formatShortDate(isoDate: string): string {
  const match = LOCAL_DATE_RE.exec(isoDate.trim());
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const monthLabel = SHORT_MONTHS[month - 1];
  if (!year || !monthLabel || !day || day > 31) return isoDate;
  return `${day} ${monthLabel} ${year}`;
}

/**
 * Formats wall-clock `YYYY-MM-DDTHH:MM` strings and ISO timestamps deterministically across SSR and Chrome ICU.
 */
export function formatDateTimeLabel(
  value: string,
  options?: { includeYear?: boolean },
): string {
  const includeYear = options?.includeYear ?? true;
  const trimmed = value.trim();
  const localMatch = LOCAL_DATE_TIME_RE.exec(trimmed);
  if (localMatch) {
    const year = Number(localMatch[1]);
    const month = Number(localMatch[2]);
    const day = Number(localMatch[3]);
    const hour24 = Number(localMatch[4]);
    const minute = Number(localMatch[5]);
    if (
      month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= 31 &&
      hour24 <= 23 &&
      minute <= 59
    ) {
      return formatClockParts(
        year,
        month - 1,
        day,
        hour24,
        minute,
        includeYear,
      );
    }
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return value;
  return formatClockParts(
    parsed.getFullYear(),
    parsed.getMonth(),
    parsed.getDate(),
    parsed.getHours(),
    parsed.getMinutes(),
    includeYear,
  );
}
