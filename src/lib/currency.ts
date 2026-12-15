/**
 * Parses a decimal currency input string into integer minor units (paise/cents).
 */
export function parseAmountToPaise(value: string | number): number {
  const num = typeof value === "number" ? value : Number(value.trim());
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error("Amount must be greater than zero.");
  }
  const paise = Math.round(num * 100);
  if (paise <= 0) {
    throw new Error("Amount must be at least 0.01.");
  }
  return paise;
}

/**
 * Formats integer minor units (paise/cents) into a localized currency string.
 */
export function formatPaise(
  amountPaise: number,
  currencyCode = "INR",
  currencySymbol = "₹",
): string {
  const major = amountPaise / 100;
  const locale = currencyCode === "INR" ? "en-IN" : "en-US";
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currencyCode,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(major);
  } catch {
    return `${currencySymbol}${major.toFixed(2)}`;
  }
}

export function paiseToDecimalString(amountPaise: number): string {
  return (amountPaise / 100).toFixed(2);
}
